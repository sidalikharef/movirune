//! Client-side declarative add-on transport and OS credential storage.
use reqwest::{Client, Url, redirect::Policy};
use std::{
    io::Write,
    net::{IpAddr, Ipv4Addr, SocketAddr},
    process::{Command, Stdio},
    time::Duration,
};

type Result<T> = std::result::Result<T, u16>;

fn valid_part(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 160
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b':' | b'-' | b'@'))
}

fn public_ip(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    !(ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_documentation()
        || ip.is_unspecified()
        || ip.is_multicast()
        || o[0] == 0
        || (o[0] == 100 && (o[1] & 0xc0) == 64)
        || (o[0] == 192 && o[1] == 0 && o[2] == 0)
        || (o[0] == 198 && (o[1] & 0xfe) == 18)
        || o[0] >= 240)
}

fn host_for(raw: &str) -> Result<String> {
    let url = Url::parse(raw).map_err(|_| 400u16)?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
    {
        return Err(400);
    }
    if let Some(port) = url.port()
        && port != 443
    {
        return Err(400);
    }
    let host = url.host_str().ok_or(400u16)?.to_ascii_lowercase();
    if host.is_empty()
        || host.len() > 253
        || host == "localhost"
        || host.ends_with(".local")
        || host.ends_with(".internal")
        || host.starts_with('.')
        || host.ends_with('.')
    {
        return Err(400);
    }
    if let Ok(ip) = host.parse::<Ipv4Addr>() {
        if !public_ip(ip) {
            return Err(400);
        }
        return Ok(host);
    }
    if host.parse::<std::net::Ipv6Addr>().is_ok() {
        return Err(400);
    }
    if !host.split('.').all(|label| {
        !label.is_empty()
            && label.len() <= 63
            && label
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-')
            && !label.starts_with('-')
            && !label.ends_with('-')
    }) {
        return Err(400);
    }
    if !host.contains('.') {
        return Err(400);
    }
    Ok(host)
}

#[tauri::command]
pub async fn addon_fetch(url: String) -> Result<String> {
    if url.len() > 2048 {
        return Err(400);
    }
    let host = host_for(&url)?;
    let endpoint = Url::parse(&url).map_err(|_| 400u16)?;
    let addresses = tokio::net::lookup_host((host.as_str(), 443))
        .await
        .map_err(|_| 460u16)?;
    let mut pinned: Option<SocketAddr> = None;
    for address in addresses {
        if let IpAddr::V4(ip) = address.ip()
            && public_ip(ip)
        {
            pinned = Some(SocketAddr::new(IpAddr::V4(ip), 443));
            break;
        }
    }
    let pinned = pinned.ok_or(460u16)?;
    let client = Client::builder()
        .redirect(Policy::none())
        .no_proxy()
        .timeout(Duration::from_secs(5))
        .connect_timeout(Duration::from_secs(3))
        .resolve(&host, pinned)
        .build()
        .map_err(|_| 468u16)?;
    let response = client
        .get(endpoint)
        .header("Accept", "application/json")
        .header(
            "User-Agent",
            "Movirune/0.1 (github.com/sidalikharef/movirune)",
        )
        .send()
        .await
        .map_err(|error| -> u16 {
            if error.is_timeout() {
                461
            } else if error.is_connect() {
                460
            } else {
                let text = format!("{error:?}").to_ascii_lowercase();
                if text.contains("certificate") || text.contains("tls") || text.contains("ssl") {
                    462
                } else {
                    460
                }
            }
        })?;
    if response.status().is_redirection() {
        return Err(466);
    }
    if response.status() == 404 || response.status() == 410 {
        return Err(469);
    }
    if response.status() != 200 {
        return Err(463);
    }
    let content_type = response
        .headers()
        .get("content-type")
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !content_type.starts_with("application/json") {
        return Err(463);
    }
    let mut body = Vec::new();
    let mut response = response;
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| if error.is_timeout() { 461u16 } else { 463u16 })?
    {
        if body.len() + chunk.len() > 512 * 1024 {
            return Err(465);
        }
        body.extend_from_slice(&chunk);
    }
    String::from_utf8(body).map_err(|_| 463u16)
}

// secrets are passed on stdin only; values are never logged or placed in argv.
async fn keyring(
    scope: String,
    key: String,
    action: &'static str,
    secret: Option<String>,
) -> Result<String> {
    if !valid_part(&scope) || !valid_part(&key) {
        return Err(400);
    }
    if secret.as_ref().is_some_and(|value| value.len() > 4096) {
        return Err(400);
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut command = Command::new("/usr/bin/timeout");
        command.args(["-k", "1", "10", "/usr/bin/secret-tool", action]);
        if action == "store" {
            command.arg("--label=Movirune add-on credential");
        }
        let mut child = command
            .args([
                "application",
                "org.movirune.desktop",
                "scope",
                &scope,
                "key",
                &key,
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| 503u16)?;
        if action == "store" {
            let mut input = child.stdin.take().ok_or(503u16)?;
            if input
                .write_all(secret.unwrap_or_default().as_bytes())
                .is_err()
            {
                return Err(503);
            }
        }
        let output = child.wait_with_output().map_err(|_| 503u16)?;
        if !output.status.success() {
            if action == "lookup" && output.status.code() == Some(1) {
                return Err(404);
            }
            if action == "clear" && output.status.code() == Some(1) {
                return Ok(String::new());
            }
            return Err(503);
        }
        let text = String::from_utf8(output.stdout).map_err(|_| 503u16)?;
        if action == "lookup" && text.trim().is_empty() {
            return Err(404);
        }
        Ok(text.trim().to_owned())
    })
    .await
    .map_err(|_| 503u16)?
}

#[tauri::command]
pub async fn addon_secret_set(scope: String, key: String, value: String) -> Result<()> {
    keyring(scope, key, "store", Some(value)).await.map(|_| ())
}
#[tauri::command]
pub async fn addon_secret_lookup(scope: String, key: String) -> Result<String> {
    keyring(scope, key, "lookup", None).await
}
#[tauri::command]
pub async fn addon_secret_delete(scope: String, key: String) -> Result<()> {
    keyring(scope, key, "clear", None).await.map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn host_boundary_rejects_private_and_non_https() {
        for bad in [
            "http://example.com/manifest.json",
            "https://localhost/manifest.json",
            "https://127.0.0.1/manifest.json",
            "https://10.0.0.1/x",
            "https://192.168.1.5/x",
            "https://user@example.com/x",
            "https://example.com:8443/x",
            "https://example.com/x#fragment",
            "https://example.local/x",
            "https://example/x",
        ] {
            assert!(host_for(bad).is_err(), "accepted {bad}");
        }
        assert_eq!(
            host_for("https://catalog.example/manifest.json").unwrap(),
            "catalog.example"
        );
        assert!(public_ip(Ipv4Addr::new(93, 184, 216, 34)));
        assert!(!public_ip(Ipv4Addr::new(169, 254, 169, 254)));
        assert!(!public_ip(Ipv4Addr::new(100, 64, 0, 1)));
        assert!(!public_ip(Ipv4Addr::new(224, 0, 0, 1)));
        assert!(valid_part("guest:catalog.example"));
        assert!(!valid_part("bad scope/with spaces"));
    }
}
