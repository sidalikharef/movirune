//! Bounded HTTPS adaptive-media transport (HLS/DASH). mpv only sees capability URLs
//! served by this loopback server; every nested playlist, manifest, redirect, key
//! and segment is revalidated and fetched through a pinned public HTTPS client.
use super::remote::public;
use reqwest::{
    Url,
    blocking::{Client, Response},
    header::*,
};
use std::{
    collections::{HashMap, VecDeque},
    io::{self, Read, Write},
    net::{SocketAddr, TcpListener, TcpStream},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    },
    time::{Duration, Instant},
};

const MAX_PLAYLIST: usize = 2 << 20;
const MAX_RESOURCE: u64 = 128 << 20;
const MAX_CONNECTIONS: usize = 16;
const MAX_TOKENS: usize = 8192;
const MAX_HEADER: usize = 8192;

fn invalid(_: impl std::fmt::Debug) -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidData,
        "restricted adaptive media unavailable",
    )
}
fn random_hex() -> io::Result<String> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|_| io::Error::other("random source unavailable"))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}
#[cfg(test)]
fn fixture_loopback(host: &str) -> Option<Vec<SocketAddr>> {
    if host != "media.test" {
        return None;
    }
    let root = std::path::PathBuf::from(std::env::var_os("MOVIRUNE_TLS_FIXTURE")?);
    let port: u16 = std::fs::read_to_string(root.join("port"))
        .ok()?
        .trim()
        .parse()
        .ok()?;
    Some(vec![SocketAddr::from(([127, 0, 0, 1], port))])
}
fn validate(raw: &str) -> io::Result<(Url, Vec<SocketAddr>)> {
    if raw.len() > 16384 || raw.contains('\\') || raw.chars().any(char::is_control) {
        return Err(invalid("url"));
    }
    let url = Url::parse(raw).map_err(invalid)?;
    let host = url
        .host_str()
        .ok_or_else(|| invalid("host"))?
        .to_ascii_lowercase();
    if url.scheme() != "https"
        || url.username() != ""
        || url.password().is_some()
        || url.fragment().is_some()
        || url.port().is_some_and(|port| port != 443)
        || host == "localhost"
        || host.ends_with(".local")
        || host.ends_with(".internal")
        || host.is_empty()
    {
        return Err(invalid("destination"));
    }
    #[cfg(test)]
    if let Some(addresses) = fixture_loopback(&host) {
        return Ok((url, addresses));
    }
    let addresses: Vec<_> = url.socket_addrs(|| Some(443)).map_err(invalid)?;
    if addresses.is_empty()
        || addresses.len() > 32
        || addresses.iter().any(|address| !public(address.ip()))
    {
        return Err(invalid("address"));
    }
    Ok((url, addresses))
}
fn builder() -> reqwest::blocking::ClientBuilder {
    let builder = Client::builder()
        .no_proxy()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(10))
        .connect_timeout(Duration::from_secs(4));
    #[cfg(test)]
    if let Some(root) = std::env::var_os("MOVIRUNE_TLS_FIXTURE") {
        let path = std::path::PathBuf::from(root).join("ca.pem");
        if let Ok(bytes) = std::fs::read(path)
            && let Ok(certificate) = reqwest::Certificate::from_pem(&bytes)
        {
            return builder.add_root_certificate(certificate);
        }
    }
    builder
}
struct RequestOptions {
    range: Option<String>,
}
fn send_follow(raw: &str, options: &RequestOptions) -> io::Result<(Response, Url)> {
    let mut target = raw.to_owned();
    for _ in 0..=3 {
        let (url, addresses) = validate(&target)?;
        let client = builder()
            .resolve_to_addrs(url.host_str().ok_or_else(|| invalid("host"))?, &addresses)
            .build()
            .map_err(invalid)?;
        let mut request = client
            .get(url.clone())
            .header(ACCEPT_ENCODING, "identity")
            .header(
                USER_AGENT,
                "Movirune/0.1 (github.com/sidalikharef/movirune)",
            );
        if let Some(range) = &options.range {
            request = request.header(RANGE, range);
        }
        let response = request.send().map_err(invalid)?;
        if response.status().is_redirection() {
            let location = response
                .headers()
                .get(LOCATION)
                .and_then(|value| value.to_str().ok())
                .ok_or_else(|| invalid("redirect"))?;
            let next = url.join(location).map_err(invalid)?.to_string();
            validate(&next)?;
            target = next;
            continue;
        }
        if !response.status().is_success() {
            return Err(invalid("status"));
        }
        return Ok((response, url));
    }
    Err(invalid("redirects"))
}
fn read_limited(mut response: Response, limit: usize) -> io::Result<Vec<u8>> {
    let mut body = Vec::new();
    let mut buffer = [0u8; 16 * 1024];
    loop {
        let read = response.read(&mut buffer).map_err(invalid)?;
        if read == 0 {
            break;
        }
        if body.len() + read > limit {
            return Err(invalid("size"));
        }
        body.extend_from_slice(&buffer[..read]);
    }
    Ok(body)
}
fn manifest_directory(url: &Url) -> Url {
    let mut directory = url.clone();
    directory.set_query(None);
    directory.set_fragment(None);
    let path = url.path();
    let base = match path.rfind('/') {
        Some(index) => path[..=index].to_owned(),
        None => "/".to_owned(),
    };
    directory.set_path(&base);
    directory
}
fn directory_url(url: Url) -> Url {
    let mut directory = url;
    directory.set_query(None);
    directory.set_fragment(None);
    let mut path = directory.path().to_owned();
    if !path.ends_with('/') {
        path.push('/');
        directory.set_path(&path);
    }
    directory
}
fn decode_xml(value: &str) -> String {
    value
        .replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
}
fn escape_xml(value: &str) -> String {
    value.replace('&', "&amp;").replace('"', "&quot;")
}
#[derive(Clone)]
enum Entry {
    File(Url),
    Base(Url),
}
struct Tokens {
    entries: HashMap<String, Entry>,
    local: String,
    reverse: HashMap<String, String>,
    token_keys: HashMap<String, String>,
    order: VecDeque<String>,
}
impl Tokens {
    #[cfg(test)]
    fn empty(local: &str) -> Self {
        Self {
            entries: HashMap::new(),
            local: local.to_owned(),
            reverse: HashMap::new(),
            token_keys: HashMap::new(),
            order: VecDeque::new(),
        }
    }
    fn insert(&mut self, entry: Entry, key: String) -> io::Result<String> {
        if let Some(existing) = self.reverse.get(&key)
            && self.entries.contains_key(existing)
        {
            return Ok(existing.clone());
        }
        while self.entries.len() >= MAX_TOKENS {
            let Some(oldest) = self.order.pop_front() else {
                break;
            };
            self.entries.remove(&oldest);
            if let Some(old_key) = self.token_keys.remove(&oldest) {
                self.reverse.remove(&old_key);
            }
        }
        for _ in 0..8 {
            let token = random_hex()?;
            if !self.entries.contains_key(&token) {
                self.entries.insert(token.clone(), entry);
                self.reverse.insert(key.clone(), token.clone());
                self.token_keys.insert(token.clone(), key);
                self.order.push_back(token.clone());
                return Ok(token);
            }
        }
        Err(invalid("token"))
    }
    fn touch(&mut self, token: &str) {
        if self.entries.contains_key(token) {
            if let Some(position) = self.order.iter().position(|item| item == token) {
                self.order.remove(position);
            }
            self.order.push_back(token.to_owned());
        }
    }
    fn base(&mut self, url: Url) -> io::Result<String> {
        let directory = directory_url(url);
        let token = self.insert(Entry::Base(directory.clone()), format!("base:{directory}"))?;
        Ok(format!("{}/{}/", self.local, token))
    }
    fn file(&mut self, url: Url) -> io::Result<String> {
        let extension = url
            .path()
            .rsplit('/')
            .next()
            .and_then(|name| name.rsplit_once('.'))
            .map(|(_, ext)| ext)
            .filter(|ext| {
                !ext.is_empty() && ext.len() <= 8 && ext.bytes().all(|b| b.is_ascii_alphanumeric())
            })
            .map(|ext| format!(".{ext}"))
            .unwrap_or_default();
        let key = format!("file:{url}");
        let token = self.insert(Entry::File(url), key)?;
        Ok(format!("{}/{}/media{}", self.local, token, extension))
    }
}
fn resolve_url(base: &Url, raw: &str) -> io::Result<Url> {
    let text = raw.trim();
    if text.is_empty() || text.len() > 8192 || text.starts_with("data:") || text.starts_with("//") {
        return Err(invalid("nested url"));
    }
    let url = base.join(text).map_err(invalid)?;
    validate(url.as_str())?;
    Ok(url)
}
fn reject_external(text: &str, local: &str) -> io::Result<()> {
    let mut remaining = text.replace(local, " ");
    for prefix in ["https://", "http://", "ftp://", "file://"] {
        if remaining.to_ascii_lowercase().contains(prefix) {
            remaining.clear();
            return Err(invalid("external url"));
        }
    }
    Ok(())
}
fn rewrite_hls(text: &str, base: &Url, tokens: &mut Tokens) -> io::Result<String> {
    let mut output = String::with_capacity(text.len() + 512);
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            output.push('\n');
            continue;
        }
        if trimmed.starts_with('#') {
            let mut rest = trimmed;
            let mut rewritten = String::new();
            while let Some(position) = rest.find("URI=\"") {
                rewritten.push_str(&rest[..position + 5]);
                let after = &rest[position + 5..];
                let end = after.find('"').ok_or_else(|| invalid("uri"))?;
                let value = &after[..end];
                let url = resolve_url(base, value)?;
                let local_url = tokens.file(url)?;
                rewritten.push_str(&local_url);
                rest = &after[end..];
            }
            rewritten.push_str(rest);
            output.push_str(&rewritten);
            output.push('\n');
        } else {
            let url = resolve_url(base, trimmed)?;
            let local_url = tokens.file(url)?;
            output.push_str(&local_url);
            output.push('\n');
        }
    }
    reject_external(&output, &tokens.local)?;
    Ok(output)
}
fn rewrite_attribute_value(value: &str, base: &Url, tokens: &mut Tokens) -> io::Result<String> {
    let decoded = decode_xml(value);
    if decoded.contains("://") {
        if !decoded.to_ascii_lowercase().starts_with("https://") {
            return Err(invalid("attr scheme"));
        }
        let url = Url::parse(&decoded).map_err(invalid)?;
        validate(url.as_str())?;
        let path = url.path().to_owned();
        let split = path.rfind('/').map(|index| index + 1).unwrap_or(0);
        let mut directory = url.clone();
        directory.set_path(&path[..split]);
        directory.set_query(None);
        directory.set_fragment(None);
        let suffix = format!(
            "{}{}",
            &path[split..],
            url.query().map(|q| format!("?{q}")).unwrap_or_default()
        );
        return Ok(escape_xml(&format!(
            "{}{}",
            tokens.base(directory)?,
            suffix
        )));
    }
    let _ = base;
    Ok(value.to_owned())
}
fn rewrite_tag(tag: &str, base: &Url, tokens: &mut Tokens) -> io::Result<String> {
    let keys = [
        "media=\"",
        "initialization=\"",
        "sourceURL=\"",
        "href=\"",
        "xlink:href=\"",
    ];
    let mut output = String::with_capacity(tag.len() + 64);
    let mut rest = tag;
    loop {
        let mut found: Option<(usize, &str)> = None;
        for key in keys {
            if let Some(position) = rest.find(key)
                && found.is_none_or(|(current, _)| position < current)
            {
                found = Some((position, key));
            }
        }
        let Some((position, key)) = found else {
            output.push_str(rest);
            break;
        };
        let value_start = position + key.len();
        let Some(end_offset) = rest[value_start..].find('"') else {
            output.push_str(rest);
            break;
        };
        let end = value_start + end_offset;
        output.push_str(&rest[..value_start]);
        let rewritten = rewrite_attribute_value(&rest[value_start..end], base, tokens)?;
        output.push_str(&rewritten);
        rest = &rest[end..];
    }
    Ok(output)
}
fn rewrite_dash(text: &str, base_url: &Url, tokens: &mut Tokens) -> io::Result<String> {
    let mut output = String::with_capacity(text.len() + 1024);
    let initial = manifest_directory(base_url);
    let root_base = tokens.base(initial.clone())?;
    let mut bases: Vec<(usize, Url)> = vec![(0, initial)];
    let mut depth = 0usize;
    let mut inserted_root = false;
    let mut position = 0usize;
    while position < text.len() {
        let Some(open) = text[position..].find('<') else {
            output.push_str(&text[position..]);
            break;
        };
        let open = position + open;
        output.push_str(&text[position..open]);
        if text[open..].starts_with("<!--") {
            let end = text[open..]
                .find("-->")
                .map(|i| open + i + 3)
                .ok_or_else(|| invalid("xml"))?;
            output.push_str(&text[open..end]);
            position = end;
            continue;
        }
        if text[open..].starts_with("<![CDATA[") {
            let end = text[open..]
                .find("]]>")
                .map(|i| open + i + 3)
                .ok_or_else(|| invalid("xml"))?;
            output.push_str(&text[open..end]);
            position = end;
            continue;
        }
        let close = text[open..]
            .find('>')
            .map(|i| open + i + 1)
            .ok_or_else(|| invalid("xml"))?;
        let tag = &text[open..close];
        if tag.starts_with("<BaseURL>") {
            let closing = text[close..]
                .find("</BaseURL>")
                .map(|i| close + i)
                .ok_or_else(|| invalid("xml"))?;
            let inner = text[close..closing].trim();
            let current = &bases
                .last()
                .map(|(_, url)| url.clone())
                .unwrap_or_else(|| directory_url(base_url.clone()));
            let decoded = decode_xml(inner);
            let resolved = if decoded.is_empty() {
                directory_url(current.clone())
            } else {
                resolve_url(current, &decoded)?
            };
            let local = tokens.base(resolved.clone())?;
            output.push_str("<BaseURL>");
            output.push_str(&local);
            output.push_str("</BaseURL>");
            bases.push((depth, resolved));
            position = closing + "</BaseURL>".len();
            continue;
        }
        let closing_tag = tag.starts_with("</");
        let self_closing = tag.ends_with("/>") || tag.starts_with("<?") || tag.starts_with("<!");
        let name = tag
            .trim_start_matches('<')
            .trim_start_matches('/')
            .split_whitespace()
            .next()
            .unwrap_or("")
            .trim_end_matches('>');
        let rewritten = if !closing_tag && !tag.starts_with("<!") && !tag.starts_with("<?") {
            let current = bases
                .last()
                .map(|(_, url)| url.clone())
                .unwrap_or_else(|| directory_url(base_url.clone()));
            rewrite_tag(tag, &current, tokens)?
        } else {
            tag.to_owned()
        };
        output.push_str(&rewritten);
        if closing_tag {
            depth = depth.saturating_sub(1);
            bases.retain(|(scope, _)| *scope <= depth);
        } else if !self_closing {
            if name == "MPD" && !inserted_root {
                output.push_str("<BaseURL>");
                output.push_str(&root_base);
                output.push_str("</BaseURL>");
                inserted_root = true;
            }
            depth += 1;
        } else if name == "MPD" && !inserted_root {
            // A self-closing MPD is empty and not useful, but keep the rewrite deterministic.
            inserted_root = true;
        }
        position = close;
    }
    let checked = output
        .replace("http://www.w3.org/", "urn:")
        .replace("http://standards.iso.org/", "urn:");
    reject_external(&checked, &tokens.local)?;
    Ok(output)
}
fn content_type(response: &Response) -> String {
    response
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_ascii_lowercase()
}
fn is_manifest_response(url: &Url, content_type: &str) -> bool {
    let path = url.path().to_ascii_lowercase();
    content_type.contains("mpegurl")
        || content_type.contains("dash+xml")
        || path.ends_with(".m3u8")
        || path.ends_with(".mpd")
}
fn serve_manifest(url: &str, kind: &str, tokens: &mut Tokens) -> io::Result<(Vec<u8>, String)> {
    let options = RequestOptions { range: None };
    let (response, final_url) = send_follow(url, &options)?;
    let body = read_limited(response, MAX_PLAYLIST)?;
    let text = String::from_utf8(body).map_err(|_| invalid("utf8"))?;
    let rewritten = if kind == "hls" {
        rewrite_hls(&text, &final_url, tokens)?
    } else {
        rewrite_dash(&text, &final_url, tokens)?
    };
    let output_type = if kind == "hls" {
        "application/vnd.apple.mpegurl"
    } else {
        "application/dash+xml"
    };
    Ok((rewritten.into_bytes(), output_type.to_owned()))
}
fn parse_local_path(path: &str, root: &str) -> Option<(Option<String>, String)> {
    let prefix = format!("/{root}/");
    if path == format!("/{root}/master.m3u8") || path == format!("/{root}/master.mpd") {
        return Some((None, String::new()));
    }
    let rest = path.strip_prefix(&prefix)?;
    let (token, remainder) = match rest.split_once('/') {
        Some((token, remainder)) => (token, remainder),
        None => (rest, ""),
    };
    if token.len() != 32 || !token.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    Some((Some(token.to_owned()), remainder.to_owned()))
}
fn read_request(stream: &mut TcpStream) -> io::Result<(String, Option<String>)> {
    stream.set_read_timeout(Some(Duration::from_secs(3)))?;
    stream.set_write_timeout(Some(Duration::from_secs(5)))?;
    let deadline = Instant::now() + Duration::from_secs(3);
    let mut buffer = [0u8; MAX_HEADER];
    let mut used = 0usize;
    while !buffer[..used].ends_with(b"\r\n\r\n") {
        if used == buffer.len() || Instant::now() > deadline {
            return Err(invalid("request"));
        }
        let count = stream.read(&mut buffer[used..]).map_err(invalid)?;
        if count == 0 {
            return Err(invalid("request"));
        }
        used += count;
    }
    let text = std::str::from_utf8(&buffer[..used]).map_err(invalid)?;
    let mut lines = text.lines();
    let first = lines.next().ok_or_else(|| invalid("request"))?;
    let mut parts = first.split_whitespace();
    if parts.next() != Some("GET") {
        return Err(invalid("method"));
    }
    let path = parts.next().ok_or_else(|| invalid("path"))?.to_owned();
    if !path.starts_with('/') || path.len() > 4096 || path.contains("..") || path.contains('\\') {
        return Err(invalid("path"));
    }
    let mut range = None;
    for line in lines {
        if line.is_empty() {
            break;
        }
        if let Some((key, value)) = line.split_once(':') {
            if key.trim().eq_ignore_ascii_case("range") {
                if range.is_some() || value.len() > 120 {
                    return Err(invalid("range"));
                }
                range = Some(value.trim().to_owned());
            } else if key.trim().eq_ignore_ascii_case("transfer-encoding")
                || key.trim().eq_ignore_ascii_case("content-length") && value.trim() != "0"
            {
                return Err(invalid("header"));
            }
        }
    }
    Ok((path, range))
}
fn write_head(stream: &mut TcpStream, status: u16, headers: &[(String, String)]) -> io::Result<()> {
    let reason = if status == 206 {
        "Partial Content"
    } else {
        "OK"
    };
    write!(stream, "HTTP/1.1 {status} {reason}\r\n")?;
    for (name, value) in headers {
        write!(stream, "{name}: {value}\r\n")?;
    }
    write!(stream, "Connection: close\r\n\r\n")
}
fn relay(mut response: Response, stream: &mut TcpStream, stop: &AtomicBool) -> io::Result<()> {
    let status = response.status().as_u16();
    let mut headers = vec![("Content-Type".to_owned(), content_type(&response))];
    for (name, key) in [
        ("Content-Length", CONTENT_LENGTH),
        ("Content-Range", CONTENT_RANGE),
    ] {
        if let Some(value) = response
            .headers()
            .get(key)
            .and_then(|value| value.to_str().ok())
        {
            headers.push((name.to_owned(), value.to_owned()));
        }
    }
    headers.push(("Accept-Ranges".to_owned(), "bytes".to_owned()));
    write_head(stream, status, &headers)?;
    let mut total = 0u64;
    let mut buffer = [0u8; 64 * 1024];
    loop {
        if stop.load(Ordering::Relaxed) {
            break;
        }
        let read = response.read(&mut buffer).map_err(invalid)?;
        if read == 0 {
            break;
        }
        total += read as u64;
        if total > MAX_RESOURCE {
            return Err(invalid("resource size"));
        }
        stream.write_all(&buffer[..read]).map_err(invalid)?;
    }
    Ok(())
}
fn serve_path(
    stream: &mut TcpStream,
    root: &str,
    kind: &str,
    top_url: &Url,
    tokens: &Arc<Mutex<Tokens>>,
    stop: &AtomicBool,
) -> io::Result<()> {
    let (path, range) = read_request(stream)?;
    if stop.load(Ordering::Relaxed) {
        return Ok(());
    }
    let Some((token, remainder)) = parse_local_path(&path, root) else {
        return Err(invalid("path"));
    };
    let entry: Option<Entry> = match token {
        None => None,
        Some(token) => {
            let mut map = tokens.lock().map_err(|_| invalid("lock"))?;
            let entry = map
                .entries
                .get(&token)
                .cloned()
                .ok_or_else(|| invalid("token"))?;
            map.touch(&token);
            Some(entry)
        }
    };
    if entry.is_none() {
        if !(path.ends_with("master.m3u8") || path.ends_with("master.mpd")) {
            return Err(invalid("route"));
        }
        let mut map = tokens.lock().map_err(|_| invalid("lock"))?;
        let (body, response_type) = serve_manifest(top_url.as_str(), kind, &mut map)?;
        let headers = vec![
            ("Content-Type".to_owned(), response_type),
            ("Content-Length".to_owned(), body.len().to_string()),
        ];
        write_head(stream, 200, &headers)?;
        stream.write_all(&body).map_err(invalid)?;
        return Ok(());
    }
    match entry.unwrap() {
        Entry::File(url) => {
            let options = RequestOptions { range };
            let (response, final_url) = send_follow(url.as_str(), &options)?;
            let ct = content_type(&response);
            if ct.contains("mpegurl")
                || ct.contains("dash+xml")
                || final_url.path().to_ascii_lowercase().ends_with(".m3u8")
                || final_url.path().to_ascii_lowercase().ends_with(".m3u")
            {
                let body = read_limited(response, MAX_PLAYLIST)?;
                let text = String::from_utf8(body).map_err(|_| invalid("utf8"))?;
                let mut map = tokens.lock().map_err(|_| invalid("lock"))?;
                let rewritten = if final_url.path().to_ascii_lowercase().ends_with(".mpd")
                    || ct.contains("dash+xml")
                {
                    rewrite_dash(&text, &final_url, &mut map)?
                } else {
                    rewrite_hls(&text, &final_url, &mut map)?
                };
                let response_type = if ct.contains("dash+xml")
                    || final_url.path().to_ascii_lowercase().ends_with(".mpd")
                {
                    "application/dash+xml"
                } else {
                    "application/vnd.apple.mpegurl"
                };
                let headers = vec![
                    ("Content-Type".to_owned(), response_type.to_owned()),
                    ("Content-Length".to_owned(), rewritten.len().to_string()),
                ];
                write_head(stream, 200, &headers)?;
                stream.write_all(rewritten.as_bytes()).map_err(invalid)?;
            } else {
                relay(response, stream, stop)?;
            }
        }
        Entry::Base(base) => {
            if remainder.contains("://")
                || remainder.starts_with('/')
                || remainder.contains('\\')
                || remainder.len() > 4096
            {
                return Err(invalid("relative"));
            }
            let url = base.join(&remainder).map_err(invalid)?;
            validate(url.as_str())?;
            let options = RequestOptions { range };
            let (response, final_url) = send_follow(url.as_str(), &options)?;
            let ct = content_type(&response);
            if is_manifest_response(&final_url, &ct) {
                let body = read_limited(response, MAX_PLAYLIST)?;
                let text = String::from_utf8(body).map_err(|_| invalid("utf8"))?;
                let mut map = tokens.lock().map_err(|_| invalid("lock"))?;
                let rewritten = rewrite_dash(&text, &final_url, &mut map)?;
                let headers = vec![
                    ("Content-Type".to_owned(), "application/dash+xml".to_owned()),
                    ("Content-Length".to_owned(), rewritten.len().to_string()),
                ];
                write_head(stream, 200, &headers)?;
                stream.write_all(rewritten.as_bytes()).map_err(invalid)?;
            } else {
                relay(response, stream, stop)?;
            }
        }
    }
    Ok(())
}
pub(super) fn probe(raw: &str) -> io::Result<(Url, Option<&'static str>)> {
    let (response, url) = send_follow(
        raw,
        &RequestOptions {
            range: Some("bytes=0-4095".into()),
        },
    )?;
    let mime = content_type(&response);
    let path = url.path().to_ascii_lowercase();
    let kind = if mime.contains("mpegurl") || path.ends_with(".m3u8") || path.ends_with(".m3u") {
        Some("hls")
    } else if mime.contains("dash+xml") || path.ends_with(".mpd") {
        Some("dash")
    } else {
        None
    };
    Ok((url, kind))
}

pub(super) fn open(raw: &str) -> io::Result<(String, Arc<AtomicBool>, &'static str)> {
    let (url, _) = validate(raw)?;
    let path = url.path().to_ascii_lowercase();
    let kind = if path.ends_with(".m3u8") || path.ends_with(".m3u") {
        "hls"
    } else if path.ends_with(".mpd") {
        "dash"
    } else {
        return Err(invalid("adaptive extension"));
    };
    open_kind(url, kind)
}
pub(super) fn open_kind(
    url: Url,
    kind: &'static str,
) -> io::Result<(String, Arc<AtomicBool>, &'static str)> {
    let raw = url.as_str();
    // Verify the top manifest is reachable and valid before launching mpv.
    let options = RequestOptions { range: None };
    let (response, _) = send_follow(raw, &options)?;
    let _ = read_limited(response, MAX_PLAYLIST)?;
    let listener = TcpListener::bind("127.0.0.1:0")?;
    listener.set_nonblocking(true)?;
    let address = listener.local_addr()?;
    let root = random_hex()?;
    let local = format!("http://{address}/{root}");
    let tokens = Arc::new(Mutex::new(Tokens {
        entries: HashMap::new(),
        local: local.clone(),
        reverse: HashMap::new(),
        token_keys: HashMap::new(),
        order: VecDeque::new(),
    }));
    let stop = Arc::new(AtomicBool::new(false));
    let flag = stop.clone();
    let active = Arc::new(AtomicUsize::new(0));
    let top = url.to_string();
    let kind_static = if kind == "hls" { "hls" } else { "dash" };
    std::thread::Builder::new()
        .name("movirune-adaptive".into())
        .spawn(move || {
            while !flag.load(Ordering::Relaxed) {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        if active.fetch_add(1, Ordering::Relaxed) >= MAX_CONNECTIONS {
                            active.fetch_sub(1, Ordering::Relaxed);
                            continue;
                        }
                        let root = root.clone();
                        let token_map = Arc::clone(&tokens);
                        let flag = Arc::clone(&flag);
                        let active = Arc::clone(&active);
                        let top_url = Url::parse(&top).unwrap();
                        let kind = kind_static;
                        let spawned = std::thread::Builder::new()
                            .name("movirune-adaptive-conn".into())
                            .spawn(move || {
                                struct Guard(Arc<AtomicUsize>);
                                impl Drop for Guard {
                                    fn drop(&mut self) {
                                        self.0.fetch_sub(1, Ordering::Relaxed);
                                    }
                                }
                                let _guard = Guard(active);
                                let _ = serve_path(
                                    &mut stream,
                                    &root,
                                    kind,
                                    &top_url,
                                    &token_map,
                                    &flag,
                                );
                            });
                        if spawned.is_err() {
                            std::thread::sleep(Duration::from_millis(20));
                        }
                    }
                    Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(20))
                    }
                    _ => break,
                }
            }
        })?;
    let file = if kind == "hls" {
        "master.m3u8"
    } else {
        "master.mpd"
    };
    Ok((format!("{local}/{file}"), stop, "adaptive"))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rewrites_hls_and_rejects_external_leaks() {
        let _base = Url::parse("https://media.example/show/master.m3u8").unwrap();
        let mut tokens = Tokens::empty("http://127.0.0.1:9/root");
        let input = "#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\"\n#EXT-X-MAP:URI=\"https://media.example/init.mp4\"\n#EXTINF:4,\nseg-1.ts\n";
        // Public validation requires resolved DNS; use a literal public address in tests only when network is absent.
        let input = input.replace("media.example", "93.184.216.34");
        let base = Url::parse("https://93.184.216.34/show/master.m3u8").unwrap();
        let rewritten = rewrite_hls(&input, &base, &mut tokens).unwrap();
        assert!(rewritten.contains("http://127.0.0.1:9/root/"));
        assert!(!rewritten.contains("https://93.184.216.34"));
        assert!(reject_external("https://evil.example/x", "http://127.0.0.1:9/root").is_err());
    }
    #[test]
    fn reuses_tokens_and_evicts_oldest_when_bounded() {
        let mut tokens = Tokens::empty("http://127.0.0.1:9/root");
        let first = tokens
            .file(Url::parse("https://93.184.216.34/live/seg1.ts").unwrap())
            .unwrap();
        let again = tokens
            .file(Url::parse("https://93.184.216.34/live/seg1.ts").unwrap())
            .unwrap();
        assert_eq!(first, again);
        assert_eq!(tokens.entries.len(), 1);
        for index in 0..MAX_TOKENS {
            let _ = tokens
                .file(Url::parse(&format!("https://93.184.216.34/live/seg{index}.ts")).unwrap())
                .unwrap();
        }
        assert!(tokens.entries.len() <= MAX_TOKENS);
        assert!(!tokens.entries.is_empty());
    }
    #[test]
    fn rewrites_dash_base_and_templates() {
        let base = Url::parse("https://93.184.216.34/vod/manifest.mpd").unwrap();
        let mut tokens = Tokens::empty("http://127.0.0.1:9/root");
        let input = r#"<MPD type="static"><Period><BaseURL>https://93.184.216.34/vod/</BaseURL><AdaptationSet><SegmentTemplate media="chunk-$Number$.m4s" initialization="init.mp4"/></AdaptationSet></Period></MPD>"#;
        let rewritten = rewrite_dash(input, &base, &mut tokens).unwrap();
        assert!(rewritten.contains("<BaseURL>http://127.0.0.1:9/root/"));
        assert!(!rewritten.contains("https://93.184.216.34"));
        assert!(rewritten.contains("media=\"chunk-$Number$.m4s\""));
    }
}
