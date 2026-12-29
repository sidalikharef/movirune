//! One pinned origin per playback. Only Rust sees the upstream address.
use reqwest::{
    blocking::{Client, ClientBuilder},
    header::*,
};
use std::{
    io::{self, Read, Write},
    net::{IpAddr, SocketAddr, TcpListener, TcpStream},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    },
    time::{Duration, Instant},
};
use url::Url;
const BLOCK: u64 = 512 * 1024;
const MAX: u64 = 32 << 30;
const MAX_CONNECTIONS: usize = 4;
const MAX_HEADER: usize = 8192;
fn invalid(_: impl std::fmt::Debug) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "restricted media unavailable")
}
pub fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => !matches!(
            ip.octets(),
            [0 | 10 | 127 | 224..=255, ..]
                | [100, 64..=127, ..]
                | [169, 254, ..]
                | [172, 16..=31, ..]
                | [192, 0 | 168, ..]
                | [192, 88, 99, _]
                | [198, 18 | 19, ..]
                | [198, 51, 100, _]
                | [203, 0, 113, _]
        ),
        IpAddr::V6(ip) => {
            matches!(ip.segments()[0], 0x2000..=0x3fff)
                && !matches!(
                    ip.segments(),
                    [0x2001, 0..=0x1ff | 0xdb8, ..] | [0x2002 | 0x3fff, ..]
                )
        }
    }
}
fn pinned(raw: &str) -> io::Result<(Url, Vec<SocketAddr>)> {
    if raw.len() > 16384 || raw.contains('\\') || raw.chars().any(char::is_control) {
        return Err(invalid(()));
    }
    let u = Url::parse(raw).map_err(invalid)?;
    if u.scheme() != "https"
        || !u.username().is_empty()
        || u.password().is_some()
        || u.port().is_some_and(|port| port != 443)
        || u.fragment().is_some()
    {
        return Err(invalid(()));
    }
    let a: Vec<_> = u.socket_addrs(|| Some(443)).map_err(invalid)?;
    check_answers(&a)?;
    Ok((u, a))
}
// Never fall back to resolver retries against an unvalidated answer.
fn check_answers(a: &[SocketAddr]) -> io::Result<()> {
    if a.is_empty() || a.len() > 32 || a.iter().any(|x| !public(x.ip())) {
        return Err(invalid(()));
    }
    Ok(())
}
#[cfg(test)]
pub fn validate_destination(raw: &str) -> io::Result<()> {
    pinned(raw).map(drop)
}
fn builder() -> ClientBuilder {
    Client::builder()
        .no_proxy()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(8))
        .connect_timeout(Duration::from_secs(4))
}
/// Fetch declarative add-on JSON without cookies, account headers or redirects.
/// A configuration embedded in a path or query must stay on the chosen host.
pub fn provider_json(raw: &str) -> io::Result<String> {
    let (url, ips) = pinned(raw)?;
    let response = builder()
        .resolve_to_addrs(url.host_str().ok_or_else(|| invalid(()))?, &ips)
        .build()
        .map_err(invalid)?
        .get(url)
        .header(ACCEPT, "application/json")
        .header(ACCEPT_ENCODING, "identity")
        .send()
        .map_err(invalid)?;
    if !response.status().is_success() || response.headers().contains_key(CONTENT_ENCODING) {
        return Err(invalid(()));
    }
    const MAX_JSON: u64 = 512 * 1024;
    let mut data = String::new();
    response
        .take(MAX_JSON + 1)
        .read_to_string(&mut data)
        .map_err(invalid)?;
    if data.len() > MAX_JSON as usize {
        return Err(invalid(()));
    }
    Ok(data)
}

fn number(value: &str) -> Option<u64> {
    if value.is_empty() || !value.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    value.parse().ok()
}
fn parse_range(value: &str, len: u64) -> io::Result<Option<(u64, u64)>> {
    if len == 0 {
        return Err(invalid(()));
    }
    let spec = value
        .trim()
        .strip_prefix("bytes=")
        .ok_or_else(|| invalid(()))?
        .trim();
    if spec.contains(',') {
        return Err(invalid(()));
    }
    let (first, last) = spec.split_once('-').ok_or_else(|| invalid(()))?;
    let first = first.trim();
    let last = last.trim();
    if first.is_empty() {
        let suffix = number(last)
            .filter(|value| *value > 0)
            .ok_or_else(|| invalid(()))?;
        let start = len.saturating_sub(suffix);
        return Ok(Some((start, len - 1)));
    }
    let start = number(first)
        .filter(|value| *value < len)
        .ok_or_else(|| invalid(()))?;
    let end = if last.is_empty() {
        len - 1
    } else {
        number(last).ok_or_else(|| invalid(()))?.min(len - 1)
    };
    if end < start {
        return Err(invalid(()));
    }
    Ok(Some((start, end)))
}
struct Source {
    client: Client,
    url: Url,
    len: u64,
    tag: Option<HeaderValue>,
    budget: u32,
}
impl Source {
    fn chunk(&mut self, start: u64, last: u64) -> io::Result<Vec<u8>> {
        self.budget = self.budget.checked_sub(1).ok_or_else(|| invalid(()))?;
        let mut request = self
            .client
            .get(self.url.clone())
            .header(RANGE, format!("bytes={start}-{last}"))
            .header(ACCEPT_ENCODING, "identity");
        if let Some(tag) = &self.tag {
            request = request.header(IF_MATCH, tag)
        }
        let r = request.send().map_err(invalid)?;
        let h = r.headers();
        let tag = h.get(ETAG).ok_or_else(|| invalid(()))?;
        let total = h
            .get(CONTENT_RANGE)
            .and_then(|x| x.to_str().ok())
            .and_then(|x| x.split_once('/'))
            .and_then(|(_, s)| s.parse::<u64>().ok())
            .filter(|n| (start + 1..=MAX).contains(n))
            .ok_or_else(|| invalid(()))?;
        let end = last.min(total - 1);
        let size = end - start + 1;
        if h.get(CONTENT_TYPE).is_some_and(|v| {
            !matches!(
                v.to_str().unwrap_or("").split(';').next(),
                Some(
                    "video/mp4"
                        | "video/webm"
                        | "video/x-matroska"
                        | "video/quicktime"
                        | "video/x-msvideo"
                        | "video/avi"
                        | "video/mp2t"
                        | "video/x-mpegts"
                        | "application/octet-stream"
                )
            )
        }) || r.status() != 206
            || size > BLOCK
            || r.content_length() != Some(size)
            || h.contains_key(CONTENT_ENCODING)
            || h[CONTENT_RANGE] != format!("bytes {start}-{end}/{total}")
            || !tag.as_bytes().starts_with(b"\"")
            || !tag.as_bytes().ends_with(b"\"")
            || self
                .tag
                .as_ref()
                .is_some_and(|t| t != tag || self.len != total)
        {
            return Err(invalid(()));
        }
        self.tag = Some(tag.clone());
        self.len = total;
        let mut data = Vec::with_capacity(size as usize);
        r.take(size + 1).read_to_end(&mut data).map_err(invalid)?;
        if data.len() != size as usize {
            return Err(invalid(()));
        }
        Ok(data)
    }
}
fn read_request(stream: &mut TcpStream, path: &str) -> io::Result<Option<String>> {
    stream.set_read_timeout(Some(Duration::from_secs(2)))?;
    stream.set_write_timeout(Some(Duration::from_secs(2)))?;
    let deadline = Instant::now() + Duration::from_secs(2);
    let mut buf = [0; MAX_HEADER];
    let mut used = 0;
    while !buf[..used].ends_with(b"\r\n\r\n") {
        if used == buf.len() || Instant::now() > deadline {
            return Err(invalid(()));
        }
        let n = stream.read(&mut buf[used..])?;
        if n == 0 {
            return Err(invalid(()));
        }
        used += n;
    }
    let mut lines = std::str::from_utf8(&buf[..used]).map_err(invalid)?.lines();
    let expected = format!("GET /{path} HTTP/1.1");
    if lines.next() != Some(expected.as_str()) {
        return Err(invalid(()));
    }
    let mut range = None;
    for line in lines {
        if line.is_empty() {
            break;
        }
        let (key, value) = line.split_once(':').ok_or_else(|| invalid(()))?;
        let key = key.trim();
        let value = value.trim();
        if key.eq_ignore_ascii_case("range") {
            if range.is_some() {
                return Err(invalid(()));
            }
            range = Some(value.to_owned());
        } else if key.eq_ignore_ascii_case("transfer-encoding")
            || (key.eq_ignore_ascii_case("content-length") && value != "0")
        {
            return Err(invalid(()));
        }
    }
    Ok(range)
}
fn serve(
    shared: Arc<Mutex<Source>>,
    mut stream: TcpStream,
    path: &str,
    stop: &AtomicBool,
) -> io::Result<()> {
    let range = read_request(&mut stream, path)?;
    if stop.load(Ordering::Relaxed) {
        return Ok(());
    }
    let len = shared
        .lock()
        .map_err(|_| io::Error::other("source lock"))?
        .len;
    let (mut pos, end, status) = match range {
        None => (0, len - 1, "200 OK".to_owned()),
        Some(value) => match parse_range(&value, len) {
            Ok(Some((start, end))) => (
                start,
                end,
                format!("206 Partial Content\r\nContent-Range: bytes {start}-{end}/{len}"),
            ),
            _ => {
                write!(
                    stream,
                    "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{len}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                )?;
                return Ok(());
            }
        },
    };
    write!(
        stream,
        "HTTP/1.1 {status}\r\nAccept-Ranges: bytes\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        end - pos + 1
    )?;
    while pos <= end && !stop.load(Ordering::Relaxed) {
        let last = end.min(pos + BLOCK - 1);
        let data = {
            let mut source = shared.lock().map_err(|_| io::Error::other("source lock"))?;
            if source.len != len {
                return Err(invalid(()));
            }
            source.chunk(pos, last)?
        };
        if stop.load(Ordering::Relaxed) {
            break;
        }
        stream.write_all(&data)?;
        pos += data.len() as u64;
    }
    Ok(())
}
struct ConnectionGuard(Arc<AtomicUsize>);
impl Drop for ConnectionGuard {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::Relaxed);
    }
}
pub struct Stream {
    stop: Arc<AtomicBool>,
    pub address: String,
    pub ext: &'static str,
}
impl Drop for Stream {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed)
    }
}
fn live_builder() -> ClientBuilder {
    Client::builder()
        .no_proxy()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(12))
        .connect_timeout(Duration::from_secs(4))
}

fn open_live_upstream(raw: &str) -> io::Result<reqwest::blocking::Response> {
    let mut target = raw.to_owned();
    for _ in 0..=3 {
        let (url, addresses) = pinned(&target)?;
        let client = live_builder()
            .resolve_to_addrs(url.host_str().ok_or_else(|| invalid(()))?, &addresses)
            .build()
            .map_err(invalid)?;
        let response = client
            .get(url.clone())
            .header(ACCEPT_ENCODING, "identity")
            .send()
            .map_err(invalid)?;
        if response.status().is_redirection() {
            let location = response
                .headers()
                .get(LOCATION)
                .and_then(|value| value.to_str().ok())
                .ok_or_else(|| invalid("redirect"))?;
            let next = url.join(location).map_err(invalid)?.to_string();
            pinned(&next)?;
            target = next;
            continue;
        }
        if !response.status().is_success() {
            return Err(invalid("status"));
        }
        let content_type = response
            .headers()
            .get(CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .unwrap_or("")
            .to_ascii_lowercase();
        if response.headers().contains_key(CONTENT_ENCODING)
            || content_type.starts_with("text/")
            || content_type.starts_with("application/json")
            || (content_type.contains("mpegurl"))
        {
            return Err(invalid("content"));
        }
        return Ok(response);
    }
    Err(invalid("redirects"))
}

fn serve_live_connection(
    raw: &str,
    mut stream: TcpStream,
    path: &str,
    stop: &AtomicBool,
) -> io::Result<()> {
    let _ = read_request(&mut stream, path)?;
    if stop.load(Ordering::Relaxed) {
        return Ok(());
    }
    let mut response = open_live_upstream(raw)?;
    let content_type = response
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("video/mp2t")
        .to_owned();
    write!(
        stream,
        "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nAccept-Ranges: none\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
    )?;
    const LIVE_MAX: u64 = 32 << 30;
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
        if total > LIVE_MAX {
            return Err(invalid("live size"));
        }
        stream.write_all(&buffer[..read]).map_err(invalid)?;
    }
    Ok(())
}

impl Stream {
    /// Resolve signed redirects and extensionless provider endpoints before
    /// selecting Media3's source type. Never fall back to a raw network URL.
    pub fn for_player(raw: &str) -> io::Result<Self> {
        let (url, adaptive) = crate::adaptive::probe(raw)?;
        if let Some(kind) = adaptive {
            let (address, stop, ext) = crate::adaptive::open_kind(url, kind)?;
            return Ok(Self { stop, address, ext });
        }
        let (url, ips) = pinned(url.as_str())?;
        let client = builder()
            .resolve_to_addrs(url.host_str().ok_or_else(|| invalid(()))?, &ips)
            .build()
            .map_err(invalid)?;
        Self::start(client, url)
    }
    #[cfg(target_os = "linux")]
    pub(super) fn trusted(address: String, ext: &'static str) -> Self {
        Self {
            stop: Arc::new(AtomicBool::new(false)),
            address,
            ext,
        }
    }
    pub fn open(raw: &str) -> io::Result<Self> {
        let lower = Url::parse(raw)
            .map_err(invalid)?
            .path()
            .to_ascii_lowercase();
        if lower.ends_with(".m3u8") || lower.ends_with(".m3u") || lower.ends_with(".mpd") {
            let (address, stop, ext) = crate::adaptive::open(raw)?;
            return Ok(Self { stop, address, ext });
        }
        if lower.ends_with(".ts") || lower.ends_with(".mpegts") || lower.ends_with(".m2ts") {
            return Self::start_live(raw);
        }
        let (url, ips) = pinned(raw)?;
        let client = builder()
            .resolve_to_addrs(url.host_str().unwrap(), &ips)
            .build()
            .map_err(invalid)?;
        match Self::start(client, url) {
            Ok(stream) => Ok(stream),
            Err(error) => {
                let known_vod = [".mp4", ".m4v", ".mov", ".mkv", ".webm", ".avi"]
                    .iter()
                    .any(|extension| lower.ends_with(extension));
                if known_vod {
                    Err(error)
                } else {
                    Self::start_live(raw).map_err(|_| error)
                }
            }
        }
    }
    fn start_live(raw: &str) -> io::Result<Self> {
        let _ = pinned(raw)?;
        let listener = TcpListener::bind("127.0.0.1:0")?;
        listener.set_nonblocking(true)?;
        let mut key = [0u8; 32];
        std::fs::File::open("/dev/urandom")?.read_exact(&mut key)?;
        let path: String = key.iter().map(|byte| format!("{byte:02x}")).collect();
        let address = format!("http://{}/{path}", listener.local_addr()?);
        let stop = Arc::new(AtomicBool::new(false));
        let flag = Arc::clone(&stop);
        let active = Arc::new(AtomicUsize::new(0));
        let capability = path.clone();
        let source = raw.to_owned();
        std::thread::Builder::new()
            .name("movirune-live".into())
            .spawn(move || {
                while !flag.load(Ordering::Relaxed) {
                    match listener.accept() {
                        Ok((stream, _)) => {
                            if active.fetch_add(1, Ordering::Relaxed) >= MAX_CONNECTIONS {
                                active.fetch_sub(1, Ordering::Relaxed);
                                drop(stream);
                                continue;
                            }
                            let source = source.clone();
                            let path = capability.clone();
                            let stop = Arc::clone(&flag);
                            let active = Arc::clone(&active);
                            let spawned = std::thread::Builder::new()
                                .name("movirune-live-conn".into())
                                .spawn(move || {
                                    let _guard = ConnectionGuard(active);
                                    let _ = serve_live_connection(&source, stream, &path, &stop);
                                });
                            if spawned.is_err() {
                                std::thread::sleep(Duration::from_millis(25));
                            }
                        }
                        Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                            std::thread::sleep(Duration::from_millis(25));
                        }
                        _ => break,
                    }
                }
            })?;
        Ok(Self {
            stop,
            address,
            ext: "live",
        })
    }
    fn start(client: Client, url: Url) -> io::Result<Self> {
        let mut source = Source {
            client,
            url,
            len: 0,
            tag: None,
            budget: 80000,
        };
        let head = source.chunk(0, 65535)?;
        if is_playlist(&head) {
            return Err(invalid(()));
        }
        let ext = media_ext(&head)?;
        Self::serve_source(source, ext)
    }

    /// iOS first milestone: strictly non-redirecting, pinned public HTTPS,
    /// verified range identity and a self-contained progressive H.264 MP4.
    /// No adaptive or generic container fallback. The cancellation predicate
    /// is evaluated between bounded metadata reads and before exposing a URL.
    #[cfg(any(target_os = "ios", target_os = "linux"))]
    pub fn for_ios_mp4(raw: &str, cancelled: impl Fn() -> bool) -> io::Result<(Self, u64)> {
        if cancelled() {
            return Err(invalid(()));
        }
        let (url, ips) = pinned(raw)?;
        let client = builder()
            .resolve_to_addrs(url.host_str().ok_or_else(|| invalid(()))?, &ips)
            .build()
            .map_err(invalid)?;
        Self::start_ios_mp4(client, url, cancelled)
    }
    #[cfg(any(target_os = "ios", target_os = "linux"))]
    fn start_ios_mp4(
        client: Client,
        url: Url,
        cancelled: impl Fn() -> bool,
    ) -> io::Result<(Self, u64)> {
        if cancelled() {
            return Err(invalid(()));
        }
        let mut source = Source {
            client,
            url,
            len: 0,
            tag: None,
            budget: 80000,
        };
        let head = source.chunk(0, 65535)?;
        if media_ext(&head)? != "mp4" {
            return Err(invalid(()));
        }
        let length = source.len;
        crate::ios_mp4::validate(length, |start, size| {
            if size == 0 || start.checked_add(size).is_none_or(|end| end > length) {
                return Err(invalid(()));
            }
            let mut out = Vec::with_capacity(usize::try_from(size).map_err(invalid)?);
            let mut pos = start;
            while pos < start + size {
                if cancelled() {
                    return Err(invalid(()));
                }
                let last = (start + size - 1).min(pos + BLOCK - 1);
                let data = source.chunk(pos, last)?;
                if data.len() as u64 != last - pos + 1 {
                    return Err(invalid(()));
                }
                out.extend_from_slice(&data);
                pos = last + 1;
            }
            Ok(out)
        })?;
        if cancelled() {
            return Err(invalid(()));
        }
        Ok((Self::serve_source(source, "mp4")?, length))
    }
    fn serve_source(source: Source, ext: &'static str) -> io::Result<Self> {
        let listener = TcpListener::bind("127.0.0.1:0")?;
        listener.set_nonblocking(true)?;
        let mut key = [0u8; 32];
        #[cfg(target_os = "ios")]
        getrandom::fill(&mut key).map_err(invalid)?;
        #[cfg(not(target_os = "ios"))]
        std::fs::File::open("/dev/urandom")?.read_exact(&mut key)?;
        let path = key.iter().map(|b| format!("{b:02x}")).collect::<String>();
        let address = format!("http://{}/{path}", listener.local_addr()?);
        let stop = Arc::new(AtomicBool::new(false));
        let flag = stop.clone();
        let shared = Arc::new(Mutex::new(source));
        let active = Arc::new(AtomicUsize::new(0));
        let capability = path.clone();
        std::thread::Builder::new()
            .name("movirune-media".into())
            .spawn(move || {
                while !flag.load(Ordering::Relaxed) {
                    match listener.accept() {
                        Ok((stream, _)) => {
                            if active.fetch_add(1, Ordering::Relaxed) >= MAX_CONNECTIONS {
                                active.fetch_sub(1, Ordering::Relaxed);
                                drop(stream);
                                continue;
                            }
                            let shared = Arc::clone(&shared);
                            let stop = Arc::clone(&flag);
                            let active = Arc::clone(&active);
                            let path = capability.clone();
                            let spawned = std::thread::Builder::new()
                                .name("movirune-media-conn".into())
                                .spawn(move || {
                                    let _guard = ConnectionGuard(active);
                                    let _ = serve(shared, stream, &path, &stop);
                                });
                            if spawned.is_err() {
                                std::thread::sleep(Duration::from_millis(25));
                            }
                        }
                        Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                            std::thread::sleep(Duration::from_millis(25))
                        }
                        _ => break,
                    }
                }
            })?;
        Ok(Self { stop, address, ext })
    }
}

#[cfg(target_os = "linux")]
fn subtitle_url(raw: &str) -> io::Result<Url> {
    if raw.len() > 16384 || raw.contains('\\') || raw.chars().any(char::is_control) {
        return Err(invalid(()));
    }
    let url = Url::parse(raw).map_err(invalid)?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some_and(|port| port != 443)
        || url.fragment().is_some()
    {
        return Err(invalid(()));
    }
    Ok(url)
}

/// Fetch a user-selected subtitle over pinned public HTTPS. Redirects, private
/// destinations, credentials, compression and bodies over 1 MiB are rejected.
#[cfg(target_os = "linux")]
pub(super) fn subtitle(raw: &str) -> io::Result<String> {
    let (url, ips) = pinned(raw)?;
    let client = builder()
        .resolve_to_addrs(url.host_str().unwrap(), &ips)
        .build()
        .map_err(invalid)?;
    subtitle_with(client, raw)
}

#[cfg(target_os = "linux")]
pub(super) fn subtitle_with(client: Client, raw: &str) -> io::Result<String> {
    const LIMIT: u64 = 1024 * 1024;
    let url = subtitle_url(raw)?;
    let response = client
        .get(url)
        .header(ACCEPT_ENCODING, "identity")
        .send()
        .map_err(invalid)?;
    let headers = response.headers();
    let allowed_type = headers.get(CONTENT_TYPE).is_none_or(|value| {
        matches!(
            value
                .to_str()
                .unwrap_or("")
                .split(';')
                .next()
                .map(str::trim),
            Some(
                "text/plain"
                    | "text/vtt"
                    | "application/x-subrip"
                    | "application/octet-stream"
                    | "application/x-ass"
                    | "text/x-ssa"
            )
        )
    });
    if response.status() != 200
        || response
            .content_length()
            .is_none_or(|len| len == 0 || len > LIMIT)
        || headers.contains_key(CONTENT_ENCODING)
        || !allowed_type
    {
        return Err(invalid(()));
    }
    let mut data = Vec::new();
    response
        .take(LIMIT + 1)
        .read_to_end(&mut data)
        .map_err(invalid)?;
    if data.is_empty() || data.len() as u64 > LIMIT || data.contains(&0) {
        return Err(invalid(()));
    }
    String::from_utf8(data).map_err(invalid)
}

pub fn is_playlist(body: &[u8]) -> bool {
    for line in body.split(|b: &u8| *b == b'\n') {
        let trimmed = trim(line);
        if trimmed.is_empty() {
            continue;
        }
        return String::from_utf8_lossy(trimmed).starts_with("#EXTM3U");
    }
    false
}

fn trim(line: &[u8]) -> &[u8] {
    let mut start = 0;
    let mut end = line.len();
    while start < end && (line[start] == b' ' || line[start] == b'\r' || line[start] == b'\n') {
        start += 1;
    }
    while end > start && (line[end - 1] == b' ' || line[end - 1] == b'\r' || line[end - 1] == b'\n')
    {
        end -= 1;
    }
    &line[start..end]
}

pub fn media_ext(body: &[u8]) -> io::Result<&'static str> {
    if body.len() >= 8 && &body[4..8] == b"ftyp" {
        return Ok(if body.len() >= 12 && &body[8..12] == b"qt  " {
            "mov"
        } else {
            "mp4"
        });
    }
    if body.len() >= 4 && &body[0..4] == b"\x1aE\xdf\xa3" {
        return Ok("mkv");
    }
    if body.len() >= 12 && &body[0..4] == b"RIFF" && &body[8..12] == b"AVI " {
        return Ok("avi");
    }
    if body.len() > 188 && body[0] == 0x47 && body[188] == 0x47 {
        return Ok("ts");
    }
    Err(invalid("unsupported media container"))
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;

    fn raw_request(address: &str, request: &str) -> io::Result<Vec<u8>> {
        let u = Url::parse(address).map_err(invalid)?;
        let host = u.host_str().ok_or_else(|| invalid(()))?;
        let port = u.port_or_known_default().ok_or_else(|| invalid(()))?;
        let mut stream = TcpStream::connect((host, port))?;
        stream.set_read_timeout(Some(Duration::from_secs(4)))?;
        stream.write_all(request.as_bytes())?;
        let mut out = Vec::new();
        let _ = stream.read_to_end(&mut out);
        Ok(out)
    }

    #[test]
    fn range_parser_handles_bounded_open_suffix_and_invalid_values() {
        assert_eq!(parse_range("bytes=0-0", 100).unwrap(), Some((0, 0)));
        assert_eq!(parse_range("bytes=50-", 100).unwrap(), Some((50, 99)));
        assert_eq!(parse_range("bytes=-20", 100).unwrap(), Some((80, 99)));
        assert_eq!(parse_range("bytes=90-200", 100).unwrap(), Some((90, 99)));
        for bad in [
            "",
            "bytes=",
            "bytes=-",
            "bytes=-0",
            "bytes=0-1,2-3",
            "bytes=x-1",
            "bytes=5-4",
            "bytes=100-101",
            "items=0-1",
            "bytes=+1-2",
        ] {
            assert!(parse_range(bad, 100).is_err(), "{bad}");
        }
        assert!(parse_range("bytes=0-1", 0).is_err());
    }

    #[test]
    fn subtitle_rejects_unsafe_or_insecure_urls() {
        for url in [
            "http://example.com/sub.srt",
            "https://127.0.0.1/sub.srt",
            "https://localhost/sub.srt",
            "https://user:pass@example.com/sub.srt",
            "https://example.com:8443/sub.srt",
            "https://example.com/sub.srt#fragment",
        ] {
            assert!(subtitle(url).is_err(), "{url}");
        }
    }

    #[test]
    fn rejects_unsafe_destinations() {
        for url in [
            "http://93.184.216.34/v.mp4",
            "https://user@93.184.216.34/v.mp4",
            "https://93.184.216.34/v.mp4#f",
            "https://93.184.216.34:8080/v.mp4",
            "https://localhost/v.mp4",
            "https://127.0.0.1/v.mp4",
            "https://10.0.0.1/v.mp4",
            "https://169.254.169.254/v.mp4",
            "file:///etc/passwd",
        ] {
            assert!(validate_destination(url).is_err(), "{url}");
        }
    }

    #[test]
    fn accepts_public_destination() {
        assert!(validate_destination("https://93.184.216.34/v.mp4").is_ok());
        assert!(validate_destination("https://93.184.216.34/playlist.m3u8").is_ok());
        assert!(validate_destination("https://93.184.216.34/manifest.mpd").is_ok());
    }

    #[test]
    fn detects_playlist_and_media() {
        assert!(is_playlist(b"#EXTM3U\n#EXTINF:10,\nseg.ts\n"));
        assert!(!is_playlist(b"ftypisom"));
        assert_eq!(media_ext(b"....ftypiso").unwrap(), "mp4");
        let ebml = b"\x1a\x45\xdf\xa3\x01\x00\x00\x00";
        assert_eq!(media_ext(ebml).unwrap(), "mkv");
        assert!(media_ext(b"notmedia").is_err());
    }

    #[test]
    fn rejects_reserved() {
        assert!(
            check_answers(&[
                "93.184.216.34:443".parse().unwrap(),
                "127.0.0.1:443".parse().unwrap()
            ])
            .is_err()
        );
        for ip in [
            "::ffff:127.0.0.1",
            "2002::1",
            "2001:db8::1",
            "198.19.0.1",
            "192.0.0.9",
            "203.0.113.1",
        ] {
            assert!(!public(ip.parse().unwrap()));
        }
    }

    #[test]
    #[ignore = "requires isolated HTTPS adaptive fixture"]
    fn adaptive_tls() {
        assert!(std::env::var_os("MOVIRUNE_TLS_FIXTURE").is_some());
        for path in [
            "https://media.test/hls/master.m3u8",
            "https://media.test/dash/manifest.mpd",
        ] {
            let stream = Stream::open(path).unwrap();
            assert_eq!(stream.ext, "adaptive", "{path}");
            let local = Client::builder()
                .no_proxy()
                .timeout(Duration::from_secs(5))
                .build()
                .unwrap();
            let manifest = local.get(&stream.address).send().unwrap();
            assert_eq!(manifest.status(), 200);
            let manifest_text = manifest.text().unwrap();
            assert!(
                manifest_text.contains("127.0.0.1"),
                "{}",
                &manifest_text[..manifest_text.len().min(200)]
            );
            if path.ends_with(".m3u8") {
                let child = manifest_text
                    .lines()
                    .find(|line| !line.is_empty() && !line.starts_with('#'))
                    .unwrap()
                    .to_owned();
                let child_response = local.get(&child).send().unwrap();
                assert_eq!(
                    child_response.status(),
                    200,
                    "child adaptive resource: {child}"
                );
                assert!(!child_response.bytes().unwrap().is_empty());
            }
            let mut cmd = crate::remote_command(&stream, 0).unwrap();
            cmd.args(["--vo=null", "--ao=null", "--pause"]);
            let address = stream.address.clone();
            crate::launch(cmd, crate::Output::External, Some(stream)).unwrap();
            use crate::{Action, control};
            let mut ready = false;
            for _ in 0..160 {
                if let Ok(Some(state)) = control(Action::Status)
                    && state.duration.is_some_and(|value| value >= 11.0)
                {
                    ready = true;
                    break;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            assert!(ready, "adaptive playback did not become ready: {path}");
            control(Action::Stop).unwrap();
            std::thread::sleep(Duration::from_millis(150));
            let local = Client::builder()
                .no_proxy()
                .timeout(Duration::from_secs(2))
                .build()
                .unwrap();
            assert!(
                local.get(address).send().is_err(),
                "capability server stopped"
            );
        }
    }

    #[test]
    #[ignore = "requires isolated HTTPS range fixture"]
    fn subtitle_tls() {
        let root = std::path::PathBuf::from(std::env::var_os("MOVIRUNE_TLS_FIXTURE").unwrap());
        let cert =
            reqwest::Certificate::from_pem(&std::fs::read(root.join("ca.pem")).unwrap()).unwrap();
        let port = std::fs::read_to_string(root.join("port")).unwrap();
        let client = builder()
            .add_root_certificate(cert)
            .resolve("media.test", format!("127.0.0.1:{port}").parse().unwrap())
            .build()
            .unwrap();
        for (path, expected) in [
            ("subtitle.srt", "00:00:01,000 --> 00:00:02,000"),
            ("subtitle.vtt", "WEBVTT"),
            ("subtitle.ass", "[Script Info]"),
        ] {
            let body =
                subtitle_with(client.clone(), &format!("https://media.test/{path}")).unwrap();
            assert!(body.contains(expected), "{path}");
            crate::subtitle::from_remote(&body).unwrap();
        }
        for bad in ["redirect", "large-subtitle"] {
            assert!(
                subtitle_with(client.clone(), &format!("https://media.test/{bad}")).is_err(),
                "{bad}"
            );
        }
        assert!(subtitle_with(client, "http://media.test/subtitle.srt").is_err());
    }

    #[test]
    #[ignore = "requires isolated HTTPS range fixture"]
    fn ios_progressive_tls() {
        let root = std::path::PathBuf::from(std::env::var_os("MOVIRUNE_TLS_FIXTURE").unwrap());
        let cert =
            reqwest::Certificate::from_pem(&std::fs::read(root.join("ca.pem")).unwrap()).unwrap();
        let port = std::fs::read_to_string(root.join("port")).unwrap();
        let client = builder()
            .add_root_certificate(cert)
            .resolve("media.test", format!("127.0.0.1:{port}").parse().unwrap())
            .build()
            .unwrap();
        let open = |path: &str| {
            Stream::start_ios_mp4(
                client.clone(),
                Url::parse(&format!("https://media.test/{path}")).unwrap(),
                || false,
            )
        };
        for bad in [
            "redirect",
            "playlist",
            "malformed",
            "ignored",
            "oversize",
            "bad",
            "changed",
        ] {
            assert!(open(bad).is_err(), "{bad}");
        }
        assert!(
            Stream::start_ios_mp4(
                client.clone(),
                Url::parse("https://media.test/video").unwrap(),
                || true,
            )
            .is_err()
        );
        let (stream, length) = open("video").unwrap();
        let bytes = std::fs::read(root.join("video.mp4")).unwrap();
        assert_eq!(length, bytes.len() as u64);
        let local = Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        for (begin, end) in [(0, 63), (600000, 1200000), (length - 64, length - 1)] {
            let response = local
                .get(&stream.address)
                .header(RANGE, format!("bytes={begin}-{end}"))
                .send()
                .unwrap();
            assert_eq!(response.status(), 206);
            assert_eq!(
                response.headers()[CONTENT_RANGE],
                format!("bytes {begin}-{end}/{length}")
            );
            assert_eq!(
                response.bytes().unwrap().as_ref(),
                &bytes[begin as usize..=end as usize]
            );
        }
        let address = stream.address.clone();
        drop(stream);
        std::thread::sleep(Duration::from_millis(150));
        assert!(local.get(address).send().is_err());
    }

    #[test]
    #[ignore = "requires isolated HTTPS range fixture"]
    fn progressive_tls() {
        let root = std::path::PathBuf::from(std::env::var_os("MOVIRUNE_TLS_FIXTURE").unwrap());
        let cert =
            reqwest::Certificate::from_pem(&std::fs::read(root.join("ca.pem")).unwrap()).unwrap();
        let port = std::fs::read_to_string(root.join("port")).unwrap();
        let client = builder()
            .add_root_certificate(cert)
            .resolve("media.test", format!("127.0.0.1:{port}").parse().unwrap())
            .build()
            .unwrap();
        let open = |path: &str| {
            Stream::start(
                client.clone(),
                Url::parse(&format!("https://media.test/{path}")).unwrap(),
            )
        };
        for bad in [
            "redirect",
            "playlist",
            "malformed",
            "ignored",
            "oversize",
            "bad",
        ] {
            assert!(open(bad).is_err(), "{bad}");
        }
        let local = Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        let changed = open("changed").unwrap();
        assert!(
            local
                .get(&changed.address)
                .header(RANGE, "bytes=65536-66000")
                .send()
                .and_then(|r| r.bytes())
                .is_err()
        );
        let stream = open("video").unwrap();
        let bytes = std::fs::read(root.join("video.mp4")).unwrap();
        let r = local
            .get(&stream.address)
            .header(RANGE, "bytes=600000-1200000")
            .send()
            .unwrap();
        assert_eq!(r.status(), 206);
        assert_eq!(&r.bytes().unwrap()[..], &bytes[600000..=1200000]);
        let capability_path = Url::parse(&stream.address)
            .unwrap()
            .path()
            .trim_start_matches('/')
            .to_owned();
        for bad in [
            format!("POST /{capability_path} HTTP/1.1\r\nHost: localhost\r\n\r\n"),
            "GET /missing HTTP/1.1\r\nHost: localhost\r\n\r\n".to_owned(),
            format!(
                "GET {capability_path}?url=https://example.org HTTP/1.1\r\nHost: localhost\r\n\r\n"
            ),
            format!(
                "GET /{capability_path} HTTP/1.1\r\nHost: localhost\r\nRange: bytes=0-1\r\nRange: bytes=2-3\r\n\r\n"
            ),
        ] {
            let response = raw_request(&stream.address, &bad).unwrap_or_default();
            assert!(
                !String::from_utf8_lossy(&response).starts_with("HTTP/1.1 2"),
                "{bad}"
            );
        }
        let malformed = raw_request(
            &stream.address,
            &format!(
                "GET /{capability_path} HTTP/1.1\r\nHost: localhost\r\nRange: bytes=5-4\r\n\r\n"
            ),
        )
        .unwrap();
        assert!(String::from_utf8_lossy(&malformed).starts_with("HTTP/1.1 416"));
        let oversized = raw_request(
            &stream.address,
            &format!(
                "GET /{capability_path} HTTP/1.1\r\nHost: localhost\r\nX-Fill: {}\r\n\r\n",
                "x".repeat(MAX_HEADER)
            ),
        )
        .unwrap_or_default();
        assert!(oversized.is_empty());
        let suffix = local
            .get(&stream.address)
            .header(RANGE, "bytes=-64")
            .send()
            .unwrap();
        assert_eq!(suffix.status(), 206);
        assert_eq!(
            suffix.headers()[CONTENT_RANGE],
            format!(
                "bytes {}-{}/{}",
                bytes.len() - 64,
                bytes.len() - 1,
                bytes.len()
            )
        );
        assert_eq!(&suffix.bytes().unwrap()[..], &bytes[bytes.len() - 64..]);
        let mut cmd = crate::remote_command(&stream, 6).unwrap();
        cmd.args(["--vo=null", "--ao=null", "--pause"]);
        let addr = stream.address.clone();
        crate::launch(cmd, crate::Output::External, Some(stream)).unwrap();
        use crate::{Action, control};
        for _ in 0..100 {
            if control(Action::Status)
                .unwrap()
                .unwrap()
                .position
                .is_some_and(|v| v >= 5.9)
            {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        let state = control(Action::Status).unwrap().unwrap();
        assert!(state.duration.is_some_and(|d| d >= 11.9));
        assert!(state.position.is_some_and(|v| v >= 5.9));
        control(Action::Seek(2)).unwrap();
        control(Action::Pause).unwrap();
        std::thread::sleep(Duration::from_millis(500));
        assert!(
            control(Action::Status)
                .unwrap()
                .unwrap()
                .position
                .is_some_and(|v| (2.0..4.0).contains(&v))
        );
        control(Action::Stop).unwrap();
        std::thread::sleep(Duration::from_millis(150));
        assert!(local.get(addr).send().is_err());

        let large = open("large").unwrap();
        let total = 128u64 << 20;
        let offset = (70u64 << 20) + 12345;
        let end = offset + 4095;
        let r = local
            .get(&large.address)
            .header(RANGE, format!("bytes={offset}-{end}"))
            .send()
            .unwrap();
        assert_eq!(r.status(), 206);
        assert_eq!(
            r.headers()[CONTENT_RANGE],
            format!("bytes {offset}-{end}/{total}")
        );
        assert_eq!(
            &r.bytes().unwrap()[..],
            &fixture_bytes(offset, end + 1).unwrap()
        );
        std::thread::scope(|scope| {
            let first = scope.spawn(|| {
                local
                    .get(&large.address)
                    .header(RANGE, format!("bytes={offset}-{}", offset + 1023))
                    .send()
                    .unwrap()
                    .bytes()
                    .unwrap()
            });
            let second = scope.spawn(|| {
                local
                    .get(&large.address)
                    .header(RANGE, format!("bytes={}-{}", offset + 4096, offset + 5119))
                    .send()
                    .unwrap()
                    .bytes()
                    .unwrap()
            });
            assert_eq!(
                &first.join().unwrap()[..],
                &fixture_bytes(offset, offset + 1024).unwrap()
            );
            assert_eq!(
                &second.join().unwrap()[..],
                &fixture_bytes(offset + 4096, offset + 5120).unwrap()
            );
        });
        let open_ended = local
            .get(&large.address)
            .header(RANGE, format!("bytes={}-", total - 128))
            .send()
            .unwrap();
        assert_eq!(open_ended.status(), 206);
        assert_eq!(
            &open_ended.bytes().unwrap()[..],
            &fixture_bytes(total - 128, total).unwrap()
        );
        let large_addr = large.address.clone();
        drop(large);
        std::thread::sleep(Duration::from_millis(150));
        assert!(local.get(large_addr).send().is_err());
    }

    fn fixture_bytes(start: u64, end: u64) -> io::Result<Vec<u8>> {
        let root = std::path::PathBuf::from(std::env::var_os("MOVIRUNE_TLS_FIXTURE").unwrap());
        let media = std::fs::read(root.join("video.mp4")).map_err(invalid)?;
        let len = 128u64 << 20;
        if end > len || start > end {
            return Err(invalid(()));
        }
        if start < media.len() as u64 {
            let prefix_end = end.min(media.len() as u64);
            let mut out = media[start as usize..prefix_end as usize].to_vec();
            if end > prefix_end {
                out.extend((prefix_end..end).map(|index| (index % 251) as u8));
            }
            return Ok(out);
        }
        Ok((start..end).map(|index| (index % 251) as u8).collect())
    }
}
