//! One pinned origin per playback. Only Rust sees the upstream address.
use reqwest::{
    blocking::{Client, ClientBuilder},
    header::*,
};
use std::{
    io::{self, Read, Write},
    net::{IpAddr, SocketAddr, TcpListener, TcpStream},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};
use url::Url;
const BLOCK: u64 = 512 * 1024;
const MAX: u64 = 32 << 30;
fn invalid(_: impl std::fmt::Debug) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "restricted media unavailable")
}
fn public(ip: IpAddr) -> bool {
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
    if raw.len() > 8192 || raw.contains(['@', '\\']) || raw.chars().any(char::is_control) {
        return Err(invalid(()));
    }
    let u = Url::parse(raw).map_err(invalid)?;
    if u.scheme() != "https"
        || u.port().is_some()
        || u.fragment().is_some()
        || [".m3u8", ".mpd", ".m3u"]
            .iter()
            .any(|s| u.path().to_ascii_lowercase().ends_with(s))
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
                Some("video/mp4" | "video/webm" | "video/x-matroska" | "application/octet-stream")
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
    fn serve(&mut self, mut s: TcpStream, path: &str, stop: &AtomicBool) -> io::Result<()> {
        s.set_read_timeout(Some(Duration::from_secs(2)))?;
        s.set_write_timeout(Some(Duration::from_secs(2)))?;
        let deadline = Instant::now() + Duration::from_secs(2);
        let mut buf = [0; 8192];
        let mut used = 0;
        while !buf[..used].ends_with(b"\r\n\r\n") {
            let n = s.read(&mut buf[used..])?;
            if n == 0 || Instant::now() > deadline {
                return Err(invalid(()));
            }
            used += n;
        }
        let mut lines = std::str::from_utf8(&buf[..used]).map_err(invalid)?.lines();
        if lines.next() != Some(format!("GET /{path} HTTP/1.1").as_str()) {
            return Err(invalid(()));
        }
        let mut range = None;
        for l in lines {
            if let Some((k, v)) = l.split_once(':')
                && k.eq_ignore_ascii_case("range")
            {
                if range.is_some() {
                    return Err(invalid(()));
                }
                range = Some(
                    v.trim()
                        .strip_prefix("bytes=")
                        .and_then(|x| x.split_once('-'))
                        .ok_or_else(|| invalid(()))?,
                );
            }
        }
        let (mut pos, end, status) = if let Some((a, b)) = range {
            let p = a.parse::<u64>().map_err(invalid)?;
            let e = if b.is_empty() {
                self.len - 1
            } else {
                b.parse::<u64>().map_err(invalid)?.min(self.len - 1)
            };
            if p > e {
                return Err(invalid(()));
            }
            (
                p,
                e,
                format!(
                    "206 Partial Content\r\nContent-Range: bytes {p}-{e}/{}",
                    self.len
                ),
            )
        } else {
            (0, self.len - 1, "200 OK".into())
        };
        write!(
            s,
            "HTTP/1.1 {status}\r\nAccept-Ranges: bytes\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            end - pos + 1
        )?;
        while pos <= end && !stop.load(Ordering::Relaxed) {
            let data = self.chunk(pos, end.min(pos + BLOCK - 1))?;
            s.write_all(&data)?;
            pos += data.len() as u64;
        }
        Ok(())
    }
}
pub(super) struct Stream {
    stop: Arc<AtomicBool>,
    pub address: String,
    pub ext: &'static str,
}
impl Drop for Stream {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed)
    }
}
impl Stream {
    pub fn open(raw: &str) -> io::Result<Self> {
        let (url, ips) = pinned(raw)?;
        let client = builder()
            .resolve_to_addrs(url.host_str().unwrap(), &ips)
            .build()
            .map_err(invalid)?;
        Self::start(client, url)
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
        let listener = TcpListener::bind("127.0.0.1:0")?;
        listener.set_nonblocking(true)?;
        let mut key = [0u8; 32];
        std::fs::File::open("/dev/urandom")?.read_exact(&mut key)?;
        let path = key.iter().map(|b| format!("{b:02x}")).collect::<String>();
        let address = format!("http://{}/{path}", listener.local_addr()?);
        let stop = Arc::new(AtomicBool::new(false));
        let flag = stop.clone();
        std::thread::Builder::new().spawn(move || {
            while !flag.load(Ordering::Relaxed) {
                match listener.accept() {
                    Ok((s, _)) => {
                        let _ = source.serve(s, &path, &flag);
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
        return Ok("mp4");
    }
    if body.len() >= 4 && &body[0..4] == b"\x1aE\xdf\xa3" {
        return Ok("mkv");
    }
    Err(invalid("unsupported media container"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_unsafe_destinations() {
        for url in [
            "http://93.184.216.34/v.mp4",
            "https://user@93.184.216.34/v.mp4",
            "https://93.184.216.34/v.mp4#f",
            "https://93.184.216.34:8080/v.mp4",
            "https://93.184.216.34/playlist.m3u8",
            "https://localhost/v.mp4",
            "https://127.0.0.1/v.mp4",
            "https://10.0.0.1/v.mp4",
            "file:///etc/passwd",
        ] {
            assert!(validate_destination(url).is_err(), "{url}");
        }
    }

    #[test]
    fn accepts_public_destination() {
        assert!(validate_destination("https://93.184.216.34/v.mp4").is_ok());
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
            assert!(open(bad).is_err(), "{bad}")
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
    }
}
