//! Restricted remote media transport.
//!
//! Remote playback downloads the authorized media through a policy
//! enforcing transport: HTTPS only, public DNS destinations only,
//! no redirects, a bounded body, and playlist content rejected.

use std::io;
use std::net::{SocketAddr, ToSocketAddrs};
use std::time::Duration;
use url::Url;

pub const MAX_MEDIA_BYTES: usize = 64 * 1024 * 1024;
pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);

fn invalid(msg: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, msg)
}

fn is_public_v4(v: &std::net::Ipv4Addr) -> bool {
    let s = v.to_string();
    let mut it = s.split('.');
    let a = it
        .next()
        .and_then(|x| x.parse::<u8>().ok())
        .unwrap_or(u8::MAX);
    let b = it
        .next()
        .and_then(|x| x.parse::<u8>().ok())
        .unwrap_or(u8::MAX);
    let c = it
        .next()
        .and_then(|x| x.parse::<u8>().ok())
        .unwrap_or(u8::MAX);
    if a == 0 || a == 10 || a == 127 || a >= 224 || a >= 240 {
        return false;
    }
    if a == 169 && b == 254 {
        return false;
    }
    if a == 172 && (b & 0xf0) == 0x10 {
        return false;
    }
    if a == 192 && b == 168 {
        return false;
    }
    if a == 192 && b == 0 && (c == 2 || c == 113) {
        return false;
    }
    if a == 100 && (b & 0xc0) == 0x40 {
        return false;
    }
    if a == 198 && ((b & 0xc0) == 0xc0 || (b == 51 && c == 100)) {
        return false;
    }
    true
}

fn is_public_ip(ip: &std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V4(v) => is_public_v4(v),
        std::net::IpAddr::V6(v) => {
            let segs = v.segments();
            let first = segs[0];
            !v.is_loopback()
                && !v.is_unspecified()
                && !v.is_unicast_link_local()
                && (first >> 10) != 0x3f
                && (first >> 12) != 0xf
        }
    }
}

pub fn resolve_public_host(host: &str) -> io::Result<Vec<SocketAddr>> {
    if let Ok(ip) = host.parse::<std::net::IpAddr>() {
        if !is_public_ip(&ip) {
            return Err(invalid("non-public destination"));
        }
        return Ok(vec![SocketAddr::new(ip, 443)]);
    }
    let addrs: Vec<SocketAddr> = host
        .to_socket_addrs()
        .map_err(|_| invalid("dns failed"))?
        .collect();
    if addrs.is_empty() {
        return Err(invalid("no addresses"));
    }
    for addr in &addrs {
        if !is_public_ip(&addr.ip()) {
            return Err(invalid("non-public destination"));
        }
    }
    Ok(addrs)
}

pub fn validate_destination(url: &str) -> io::Result<()> {
    if let Some((_, authority)) = url.split_once("://")
        && authority.contains('@')
    {
        return Err(invalid("userinfo is rejected"));
    }
    let parsed = Url::parse(url).map_err(|_| invalid("invalid url"))?;
    if parsed.scheme() != "https" {
        return Err(invalid("scheme must be https"));
    }
    if parsed.fragment().is_some() {
        return Err(invalid("fragments are rejected"));
    }
    if parsed.port().is_some() && parsed.port() != Some(443) {
        return Err(invalid("only port 443 is allowed"));
    }
    let path = parsed.path();
    if path.ends_with(".m3u8") || path.ends_with(".m3u") || path.ends_with(".mpd") {
        return Err(invalid("HLS and DASH playlists are rejected"));
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| invalid("no host"))?
        .to_string();
    resolve_public_host(&host)?;
    Ok(())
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

pub fn write_temp(body: &[u8], ext: &str) -> io::Result<std::path::PathBuf> {
    let dir = std::env::temp_dir();
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|_| invalid("clock"))?
        .as_nanos();
    let path = dir.join(format!("movirune-{}-{}.{}", std::process::id(), nanos, ext));
    std::fs::write(&path, body)?;
    Ok(path)
}

pub fn fetch_blocking(url: &str) -> io::Result<Vec<u8>> {
    validate_destination(url)?;
    let parsed = Url::parse(url).map_err(|_| invalid("invalid url"))?;
    let host = parsed
        .host_str()
        .ok_or_else(|| invalid("no host"))?
        .to_string();
    let addrs = resolve_public_host(&host)?;
    let client = reqwest::blocking::Client::builder()
        .resolve_to_addrs(&host, &addrs)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(REQUEST_TIMEOUT)
        .https_only(true)
        .build()
        .map_err(|_| invalid("client build failed"))?;
    let resp = client
        .get(url)
        .send()
        .map_err(|_| invalid("request failed"))?;
    let status = resp.status();
    if status.is_redirection() || status.as_u16() >= 300 {
        return Err(invalid("redirects are rejected"));
    }
    let content_type = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    if content_type.contains("mpegurl") {
        return Err(invalid("playlist content is rejected"));
    }
    if let Some(len) = resp.content_length()
        && len > MAX_MEDIA_BYTES as u64
    {
        return Err(invalid("media too large"));
    }
    let bytes = resp.bytes().map_err(|_| invalid("body read failed"))?;
    if bytes.len() > MAX_MEDIA_BYTES {
        return Err(invalid("media too large"));
    }
    if is_playlist(&bytes) {
        return Err(invalid("playlist content is rejected"));
    }
    Ok(bytes.to_vec())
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
    fn writes_temp_file() {
        let path = write_temp(b"data", "mp4").unwrap();
        assert!(path.exists());
        let _ = std::fs::remove_file(&path);
    }
}
