// SPDX-License-Identifier: GPL-3.0-or-later
//! Only the native process chooses URLs, paths, versions and installer commands.
use base64::{Engine, engine::general_purpose::STANDARD};
use minisign_verify::{PublicKey, Signature};
use reqwest::{Client, redirect::Policy};
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{AppHandle, ipc::Channel};

type Result<T> = std::result::Result<T, &'static str>;
const REPO: &str = "https://github.com/sidalikharef/movirune/releases/download";
const LIST: &str = "https://api.github.com/repos/sidalikharef/movirune/releases?per_page=30";
const MAX: usize = 256 * 1024 * 1024;
pub fn public_key() -> Option<&'static str> {
    option_env!("MOVIRUNE_UPDATER_PUBLIC_KEY")
        .map(str::trim)
        .filter(|s| !s.is_empty())
}
#[derive(Clone, Deserialize, Serialize, Debug)]
struct Offer {
    version: String,
    target: String,
    notes: String,
    size: usize,
    #[serde(skip_serializing)]
    sha256: String,
    #[serde(skip_serializing)]
    signature: String,
}
impl Offer {
    fn url(&self) -> String {
        format!("{REPO}/v{}/{}", self.version, package(&self.target))
    }
    fn verify(&self, data: &[u8], key: &str) -> Result<()> {
        if data.len() != self.size {
            return Err("interrupted");
        }
        if format!("{:x}", Sha256::digest(data)) != self.sha256 {
            return Err("invalid");
        }
        verify(data, key, &self.signature, &self.version)
    }
}
fn package(target: &str) -> String {
    format!(
        "Movirune-{target}.{}",
        target.rsplit('-').next().unwrap_or_default()
    )
}
fn verify(data: &[u8], key: &str, sig: &str, version: &str) -> Result<()> {
    let decode = |s: &str| {
        String::from_utf8(STANDARD.decode(s.trim()).map_err(|_| "invalid")?).map_err(|_| "invalid")
    };
    let public = PublicKey::decode(&decode(key)?).map_err(|_| "invalid")?;
    let signature = Signature::decode(&decode(sig)?).map_err(|_| "invalid")?;
    public
        .verify(data, &signature, true)
        .map_err(|_| "invalid")?;
    if !signature
        .trusted_comment()
        .split('\t')
        .any(|s| s.strip_prefix("version:") == Some(version))
    {
        return Err("invalid");
    }
    Ok(())
}
#[derive(Deserialize)]
struct Asset {
    name: String,
    state: String,
    size: usize,
}
#[derive(Deserialize)]
struct Release {
    tag_name: String,
    draft: bool,
    prerelease: bool,
    published_at: Option<String>,
    assets: Vec<Asset>,
}
impl Release {
    fn candidate(
        &self,
        current: &Version,
        preview: bool,
        target: &str,
    ) -> Option<(Version, usize)> {
        let version = Version::parse(self.tag_name.strip_prefix('v')?).ok()?;
        if self.draft
            || self.published_at.is_none()
            || self.prerelease != !version.pre.is_empty()
            || (self.prerelease && !preview)
            || !version.build.is_empty()
            || !version.cmp_precedence(current).is_gt()
        {
            return None;
        }
        let size = |name: &str| {
            self.assets
                .iter()
                .find(|a| a.name == name && a.state == "uploaded" && a.size > 0)
                .map(|a| a.size)
        };
        size(&format!("{target}.json"))?;
        size(&format!("{target}.json.sig"))?;
        Some((version, size(&package(target)).filter(|n| *n <= MAX)?))
    }
}
fn client() -> Result<Client> {
    Client::builder()
        .user_agent("Movirune-Desktop-Updater")
        .https_only(true)
        .no_proxy()
        .connect_timeout(Duration::from_secs(8))
        .redirect(Policy::custom(|a| {
            if a.previous().len() < 4
                && a.url().scheme() == "https"
                && a.url().port().is_none()
                && matches!(
                    a.url().host_str(),
                    Some(
                        "github.com"
                            | "release-assets.githubusercontent.com"
                            | "objects.githubusercontent.com"
                    )
                )
            {
                a.follow()
            } else {
                a.stop()
            }
        }))
        .build()
        .map_err(|_| "network")
}
async fn get(
    client: &Client,
    url: &str,
    limit: usize,
    progress: Option<&Channel<usize>>,
) -> Result<Vec<u8>> {
    let mut response = client
        .get(url)
        .timeout(Duration::from_secs(if progress.is_some() {
            600
        } else {
            20
        }))
        .send()
        .await
        .map_err(|_| "network")?;
    if response.status() != 200 || response.content_length().is_some_and(|n| n > limit as u64) {
        return Err("network");
    }
    let mut data = Vec::new();
    let mut last = Instant::now();
    while let Some(chunk) = response.chunk().await.map_err(|_| "interrupted")? {
        if chunk.len() > limit - data.len() {
            return Err("invalid");
        }
        data.extend_from_slice(&chunk);
        if let Some(tx) = progress
            && last.elapsed() >= Duration::from_millis(150)
        {
            tx.send(data.len()).map_err(|_| "interrupted")?;
            last = Instant::now();
        }
    }
    if let Some(tx) = progress {
        tx.send(data.len()).map_err(|_| "interrupted")?;
    }
    Ok(data)
}
async fn discover(preview: bool, key: &str) -> Result<Option<Offer>> {
    let target = tauri::async_runtime::spawn_blocking(platform::target)
        .await
        .map_err(|_| "unsupported")??;
    let client = client()?;
    let releases: Vec<Release> =
        serde_json::from_slice(&get(&client, LIST, 2 * 1024 * 1024, None).await?)
            .map_err(|_| "network")?;
    let current = Version::parse(env!("CARGO_PKG_VERSION")).map_err(|_| "unsupported")?;
    let Some((v, size)) = releases
        .iter()
        .filter_map(|r| r.candidate(&current, preview, target))
        .max()
    else {
        return Ok(None);
    };
    let url = format!("{REPO}/v{v}/{target}.json");
    let bytes = get(&client, &url, 65536, None).await?;
    let sig = get(&client, &format!("{url}.sig"), 4096, None).await?;
    verify(
        &bytes,
        key,
        std::str::from_utf8(&sig).map_err(|_| "invalid")?,
        &v.to_string(),
    )?;
    let offer: Offer = serde_json::from_slice(&bytes).map_err(|_| "invalid")?;
    if offer.version != v.to_string()
        || offer.target != target
        || offer.size != size
        || offer.notes.len() > 8192
        || offer.sha256.len() != 64
        || offer.signature.is_empty()
    {
        return Err("invalid");
    }
    Ok(Some(offer))
}
#[derive(Default)]
struct State {
    checks: [Option<(Instant, Result<Option<Offer>>)>; 2],
    busy: bool,
    installed: bool,
}
static STATE: std::sync::LazyLock<Mutex<State>> = std::sync::LazyLock::new(Default::default);
struct Guard;
impl Drop for Guard {
    fn drop(&mut self) {
        if let Ok(mut state) = STATE.lock() {
            state.busy = false;
        }
    }
}
#[tauri::command]
pub async fn desktop_update(
    app: AppHandle,
    action: String,
    preview: bool,
    version: String,
    progress: Channel<usize>,
) -> Result<Option<Offer>> {
    let key = public_key().ok_or("unconfigured")?;
    let i = usize::from(preview);
    let offer = {
        let mut s = STATE.lock().map_err(|_| "busy")?;
        if s.busy {
            return Err("busy");
        }
        if action == "restart" && s.installed {
            drop(s);
            app.request_restart();
            return Ok(None);
        }
        if s.installed {
            return Err("restart");
        }
        let cached = match action.as_str() {
            "check" | "manual" => {
                if let Some((when, result)) = &s.checks[i]
                    && when.elapsed()
                        < Duration::from_secs(if action == "manual" || result.is_err() {
                            60
                        } else {
                            3600
                        })
                {
                    return result.clone();
                }
                None
            }
            "install" => Some(
                s.checks[i]
                    .as_ref()
                    .and_then(|(_, r)| r.as_ref().ok()?.as_ref())
                    .filter(|o| o.version == version)
                    .cloned()
                    .ok_or("invalid")?,
            ),
            _ => return Err("invalid"),
        };
        s.busy = true;
        cached
    };
    let _guard = Guard;
    if let Some(offer) = offer {
        let data = get(&client()?, &offer.url(), offer.size, Some(&progress)).await?;
        tauri::async_runtime::spawn_blocking(move || {
            offer.verify(&data, key)?;
            if platform::target()? != offer.target {
                return Err("unsupported");
            }
            platform::install(app, &offer, data)
        })
        .await
        .map_err(|_| "failed")??;
        STATE.lock().map_err(|_| "busy")?.installed = true;
        Ok(None)
    } else {
        let result = discover(preview, key).await;
        STATE.lock().map_err(|_| "busy")?.checks[i] = Some((Instant::now(), result.clone()));
        result
    }
}
#[cfg(windows)]
mod platform {
    use super::*;
    use tauri_plugin_updater::UpdaterExt;
    pub fn target() -> Result<&'static str> {
        match (
            std::env::consts::ARCH,
            option_env!("MOVIRUNE_WINDOWS_INSTALLER"),
        ) {
            ("x86_64", Some("msi")) => Ok("windows-x64-msi"),
            ("x86_64", Some("nsis")) => Ok("windows-x64-exe"),
            _ => Err("unsupported"),
        }
    }
    pub fn install(app: AppHandle, o: &Offer, data: Vec<u8>) -> Result<()> {
        let updater = app
            .updater_builder()
            .endpoints(vec![LIST.parse().map_err(|_| "invalid")?])
            .map_err(|_| "invalid")?
            .restart_after_install(true)
            .build()
            .map_err(|_| "failed")?;
        let update = updater
            .restore_update(
                serde_json::json!({"version":o.version,"url":o.url(),"signature":o.signature}),
            )
            .map_err(|_| "invalid")?
            .ok_or("invalid")?;
        update.install(data).map_err(|_| "failed")
    }
}
#[cfg(target_os = "linux")]
mod platform {
    use super::*;
    use std::{
        io::Write,
        path::Path,
        process::{Command, Stdio},
    };
    fn query(flag: &str, path: &Path) -> Result<String> {
        let out = Command::new("/usr/bin/rpm")
            .args([flag, "--qf", "%{NAME} %{ARCH} %{VERSION}"])
            .arg(path)
            .env_clear()
            .output()
            .map_err(|_| "unsupported")?;
        if !out.status.success() {
            return Err("unsupported");
        }
        String::from_utf8(out.stdout).map_err(|_| "invalid")
    }
    fn installed() -> Result<String> {
        let path = std::env::current_exe().map_err(|_| "unsupported")?;
        if !path.starts_with("/usr/bin")
            || !Path::new("/etc/fedora-release").exists()
            || unsafe { libc::geteuid() } == 0
        {
            return Err("unsupported");
        }
        query("-qf", &path)
    }
    pub fn target() -> Result<&'static str> {
        if std::env::consts::ARCH == "x86_64"
            && installed()? == format!("Movirune x86_64 {}", env!("CARGO_PKG_VERSION"))
        {
            Ok("fedora-x64-rpm")
        } else {
            Err("unsupported")
        }
    }
    pub fn install(_: AppHandle, o: &Offer, data: Vec<u8>) -> Result<()> {
        let dir = tempfile::tempdir().map_err(|_| "failed")?;
        let path = dir.path().join("Movirune.rpm");
        std::fs::File::create_new(&path)
            .and_then(|mut f| f.write_all(&data))
            .map_err(|_| "failed")?;
        let expected = format!("Movirune x86_64 {}", o.version);
        let check = Command::new("/usr/bin/rpmkeys")
            .args(["--checksig", "--verbose"])
            .arg(&path)
            .env_clear()
            .output()
            .map_err(|_| "invalid")?;
        let report = String::from_utf8_lossy(&check.stdout).to_ascii_lowercase();
        if !check.status.success()
            || !report
                .lines()
                .any(|line| line.contains("signature") && line.contains("ok"))
            || query("-qp", &path)? != expected
        {
            return Err("invalid");
        }
        // Polkit owns the authentication UI. Never accept a password from the webview.
        let status = Command::new("/usr/bin/pkexec")
            .args([
                "--disable-internal-agent",
                "/usr/bin/dnf",
                "--assumeyes",
                "--setopt=localpkg_gpgcheck=True",
                "upgrade",
            ])
            .arg(&path)
            .stdin(Stdio::null())
            .status()
            .map_err(|_| "failed")?;
        if matches!(status.code(), Some(126 | 127)) {
            return Err("canceled");
        }
        if !status.success() || installed()? != expected {
            return Err("failed");
        }
        Ok(())
    }
}
