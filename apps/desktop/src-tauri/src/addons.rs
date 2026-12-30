//! Client-side declarative add-on transport and OS credential storage.
use reqwest::{Client, Url, redirect::Policy};
use serde_json::{Value, json};
#[cfg(target_os = "linux")]
use std::{
    io::Write,
    process::{Command, Stdio},
};
use std::{
    net::{IpAddr, Ipv4Addr, SocketAddr},
    time::Duration,
};
use tauri::Manager;
#[cfg(windows)]
#[path = "windows_addon_credentials.rs"]
mod windows_addon_credentials;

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
pub async fn addon_fetch(url: String) -> std::result::Result<String, String> {
    if url.len() > 2048 {
        return Err("400:Invalid manifest URL.".into());
    }
    let host = host_for(&url).map_err(|code| format!("{code}:invalid URL"))?;
    let endpoint = Url::parse(&url).map_err(|_| "400:invalid URL".to_string())?;
    let addresses = tokio::net::lookup_host((host.as_str(), 443))
        .await
        .map_err(|_| {
            "460:Provider unreachable. DNS failed or the HTTPS connection could not be established."
                .to_string()
        })?;
    let mut pinned: Option<SocketAddr> = None;
    for address in addresses {
        if let IpAddr::V4(ip) = address.ip()
            && public_ip(ip)
        {
            pinned = Some(SocketAddr::new(IpAddr::V4(ip), 443));
            break;
        }
    }
    let pinned = pinned
        .ok_or_else(|| "460:Provider unreachable. No public IPv4 address resolved.".to_string())?;
    let client = Client::builder()
        .redirect(Policy::none())
        .no_proxy()
        .timeout(Duration::from_secs(5))
        .connect_timeout(Duration::from_secs(3))
        .resolve(&host, pinned)
        .build()
        .map_err(|_| "468:The native provider client could not be initialized.".to_string())?;
    let response = client
        .get(endpoint)
        .header("Accept", "application/json")
        .header(
            "User-Agent",
            "Movirune/0.1 (github.com/sidalikharef/movirune)",
        )
        .send()
        .await
        .map_err(|error| {
            if error.is_timeout() {
                "461:Connection timed out while contacting the provider.".to_string()
            } else if error.is_connect() {
                "460:Provider unreachable. The HTTPS connection could not be established."
                    .to_string()
            } else {
                let text = format!("{error:?}").to_ascii_lowercase();
                if text.contains("certificate") || text.contains("tls") || text.contains("ssl") {
                    "462:The provider's HTTPS certificate could not be verified.".to_string()
                } else {
                    "460:Provider unreachable.".to_string()
                }
            }
        })?;
    let status = response.status().as_u16();
    let content_type = response
        .headers()
        .get("content-type")
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .chars()
        .take(80)
        .collect::<String>();
    if response.status().is_redirection() {
        return Err(format!(
            "466:The provider attempted an unsupported redirect (HTTP {status})."
        ));
    }
    if response.status() == 404 || response.status() == 410 {
        return Err(format!(
            "469:Manifest or resource not found (HTTP {status})."
        ));
    }
    if response.status() != 200 {
        return Err(format!(
            "463:Provider returned an unexpected response (HTTP {status}, content-type {content_type})."
        ));
    }
    let content_type_lc = content_type.to_ascii_lowercase();
    if !content_type_lc.starts_with("application/json") && !content_type_lc.starts_with("text/json")
    {
        return Err(format!(
            "463:Provider returned an invalid response (HTTP {status}, content-type {content_type}, expected JSON)."
        ));
    }
    let mut body = Vec::new();
    let mut response = response;
    while let Some(chunk) = response.chunk().await.map_err(|error| {
        if error.is_timeout() {
            "461:Connection timed out while reading the provider response.".to_string()
        } else {
            "463:Provider response could not be read.".to_string()
        }
    })? {
        if body.len() + chunk.len() > 512 * 1024 {
            return Err(format!(
                "465:The provider response is larger than the allowed 512 KB limit (>{} bytes).",
                body.len() + chunk.len()
            ));
        }
        body.extend_from_slice(&chunk);
    }
    let size = body.len();
    String::from_utf8(body).map_err(|_| format!("463:Provider returned invalid UTF-8 JSON (HTTP {status}, content-type {content_type}, {size} bytes)."))
}

#[cfg(target_os = "linux")]
#[tauri::command]
pub async fn livetv_fetch(url: String) -> Result<String> {
    use std::io::Read;
    if url.len() > 8192 {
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
        .timeout(Duration::from_secs(20))
        .connect_timeout(Duration::from_secs(4))
        .resolve(&host, pinned)
        .build()
        .map_err(|_| 468u16)?;
    let mut response = client
        .get(endpoint)
        .header("Accept", "application/xml,text/xml,audio/x-mpegurl,application/vnd.apple.mpegurl,text/plain,*/*;q=0.1")
        .header("Accept-Encoding", "identity")
        .header(
            "User-Agent",
            "Movirune/0.1 (github.com/sidalikharef/movirune)",
        )
        .send()
        .await
        .map_err(|error| {
            if error.is_timeout() {
                461u16
            } else {
                463u16
            }
        })?;
    if response.status().is_redirection() {
        return Err(466);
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
    let allowed_type = content_type.is_empty()
        || content_type.starts_with("text/plain")
        || content_type.starts_with("text/xml")
        || content_type.starts_with("application/xml")
        || content_type.starts_with("audio/x-mpegurl")
        || content_type.starts_with("audio/mpegurl")
        || content_type.starts_with("application/x-mpegurl")
        || content_type.starts_with("application/vnd.apple.mpegurl")
        || content_type.starts_with("application/octet-stream")
        || content_type.starts_with("application/gzip")
        || content_type.starts_with("application/x-gzip");
    if !allowed_type || content_type.starts_with("text/html") {
        return Err(463);
    }
    let compressed = response
        .headers()
        .get("content-encoding")
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.to_ascii_lowercase().contains("gzip"))
        || content_type.contains("gzip")
        || content_type.contains("x-gzip");
    if response.headers().contains_key("content-encoding") && !compressed {
        return Err(463);
    }
    const LIMIT: usize = 40 * 1024 * 1024;
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| if error.is_timeout() { 461u16 } else { 463u16 })?
    {
        if body.len() + chunk.len() > LIMIT {
            return Err(465);
        }
        body.extend_from_slice(&chunk);
    }
    if compressed || body.starts_with(&[0x1f, 0x8b]) {
        let decoder = flate2::read::GzDecoder::new(&body[..]);
        let mut decoded = Vec::new();
        decoder
            .take((LIMIT + 1) as u64)
            .read_to_end(&mut decoded)
            .map_err(|_| 463u16)?;
        if decoded.len() > LIMIT {
            return Err(465);
        }
        body = decoded;
    }
    if body.contains(&0) {
        return Err(463);
    }
    String::from_utf8(body).map_err(|_| 463u16)
}

// Native Live TV transport is a separate Linux-only feature for now.
#[cfg(windows)]
#[tauri::command]
pub async fn livetv_fetch(_url: String) -> Result<String> {
    Err(501)
}

// Linux sends secrets on stdin only; Windows uses Credential Manager instead.
#[cfg(target_os = "linux")]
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

#[cfg(windows)]
async fn keyring(
    scope: String,
    key: String,
    action: &'static str,
    secret: Option<String>,
) -> Result<String> {
    windows_addon_credentials::keyring(scope, key, action, secret).await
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

fn valid_config_key(value: &str) -> bool {
    valid_part(value)
}
fn valid_config_origin(value: &str) -> bool {
    !value.is_empty() && value.len() <= 600 && !value.chars().any(char::is_control)
}
fn valid_config_values(value: &Value) -> bool {
    let Some(map) = value.as_object() else {
        return false;
    };
    map.len() <= 64
        && map.iter().all(|(key, item)| {
            valid_config_key(key)
                && match item {
                    Value::String(text) => {
                        text.len() <= 4096 && !text.chars().any(char::is_control)
                    }
                    Value::Bool(_) => true,
                    Value::Number(_) => true,
                    Value::Array(items) => {
                        items.len() <= 64
                            && items.iter().all(|entry| {
                                entry.as_str().is_some_and(|text| {
                                    text.len() <= 512 && !text.chars().any(char::is_control)
                                })
                            })
                    }
                    _ => false,
                }
        })
}
fn config_path(app: &tauri::AppHandle) -> std::result::Result<std::path::PathBuf, u16> {
    let dir = app.path().app_local_data_dir().map_err(|_| 503u16)?;
    std::fs::create_dir_all(&dir).map_err(|_| 503u16)?;
    Ok(dir.join("addon-config.json"))
}
fn read_config_file(path: &std::path::Path) -> Value {
    let raw = std::fs::read_to_string(path).unwrap_or_default();
    if raw.trim().is_empty() {
        return json!({});
    }
    serde_json::from_str::<Value>(&raw)
        .ok()
        .filter(Value::is_object)
        .unwrap_or_else(|| json!({}))
}
static CONFIG_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[tauri::command]
pub fn addon_config_get(
    app: tauri::AppHandle,
    account: String,
    origin: String,
) -> std::result::Result<String, u16> {
    if !valid_config_key(&account) || !valid_config_origin(&origin) {
        return Err(400);
    }
    let _guard = CONFIG_LOCK.lock().map_err(|_| 503u16)?;
    let root = read_config_file(&config_path(&app)?);
    let values = root
        .get(&account)
        .and_then(|accounts| accounts.get(&origin))
        .cloned()
        .unwrap_or_else(|| json!({}));
    serde_json::to_string(&values).map_err(|_| 503)
}

#[tauri::command]
pub fn addon_config_set(
    app: tauri::AppHandle,
    account: String,
    origin: String,
    values: Value,
) -> std::result::Result<(), u16> {
    if !valid_config_key(&account) || !valid_config_origin(&origin) || !valid_config_values(&values)
    {
        return Err(400);
    }
    let _guard = CONFIG_LOCK.lock().map_err(|_| 503u16)?;
    let path = config_path(&app)?;
    let mut root = read_config_file(&path);
    let Some(object) = root.as_object_mut() else {
        return Err(503);
    };
    let account_entry = object.entry(account).or_insert_with(|| json!({}));
    let Some(account_object) = account_entry.as_object_mut() else {
        return Err(503);
    };
    account_object.insert(origin, values);
    let encoded = serde_json::to_vec(&root).map_err(|_| 503u16)?;
    let temporary = path.with_extension("json.tmp");
    std::fs::write(&temporary, encoded).map_err(|_| 503u16)?;
    replace_config_file(&temporary, &path)?;
    Ok(())
}

// std::fs::rename uses the platform's replace-existing file operation.
fn replace_config_file(temporary: &std::path::Path, path: &std::path::Path) -> Result<()> {
    std::fs::rename(temporary, path).map_err(|_| 503u16)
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

#[cfg(test)]
mod config_tests {
    use super::*;
    #[test]
    fn native_config_replaces_existing_file_without_leaking_secret() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "movirune-addon-config-{}-{nonce}",
            std::process::id()
        ));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("addon-config.json");
        let temporary = dir.join("addon-config.json.tmp");
        std::fs::write(&path, b"{}").unwrap();
        std::fs::write(
            &temporary,
            br#"{"guest":{"https://provider.example/manifest.json":{"enabled":true}}}"#,
        )
        .unwrap();
        let result = replace_config_file(&temporary, &path);
        let saved = read_config_file(&path);
        let present = temporary.exists();
        let _ = std::fs::remove_dir_all(&dir);
        assert!(result.is_ok());
        assert!(!present);
        assert_eq!(
            saved["guest"]["https://provider.example/manifest.json"]["enabled"],
            true
        );
    }

    #[test]
    fn addon_config_values_are_bounded() {
        assert!(valid_config_values(
            &json!({"label": "Reference", "enabled": true, "regions": ["eu", "us"]})
        ));
        assert!(!valid_config_values(&json!({"": "empty key"})));
        assert!(!valid_config_values(&json!({"label": "line\nbreak"})));
        assert!(!valid_config_values(&json!({"nested": {"a": 1}})));
        assert!(!valid_config_values(&json!({"label": "x".repeat(4097)})));
        assert!(!valid_config_values(&json!({"regions": ["eu", 1]})));
        assert!(!valid_config_values(&json!("not-an-object")));
        assert!(!valid_config_key("has space"));
        assert!(!valid_config_origin("https://example.test/manifest.json\n"));
        assert!(valid_config_origin("https://example.test/manifest.json"));
    }
}
