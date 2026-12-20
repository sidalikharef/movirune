//! Linux client-side BitTorrent transport. Peers and trackers are contacted only
//! after explicit per-session opt-in; mpv reads media only from a loopback
//! capability server backed by librqbit streaming reads.
use librqbit::{
    AddTorrent, AddTorrentOptions, AddTorrentResponse, ManagedTorrent, PeerConnectionOptions,
    Session, SessionOptions, TorrentStatsState,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    io::Read as _,
    net::{Ipv4Addr, SocketAddr},
    path::{Component, Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, SystemTime},
};
use tokio::{
    io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::Semaphore,
};
use tokio_util::sync::CancellationToken;

const MAX_MEDIA_FILES: usize = 512;
const MAX_FILE_NAME: usize = 240;
const MAX_PEERS: usize = 32;
const DEFAULT_MAX_BYTES: u64 = 8 << 30;
const MIN_BUDGET_BYTES: u64 = 128 << 20;
const HARD_MAX_BYTES: u64 = 512 << 30;
const STORAGE_RESERVE_BYTES: u64 = 512 << 20;
const STORAGE_OVERHEAD_BYTES: u64 = 16 << 20;
const AUTO_CLEANUP_AGE: Duration = Duration::from_secs(7 * 24 * 60 * 60);
const MAX_CONNECTIONS: usize = 8;
const MAX_REQUEST: usize = 8192;
const READ_CHUNK: usize = 64 * 1024;
const MEDIA_EXTENSIONS: &[&str] = &[
    "mp4", "m4v", "mov", "mkv", "webm", "avi", "ts", "mpeg", "mpg",
];

#[derive(Default)]
pub struct P2pManager {
    sessions: Mutex<HashMap<String, Arc<P2pSession>>>,
    pending: Mutex<Option<CancellationToken>>,
}
struct PendingGuard<'a> {
    manager: &'a P2pManager,
}
impl Drop for PendingGuard<'_> {
    fn drop(&mut self) {
        if let Ok(mut pending) = self.manager.pending.lock() {
            *pending = None;
        }
    }
}
struct P2pSession {
    id: String,
    session: Arc<Session>,
    handle: Arc<ManagedTorrent>,
    file_name: String,
    file_len: u64,
    local_url: String,
    cancel: CancellationToken,
    directory: PathBuf,
    created_at: std::time::Instant,
    first_data_at: Mutex<Option<std::time::Instant>>,
}
#[derive(Clone, Debug, Default)]
pub struct StartOptions {
    pub magnet: Option<String>,
    pub info_hash: Option<String>,
    pub name: Option<String>,
    pub file_hint: Option<String>,
    pub file_index: Option<usize>,
    pub trackers: Vec<String>,
    pub max_bytes: u64,
    pub initial_peers: Vec<SocketAddr>,
    pub disable_trackers: bool,
    pub disable_dht: bool,
    pub metadata_timeout: Duration,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct P2pPlayResponse {
    pub session_id: String,
    pub file_name: String,
    pub file_size: u64,
    pub media_ext: String,
    pub player_session: u64,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct P2pStatus {
    pub session_id: String,
    pub state: String,
    pub progress: f64,
    pub downloaded_bytes: u64,
    pub uploaded_bytes: u64,
    pub total_bytes: u64,
    pub download_speed: f64,
    pub upload_speed: f64,
    pub peers: u32,
    pub peers_discovered: u32,
    pub peers_connecting: u32,
    pub peers_connected: u32,
    pub peers_transferring: u32,
    pub time_connecting_ms: u64,
    pub cache_usage_bytes: u64,
    pub file_name: String,
    pub file_size: u64,
    pub error: Option<String>,
}

fn random_hex(bytes: usize) -> Result<String, String> {
    let mut buffer = vec![0u8; bytes];
    std::fs::File::open("/dev/urandom")
        .map_err(|_| "Random source unavailable".to_string())?
        .read_exact(&mut buffer)
        .map_err(|_| "Random source unavailable".to_string())?;
    Ok(buffer.iter().map(|byte| format!("{byte:02x}")).collect())
}
fn bounded_text(value: Option<String>, max: usize) -> String {
    value
        .unwrap_or_default()
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(max)
        .collect()
}
fn percent_decode(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut output = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%'
            && index + 2 < bytes.len()
            && let Ok(value) = u8::from_str_radix(&raw[index + 1..index + 3], 16)
        {
            output.push(value);
            index += 3;
            continue;
        }
        output.push(bytes[index]);
        index += 1;
    }
    String::from_utf8_lossy(&output).into_owned()
}
fn magnet_trackers(magnet: &str) -> Vec<String> {
    let Some(query) = magnet.split_once('?').map(|(_, query)| query) else {
        return Vec::new();
    };
    let mut trackers = Vec::new();
    for pair in query.split('&') {
        let Some(value) = pair.strip_prefix("tr=") else {
            continue;
        };
        let tracker = percent_decode(value);
        if tracker.len() <= 512
            && (tracker.starts_with("http://")
                || tracker.starts_with("https://")
                || tracker.starts_with("udp://"))
            && !tracker.chars().any(char::is_control)
            && !trackers.contains(&tracker)
        {
            trackers.push(tracker);
        }
        if trackers.len() >= 16 {
            break;
        }
    }
    trackers
}

fn validate_magnet(options: &StartOptions) -> Result<String, String> {
    if options.disable_trackers && options.initial_peers.is_empty() && options.disable_dht {
        return Err("No peer discovery method is available for this torrent.".to_string());
    }
    if let Some(magnet) = &options.magnet {
        let value = magnet.trim();
        if !value.starts_with("magnet:?")
            || value.len() > 8192
            || value.chars().any(|c| c.is_control())
        {
            return Err("Invalid magnet URI.".to_string());
        }
        return Ok(value.to_owned());
    }
    let raw = options.info_hash.as_deref().unwrap_or("").trim();
    if raw.len() != 40 || !raw.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("Invalid BitTorrent info hash.".to_string());
    }
    Ok(format!("magnet:?xt=urn:btih:{}", raw.to_ascii_lowercase()))
}
fn media_extension(path: &Path) -> Option<String> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    MEDIA_EXTENSIONS
        .iter()
        .any(|allowed| *allowed == ext)
        .then_some(ext)
}
fn safe_relative_path(path: &Path) -> bool {
    let raw = path.as_os_str().to_string_lossy();
    !raw.is_empty()
        && raw.len() <= MAX_FILE_NAME
        && !raw.contains('\0')
        && path
            .components()
            .all(|component| matches!(component, Component::Normal(_)))
}
fn choose_file(
    files: &[(usize, PathBuf, u64)],
    hint: &str,
    preferred_index: Option<usize>,
    max_bytes: u64,
) -> Result<(usize, PathBuf, u64, String), String> {
    if files.is_empty() {
        return Err("Torrent contains no files.".to_string());
    }
    if files.len() > MAX_MEDIA_FILES {
        return Err("Torrent file list exceeds the safety limit.".to_string());
    }
    let mut total = 0u64;
    for (_, _, len) in files {
        total = total
            .checked_add(*len)
            .ok_or_else(|| "Torrent size calculation overflowed.".to_string())?;
    }
    if total == 0 {
        return Err("Torrent media is empty.".to_string());
    }
    if let Some(preferred) = preferred_index {
        let Some((index, path, len)) = files.iter().find(|(index, _, _)| *index == preferred)
        else {
            return Err("Selected torrent file does not exist.".to_string());
        };
        if !safe_relative_path(path) {
            return Err("Selected torrent file path is unsafe.".to_string());
        }
        let ext = media_extension(path)
            .ok_or_else(|| "Selected torrent file is not a supported media file.".to_string())?;
        if *len == 0 {
            return Err("Selected torrent media file is empty.".to_string());
        }
        if *len > max_bytes {
            return Err(storage_budget_error(*len, max_bytes));
        }
        return Ok((*index, path.clone(), *len, ext));
    }
    let hint_lower = hint.to_ascii_lowercase();
    let mut best: Option<(i64, usize, PathBuf, u64, String)> = None;
    for (index, path, len) in files {
        if !safe_relative_path(path) || *len == 0 {
            continue;
        }
        let Some(ext) = media_extension(path) else {
            continue;
        };
        let name = path
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or("")
            .to_string();
        let lower = name.to_ascii_lowercase();
        let mut score = *len as i64;
        if !hint_lower.is_empty() {
            if lower == hint_lower {
                score += 1_000_000_000_000;
            } else if lower.contains(&hint_lower)
                || lower.trim_end_matches(&format!(".{ext}")) == hint_lower
            {
                score += 500_000_000_000;
            }
        }
        if lower.contains("sample") || lower.contains("trailer") {
            score -= 500_000_000_000;
        }
        if best
            .as_ref()
            .is_none_or(|(current, _, _, _, _)| score > *current)
        {
            best = Some((score, *index, path.clone(), *len, ext));
        }
    }
    let (index, path, len, ext) = best
        .map(|(_, index, path, len, ext)| (index, path, len, ext))
        .ok_or_else(|| "Torrent contains no supported media file.".to_string())?;
    if len > max_bytes {
        return Err(storage_budget_error(len, max_bytes));
    }
    Ok((index, path, len, ext))
}

fn storage_budget_error_with_available(selected: u64, budget: u64, available: u64) -> String {
    let required = selected.saturating_add(STORAGE_OVERHEAD_BYTES);
    let payload = serde_json::json!({
        "code": "P2P_STORAGE",
        "reason": "budget",
        "selectedBytes": selected,
        "requiredBytes": required,
        "budgetBytes": budget,
        "availableBytes": available,
        "reserveBytes": STORAGE_RESERVE_BYTES,
        "message": "Selected media exceeds the configured P2P storage budget.",
    });
    format!("P2P_STORAGE|{payload}")
}
fn storage_budget_error(selected: u64, budget: u64) -> String {
    storage_budget_error_with_available(selected, budget, 0)
}

fn storage_disk_error(selected: u64, required: u64, budget: u64, available: u64) -> String {
    let payload = serde_json::json!({
        "code": "P2P_STORAGE",
        "reason": "disk",
        "selectedBytes": selected,
        "requiredBytes": required,
        "budgetBytes": budget,
        "availableBytes": available,
        "reserveBytes": STORAGE_RESERVE_BYTES,
        "message": "Not enough free disk space for the selected media and safety reserve.",
    });
    format!("P2P_STORAGE|{payload}")
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct StorageConfig {
    budget_bytes: u64,
    auto_cleanup: bool,
    consent_granted: bool,
    p2p_enabled: bool,
    recovery_enabled: bool,
    fallback_enabled: bool,
    bandwidth_limit_kbps: u64,
}
impl Default for StorageConfig {
    fn default() -> Self {
        Self {
            budget_bytes: DEFAULT_MAX_BYTES,
            auto_cleanup: true,
            consent_granted: false,
            p2p_enabled: false,
            recovery_enabled: true,
            fallback_enabled: false,
            bandwidth_limit_kbps: 0,
        }
    }
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct P2pStorageInfo {
    cache_path: String,
    cache_usage_bytes: u64,
    available_bytes: u64,
    total_bytes: u64,
    configured_budget_bytes: u64,
    default_budget_bytes: u64,
    min_budget_bytes: u64,
    max_budget_bytes: u64,
    reserve_bytes: u64,
    overhead_bytes: u64,
    auto_cleanup: bool,
    active_sessions: u64,
    cache_entries: u64,
    consent_granted: bool,
    p2p_enabled: bool,
    recovery_enabled: bool,
    fallback_enabled: bool,
    bandwidth_limit_kbps: u64,
}
fn storage_config_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager as _;
    app.path()
        .app_config_dir()
        .map(|directory| directory.join("p2p-storage.json"))
        .map_err(|_| "Storage configuration directory is unavailable.".to_string())
}
fn load_storage_config(app: &tauri::AppHandle) -> StorageConfig {
    let mut config = storage_config_path(app)
        .ok()
        .and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|text| serde_json::from_str::<StorageConfig>(&text).ok())
        .unwrap_or_default();
    if config.budget_bytes < MIN_BUDGET_BYTES || config.budget_bytes > HARD_MAX_BYTES {
        config.budget_bytes = DEFAULT_MAX_BYTES;
    }
    config
}
fn save_storage_config(app: &tauri::AppHandle, config: &StorageConfig) -> Result<(), String> {
    let path = storage_config_path(app)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|_| "Storage configuration directory could not be created.".to_string())?;
    }
    std::fs::write(
        path,
        serde_json::to_vec_pretty(config)
            .map_err(|_| "Storage configuration could not be encoded.".to_string())?,
    )
    .map_err(|_| "Storage configuration could not be saved.".to_string())
}
fn disk_space(path: &Path) -> Result<(u64, u64), String> {
    std::fs::create_dir_all(path)
        .map_err(|_| "Storage cache directory could not be created.".to_string())?;
    let c_path = std::ffi::CString::new(path.as_os_str().as_encoded_bytes())
        .map_err(|_| "Storage cache path is invalid.".to_string())?;
    let mut stats: libc::statvfs = unsafe { std::mem::zeroed() };
    if unsafe { libc::statvfs(c_path.as_ptr(), &mut stats) } != 0 {
        return Err("Available disk space could not be read.".to_string());
    }
    let block = (stats.f_frsize as u64).max(stats.f_bsize as u64).max(1);
    let available = (stats.f_bavail as u64).saturating_mul(block);
    let total = (stats.f_blocks as u64).saturating_mul(block);
    Ok((available, total))
}
fn directory_size(path: &Path, depth: usize) -> u64 {
    if depth > 8 {
        return 0;
    }
    let Ok(entries) = std::fs::read_dir(path) else {
        return 0;
    };
    let mut total = 0u64;
    for entry in entries.flatten() {
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if kind.is_symlink() {
            continue;
        }
        if kind.is_dir() {
            total = total.saturating_add(directory_size(&entry.path(), depth + 1));
        } else if kind.is_file() {
            total = total.saturating_add(entry.metadata().map(|value| value.len()).unwrap_or(0));
        }
    }
    total
}
fn cleanup_cache(
    base: &Path,
    active: &[PathBuf],
    older_than: Option<Duration>,
) -> Result<(), String> {
    let entries = match std::fs::read_dir(base) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(_) => return Err("P2P cache directory could not be read.".to_string()),
    };
    let now = SystemTime::now();
    for entry in entries.flatten() {
        let path = entry.path();
        if active.iter().any(|item| item == &path) {
            continue;
        }
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if !kind.is_dir() || kind.is_symlink() {
            continue;
        }
        if let Some(limit) = older_than {
            let modified = entry.metadata().and_then(|meta| meta.modified()).ok();
            if modified
                .and_then(|time| now.duration_since(time).ok())
                .is_some_and(|age| age < limit)
            {
                continue;
            }
        }
        let _ = std::fs::remove_dir_all(path);
    }
    Ok(())
}
fn active_directories(manager: &P2pManager) -> Vec<PathBuf> {
    manager
        .sessions
        .lock()
        .map(|map| {
            map.values()
                .map(|session| session.directory.clone())
                .collect()
        })
        .unwrap_or_default()
}
fn storage_info(
    _app: &tauri::AppHandle,
    manager: &P2pManager,
    base: &Path,
    config: &StorageConfig,
) -> Result<P2pStorageInfo, String> {
    let (available, total) = disk_space(base)?;
    let usage = directory_size(base, 0);
    let active = active_directories(manager);
    let entries = std::fs::read_dir(base)
        .map(|items| items.flatten().count() as u64)
        .unwrap_or(0);
    Ok(P2pStorageInfo {
        cache_path: base.to_string_lossy().to_string(),
        cache_usage_bytes: usage,
        available_bytes: available,
        total_bytes: total,
        configured_budget_bytes: config.budget_bytes,
        default_budget_bytes: DEFAULT_MAX_BYTES,
        min_budget_bytes: MIN_BUDGET_BYTES,
        max_budget_bytes: HARD_MAX_BYTES,
        reserve_bytes: STORAGE_RESERVE_BYTES,
        overhead_bytes: STORAGE_OVERHEAD_BYTES,
        auto_cleanup: config.auto_cleanup,
        active_sessions: active.len() as u64,
        cache_entries: entries,
        consent_granted: config.consent_granted,
        p2p_enabled: config.p2p_enabled,
        recovery_enabled: config.recovery_enabled,
        fallback_enabled: config.fallback_enabled,
        bandwidth_limit_kbps: config.bandwidth_limit_kbps,
    })
}
fn cache_base(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager as _;
    app.path()
        .app_cache_dir()
        .map(|directory| directory.join("p2p"))
        .map_err(|_| "Torrent cache directory unavailable.".to_string())
}

struct PendingDirectory {
    path: PathBuf,
    keep: bool,
}
impl PendingDirectory {
    fn keep(mut self) {
        self.keep = true;
    }
}
impl Drop for PendingDirectory {
    fn drop(&mut self) {
        if !self.keep {
            let _ = std::fs::remove_dir_all(&self.path);
        }
    }
}

impl P2pManager {
    pub fn has_session(&self) -> bool {
        self.sessions
            .lock()
            .map(|map| !map.is_empty())
            .unwrap_or(false)
    }
    pub fn stop_pending(&self) {
        if let Ok(pending) = self.pending.lock()
            && let Some(token) = pending.as_ref()
        {
            token.cancel();
        }
    }
    pub fn statuses(&self) -> Vec<P2pStatus> {
        let Ok(map) = self.sessions.lock() else {
            return vec![];
        };
        map.values().map(|session| session.status()).collect()
    }
    pub async fn stop(&self, id: &str) {
        let session = self.sessions.lock().ok().and_then(|mut map| map.remove(id));
        if let Some(session) = session {
            session.stop().await;
        } else {
            self.stop_pending();
        }
    }
    pub async fn stop_all(&self) {
        self.stop_pending();
        let sessions: Vec<_> = self
            .sessions
            .lock()
            .map(|mut map| map.drain().map(|(_, value)| value).collect())
            .unwrap_or_default();
        for session in sessions {
            session.stop().await;
        }
    }
    pub async fn start(
        &self,
        options: StartOptions,
        base_dir: &Path,
    ) -> Result<(String, String, u64, String), String> {
        if self.has_session() {
            return Err(
                "Another peer-to-peer playback session is active. Stop it first.".to_string(),
            );
        }
        let magnet = validate_magnet(&options)?;
        let max_bytes = if options.max_bytes == 0 {
            DEFAULT_MAX_BYTES
        } else if options.max_bytes > HARD_MAX_BYTES {
            return Err(format!(
                "P2P_STORAGE|{}",
                serde_json::json!({
                    "code": "P2P_STORAGE",
                    "reason": "invalid-budget",
                    "selectedBytes": 0,
                    "requiredBytes": 0,
                    "budgetBytes": options.max_bytes,
                    "availableBytes": 0,
                    "maxBudgetBytes": HARD_MAX_BYTES,
                    "message": "Configured P2P storage budget exceeds the safe maximum.",
                })
            ));
        } else {
            options.max_bytes
        };
        let _ = std::fs::create_dir_all(base_dir);
        let timeout = if options.metadata_timeout.is_zero() {
            Duration::from_secs(25)
        } else {
            options.metadata_timeout.min(Duration::from_secs(60))
        };
        let id = random_hex(12)?;
        let directory = base_dir.join(&id);
        std::fs::create_dir_all(&directory)
            .map_err(|_| "Torrent cache directory could not be created.".to_string())?;
        let pending_directory = PendingDirectory {
            path: directory.clone(),
            keep: false,
        };
        let cancel = CancellationToken::new();
        {
            let mut pending = self
                .pending
                .lock()
                .map_err(|_| "Torrent manager unavailable.".to_string())?;
            if pending.is_some() {
                return Err(
                    "Another peer-to-peer playback session is starting. Stop it first.".to_string(),
                );
            }
            *pending = Some(cancel.clone());
        }
        let _pending_guard = PendingGuard { manager: self };
        let session_options = SessionOptions {
            dht: (!options.disable_dht).then(Default::default),
            disable_trackers: options.disable_trackers,
            fastresume: false,
            persistence: None,
            peer_limit: Some(MAX_PEERS),
            cancellation_token: Some(cancel.clone()),
            disable_local_service_discovery: true,
            ..Default::default()
        };
        let session = Session::new_with_opts(directory.clone(), session_options)
            .await
            .map_err(|_| "Torrent session could not start.".to_string())?;
        let peers = (!options.initial_peers.is_empty()).then(|| options.initial_peers.clone());
        let peer_opts = PeerConnectionOptions {
            connect_timeout: Some(Duration::from_secs(12)),
            read_write_timeout: Some(Duration::from_secs(35)),
            keep_alive_interval: Some(Duration::from_secs(30)),
            max_request_window: Some(128),
        };
        let mut tracker_candidates = options.trackers.clone();
        if let Some(magnet_value) = &options.magnet {
            tracker_candidates.extend(magnet_trackers(magnet_value));
        }
        let mut trackers: Vec<String> = Vec::new();
        for value in tracker_candidates {
            if value.len() <= 512
                && (value.starts_with("http://")
                    || value.starts_with("https://")
                    || value.starts_with("udp://"))
                && !value.chars().any(char::is_control)
                && !trackers.contains(&value)
            {
                trackers.push(value);
                if trackers.len() >= 16 {
                    break;
                }
            }
        }
        let list_options = AddTorrentOptions {
            list_only: true,
            paused: false,
            disable_trackers: options.disable_trackers,
            initial_peers: peers.clone(),
            trackers: (!trackers.is_empty()).then_some(trackers.clone()),
            peer_opts: Some(peer_opts),
            peer_limit: Some(MAX_PEERS),
            ..Default::default()
        };
        let listed = tokio::select! {
            biased;
            _ = cancel.cancelled() => return Err("Torrent session was cancelled.".to_string()),
            result = tokio::time::timeout(
                timeout,
                session.add_torrent(AddTorrent::from_url(magnet), Some(list_options)),
            ) => result
                .map_err(|_| "Torrent metadata resolution timed out.".to_string())?
                .map_err(|_| "Torrent metadata could not be resolved.".to_string())?,
        };
        if cancel.is_cancelled() {
            return Err("Torrent session was cancelled.".to_string());
        }
        let AddTorrentResponse::ListOnly(listed) = listed else {
            return Err("Torrent metadata response was invalid.".to_string());
        };
        let files: Vec<(usize, PathBuf, u64)> = listed
            .info
            .iter_file_details()
            .enumerate()
            .map(|(index, details)| (index, details.filename.to_pathbuf(), details.len))
            .collect();
        let hint = bounded_text(options.file_hint.or(options.name), 120);
        let (file_id, selected_path, file_len, media_ext) =
            choose_file(&files, &hint, options.file_index, u64::MAX)?;
        let required = file_len
            .checked_add(STORAGE_OVERHEAD_BYTES)
            .ok_or_else(|| "Selected media storage calculation overflowed.".to_string())?;
        let (available_disk, _) = disk_space(base_dir)?;
        if file_len > max_bytes {
            return Err(storage_budget_error_with_available(
                file_len,
                max_bytes,
                available_disk,
            ));
        }
        let required_free = required
            .checked_add(STORAGE_RESERVE_BYTES)
            .ok_or_else(|| "Required free disk calculation overflowed.".to_string())?;
        if available_disk < required_free {
            return Err(storage_disk_error(
                file_len,
                required,
                max_bytes,
                available_disk,
            ));
        }
        let file_name = selected_path
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or("video")
            .chars()
            .filter(|c| !c.is_control())
            .take(120)
            .collect::<String>();
        let add_options = AddTorrentOptions {
            only_files: Some(vec![file_id]),
            overwrite: false,
            paused: false,
            output_folder: Some(directory.to_string_lossy().to_string()),
            disable_trackers: options.disable_trackers,
            initial_peers: peers,
            trackers: (!trackers.is_empty()).then_some(trackers),
            peer_opts: Some(peer_opts),
            peer_limit: Some(MAX_PEERS),
            ..Default::default()
        };
        let response = tokio::select! {
            biased;
            _ = cancel.cancelled() => return Err("Torrent session was cancelled.".to_string()),
            result = session.add_torrent(
                AddTorrent::from_bytes(listed.torrent_bytes),
                Some(add_options),
            ) => result.map_err(|_| "Torrent media session could not start.".to_string())?,
        };
        let handle = response
            .into_handle()
            .ok_or_else(|| "Torrent media session was not created.".to_string())?;
        // Establish the streaming reader and build a bounded, adaptive playback
        // reserve before launching libmpv. Piece selection is driven by the file
        // stream (sequential prefix), and the reserve scales with measured
        // transfer throughput while staying disk-backed and memory-bounded.
        const MIN_PREFETCH_BYTES: u64 = 8 * 1024 * 1024;
        const MAX_PREFETCH_BYTES: u64 = 48 * 1024 * 1024;
        const STARTUP_CUSHION_SECS: f64 = 4.0;
        let minimum_buffer = file_len.min(MIN_PREFETCH_BYTES);
        let maximum_buffer = file_len.min(MAX_PREFETCH_BYTES).max(minimum_buffer);
        let mut prefetch_target = minimum_buffer;
        let mut probe = tokio::select! {
            biased;
            _ = cancel.cancelled() => {
                let _ = session.delete(handle.info_hash().into(), false).await;
                return Err("Torrent session was cancelled.".to_string());
            }
            result = tokio::time::timeout(Duration::from_secs(30), handle.clone().stream(file_id)) => {
                match result {
                    Ok(Ok(stream)) => stream,
                    _ => {
                        let _ = session.delete(handle.info_hash().into(), false).await;
                        return Err("Torrent media stream could not be initialized.".to_string());
                    }
                }
            }
        };
        let mut received = 0u64;
        let mut probe_buffer = vec![0u8; READ_CHUNK];
        let started = std::time::Instant::now();
        const PROBE_STARTUP: Duration = Duration::from_secs(120);
        const PROBE_NO_PROGRESS: Duration = Duration::from_secs(45);
        while received < prefetch_target {
            if started.elapsed() > PROBE_STARTUP {
                let _ = session.delete(handle.info_hash().into(), false).await;
                return Err("Torrent peers did not deliver playable media within the startup allowance. Choose another source.".to_string());
            }
            let want = (prefetch_target - received).min(probe_buffer.len() as u64) as usize;
            let read = tokio::select! {
                biased;
                _ = cancel.cancelled() => {
                    let _ = session.delete(handle.info_hash().into(), false).await;
                    return Err("Torrent session was cancelled.".to_string());
                }
                result = tokio::time::timeout(PROBE_NO_PROGRESS, probe.read(&mut probe_buffer[..want])) => {
                    match result {
                        Ok(Ok(0)) => break,
                        Ok(Ok(count)) => count,
                        Ok(Err(_)) => {
                            let _ = session.delete(handle.info_hash().into(), false).await;
                            return Err("The torrent relay could not read media data from storage.".to_string());
                        }
                        Err(_) => {
                            let (connecting, live) = handle.stats().live.as_ref().map(|value| {
                                (value.snapshot.peer_stats.connecting + value.snapshot.peer_stats.queued, value.snapshot.peer_stats.live)
                            }).unwrap_or((0, 0));
                            let _ = session.delete(handle.info_hash().into(), false).await;
                            return Err(format!(
                                "Peers are not supplying the requested media pieces yet ({connecting} connecting, {live} connected, {received} bytes received). Check peer availability or choose another source."
                            ));
                        }
                    }
                }
            };
            received = received.saturating_add(read as u64);
            if received >= prefetch_target {
                let elapsed = started.elapsed().as_secs_f64().max(0.1);
                let throughput = received as f64 / elapsed;
                let adaptive = (throughput * STARTUP_CUSHION_SECS).ceil() as u64;
                let next_target = adaptive.max(minimum_buffer).min(maximum_buffer);
                if next_target > prefetch_target && elapsed < PROBE_STARTUP.as_secs_f64() {
                    prefetch_target = next_target;
                } else {
                    break;
                }
            }
        }
        drop(probe);
        if received == 0 {
            let _ = session.delete(handle.info_hash().into(), false).await;
            return Err(
                "The torrent contains no readable media data for the selected file.".to_string(),
            );
        }
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
            .await
            .map_err(|_| "Local media capability server could not start.".to_string())?;
        let address = listener
            .local_addr()
            .map_err(|_| "Local media capability server could not start.".to_string())?;
        let token = random_hex(16)?;
        let local_url = format!("http://{address}/{token}/video.{media_ext}");
        let server_cancel = cancel.clone();
        let server_handle = handle.clone();
        let server_token = token.clone();
        let server_ext = media_ext.clone();
        tokio::spawn(async move {
            serve_media(
                listener,
                server_token,
                server_handle,
                file_id,
                file_len,
                server_ext,
                server_cancel,
            )
            .await;
        });
        let entry = Arc::new(P2pSession {
            id: id.clone(),
            session,
            handle,
            file_name: file_name.clone(),
            file_len,
            local_url,
            cancel,
            directory,
            created_at: std::time::Instant::now(),
            first_data_at: Mutex::new(None),
        });
        self.sessions
            .lock()
            .map_err(|_| "Torrent manager unavailable.".to_string())?
            .insert(id.clone(), entry);
        pending_directory.keep();
        Ok((id, file_name, file_len, media_ext))
    }
}
impl P2pSession {
    fn status(&self) -> P2pStatus {
        let stats = self.handle.stats();
        let state = match stats.state {
            TorrentStatsState::Initializing { .. } => {
                if stats.progress_bytes > 0 {
                    "buffering"
                } else {
                    "connecting"
                }
            }
            TorrentStatsState::Live => {
                if stats.finished {
                    "ready"
                } else if stats.progress_bytes > 0 {
                    "playing"
                } else {
                    "connecting"
                }
            }
            TorrentStatsState::Paused => "buffering",
            TorrentStatsState::Error => "failed",
        };
        let progress = if stats.total_bytes > 0 {
            (stats.progress_bytes as f64 / stats.total_bytes as f64).clamp(0.0, 1.0)
        } else {
            0.0
        };
        let (download_speed, upload_speed, peers_discovered, peers_connecting, peers_connected) =
            stats
                .live
                .as_ref()
                .map(|live| {
                    let peer_stats = &live.snapshot.peer_stats;
                    (
                        live.download_speed.mbps,
                        live.upload_speed.mbps,
                        peer_stats.seen.max(
                            peer_stats.queued
                                + peer_stats.connecting
                                + peer_stats.live
                                + peer_stats.dead,
                        ),
                        peer_stats.queued + peer_stats.connecting,
                        peer_stats.live,
                    )
                })
                .unwrap_or((0.0, 0.0, 0, 0, 0));
        let peers_transferring = if download_speed > 0.001 {
            peers_connected
        } else {
            0
        };
        if stats.progress_bytes > 0
            && let Ok(mut slot) = self.first_data_at.lock()
            && slot.is_none()
        {
            *slot = Some(std::time::Instant::now());
        }
        let time_connecting_ms = self
            .first_data_at
            .lock()
            .ok()
            .and_then(|slot| *slot)
            .unwrap_or_else(std::time::Instant::now)
            .duration_since(self.created_at)
            .as_millis()
            .min(u64::MAX as u128) as u64;
        P2pStatus {
            session_id: self.id.clone(),
            state: state.to_string(),
            progress,
            downloaded_bytes: stats.progress_bytes,
            uploaded_bytes: stats.uploaded_bytes,
            total_bytes: stats.total_bytes,
            download_speed,
            upload_speed,
            peers: peers_connecting + peers_connected,
            peers_discovered,
            peers_connecting,
            peers_connected,
            peers_transferring,
            time_connecting_ms,
            cache_usage_bytes: directory_size(&self.directory, 0),
            file_name: self.file_name.clone(),
            file_size: self.file_len,
            error: stats.error,
        }
    }
    async fn stop(&self) {
        self.cancel.cancel();
        let _ = self.session.pause(&self.handle).await;
        let _ = self
            .session
            .delete(self.handle.info_hash().into(), false)
            .await;
        tokio::time::sleep(Duration::from_millis(80)).await;
        let directory = self.directory.clone();
        let _ = tokio::task::spawn_blocking(move || {
            let _ = std::fs::remove_dir_all(directory);
        })
        .await;
    }
}
async fn read_request(stream: &mut TcpStream) -> Result<String, ()> {
    let mut buffer = vec![0u8; MAX_REQUEST];
    let mut used = 0usize;
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    while !buffer[..used].ends_with(b"\r\n\r\n") {
        if used == buffer.len() {
            return Err(());
        }
        let read = tokio::time::timeout_at(deadline, stream.read(&mut buffer[used..]))
            .await
            .map_err(|_| ())?
            .map_err(|_| ())?;
        if read == 0 {
            return Err(());
        }
        used += read;
    }
    String::from_utf8(buffer[..used].to_vec()).map_err(|_| ())
}
fn parse_range(value: &str, len: u64) -> Option<(u64, u64)> {
    let spec = value.trim().strip_prefix("bytes=")?;
    if spec.contains(',') || len == 0 {
        return None;
    }
    let (start, end) = spec.split_once('-')?;
    if start.is_empty() {
        let suffix: u64 = end.trim().parse().ok()?;
        if suffix == 0 {
            return None;
        }
        return Some((len.saturating_sub(suffix), len - 1));
    }
    let begin: u64 = start.trim().parse().ok()?;
    if begin >= len {
        return None;
    }
    let finish = if end.trim().is_empty() {
        len - 1
    } else {
        end.trim().parse::<u64>().ok()?.min(len - 1)
    };
    (finish >= begin).then_some((begin, finish))
}
async fn serve_media(
    listener: TcpListener,
    token: String,
    handle: Arc<ManagedTorrent>,
    file_id: usize,
    file_len: u64,
    media_ext: String,
    cancel: CancellationToken,
) {
    let permits = Arc::new(Semaphore::new(MAX_CONNECTIONS));
    loop {
        tokio::select! {
            _ = cancel.cancelled() => break,
            accepted = listener.accept() => {
                let Ok((mut stream, _)) = accepted else { break; };
                let Ok(permit) = permits.clone().try_acquire_owned() else { continue; };
                let token = token.clone();
                let handle = handle.clone();
                let cancel = cancel.clone();
                let ext = media_ext.clone();
                tokio::spawn(async move {
                    let _permit = permit;
                    let Ok(request) = read_request(&mut stream).await else { return; };
                    let mut lines = request.lines();
                    let Some(first) = lines.next() else { return; };
                    let mut parts = first.split_whitespace();
                    let method = parts.next().unwrap_or("");
                    let path = parts.next().unwrap_or("");
                    let expected = format!("/{token}/video.{ext}");
                    if !(method == "GET" || method == "HEAD") || path != expected || parts.next() != Some("HTTP/1.1") {
                        let _ = stream.write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
                        return;
                    }
                    let mut range = None;
                    for line in lines {
                        if line.is_empty() { break; }
                        if let Some((key, value)) = line.split_once(':')
                            && key.trim().eq_ignore_ascii_case("range")
                        {
                            range = Some(value.trim().to_owned());
                        }
                    }
                    let (start, end, status) = match range {
                        None => (0, file_len - 1, "200 OK".to_string()),
                        Some(value) => match parse_range(&value, file_len) {
                            Some((start, end)) => (start, end, format!("206 Partial Content\r\nContent-Range: bytes {start}-{end}/{file_len}")),
                            None => { let _ = stream.write_all(format!("HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{file_len}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").as_bytes()).await; return; }
                        },
                    };
                    let content_type = match ext.as_str() {
                        "mkv" => "video/x-matroska", "webm" => "video/webm", "mov" => "video/quicktime", "avi" => "video/x-msvideo", "ts" => "video/mp2t", _ => "video/mp4"
                    };
                    if stream.write_all(format!("HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nAccept-Ranges: bytes\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", end - start + 1).as_bytes()).await.is_err() { return; }
                    if method == "HEAD" { return; }
                    let Ok(mut file_stream) = handle.clone().stream(file_id).await else { return; };
                    if file_stream.seek(std::io::SeekFrom::Start(start)).await.is_err() { return; }
                    let mut remaining = end - start + 1;
                    let mut buffer = vec![0u8; READ_CHUNK];
                    while remaining > 0 {
                        let want = remaining.min(READ_CHUNK as u64) as usize;
                        let read = tokio::select! {
                            _ = cancel.cancelled() => return,
                            result = tokio::time::timeout(Duration::from_secs(45), file_stream.read(&mut buffer[..want])) => match result { Ok(Ok(count)) => count, _ => return },
                        };
                        if read == 0 { break; }
                        if stream.write_all(&buffer[..read]).await.is_err() { return; }
                        remaining -= read as u64;
                    }
                });
            }
        }
    }
}

#[derive(Deserialize)]
pub struct P2pPlayRequest {
    pub magnet: Option<String>,
    pub info_hash: Option<String>,
    pub name: Option<String>,
    pub file_hint: Option<String>,
    pub file_index: Option<usize>,
    pub trackers: Option<Vec<String>>,
    pub max_bytes: Option<u64>,
    pub opt_in: bool,
    pub start: Option<u32>,
    pub external: Option<bool>,
    pub hwdec: Option<String>,
}
#[tauri::command]
pub async fn p2p_play(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    manager: tauri::State<'_, P2pManager>,
    request: P2pPlayRequest,
) -> Result<P2pPlayResponse, String> {
    if !request.opt_in {
        return Err("Peer-to-peer networking requires explicit opt-in.".to_string());
    }
    let base = cache_base(&app)?;
    let config = load_storage_config(&app);
    if !config.consent_granted || !config.p2p_enabled {
        return Err("P2P_CONSENT|P2P playback has not been enabled on this device. Review the P2P disclosure in Settings or Watch Now to enable it.".to_string());
    }
    if config.auto_cleanup {
        let active = active_directories(&manager);
        let _ = cleanup_cache(&base, &active, Some(AUTO_CLEANUP_AGE));
    }
    let requested_budget = request
        .max_bytes
        .filter(|value| *value > 0)
        .unwrap_or(config.budget_bytes);
    let options = StartOptions {
        magnet: request.magnet,
        info_hash: request.info_hash,
        name: request.name,
        file_hint: request.file_hint,
        file_index: request.file_index,
        trackers: request.trackers.unwrap_or_default(),
        max_bytes: requested_budget,
        initial_peers: Vec::new(),
        disable_trackers: false,
        disable_dht: false,
        metadata_timeout: Duration::ZERO,
    };
    let (session_id, file_name, file_size, media_ext) = manager.start(options, &base).await?;
    let local_url = manager
        .sessions
        .lock()
        .ok()
        .and_then(|map| {
            map.get(&session_id)
                .map(|session| session.local_url.clone())
        })
        .unwrap_or_default();
    let played = if request.external.unwrap_or(false) {
        movirune_mpv::play_local_url(
            &local_url,
            &media_ext,
            request.start.unwrap_or(0),
            movirune_mpv::Output::External,
        )
        .map(|ok| if ok { 0 } else { 1 })
        .map_err(|_| "The external player could not be opened.".to_string())
    } else {
        crate::player::play_local_url(
            window,
            &local_url,
            &media_ext,
            request.start.unwrap_or(0),
            request.hwdec.as_deref(),
        )
    };
    let player_session = match played {
        Ok(player_session) if !local_url.is_empty() => player_session,
        Ok(_) | Err(_) => {
            manager.stop(&session_id).await;
            return Err(
                "The torrent started, but native playback could not be opened.".to_string(),
            );
        }
    };
    Ok(P2pPlayResponse {
        session_id,
        file_name,
        file_size,
        media_ext,
        player_session,
    })
}
#[tauri::command]
pub fn p2p_status(manager: tauri::State<'_, P2pManager>) -> Vec<P2pStatus> {
    manager.statuses()
}
#[tauri::command]
pub async fn p2p_stop(
    manager: tauri::State<'_, P2pManager>,
    session_id: String,
) -> Result<(), String> {
    manager.stop(&session_id).await;
    Ok(())
}
#[tauri::command]
pub async fn p2p_stop_all(manager: tauri::State<'_, P2pManager>) -> Result<(), String> {
    manager.stop_all().await;
    Ok(())
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn p2p_streaming_set(
    app: tauri::AppHandle,
    manager: tauri::State<'_, P2pManager>,
    consent_granted: Option<bool>,
    p2p_enabled: Option<bool>,
    recovery_enabled: Option<bool>,
    fallback_enabled: Option<bool>,
    bandwidth_limit_kbps: Option<u64>,
) -> Result<P2pStorageInfo, String> {
    let mut config = load_storage_config(&app);
    if let Some(value) = consent_granted {
        config.consent_granted = value;
        if !value {
            config.p2p_enabled = false;
        }
    }
    if let Some(value) = p2p_enabled {
        if value && !config.consent_granted {
            return Err(
                "P2P usage requires accepting the peer-to-peer disclosure first.".to_string(),
            );
        }
        config.p2p_enabled = value;
    }
    if let Some(value) = recovery_enabled {
        config.recovery_enabled = value;
    }
    if let Some(value) = fallback_enabled {
        config.fallback_enabled = value;
    }
    if let Some(value) = bandwidth_limit_kbps {
        if value > 10_000_000 {
            return Err(
                "Bandwidth limit must be between 0 (unlimited) and 10,000,000 KiB/s.".to_string(),
            );
        }
        config.bandwidth_limit_kbps = value;
    }
    save_storage_config(&app, &config)?;
    let base = cache_base(&app)?;
    storage_info(&app, &manager, &base, &config)
}

#[tauri::command]
pub fn p2p_storage_get(
    app: tauri::AppHandle,
    manager: tauri::State<'_, P2pManager>,
) -> Result<P2pStorageInfo, String> {
    let base = cache_base(&app)?;
    let config = load_storage_config(&app);
    if config.auto_cleanup {
        let active = active_directories(&manager);
        let _ = cleanup_cache(&base, &active, Some(AUTO_CLEANUP_AGE));
    }
    storage_info(&app, &manager, &base, &config)
}

#[tauri::command]
pub fn p2p_storage_set(
    app: tauri::AppHandle,
    manager: tauri::State<'_, P2pManager>,
    budget_bytes: Option<u64>,
    auto_cleanup: Option<bool>,
) -> Result<P2pStorageInfo, String> {
    let mut config = load_storage_config(&app);
    if let Some(budget) = budget_bytes {
        if !(MIN_BUDGET_BYTES..=HARD_MAX_BYTES).contains(&budget) {
            return Err(format!(
                "P2P storage budget must be between {} and {} bytes.",
                MIN_BUDGET_BYTES, HARD_MAX_BYTES
            ));
        }
        config.budget_bytes = budget;
    }
    if let Some(auto) = auto_cleanup {
        config.auto_cleanup = auto;
    }
    save_storage_config(&app, &config)?;
    let base = cache_base(&app)?;
    if config.auto_cleanup {
        let active = active_directories(&manager);
        let _ = cleanup_cache(&base, &active, Some(AUTO_CLEANUP_AGE));
    }
    storage_info(&app, &manager, &base, &config)
}

#[tauri::command]
pub fn p2p_storage_clear(
    app: tauri::AppHandle,
    manager: tauri::State<'_, P2pManager>,
) -> Result<P2pStorageInfo, String> {
    let base = cache_base(&app)?;
    let active = active_directories(&manager);
    cleanup_cache(&base, &active, None)?;
    let config = load_storage_config(&app);
    storage_info(&app, &manager, &base, &config)
}

#[cfg(test)]
mod tests {
    use super::*;
    use librqbit::spawn_utils::BlockingSpawner;
    use librqbit::{
        AddTorrent, AddTorrentOptions, CreateTorrentOptions, ListenerOptions, Session,
        SessionOptions, create_torrent,
    };

    #[test]
    fn file_selection_is_bounded_and_rejects_traversal() {
        let files = vec![
            (0, PathBuf::from("README.txt"), 10),
            (1, PathBuf::from("share/video.mp4"), 1024),
            (2, PathBuf::from("share/sample.mp4"), 99),
        ];
        let (index, path, len, ext) = choose_file(&files, "", None, 2048).unwrap();
        assert_eq!(index, 1);
        assert_eq!(path, PathBuf::from("share/video.mp4"));
        assert_eq!(len, 1024);
        assert_eq!(ext, "mp4");
        assert!(choose_file(&[(0, PathBuf::from("../escape.mp4"), 10)], "", None, 1000).is_err());
        assert!(choose_file(&[(0, PathBuf::from("notes.txt"), 10)], "", None, 1000).is_err());
        assert!(choose_file(&[(0, PathBuf::from("video.mp4"), 5000)], "", None, 1000).is_err());
        assert_eq!(
            choose_file(&files, "", Some(2), 2048).unwrap().1,
            PathBuf::from("share/sample.mp4")
        );
        assert!(choose_file(&files, "", Some(9), 2048).is_err());
        assert!(choose_file(&[(0, PathBuf::from("notes.txt"), 10)], "", Some(0), 1000).is_err());
        let many = (0..600)
            .map(|index| (index, PathBuf::from(format!("video-{index}.mp4")), 10))
            .collect::<Vec<_>>();
        assert!(choose_file(&many, "", None, 100000).is_err());
        let season = vec![
            (0, PathBuf::from("Show/S01E01.mkv"), 8 << 30),
            (1, PathBuf::from("Show/S01E02.mkv"), 200 << 20),
        ];
        let selected = choose_file(&season, "S01E02.mkv", None, 256 << 20).unwrap();
        assert_eq!(selected.0, 1);
        assert_eq!(selected.2, 200 << 20);
        assert!(
            choose_file(
                &[(0, PathBuf::from("Show/S01E01.mkv"), 300 << 20)],
                "",
                Some(0),
                256 << 20
            )
            .unwrap_err()
            .contains("P2P_STORAGE|")
        );
        assert!(choose_file(&[(0, PathBuf::from("empty.mp4"), 0)], "", None, 1024).is_err());
    }

    #[test]
    #[ignore = "requires ffmpeg-generated MP4 and system mpv"]
    fn native_p2p_fixture() {
        let video_path =
            PathBuf::from(std::env::var_os("MOVIRUNE_TEST_MP4").expect("MOVIRUNE_TEST_MP4"));
        let root =
            std::env::temp_dir().join(format!("movirune-p2p-test-{}", random_hex(8).unwrap()));
        let share = root.join("share");
        let leech = root.join("leech");
        std::fs::create_dir_all(&share).unwrap();
        std::fs::create_dir_all(&leech).unwrap();
        let media = std::fs::read(&video_path).unwrap();
        std::fs::write(share.join("video.mp4"), &media).unwrap();
        std::fs::write(share.join("notes.txt"), b"not a video").unwrap();
        tauri::async_runtime::block_on(async {
            let torrent = create_torrent(
                &share,
                CreateTorrentOptions {
                    name: Some("fixture"),
                    piece_length: Some(64 * 1024),
                    ..Default::default()
                },
                &BlockingSpawner::new(4),
            )
            .await
            .unwrap();
            let seed = Session::new_with_opts(
                share.clone(),
                SessionOptions {
                    dht: None,
                    disable_trackers: true,
                    fastresume: false,
                    persistence: None,
                    listen: Some(ListenerOptions {
                        listen_addr: (Ipv4Addr::LOCALHOST, 0).into(),
                        ..Default::default()
                    }),
                    disable_local_service_discovery: true,
                    ..Default::default()
                },
            )
            .await
            .unwrap();
            let seed_handle = seed
                .add_torrent(
                    AddTorrent::from_bytes(torrent.as_bytes().unwrap()),
                    Some(AddTorrentOptions {
                        output_folder: Some(share.to_string_lossy().to_string()),
                        overwrite: true,
                        paused: false,
                        disable_trackers: true,
                        ..Default::default()
                    }),
                )
                .await
                .unwrap()
                .into_handle()
                .unwrap();
            tokio::time::timeout(Duration::from_secs(10), seed_handle.wait_until_completed())
                .await
                .unwrap()
                .unwrap();
            let peer = seed.listen_addr().unwrap();
            let manager = P2pManager::default();
            let options = StartOptions {
                magnet: Some(torrent.as_magnet().to_string()),
                info_hash: None,
                name: None,
                file_hint: Some("video".into()),
                file_index: None,
                trackers: Vec::new(),
                max_bytes: 16 << 20,
                initial_peers: vec![peer],
                disable_trackers: true,
                disable_dht: true,
                metadata_timeout: Duration::from_secs(10),
            };
            let (id, name, size, ext) = manager.start(options, &leech).await.unwrap();
            assert_eq!(name, "video.mp4");
            assert_eq!(size, media.len() as u64);
            assert_eq!(ext, "mp4");
            let local_url = manager
                .sessions
                .lock()
                .unwrap()
                .get(&id)
                .unwrap()
                .local_url
                .clone();
            let client = reqwest::Client::builder()
                .no_proxy()
                .timeout(Duration::from_secs(20))
                .build()
                .unwrap();
            let response = client.get(&local_url).send().await.unwrap();
            assert_eq!(response.status(), 200);
            let full = response.bytes().await.unwrap();
            assert_eq!(
                &full[..],
                &media[..],
                "streamed torrent bytes match fixture"
            );
            let offset = (media.len() / 2) as u64;
            let range = client
                .get(&local_url)
                .header("Range", format!("bytes={offset}-"))
                .send()
                .await
                .unwrap();
            assert_eq!(range.status(), 206);
            assert_eq!(
                &range.bytes().await.unwrap()[..],
                &media[offset as usize..],
                "range seek matches fixture"
            );
            let status = manager
                .statuses()
                .into_iter()
                .find(|status| status.session_id == id)
                .expect("active P2P session status");
            assert!(!status.state.is_empty());
            assert_eq!(status.file_size, media.len() as u64);
            assert!(status.total_bytes >= media.len() as u64);
            assert!((0.0..=1.0).contains(&status.progress));
            let url_for_mpv = local_url.clone();
            let decoded = tokio::task::spawn_blocking(move || {
                std::process::Command::new("/usr/bin/mpv")
                    .args([
                        "--no-config",
                        "--vo=null",
                        "--ao=null",
                        "--frames=2",
                        "--really-quiet",
                        &url_for_mpv,
                    ])
                    .status()
            })
            .await
            .unwrap()
            .unwrap();
            assert!(decoded.success(), "native mpv decoded the P2P stream");
            let seek_url = local_url.clone();
            let sought = tokio::task::spawn_blocking(move || {
                std::process::Command::new("/usr/bin/mpv")
                    .args([
                        "--no-config",
                        "--vo=null",
                        "--ao=null",
                        "--start=0.2",
                        "--frames=2",
                        "--really-quiet",
                        &seek_url,
                    ])
                    .status()
            })
            .await
            .unwrap()
            .unwrap();
            assert!(
                sought.success(),
                "native mpv decoded after seeking in the P2P stream"
            );
            let directory = manager
                .sessions
                .lock()
                .unwrap()
                .get(&id)
                .unwrap()
                .directory
                .clone();
            manager.stop(&id).await;
            assert!(!manager.has_session());
            assert!(!directory.exists(), "session cache cleaned up after stop");
            let limit_base = root.join("limit");
            let limited = manager
                .start(
                    StartOptions {
                        magnet: Some(torrent.as_magnet().to_string()),
                        file_hint: Some("video".into()),
                        max_bytes: media.len() as u64 - 1,
                        initial_peers: vec![peer],
                        disable_trackers: true,
                        disable_dht: true,
                        metadata_timeout: Duration::from_secs(10),
                        ..Default::default()
                    },
                    &limit_base,
                )
                .await;
            assert!(
                limited.is_err(),
                "configured cache limit rejects oversized media"
            );
            assert!(
                !limit_base.exists() || std::fs::read_dir(&limit_base).unwrap().next().is_none(),
                "cache-limit rejection cleans the session directory"
            );
            let cancel_base = root.join("cancel");
            let pending_manager = Arc::new(P2pManager::default());
            let pending_for_task = pending_manager.clone();
            let pending_dir = cancel_base.clone();
            let pending = tokio::spawn(async move {
                pending_for_task
                    .start(
                        StartOptions {
                            magnet: Some(
                                "magnet:?xt=urn:btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
                                    .into(),
                            ),
                            initial_peers: vec!["192.0.2.1:6881".parse().unwrap()],
                            disable_trackers: true,
                            disable_dht: true,
                            metadata_timeout: Duration::from_secs(20),
                            ..Default::default()
                        },
                        &pending_dir,
                    )
                    .await
            });
            tokio::time::sleep(Duration::from_millis(250)).await;
            assert!(!pending.is_finished(), "metadata lookup remains pending");
            pending_manager.stop_all().await;
            let cancelled = tokio::time::timeout(Duration::from_secs(5), pending)
                .await
                .unwrap()
                .unwrap();
            assert!(cancelled.is_err(), "pending metadata lookup cancels");
            assert!(
                !cancel_base.exists() || std::fs::read_dir(&cancel_base).unwrap().next().is_none(),
                "cancelled pending session leaves no cache directory"
            );
            seed.delete(torrent.info_hash().into(), false)
                .await
                .unwrap();
        });
        let _ = std::fs::remove_dir_all(root);
    }
}
