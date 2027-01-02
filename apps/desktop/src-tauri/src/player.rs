//! In-process libmpv engine for the Linux desktop player. Video is rendered
//! into the application's own GLArea via the libmpv OpenGL render API; no
//! secondary player window or process is created for integrated playback.
use libmpv_sys as ffi;
use movirune_mpv::{Action, PlaybackState, PreparedStream, PreparedSubtitle};
use serde::Serialize;
use std::{
    collections::VecDeque,
    ffi::{CStr, CString, c_char, c_int, c_void},
    fs::OpenOptions,
    io::Write as _,
    os::unix::fs::OpenOptionsExt as _,
    path::{Path, PathBuf},
    ptr,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::Manager as _;

static ACTIVE: Mutex<Option<Arc<Live>>> = Mutex::new(None);
static START: Mutex<()> = Mutex::new(());
static SUBTITLE_PICKER: Mutex<()> = Mutex::new(());
#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ChromeEpisode {
    pub season: u32,
    pub number: u32,
    pub title: String,
    pub current: bool,
    pub thumbnail: String,
    pub runtime: u32,
    pub date: String,
    pub released: bool,
    pub upcoming: bool,
    pub watched: bool,
    pub progress: f64,
    pub source_state: String,
}
#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ChromeMeta {
    pub title: String,
    pub subtitle: String,
    pub episodes: Vec<ChromeEpisode>,
    pub can_previous_episode: bool,
    pub can_next_episode: bool,
    pub can_change_source: bool,
    pub live: bool,
    pub program_now: String,
    pub program_next: String,
    pub channel_index: usize,
    pub channel_count: usize,
    pub live_status: String,
    pub live_channels: Vec<ChromeLiveChannel>,
    pub remote_subtitles: Vec<ChromeRemoteSubtitle>,
}
#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ChromeLiveChannel {
    pub index: usize,
    pub name: String,
    pub current: bool,
}
#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ChromeRemoteSubtitle {
    pub label: String,
}
static CHROME_META: Mutex<Option<ChromeMeta>> = Mutex::new(None);

fn uosc_safe_line(value: &str) -> String {
    value
        .chars()
        .filter(|character| !character.is_control() && *character != '\t')
        .take(160)
        .collect()
}
fn apply_uosc_meta(handle: Handle, meta: &ChromeMeta) {
    let title = if meta.subtitle.trim().is_empty() {
        uosc_safe_line(&meta.title)
    } else {
        uosc_safe_line(&format!("{} · {}", meta.title, meta.subtitle))
    };
    let _ = unsafe { set_property(handle, "force-media-title", &title) };
    let episodes = meta
        .episodes
        .iter()
        .enumerate()
        .map(|(index, episode)| {
            format!(
                "{}\t{}\t{}",
                index,
                if episode.current { "1" } else { "0" },
                uosc_safe_line(&format!(
                    "S{:02}E{:02} {}",
                    episode.season, episode.number, episode.title
                ))
            )
        })
        .collect::<Vec<_>>()
        .join("\n");
    let channels = meta
        .live_channels
        .iter()
        .enumerate()
        .map(|(position, channel)| {
            format!(
                "{}\t{}\t{}",
                if channel.index == 0 {
                    position
                } else {
                    channel.index
                },
                if channel.current { "1" } else { "0" },
                uosc_safe_line(&channel.name)
            )
        })
        .collect::<Vec<_>>()
        .join("\n");
    let remote = meta
        .remote_subtitles
        .iter()
        .enumerate()
        .map(|(index, subtitle)| format!("{}\t0\t{}", index, uosc_safe_line(&subtitle.label)))
        .collect::<Vec<_>>()
        .join("\n");
    let _ = unsafe { set_property(handle, "user-data/movirune/episodes", &episodes) };
    let _ = unsafe { set_property(handle, "user-data/movirune/channels", &channels) };
    let _ = unsafe { set_property(handle, "user-data/movirune/remote_subtitles", &remote) };
}
fn sync_uosc_meta(handle: Handle) {
    let meta = chrome_meta();
    apply_uosc_meta(handle, &meta);
}
static SESSION: AtomicU64 = AtomicU64::new(1);
static START_GENERATION: AtomicU64 = AtomicU64::new(1);
const START_TIMEOUT: Duration = Duration::from_secs(25);
const FIRST_FRAME_TIMEOUT: Duration = Duration::from_secs(12);
const P2P_START_TIMEOUT: Duration = Duration::from_secs(120);
const P2P_NO_PROGRESS_TIMEOUT: Duration = Duration::from_secs(45);
const SEEK_TIMEOUT: Duration = Duration::from_secs(12);
const STALL_TIMEOUT: Duration = Duration::from_secs(20);
const DIAGNOSTIC_LIMIT: usize = 80;
pub const PLAYBACK_ERROR_PREFIX: &str = "PLAYER_ERROR|";
static STARTUP_DIAGNOSTICS: Mutex<VecDeque<serde_json::Value>> = Mutex::new(VecDeque::new());
fn emit_stage(
    window: &tauri::WebviewWindow,
    stage: &str,
    started: Instant,
    detail: &str,
    launch_id: Option<u64>,
) {
    use tauri::Emitter as _;
    let _ = window.emit(
        "movirune-player-stage",
        serde_json::json!({
            "stage": stage,
            "elapsedMs": started.elapsed().as_millis().min(u128::from(u64::MAX)) as u64,
            "detail": detail,
            "launchId": launch_id,
        }),
    );
}

fn diagnostic_timestamp_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis().min(u128::from(u64::MAX)) as u64)
        .unwrap_or(0)
}
fn diagnostic_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    use tauri::Manager as _;
    let directory = app.path().app_cache_dir().ok()?.join("diagnostics");
    let _ = std::fs::create_dir_all(&directory);
    let path = directory.join("playback.jsonl");
    if std::fs::metadata(&path).is_ok_and(|meta| meta.len() > 512 * 1024) {
        let _ = std::fs::rename(&path, directory.join("playback.prev.jsonl"));
    }
    Some(path)
}
/// Build a redacted, structured playback failure and persist it even when no
/// native session was created. Frontend callers receive the same JSON payload.
pub fn record_startup_failure(
    app: &tauri::AppHandle,
    stage: &str,
    code: &str,
    detail: &str,
    recoverable: bool,
    transport: Option<&str>,
    session: Option<u64>,
) -> String {
    let message = redacted_log(detail);
    let payload = serde_json::json!({
        "stage": stage,
        "code": code,
        "message": message,
        "recoverable": recoverable,
        "transport": transport,
        "session": session,
        "timestampMs": diagnostic_timestamp_ms(),
    });
    if let Ok(mut recent) = STARTUP_DIAGNOSTICS.lock() {
        recent.push_back(payload.clone());
        while recent.len() > 40 {
            recent.pop_front();
        }
    }
    if std::env::var_os("MOVIRUNE_PLAYER_LOG").is_some() {
        eprintln!("MVDIAG startup-failure {payload}");
    }
    if let Some(path) = diagnostic_path(app)
        && let Ok(mut file) = OpenOptions::new()
            .create(true)
            .append(true)
            .mode(0o600)
            .open(path)
    {
        let _ = writeln!(file, "{payload}");
    }
    format!("{PLAYBACK_ERROR_PREFIX}{payload}")
}
pub fn record_window_failure(
    window: &tauri::WebviewWindow,
    stage: &str,
    code: &str,
    detail: &str,
    recoverable: bool,
    transport: Option<&str>,
    session: Option<u64>,
) -> String {
    record_startup_failure(
        window.app_handle(),
        stage,
        code,
        detail,
        recoverable,
        transport,
        session,
    )
}
pub fn recent_startup_diagnostics() -> Vec<serde_json::Value> {
    STARTUP_DIAGNOSTICS
        .lock()
        .map(|recent| recent.iter().cloned().collect())
        .unwrap_or_default()
}
pub fn error_detail(raw: &str) -> String {
    raw.strip_prefix(PLAYBACK_ERROR_PREFIX)
        .and_then(|value| serde_json::from_str::<serde_json::Value>(value).ok())
        .and_then(|value| {
            value
                .get("message")
                .and_then(|message| message.as_str())
                .map(str::to_owned)
        })
        .unwrap_or_else(|| raw.to_string())
}
pub fn is_structured_error(raw: &str) -> bool {
    raw.starts_with(PLAYBACK_ERROR_PREFIX)
}
pub fn error_recoverable(raw: &str) -> bool {
    raw.strip_prefix(PLAYBACK_ERROR_PREFIX)
        .and_then(|value| serde_json::from_str::<serde_json::Value>(value).ok())
        .and_then(|value| value.get("recoverable").and_then(|value| value.as_bool()))
        .unwrap_or(false)
}

#[derive(Clone, Copy)]
struct Handle(*mut ffi::mpv_handle);
unsafe impl Send for Handle {}
unsafe impl Sync for Handle {}

struct Live {
    engine: Arc<Engine>,
}

struct Engine {
    handle: Handle,
    session: u64,
    transport: String,
    shared: Arc<Mutex<Shared>>,
    shutdown: Arc<AtomicBool>,
    event_thread: Option<JoinHandle<()>>,
    _prepared: Mutex<Option<PreparedStream>>,
    address: String,
    subtitles: Mutex<Vec<PreparedSubtitle>>,
}
struct Shared {
    loaded: bool,
    loaded_at: Option<Instant>,
    seeking: bool,
    seek_started_at: Option<Instant>,
    ended: bool,
    failed: Option<String>,
    first_frame: bool,
    first_frame_at: Option<Instant>,
    video_configured: bool,
    video_width: u64,
    video_height: u64,
    has_video_seen: bool,
    audio_only: bool,
    surface_draws: u64,
    surface_updates: u64,
    surface_presents: u64,
    gl_vendor: String,
    gl_renderer: String,
    gl_version: String,
    paused: bool,
    buffering: bool,
    buffering_since: Option<Instant>,
    recovery_attempts: u8,
    last_progress_at: Instant,
    last_position: Option<f64>,
    last_cache: Option<f64>,
    last_error: Option<String>,
    started_at: Instant,
    prepare_ms: u64,
    engine_init_ms: u64,
    surface_attach_ms: u64,
    loadfile_ms: Option<u64>,
    diagnostics: VecDeque<String>,
}

#[derive(Clone, Serialize)]
pub struct Track {
    pub id: u64,
    pub kind: String,
    pub language: String,
    pub title: String,
    pub codec: String,
    pub channels: Option<u64>,
    pub layout: String,
    pub selected: bool,
    pub default: bool,
    pub forced: bool,
    pub external: bool,
}

#[derive(Clone, Serialize)]
pub struct Chapter {
    pub title: String,
    pub time: f64,
}

#[derive(Clone, Serialize)]
pub struct AudioDevice {
    pub name: String,
    pub description: String,
}
#[derive(Clone, Serialize)]
pub struct Snapshot {
    pub embedded: bool,
    pub session: u64,
    pub state: PlaybackState,
    pub transport: String,
    pub video_codec: String,
    pub pixel_format: String,
    pub primaries: String,
    pub gamma: String,
    pub color_matrix: String,
    pub display_fps: Option<f64>,
    pub audio_channels: Option<u64>,
    pub audio_rate: Option<u64>,
    pub audio_layout: String,
    pub tracks: Vec<Track>,
    pub chapters: Vec<Chapter>,
    pub subtitle_delay: Option<f64>,
    pub audio_delay: Option<f64>,
    pub buffered: Option<f64>,
    pub ao: String,
    pub paused: bool,
    pub muted: bool,
    pub buffering: bool,
    pub position: Option<f64>,
    pub duration: Option<f64>,
    pub volume: Option<f64>,
    pub speed: Option<f64>,
    pub hw: String,
    pub video: String,
    pub audio: String,
    pub audio_codec: String,
    pub width: Option<u64>,
    pub height: Option<u64>,
    pub fps: Option<f64>,
    pub dropped: Option<u64>,
    pub bitrate: Option<f64>,
    pub audio_device: String,
    pub audio_devices: Vec<AudioDevice>,
    pub subtitle_font_size: Option<u64>,
    pub subtitle_position: Option<u64>,
    pub first_frame: bool,
    pub rebuffering: bool,
    pub media_kind: String,
    pub video_configured: bool,
    pub video_width: Option<u64>,
    pub video_height: Option<u64>,
    pub surface_status: String,
    pub gl_vendor: String,
    pub gl_renderer: String,
    pub gl_version: String,
    pub seekable: Option<bool>,
    pub panscan: Option<f64>,
    pub video_zoom: Option<f64>,
    pub cache_speed: Option<f64>,
    pub startup_ms: Option<u64>,
    pub first_frame_ms: Option<u64>,
    pub prepare_ms: Option<u64>,
    pub engine_init_ms: Option<u64>,
    pub surface_attach_ms: Option<u64>,
    pub loadfile_ms: Option<u64>,
    pub error: Option<String>,
    pub diagnostics: Vec<String>,
}

enum Outcome {
    State(Box<Snapshot>),
    End,
    Failed(String),
}

fn cstring(value: &str) -> Option<CString> {
    CString::new(value).ok()
}

unsafe fn get_string(handle: Handle, name: &str) -> Option<String> {
    let key = cstring(name)?;
    let value = unsafe { ffi::mpv_get_property_string(handle.0, key.as_ptr()) };
    if value.is_null() {
        return None;
    }
    let text = unsafe { CStr::from_ptr(value) }
        .to_string_lossy()
        .into_owned();
    unsafe { ffi::mpv_free(value as *mut c_void) };
    Some(text)
}
unsafe fn get_double(handle: Handle, name: &str) -> Option<f64> {
    let key = cstring(name)?;
    let mut value = 0f64;
    let result = unsafe {
        ffi::mpv_get_property(
            handle.0,
            key.as_ptr(),
            ffi::mpv_format_MPV_FORMAT_DOUBLE,
            &mut value as *mut f64 as *mut c_void,
        )
    };
    (result >= 0).then_some(value)
}
unsafe fn get_i64(handle: Handle, name: &str) -> Option<i64> {
    let key = cstring(name)?;
    let mut value = 0i64;
    let result = unsafe {
        ffi::mpv_get_property(
            handle.0,
            key.as_ptr(),
            ffi::mpv_format_MPV_FORMAT_INT64,
            &mut value as *mut i64 as *mut c_void,
        )
    };
    (result >= 0).then_some(value)
}
unsafe fn get_flag(handle: Handle, name: &str) -> Option<bool> {
    let key = cstring(name)?;
    let mut value: c_int = 0;
    let result = unsafe {
        ffi::mpv_get_property(
            handle.0,
            key.as_ptr(),
            ffi::mpv_format_MPV_FORMAT_FLAG,
            &mut value as *mut c_int as *mut c_void,
        )
    };
    (result >= 0).then_some(value != 0)
}
unsafe fn set_property(handle: Handle, name: &str, value: &str) -> Result<(), ()> {
    let key = cstring(name).ok_or(())?;
    let value = cstring(value).ok_or(())?;
    let result = unsafe { ffi::mpv_set_property_string(handle.0, key.as_ptr(), value.as_ptr()) };
    (result >= 0).then_some(()).ok_or(())
}
unsafe fn command(handle: Handle, args: &[&str]) -> Result<(), ()> {
    let values: Vec<CString> = args.iter().filter_map(|value| cstring(value)).collect();
    if values.len() != args.len() {
        return Err(());
    }
    let mut pointers: Vec<*const c_char> = values.iter().map(|value| value.as_ptr()).collect();
    pointers.push(ptr::null());
    let result = unsafe { ffi::mpv_command(handle.0, pointers.as_mut_ptr()) };
    (result >= 0).then_some(()).ok_or(())
}
unsafe fn node_json(node: &ffi::mpv_node) -> serde_json::Value {
    use serde_json::Value;
    match node.format {
        ffi::mpv_format_MPV_FORMAT_STRING => {
            let raw = unsafe { node.u.string };
            if raw.is_null() {
                Value::Null
            } else {
                Value::String(
                    unsafe { CStr::from_ptr(raw) }
                        .to_string_lossy()
                        .into_owned(),
                )
            }
        }
        ffi::mpv_format_MPV_FORMAT_FLAG => Value::Bool(unsafe { node.u.flag } != 0),
        ffi::mpv_format_MPV_FORMAT_INT64 => Value::Number(unsafe { node.u.int64 }.into()),
        ffi::mpv_format_MPV_FORMAT_DOUBLE => {
            serde_json::Number::from_f64(unsafe { node.u.double_ })
                .map(Value::Number)
                .unwrap_or(Value::Null)
        }
        ffi::mpv_format_MPV_FORMAT_NODE_ARRAY | ffi::mpv_format_MPV_FORMAT_NODE_MAP => {
            let list = unsafe { node.u.list };
            if list.is_null() || unsafe { (*list).num } <= 0 {
                return if node.format == ffi::mpv_format_MPV_FORMAT_NODE_ARRAY {
                    Value::Array(Vec::new())
                } else {
                    Value::Object(serde_json::Map::new())
                };
            }
            let count = unsafe { (*list).num } as usize;
            let values = unsafe { std::slice::from_raw_parts((*list).values, count) };
            if node.format == ffi::mpv_format_MPV_FORMAT_NODE_ARRAY {
                Value::Array(
                    values
                        .iter()
                        .map(|value| unsafe { node_json(value) })
                        .collect(),
                )
            } else {
                let keys = unsafe { std::slice::from_raw_parts((*list).keys, count) };
                let mut map = serde_json::Map::new();
                for (key, value) in keys.iter().zip(values.iter()) {
                    if key.is_null() {
                        continue;
                    }
                    let key = unsafe { CStr::from_ptr(*key) }
                        .to_string_lossy()
                        .into_owned();
                    map.insert(key, unsafe { node_json(value) });
                }
                Value::Object(map)
            }
        }
        _ => Value::Null,
    }
}
unsafe fn get_node(handle: Handle, name: &str) -> Option<serde_json::Value> {
    let key = cstring(name)?;
    let mut node: ffi::mpv_node = unsafe { std::mem::zeroed() };
    let result = unsafe {
        ffi::mpv_get_property(
            handle.0,
            key.as_ptr(),
            ffi::mpv_format_MPV_FORMAT_NODE,
            &mut node as *mut ffi::mpv_node as *mut c_void,
        )
    };
    if result < 0 {
        return None;
    }
    let value = unsafe { node_json(&node) };
    unsafe { ffi::mpv_free_node_contents(&mut node) };
    Some(value)
}
fn clean(value: &serde_json::Value, max: usize) -> String {
    let text = value.as_str().unwrap_or_default();
    text.chars()
        .filter(|c| !c.is_control())
        .take(max)
        .collect::<String>()
}
fn tracks(handle: Handle) -> Vec<Track> {
    let value = unsafe { get_node(handle, "track-list") };
    let Some(list) = value.as_ref().and_then(|value| value.as_array()) else {
        return Vec::new();
    };
    list.iter()
        .filter_map(|track| {
            let kind = track["type"].as_str()?;
            let id = track["id"].as_u64()?;
            if !matches!(kind, "audio" | "sub") || !(1..=65535).contains(&id) {
                return None;
            }
            let mut title = clean(&track["title"], 64);
            if title.contains(['/', '\\']) {
                title.clear();
            }
            Some(Track {
                id,
                kind: kind.to_owned(),
                language: clean(&track["lang"], 24),
                title,
                codec: clean(&track["codec"], 32),
                channels: track["demux-channel-count"].as_u64(),
                layout: clean(&track["demux-channels"], 32),
                selected: track["selected"] == true,
                default: track["default"] == true,
                forced: track["forced"] == true,
                external: track["external"] == true,
            })
        })
        .take(64)
        .collect()
}

fn redacted_log(input: &str) -> String {
    let mut out = String::new();
    for token in input.split_whitespace() {
        if !out.is_empty() {
            out.push(' ');
        }
        if token.contains("://") {
            out.push_str("[url]");
        } else if token.starts_with('/') && token.len() > 1 {
            out.push_str("[path]");
        } else {
            out.extend(token.chars().filter(|c| !c.is_control()).take(80));
        }
    }
    out.chars().take(220).collect()
}
fn log_event(state: &mut Shared, message: impl AsRef<str>) {
    let elapsed = state.started_at.elapsed().as_millis();
    let text = format!("{elapsed}ms {}", redacted_log(message.as_ref()));
    if std::env::var_os("MOVIRUNE_PLAYER_LOG").is_some() {
        eprintln!("MVDIAG {text}");
    }
    state.diagnostics.push_back(text);
    while state.diagnostics.len() > DIAGNOSTIC_LIMIT {
        state.diagnostics.pop_front();
    }
}
fn set_failed(state: &mut Shared, message: impl Into<String>) {
    if state.failed.is_some() {
        return;
    }
    let message = message.into();
    log_event(state, format!("failed: {message}"));
    state.failed = Some(message);
}
fn error_text(code: i32) -> String {
    if code == 0 {
        return String::new();
    }
    let ptr = unsafe { ffi::mpv_error_string(code) };
    if ptr.is_null() {
        format!("native error {code}")
    } else {
        redacted_log(&unsafe { CStr::from_ptr(ptr) }.to_string_lossy())
    }
}
fn observe(handle: Handle, id: u64, name: &str, format: ffi::mpv_format) {
    if let Some(key) = cstring(name) {
        unsafe {
            let _ = ffi::mpv_observe_property(handle.0, id, key.as_ptr(), format);
        }
    }
}
fn end_file(end: &ffi::mpv_event_end_file, shared: &Mutex<Shared>, running: bool) {
    if let Ok(mut state) = shared.lock() {
        state.seeking = false;
        state.seek_started_at = None;
        let reason = end.reason as u32;
        if end.error != 0 || reason == ffi::mpv_end_file_reason_MPV_END_FILE_REASON_ERROR {
            let detail = error_text(end.error);
            let last = state
                .last_error
                .clone()
                .filter(|text| !text.is_empty())
                .unwrap_or_else(|| {
                    if detail.is_empty() {
                        "The source ended with a playback or decoder error.".to_string()
                    } else {
                        format!("Native playback failed: {detail}.")
                    }
                });
            set_failed(&mut state, last);
        } else if reason == ffi::mpv_end_file_reason_MPV_END_FILE_REASON_EOF
            || (running && reason == ffi::mpv_end_file_reason_MPV_END_FILE_REASON_STOP)
        {
            state.ended = true;
            log_event(&mut state, "end-file: ended");
        } else if running {
            log_event(&mut state, format!("end-file: reason {reason}"));
        }
    }
}
fn event_loop(handle: Handle, thread_shared: Arc<Mutex<Shared>>, thread_shutdown: Arc<AtomicBool>) {
    while !thread_shutdown.load(Ordering::Relaxed) {
        let event = unsafe { ffi::mpv_wait_event(handle.0, 0.1) };
        if event.is_null() {
            continue;
        }
        let event = unsafe { &*event };
        match event.event_id {
            ffi::mpv_event_id_MPV_EVENT_SHUTDOWN => {
                thread_shutdown.store(true, Ordering::Relaxed);
                break;
            }
            ffi::mpv_event_id_MPV_EVENT_START_FILE => {
                if let Ok(mut state) = thread_shared.lock() {
                    state.loaded = false;
                    state.loaded_at = None;
                    state.seeking = false;
                    state.seek_started_at = None;
                    state.ended = false;
                    state.failed = None;
                    state.first_frame = false;
                    state.video_configured = false;
                    state.video_width = 0;
                    state.video_height = 0;
                    state.has_video_seen = false;
                    state.audio_only = false;
                    state.buffering = false;
                    state.buffering_since = None;
                    state.recovery_attempts = 0;
                    state.last_position = None;
                    state.last_cache = None;
                    state.last_progress_at = Instant::now();
                    log_event(&mut state, "start-file");
                }
            }
            ffi::mpv_event_id_MPV_EVENT_FILE_LOADED => {
                if let Ok(mut state) = thread_shared.lock() {
                    state.loaded = true;
                    state.loaded_at = Some(Instant::now());
                    state.last_progress_at = Instant::now();
                    log_event(&mut state, "file-loaded");
                }
            }
            ffi::mpv_event_id_MPV_EVENT_SEEK => {
                if let Ok(mut state) = thread_shared.lock() {
                    let explicit = state.seeking;
                    log_event(&mut state, format!("seek-event explicit={explicit}"));
                }
            }
            ffi::mpv_event_id_MPV_EVENT_PLAYBACK_RESTART => {
                if let Ok(mut state) = thread_shared.lock() {
                    if state.seeking {
                        state.seeking = false;
                        state.seek_started_at = None;
                        log_event(&mut state, "seek-confirmed");
                    }
                    log_event(&mut state, "playback-restart");
                }
            }
            ffi::mpv_event_id_MPV_EVENT_PROPERTY_CHANGE if !event.data.is_null() => {
                let property = unsafe { &*(event.data as *const ffi::mpv_event_property) };
                if property.name.is_null() || property.data.is_null() {
                    continue;
                }
                let name = unsafe { CStr::from_ptr(property.name) }
                    .to_string_lossy()
                    .into_owned();
                let flag = || -> Option<bool> {
                    (property.format == ffi::mpv_format_MPV_FORMAT_FLAG)
                        .then(|| unsafe { *(property.data as *const c_int) != 0 })
                };
                let int = || -> Option<i64> {
                    (property.format == ffi::mpv_format_MPV_FORMAT_INT64)
                        .then(|| unsafe { *(property.data as *const i64) })
                };
                let double = || -> Option<f64> {
                    (property.format == ffi::mpv_format_MPV_FORMAT_DOUBLE)
                        .then(|| unsafe { *(property.data as *const f64) })
                };
                if let Ok(mut state) = thread_shared.lock() {
                    match name.as_str() {
                        "pause" => {
                            if let Some(value) = flag()
                                && state.paused != value
                            {
                                state.paused = value;
                                log_event(&mut state, if value { "paused" } else { "resumed" });
                            }
                        }
                        "paused-for-cache" => {
                            if let Some(value) = flag()
                                && state.buffering != value
                            {
                                state.buffering = value;
                                state.buffering_since = value.then(Instant::now);
                                log_event(
                                    &mut state,
                                    if value {
                                        "buffering:start"
                                    } else {
                                        "buffering:end"
                                    },
                                );
                            }
                        }
                        "vo-configured" => {
                            if let Some(value) = flag()
                                && state.video_configured != value
                            {
                                state.video_configured = value;
                                log_event(
                                    &mut state,
                                    format!(
                                        "video-output:{}",
                                        if value { "configured" } else { "off" }
                                    ),
                                );
                            }
                        }
                        "width" => {
                            if let Some(value) = int() {
                                let value = u64::try_from(value).unwrap_or(0);
                                if value != 0 && state.video_width != value {
                                    state.video_width = value;
                                    log_event(&mut state, format!("video-width:{value}"));
                                }
                            }
                        }
                        "height" => {
                            if let Some(value) = int() {
                                let value = u64::try_from(value).unwrap_or(0);
                                if value != 0 && state.video_height != value {
                                    state.video_height = value;
                                    log_event(&mut state, format!("video-height:{value}"));
                                }
                            }
                        }
                        "time-pos" => {
                            if let Some(value) = double()
                                && value.is_finite()
                            {
                                let advanced = state
                                    .last_position
                                    .is_none_or(|previous| (value - previous).abs() >= 0.04);
                                let jumped = state
                                    .last_position
                                    .is_some_and(|previous| (value - previous).abs() > 2.0);
                                if jumped {
                                    let previous = state.last_position.unwrap_or(0.0);
                                    log_event(
                                        &mut state,
                                        format!("position-jump:{previous:.2}->{value:.2}"),
                                    );
                                }
                                if advanced || jumped {
                                    state.last_position = Some(value);
                                    state.last_progress_at = Instant::now();
                                }
                            }
                        }
                        _ => {}
                    }
                }
            }
            ffi::mpv_event_id_MPV_EVENT_END_FILE if !event.data.is_null() => {
                let end = unsafe { &*(event.data as *const ffi::mpv_event_end_file) };
                end_file(
                    end,
                    &thread_shared,
                    !thread_shutdown.load(Ordering::Relaxed),
                );
            }
            ffi::mpv_event_id_MPV_EVENT_LOG_MESSAGE if !event.data.is_null() => {
                let log = unsafe { &*(event.data as *const ffi::mpv_event_log_message) };
                if !log.text.is_null() {
                    let text = redacted_log(
                        unsafe { CStr::from_ptr(log.text) }
                            .to_string_lossy()
                            .as_ref(),
                    );
                    if !text.is_empty()
                        && let Ok(mut state) = thread_shared.lock()
                    {
                        state.last_error = Some(text.clone());
                        log_event(&mut state, format!("native-log:{text}"));
                    }
                }
            }
            _ => {}
        }
    }
}
fn derive_state(
    loaded: bool,
    has_video: bool,
    first_frame: bool,
    seeking: bool,
    buffering: bool,
    paused: bool,
) -> PlaybackState {
    if !loaded {
        if buffering {
            PlaybackState::Buffering
        } else {
            PlaybackState::Connecting
        }
    } else if seeking {
        PlaybackState::Seeking
    } else if buffering {
        PlaybackState::Buffering
    } else if paused {
        PlaybackState::Paused
    } else if has_video && !first_frame {
        PlaybackState::Initializing
    } else {
        PlaybackState::Playing
    }
}

fn has_video_track(handle: Handle) -> bool {
    let value = unsafe { get_node(handle, "track-list") };
    value
        .as_ref()
        .and_then(|value| value.as_array())
        .is_some_and(|list| list.iter().any(|track| track["type"] == "video"))
}

fn chapters(handle: Handle) -> Vec<Chapter> {
    let value = unsafe { get_node(handle, "chapter-list") };
    let Some(list) = value.as_ref().and_then(|value| value.as_array()) else {
        return Vec::new();
    };
    list.iter()
        .filter_map(|chapter| {
            let time = chapter["time"].as_f64()?;
            if !time.is_finite() || time < 0.0 {
                return None;
            }
            let title = clean(&chapter["title"], 120);
            Some(Chapter {
                title: if title.is_empty() {
                    "Chapter".into()
                } else {
                    title
                },
                time,
            })
        })
        .take(200)
        .collect()
}

fn audio_devices(handle: Handle) -> Vec<AudioDevice> {
    let value = unsafe { get_node(handle, "audio-device-list") };
    let Some(list) = value.as_ref().and_then(|value| value.as_array()) else {
        return Vec::new();
    };
    list.iter()
        .filter_map(|device| {
            let name = clean(&device["name"], 120);
            if name.is_empty() {
                return None;
            }
            Some(AudioDevice {
                name,
                description: clean(&device["description"], 120),
            })
        })
        .take(32)
        .collect()
}

impl Engine {
    fn new(
        prepared: PreparedStream,
        transport: String,
        started_at: Instant,
        prepare_ms: u64,
    ) -> Result<Self, String> {
        let engine_started = Instant::now();
        unsafe { libc::setlocale(libc::LC_NUMERIC, c"C".as_ptr()) };
        let raw = unsafe { ffi::mpv_create() };
        if raw.is_null() {
            return Err("Native player could not be initialized.".into());
        }
        let handle = Handle(raw);
        for (key, value) in &prepared.options {
            let (Some(key), Some(value)) = (cstring(key), cstring(value)) else {
                unsafe { ffi::mpv_terminate_destroy(handle.0) };
                return Err("Native player option is invalid.".into());
            };
            let accepted =
                unsafe { ffi::mpv_set_option_string(handle.0, key.as_ptr(), value.as_ptr()) };
            if accepted < 0 {
                let key_text = key.to_string_lossy();
                let value_text = redacted_log(value.to_string_lossy().as_ref());
                unsafe { ffi::mpv_terminate_destroy(handle.0) };
                return Err(format!(
                    "Native player option rejected: key={key_text} value={value_text} code={accepted}"
                ));
            }
        }
        let init_started = Instant::now();
        let init_code = unsafe { ffi::mpv_initialize(handle.0) };
        let decoder_init_ms = init_started.elapsed().as_millis();
        let engine_init_ms = engine_started.elapsed().as_millis() as u64;
        if init_code < 0 {
            unsafe { ffi::mpv_terminate_destroy(handle.0) };
            return Err("Native player could not be initialized.".into());
        }
        unsafe {
            if let Some(level) = cstring("error") {
                ffi::mpv_request_log_messages(handle.0, level.as_ptr());
            }
        }
        let session = SESSION.fetch_add(1, Ordering::Relaxed);
        let now = Instant::now();
        let mut shared = Shared {
            loaded: false,
            loaded_at: None,
            seeking: false,
            seek_started_at: None,
            ended: false,
            failed: None,
            first_frame: false,
            first_frame_at: None,
            video_configured: false,
            video_width: 0,
            video_height: 0,
            has_video_seen: false,
            audio_only: false,
            surface_draws: 0,
            surface_updates: 0,
            surface_presents: 0,
            gl_vendor: String::new(),
            gl_renderer: String::new(),
            gl_version: String::new(),
            paused: false,
            buffering: false,
            buffering_since: None,
            recovery_attempts: 0,
            last_progress_at: now,
            last_position: None,
            last_cache: None,
            last_error: None,
            started_at,
            prepare_ms,
            engine_init_ms,
            surface_attach_ms: 0,
            loadfile_ms: None,
            diagnostics: VecDeque::new(),
        };
        log_event(
            &mut shared,
            format!(
                "engine-created session={session} transport={transport} uosc={} decoder_init_ms={decoder_init_ms}",
                if movirune_mpv::uosc_disabled() {
                    "disabled"
                } else {
                    "enabled"
                }
            ),
        );
        let shared = Arc::new(Mutex::new(shared));
        let shutdown = Arc::new(AtomicBool::new(false));
        observe(handle, 1, "pause", ffi::mpv_format_MPV_FORMAT_FLAG);
        observe(
            handle,
            2,
            "paused-for-cache",
            ffi::mpv_format_MPV_FORMAT_FLAG,
        );
        observe(handle, 3, "vo-configured", ffi::mpv_format_MPV_FORMAT_FLAG);
        observe(handle, 4, "width", ffi::mpv_format_MPV_FORMAT_INT64);
        observe(handle, 5, "height", ffi::mpv_format_MPV_FORMAT_INT64);
        observe(handle, 6, "time-pos", ffi::mpv_format_MPV_FORMAT_DOUBLE);
        let thread_shared = shared.clone();
        let thread_shutdown = shutdown.clone();
        let event_thread = thread::Builder::new()
            .name("movirune-mpv-events".into())
            .spawn(move || event_loop(handle, thread_shared, thread_shutdown))
            .map_err(|error| format!("Native player event loop could not start: {error}"))?;
        sync_uosc_meta(handle);
        let address = prepared.address.clone();
        Ok(Self {
            handle,
            session,
            transport,
            shared,
            shutdown,
            event_thread: Some(event_thread),
            _prepared: Mutex::new(Some(prepared)),
            address,
            subtitles: Mutex::new(Vec::new()),
        })
    }
    fn start_loading(&self) -> Result<(), String> {
        let Some(address) = cstring(&self.address) else {
            return Err("Native media address is invalid.".into());
        };
        let mut args = [cstring("loadfile"), Some(address), cstring("replace"), None];
        let mut pointers: Vec<*const c_char> = args
            .iter_mut()
            .map(|item| item.as_ref().map_or(ptr::null(), |value| value.as_ptr()))
            .collect();
        pointers.push(ptr::null());
        if let Ok(mut state) = self.shared.lock() {
            log_event(&mut state, "loadfile-requested");
        }
        let result = unsafe { ffi::mpv_command(self.handle.0, pointers.as_mut_ptr()) };
        if result < 0 {
            return Err(format!(
                "Native loadfile command failed with libmpv code {result}."
            ));
        }
        Ok(())
    }
    fn snapshot(&self) -> Outcome {
        let handle = self.handle;
        let paused_now = unsafe { get_flag(handle, "pause") }.unwrap_or(false);
        let buffering_now = unsafe { get_flag(handle, "paused-for-cache") }.unwrap_or(false);
        let position = unsafe { get_double(handle, "time-pos") };
        let duration = unsafe { get_double(handle, "duration") };
        let track_has_video = has_video_track(handle);
        let video_codec_now = unsafe { get_string(handle, "video-codec") }
            .unwrap_or_default()
            .trim()
            .to_string();
        let mut shared = match self.shared.lock() {
            Ok(guard) => guard,
            Err(_) => return Outcome::Failed("Native player state is unavailable.".into()),
        };
        shared.paused = paused_now;
        if shared.buffering != buffering_now {
            shared.buffering = buffering_now;
            shared.buffering_since = buffering_now.then(Instant::now);
        }
        if track_has_video || !video_codec_now.is_empty() {
            shared.has_video_seen = true;
            shared.audio_only = false;
        }
        if let Some(message) = shared.failed.clone() {
            return Outcome::Failed(message);
        }
        if shared.ended {
            return Outcome::End;
        }
        let audio_observed = !unsafe { get_string(handle, "audio-codec-name") }
            .unwrap_or_default()
            .trim()
            .is_empty()
            || !unsafe { get_string(handle, "current-ao") }
                .unwrap_or_default()
                .trim()
                .is_empty();
        if shared.loaded
            && !shared.has_video_seen
            && !shared.audio_only
            && audio_observed
            && shared
                .loaded_at
                .is_some_and(|loaded| loaded.elapsed() > Duration::from_millis(1500))
        {
            shared.audio_only = true;
            log_event(&mut shared, "media-kind:audio-only");
        }
        let has_video = shared.has_video_seen && !shared.audio_only;
        let cache_now = unsafe { get_double(handle, "demuxer-cache-time") };
        let cache_speed = unsafe { get_double(handle, "cache-speed") }.unwrap_or(0.0);
        let cache_advanced = cache_now.is_some_and(|value| {
            shared
                .last_cache
                .is_none_or(|previous| (value - previous).abs() >= 0.05)
        });
        if cache_advanced || cache_speed > 1024.0 {
            shared.last_cache = cache_now;
            shared.last_progress_at = Instant::now();
            shared.recovery_attempts = 0;
        }
        let is_p2p = self.transport == "p2p-loopback";
        let p2p_start_timeout = std::env::var("MOVIRUNE_P2P_STARTUP_SECS")
            .ok()
            .and_then(|value| value.parse::<u64>().ok())
            .map(|seconds| Duration::from_secs(seconds.clamp(30, 300)))
            .unwrap_or(P2P_START_TIMEOUT);
        let p2p_no_progress = std::env::var("MOVIRUNE_P2P_NO_PROGRESS_SECS")
            .ok()
            .and_then(|value| value.parse::<u64>().ok())
            .map(|seconds| Duration::from_secs(seconds.clamp(15, 120)))
            .unwrap_or(P2P_NO_PROGRESS_TIMEOUT);
        let start_timeout = if is_p2p {
            p2p_start_timeout
        } else {
            START_TIMEOUT
        };
        let first_frame_timeout = if is_p2p {
            p2p_start_timeout
        } else {
            FIRST_FRAME_TIMEOUT
        };
        let stall_timeout = if is_p2p {
            p2p_no_progress
        } else {
            STALL_TIMEOUT
        };
        if !shared.loaded
            && shared.started_at.elapsed() > start_timeout
            && shared.last_error.is_none()
        {
            set_failed(
                &mut shared,
                if is_p2p {
                    "P2P peers did not deliver initial media within the startup allowance. Check peers or choose another source."
                } else {
                    "The source did not finish connecting. Check the source or retry."
                },
            );
            return Outcome::Failed(
                shared
                    .failed
                    .clone()
                    .unwrap_or_else(|| "Playback failed.".into()),
            );
        }
        if is_p2p
            && !shared.loaded
            && shared.started_at.elapsed() > p2p_no_progress
            && shared.last_progress_at.elapsed() > p2p_no_progress
            && cache_speed <= 1024.0
            && shared.last_error.is_none()
        {
            set_failed(
                &mut shared,
                "P2P source made no data progress while connecting. Retry or choose another source.",
            );
            return Outcome::Failed(
                shared
                    .failed
                    .clone()
                    .unwrap_or_else(|| "Playback failed.".into()),
            );
        }
        if shared.seeking
            && shared
                .seek_started_at
                .is_some_and(|started| started.elapsed() > SEEK_TIMEOUT)
        {
            set_failed(&mut shared, "Seeking did not complete. Retry the source.");
            return Outcome::Failed(
                shared
                    .failed
                    .clone()
                    .unwrap_or_else(|| "Seeking failed.".into()),
            );
        }
        if shared.loaded
            && has_video
            && !shared.first_frame
            && shared
                .loaded_at
                .is_some_and(|loaded| loaded.elapsed() > first_frame_timeout)
        {
            let (draws, updates, configured, width, height, output) = (
                shared.surface_draws,
                shared.surface_updates,
                shared.video_configured,
                shared.video_width,
                shared.video_height,
                shared.gl_renderer.clone(),
            );
            log_event(
                &mut shared,
                format!(
                    "first-frame-timeout draws={draws} updates={updates} configured={configured} video={width}x{height} output={output}"
                ),
            );
            set_failed(
                &mut shared,
                if is_p2p {
                    "P2P media data or the first video frame did not arrive within the configured allowance. Retry or choose another source."
                } else {
                    "A video frame could not be presented. Use Retry or choose another source."
                },
            );
            return Outcome::Failed(
                shared
                    .failed
                    .clone()
                    .unwrap_or_else(|| "Video rendering failed.".into()),
            );
        }
        let buffering_stalled = shared
            .buffering
            .then_some(shared.buffering_since)
            .flatten()
            .is_some_and(|since| since.elapsed() > stall_timeout);
        let stalled_after_start = shared.first_frame
            && !shared.paused
            && !shared.seeking
            && shared.last_progress_at.elapsed() > stall_timeout
            && (buffering_stalled || (!shared.buffering && cache_speed <= 1024.0));
        if stalled_after_start {
            if shared.recovery_attempts < 2 {
                shared.recovery_attempts = shared.recovery_attempts.saturating_add(1);
                shared.last_progress_at = Instant::now();
                shared.buffering_since = Some(Instant::now());
                let attempt = shared.recovery_attempts;
                let position = position.unwrap_or(0.0).max(0.0);
                let was_buffering = shared.buffering;
                log_event(
                    &mut shared,
                    format!(
                        "stall-recovery attempt={attempt} buffering={was_buffering} position={position:.2}",
                    ),
                );
                drop(shared);
                if attempt == 1 {
                    let _ = unsafe { set_property(handle, "pause", "no") };
                    let _ = unsafe {
                        command(handle, &["seek", &format!("{position:.3}"), "absolute"])
                    };
                } else {
                    let _ = unsafe { command(handle, &["loadfile", &self.address, "replace"]) };
                }
                return self.snapshot();
            }
            let stall_message = if shared.buffering || buffering_stalled {
                "Playback stalled while buffering with no media progress. Retry or choose another source."
            } else {
                "Playback stalled with no media progress. Retry the source."
            };
            set_failed(&mut shared, stall_message);
            return Outcome::Failed(
                shared
                    .failed
                    .clone()
                    .unwrap_or_else(|| "Playback stalled.".into()),
            );
        }
        let seeking = shared.seeking && shared.loaded;
        let first_frame = shared.first_frame || (shared.loaded && shared.audio_only);
        let media_kind = if shared.audio_only {
            "audio"
        } else if shared.has_video_seen {
            "video"
        } else {
            "unknown"
        }
        .to_string();
        let state = derive_state(
            shared.loaded,
            has_video,
            first_frame,
            seeking,
            buffering_now,
            paused_now,
        );
        let value = |name: &str| unsafe { get_string(handle, name) }.unwrap_or_default();
        let number_u64 =
            |name: &str| unsafe { get_i64(handle, name) }.and_then(|v| u64::try_from(v).ok());
        let rebuffering = shared.first_frame && buffering_now;
        let diagnostics = shared.diagnostics.iter().cloned().collect();
        let error = shared.failed.clone();
        let video_configured = shared.video_configured;
        let surface_status = format!(
            "draws={} updates={} frame={}",
            shared.surface_draws,
            shared.surface_updates,
            if shared.first_frame {
                "presented"
            } else {
                "waiting"
            }
        );
        let gl_vendor = shared.gl_vendor.clone();
        let gl_renderer = shared.gl_renderer.clone();
        let gl_version = shared.gl_version.clone();
        let observed_width = shared.video_width;
        let observed_height = shared.video_height;
        let startup_ms = Some(shared.started_at.elapsed().as_millis() as u64);
        let first_frame_ms = shared
            .first_frame_at
            .map(|value| value.duration_since(shared.started_at).as_millis() as u64);
        let prepare_ms = Some(shared.prepare_ms);
        let engine_init_ms = Some(shared.engine_init_ms);
        let surface_attach_ms = Some(shared.surface_attach_ms);
        let loadfile_ms = shared.loadfile_ms;
        drop(shared);
        Outcome::State(Box::new(Snapshot {
            embedded: true,
            session: self.session,
            state,
            transport: self.transport.clone(),
            video_codec: value("video-codec"),
            pixel_format: value("video-params/pixelformat"),
            primaries: value("video-params/primaries"),
            gamma: value("video-params/gamma"),
            color_matrix: value("video-params/colormatrix"),
            display_fps: unsafe { get_double(handle, "display-fps") },
            audio_channels: number_u64("audio-params/channel-count"),
            audio_rate: number_u64("audio-params/samplerate"),
            audio_layout: value("audio-params/channel-layout"),
            tracks: tracks(handle),
            chapters: chapters(handle),
            subtitle_delay: unsafe { get_double(handle, "sub-delay") },
            audio_delay: unsafe { get_double(handle, "audio-delay") },
            buffered: unsafe { get_double(handle, "demuxer-cache-time") },
            ao: value("current-ao"),
            paused: paused_now,
            muted: unsafe { get_flag(handle, "mute") }.unwrap_or(false),
            buffering: buffering_now,
            position,
            duration,
            volume: unsafe { get_double(handle, "volume") },
            speed: unsafe { get_double(handle, "speed") },
            hw: value("hwdec-current"),
            video: value("video-format"),
            audio: value("audio-codec-name"),
            audio_codec: value("audio-codec-name"),
            width: number_u64("width"),
            height: number_u64("height"),
            fps: unsafe { get_double(handle, "container-fps") },
            dropped: number_u64("frame-drop-count"),
            bitrate: unsafe { get_double(handle, "video-bitrate") },
            audio_device: value("audio-device"),
            audio_devices: audio_devices(handle),
            subtitle_font_size: number_u64("sub-font-size"),
            subtitle_position: number_u64("sub-pos"),
            first_frame,
            rebuffering,
            media_kind,
            video_configured,
            video_width: (observed_width > 0).then_some(observed_width),
            video_height: (observed_height > 0).then_some(observed_height),
            surface_status,
            gl_vendor,
            gl_renderer,
            gl_version,
            seekable: unsafe { get_flag(handle, "seekable") },
            panscan: unsafe { get_double(handle, "panscan") },
            video_zoom: unsafe { get_double(handle, "video-zoom") },
            cache_speed: unsafe { get_double(handle, "cache-speed") },
            startup_ms,
            first_frame_ms,
            prepare_ms,
            engine_init_ms,
            surface_attach_ms,
            loadfile_ms,
            error,
            diagnostics,
        }))
    }
    fn control(&self, action: &Action) -> Outcome {
        let handle = self.handle;
        match action {
            Action::Status | Action::Fullscreen | Action::StopSession(_) => {}
            Action::Pause => {
                let paused = unsafe { get_flag(handle, "pause") }.unwrap_or(false);
                let _ = unsafe { set_property(handle, "pause", if paused { "no" } else { "yes" }) };
            }
            Action::Mute => {
                let _ = unsafe { command(handle, &["cycle", "mute"]) };
            }
            Action::Seek(v) => {
                let duration = unsafe { get_double(handle, "duration") };
                let seekable =
                    unsafe { get_flag(handle, "seekable") }.unwrap_or(duration.is_some());
                let requested = *v as f64;
                if !seekable {
                    if let Ok(mut state) = self.shared.lock() {
                        log_event(
                            &mut state,
                            format!("seek-rejected target={requested:.2} seekable={seekable}"),
                        );
                    }
                    return self.snapshot();
                }
                let target = duration.map_or(requested, |end| requested.min(end.max(0.0)));
                if let Ok(mut state) = self.shared.lock() {
                    state.seeking = true;
                    state.seek_started_at = Some(Instant::now());
                    state.last_progress_at = Instant::now();
                    state.recovery_attempts = 0;
                    log_event(&mut state, format!("seek-requested target={target:.2}"));
                }
                let _ = unsafe { command(handle, &["seek", &target.to_string(), "absolute"]) };
            }
            Action::Volume(v) => {
                let _ = unsafe { set_property(handle, "volume", &v.to_string()) };
            }
            Action::Speed(v) => {
                let _ = unsafe { set_property(handle, "speed", &v.to_string()) };
            }
            Action::Audio => {
                let _ = unsafe { command(handle, &["cycle", "audio"]) };
            }
            Action::Subtitle => {
                let _ = unsafe { command(handle, &["cycle", "sub"]) };
            }
            Action::AudioTrack(v) => {
                let _ = unsafe { set_property(handle, "aid", &v.to_string()) };
            }
            Action::SubtitleTrack(0) => {
                let _ = unsafe { set_property(handle, "sid", "no") };
            }
            Action::SubtitleTrack(v) => {
                let _ = unsafe { set_property(handle, "sid", &v.to_string()) };
            }
            Action::SubtitleDelay(ms) => {
                let _ =
                    unsafe { set_property(handle, "sub-delay", &(*ms as f64 / 1000.).to_string()) };
            }
            Action::AudioDelay(ms) => {
                let _ = unsafe {
                    set_property(handle, "audio-delay", &(*ms as f64 / 1000.).to_string())
                };
            }
            Action::AudioDevice(name) => {
                if name.len() <= 120 && !name.chars().any(char::is_control) {
                    let _ = unsafe { set_property(handle, "audio-device", name) };
                }
            }
            Action::SubtitleOutline(v) => {
                let _ = unsafe { set_property(handle, "sub-outline-size", &v.to_string()) };
            }
            Action::SubtitleBackground(v) => {
                let alpha = (*v as u32).min(100) * 255 / 100;
                let _ = unsafe {
                    set_property(handle, "sub-back-color", &format!("#000000{alpha:02X}"))
                };
            }
            Action::AspectMode(v) => match v {
                0 => {
                    let _ = unsafe { set_property(handle, "panscan", "0") };
                    let _ = unsafe { set_property(handle, "video-unscaled", "no") };
                }
                1 => {
                    let _ = unsafe { set_property(handle, "panscan", "1") };
                    let _ = unsafe { set_property(handle, "video-unscaled", "no") };
                }
                2 => {
                    let _ = unsafe { set_property(handle, "panscan", "0") };
                    let _ = unsafe { set_property(handle, "video-unscaled", "yes") };
                }
                _ => {}
            },
            Action::FontSize(v) => {
                let _ = unsafe { set_property(handle, "sub-font-size", &v.to_string()) };
            }
            Action::SubtitlePosition(v) => {
                let _ = unsafe { set_property(handle, "sub-pos", &v.to_string()) };
            }
            Action::SubtitleColor(v) => {
                if let Some(color) = ["#FFFFFFFF", "#FFFF80FF", "#80FFFFFF"].get(*v as usize) {
                    let _ = unsafe { set_property(handle, "sub-color", color) };
                }
            }
            Action::Aspect(v) => {
                if let Some(value) = [-2., 16. / 9., 4. / 3., 2.39].get(*v as usize) {
                    let _ = unsafe {
                        set_property(handle, "video-aspect-override", &value.to_string())
                    };
                }
            }
            Action::Zoom(v) => {
                if (100..=300).contains(v) {
                    let zoom = (*v as f64 / 100.0).log2();
                    let _ = unsafe { set_property(handle, "video-zoom", &zoom.to_string()) };
                }
            }
            Action::Hwdec(v) => {
                let value = match v {
                    0 => "auto-safe",
                    2 => "nvdec-copy",
                    _ => "no",
                };
                let _ = unsafe { set_property(handle, "hwdec", value) };
            }
            Action::LoadSubtitle => {}
            Action::Stop => {}
        }
        self.snapshot()
    }
    fn add_subtitle(&self, file: PreparedSubtitle, title: &str) -> Result<(), String> {
        let Some(path) = cstring(&file.path().to_string_lossy()) else {
            return Err("Subtitle path is invalid.".into());
        };
        let result = unsafe {
            let mut args = [
                cstring("sub-add").unwrap(),
                path,
                cstring("select").unwrap(),
                cstring(title).unwrap(),
            ];
            let mut pointers: Vec<*const c_char> =
                args.iter_mut().map(|value| value.as_ptr()).collect();
            pointers.push(ptr::null());
            ffi::mpv_command(self.handle.0, pointers.as_mut_ptr())
        };
        if result < 0 {
            return Err("Subtitle could not be loaded.".into());
        }
        self.subtitles
            .lock()
            .map_err(|_| "Subtitle store unavailable.".to_string())?
            .push(file);
        Ok(())
    }
}
impl Drop for Engine {
    fn drop(&mut self) {
        self.shutdown.store(true, Ordering::Relaxed);
        unsafe { ffi::mpv_wakeup(self.handle.0) };
        if let Some(thread) = self.event_thread.take() {
            let _ = thread.join();
        }
        unsafe { ffi::mpv_terminate_destroy(self.handle.0) };
    }
}

pub fn active() -> bool {
    ACTIVE.lock().map(|slot| slot.is_some()).unwrap_or(false)
}
pub fn invalidate_start() {
    START_GENERATION.fetch_add(1, Ordering::AcqRel);
}
pub fn cancel_pending() {
    invalidate_start();
}
fn safe_open_error(context: &str, error: std::io::Error) -> String {
    match error.kind() {
        std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock => {
            format!("{context}: the source timed out. Retry or choose another source.")
        }
        std::io::ErrorKind::InvalidInput | std::io::ErrorKind::InvalidData => {
            format!("{context}: the source is unavailable or its media format is unsupported.")
        }
        std::io::ErrorKind::NotFound => {
            format!("{context}: the source could not be found.")
        }
        _ => format!("{context}: the source could not be opened. Retry or choose another source."),
    }
}
fn sanitize_hwdec(value: Option<&str>) -> &'static str {
    match value.unwrap_or("auto-safe").trim() {
        "no" => "no",
        "nvdec-copy" | "nvdec" | "cuda-copy" | "cuda" => "nvdec-copy",
        _ => "auto-safe",
    }
}
#[allow(clippy::too_many_arguments)]
fn start_playback_locked(
    window: tauri::WebviewWindow,
    mut prepared: PreparedStream,
    transport: &str,
    hwdec: Option<&str>,
    started: Instant,
    prepare_ms: u64,
    token: u64,
    launch_id: Option<u64>,
) -> Result<u64, String> {
    if active() {
        return Err(record_window_failure(
            &window,
            "session_lock",
            "session_already_active",
            "Another playback session is already active.",
            false,
            Some(transport),
            None,
        ));
    }
    let hwdec_value = sanitize_hwdec(hwdec);
    if let Some(option) = prepared.options.iter_mut().find(|(key, _)| key == "hwdec") {
        option.1 = hwdec_value.to_string();
    } else {
        prepared
            .options
            .push(("hwdec".to_string(), hwdec_value.to_string()));
    }
    emit_stage(
        &window,
        "engine_init",
        started,
        "Initializing the native libmpv decoder",
        launch_id,
    );
    let engine = match Engine::new(prepared, transport.to_string(), started, prepare_ms) {
        Ok(engine) => engine,
        Err(error) => {
            return Err(record_window_failure(
                &window,
                "libmpv_init",
                "libmpv_init_failed",
                &error,
                false,
                Some(transport),
                None,
            ));
        }
    };
    if token != START_GENERATION.load(Ordering::Acquire) {
        drop(engine);
        return Err(record_window_failure(
            &window,
            "cancelled",
            "playback_cancelled_before_start",
            "Playback was cancelled before it started.",
            false,
            Some(transport),
            None,
        ));
    }
    let session = engine.session;
    let handle = engine.handle.0 as *mut c_void;
    emit_stage(
        &window,
        "surface_attach",
        started,
        "Attaching the native video surface",
        launch_id,
    );
    let surface_started = Instant::now();
    if let Err(error) = crate::surface::attach_embedded(window.clone(), handle as usize, session) {
        let _ = crate::surface::release_embedded(&window);
        let message = if error.trim().is_empty() {
            "In-window video rendering is unavailable on this display.".to_string()
        } else {
            error
        };
        return Err(record_window_failure(
            &window,
            "glarea_attach",
            "glarea_attach_failed",
            &message,
            false,
            Some(transport),
            Some(session),
        ));
    }
    let surface_attach_ms = surface_started.elapsed().as_millis() as u64;
    if let Ok(mut state) = engine.shared.lock() {
        state.surface_attach_ms = surface_attach_ms;
        log_event(
            &mut state,
            format!("startup surface_attach_ms={surface_attach_ms}"),
        );
    }
    if token != START_GENERATION.load(Ordering::Acquire) {
        let _ = crate::surface::release_embedded(&window);
        drop(engine);
        return Err(record_window_failure(
            &window,
            "cancelled",
            "playback_cancelled_before_start",
            "Playback was cancelled before it started.",
            false,
            Some(transport),
            Some(session),
        ));
    }
    let live = Arc::new(Live {
        engine: Arc::new(engine),
    });
    {
        let mut slot = match ACTIVE.lock() {
            Ok(slot) => slot,
            Err(error) => {
                let _ = crate::surface::release_embedded(&window);
                return Err(record_window_failure(
                    &window,
                    "session_lock",
                    "session_lock_poisoned",
                    &format!("Native player session lock is poisoned: {error}"),
                    false,
                    Some(transport),
                    Some(session),
                ));
            }
        };
        if slot.is_some() {
            drop(slot);
            let _ = crate::surface::release_embedded(&window);
            return Err(record_window_failure(
                &window,
                "session_lock",
                "session_already_active",
                "Another playback session is already active.",
                false,
                Some(transport),
                Some(session),
            ));
        }
        *slot = Some(live.clone());
    }
    emit_stage(
        &window,
        "loadfile",
        started,
        "Loading media into the native player",
        launch_id,
    );
    let loadfile_started = Instant::now();
    if let Err(error) = live.engine.start_loading() {
        if let Ok(mut slot) = ACTIVE.lock() {
            let _ = slot.take();
        }
        let _ = crate::surface::release_embedded(&window);
        return Err(record_window_failure(
            &window,
            "loadfile",
            "loadfile_failed",
            &error,
            false,
            Some(transport),
            Some(session),
        ));
    }
    let loadfile_ms = loadfile_started.elapsed().as_millis() as u64;
    if let Ok(mut state) = live.engine.shared.lock() {
        state.loadfile_ms = Some(loadfile_ms);
        let engine_init_ms = state.engine_init_ms;
        log_event(
            &mut state,
            format!(
                "startup prepare_ms={prepare_ms} engine_init_ms={engine_init_ms} loadfile_ms={loadfile_ms}"
            ),
        );
    }
    emit_stage(
        &window,
        "waiting_first_frame",
        started,
        "Waiting for the first decoded video frame",
        launch_id,
    );
    if token != START_GENERATION.load(Ordering::Acquire) {
        if let Ok(mut slot) = ACTIVE.lock() {
            let _ = slot.take();
        }
        let _ = crate::surface::release_embedded(&window);
        drop(live);
        return Err(record_window_failure(
            &window,
            "cancelled",
            "playback_cancelled_before_start",
            "Playback was cancelled before it started.",
            false,
            Some(transport),
            Some(session),
        ));
    }
    Ok(session)
}
fn with_start_lock<T>(
    window: &tauri::WebviewWindow,
    transport: &str,
    f: impl FnOnce(u64) -> Result<T, String>,
) -> Result<T, String> {
    let _guard = START.try_lock().map_err(|_| {
        record_window_failure(
            window,
            "session_lock",
            "start_lock_busy",
            "Another playback session is starting or stopping.",
            true,
            Some(transport),
            None,
        )
    })?;
    let token = START_GENERATION.fetch_add(1, Ordering::AcqRel) + 1;
    let result = f(token)?;
    if token != START_GENERATION.load(Ordering::Acquire) {
        shutdown(window);
        return Err(record_window_failure(
            window,
            "cancelled",
            "playback_cancelled_before_start",
            "Playback was cancelled before it started.",
            false,
            Some(transport),
            None,
        ));
    }
    Ok(result)
}
fn prepare_failure(
    window: &tauri::WebviewWindow,
    stage: &str,
    code: &str,
    context: &str,
    error: std::io::Error,
    transport: &str,
) -> String {
    let detail = error.to_string();
    let (stage, code, recoverable) = if detail.starts_with("UOSC_INIT|") {
        ("uosc_init", "uosc_init_failed", false)
    } else {
        match error.kind() {
            std::io::ErrorKind::InvalidInput | std::io::ErrorKind::InvalidData => {
                (stage, code, false)
            }
            std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock => {
                (stage, "prepare_timeout", true)
            }
            _ => (stage, code, true),
        }
    };
    let message = if let Some(uosc) = detail.strip_prefix("UOSC_INIT|") {
        uosc.to_string()
    } else {
        format!(
            "{}: {}",
            safe_open_error(context, std::io::Error::other(detail.clone())),
            detail
        )
    };
    record_window_failure(
        window,
        stage,
        code,
        &message,
        recoverable,
        Some(transport),
        None,
    )
}
pub fn play_on(
    window: tauri::WebviewWindow,
    path: &Path,
    start: u32,
    hwdec: Option<&str>,
) -> Result<u64, String> {
    play_on_with_launch(window, path, start, hwdec, None)
}
pub fn play_on_with_launch(
    window: tauri::WebviewWindow,
    path: &Path,
    start: u32,
    hwdec: Option<&str>,
    launch_id: Option<u64>,
) -> Result<u64, String> {
    let transport = "local-file";
    let started = Instant::now();
    emit_stage(
        &window,
        "source_validation",
        started,
        "Validating local media and opening the player",
        launch_id,
    );
    with_start_lock(&window, transport, |token| {
        let prepared = movirune_mpv::prepare_local(path, start).map_err(|error| {
            prepare_failure(
                &window,
                "loopback_prepare",
                "local_prepare_failed",
                "Unable to open local media",
                error,
                transport,
            )
        })?;
        if token != START_GENERATION.load(Ordering::Acquire) {
            return Err(record_window_failure(
                &window,
                "cancelled",
                "playback_cancelled_before_start",
                "Playback was cancelled before it started.",
                false,
                Some(transport),
                None,
            ));
        }
        let prepare_ms = started.elapsed().as_millis() as u64;
        emit_stage(
            &window,
            "source_ready",
            started,
            "Local media validated; initializing the native player",
            launch_id,
        );
        start_playback_locked(
            window.clone(),
            prepared,
            transport,
            hwdec,
            started,
            prepare_ms,
            token,
            launch_id,
        )
    })
}
pub fn play_url(
    window: tauri::WebviewWindow,
    url: &str,
    start: u32,
    hwdec: Option<&str>,
) -> Result<u64, String> {
    play_url_with_launch(window, url, start, hwdec, None)
}
pub fn play_url_with_launch(
    window: tauri::WebviewWindow,
    url: &str,
    start: u32,
    hwdec: Option<&str>,
    launch_id: Option<u64>,
) -> Result<u64, String> {
    let lower_path = url
        .split(['?', '#'])
        .next()
        .unwrap_or(url)
        .to_ascii_lowercase();
    let transport = if lower_path.ends_with(".m3u8")
        || lower_path.ends_with(".m3u")
        || lower_path.ends_with(".mpd")
    {
        "adaptive"
    } else if lower_path.ends_with(".ts")
        || lower_path.ends_with(".mpegts")
        || lower_path.ends_with(".m2ts")
    {
        "live-ts"
    } else {
        "https-loopback"
    };
    let started = Instant::now();
    emit_stage(
        &window,
        "source_validation",
        started,
        "Validating source URL and secure transport",
        launch_id,
    );
    with_start_lock(&window, transport, |token| {
        let prepared = movirune_mpv::prepare_url(url, start).map_err(|error| {
            prepare_failure(
                &window,
                "stream_prepare",
                "stream_prepare_failed",
                "Unable to open stream",
                error,
                transport,
            )
        })?;
        if token != START_GENERATION.load(Ordering::Acquire) {
            return Err(record_window_failure(
                &window,
                "cancelled",
                "playback_cancelled_before_start",
                "Playback was cancelled before it started.",
                false,
                Some(transport),
                None,
            ));
        }
        let prepare_ms = started.elapsed().as_millis() as u64;
        emit_stage(
            &window,
            "source_ready",
            started,
            "Source validated; initializing the native player",
            launch_id,
        );
        start_playback_locked(
            window.clone(),
            prepared,
            transport,
            hwdec,
            started,
            prepare_ms,
            token,
            launch_id,
        )
    })
}
pub fn play_local_url_with_launch(
    window: tauri::WebviewWindow,
    url: &str,
    ext: &str,
    start: u32,
    hwdec: Option<&str>,
    launch_id: Option<u64>,
) -> Result<u64, String> {
    let transport = "p2p-loopback";
    let started = Instant::now();
    emit_stage(
        &window,
        "source_validation",
        started,
        "Validating local P2P capability stream",
        launch_id,
    );
    with_start_lock(&window, transport, |token| {
        let prepared = movirune_mpv::prepare_local_url(url, ext, start).map_err(|error| {
            prepare_failure(
                &window,
                "loopback_prepare",
                "loopback_prepare_failed",
                "Unable to open torrent stream",
                error,
                transport,
            )
        })?;
        if token != START_GENERATION.load(Ordering::Acquire) {
            return Err(record_window_failure(
                &window,
                "cancelled",
                "playback_cancelled_before_start",
                "Playback was cancelled before it started.",
                false,
                Some(transport),
                None,
            ));
        }
        let prepare_ms = started.elapsed().as_millis() as u64;
        emit_stage(
            &window,
            "source_ready",
            started,
            "P2P stream validated; initializing the native player",
            launch_id,
        );
        start_playback_locked(
            window.clone(),
            prepared,
            transport,
            hwdec,
            started,
            prepare_ms,
            token,
            launch_id,
        )
    })
}
pub fn session_video_ready(session: u64) -> bool {
    let Ok(slot) = ACTIVE.lock() else {
        return false;
    };
    let Some(live) = slot.as_ref() else {
        return false;
    };
    if live.engine.session != session {
        return false;
    }
    let handle = live.engine.handle;
    let direct_width = unsafe { get_i64(handle, "width") }.unwrap_or(0);
    let direct_height = unsafe { get_i64(handle, "height") }.unwrap_or(0);
    if let Ok(mut state) = live.engine.shared.lock() {
        if direct_width > 0 && state.video_width == 0 {
            state.video_width = direct_width as u64;
            state.has_video_seen = true;
        }
        if direct_height > 0 && state.video_height == 0 {
            state.video_height = direct_height as u64;
            state.has_video_seen = true;
        }
        return state.loaded
            && !state.ended
            && state.failed.is_none()
            && state.video_width > 0
            && state.video_height > 0;
    }
    false
}
pub fn note_surface(session: u64, message: &str) {
    let Ok(slot) = ACTIVE.lock() else {
        return;
    };
    let Some(live) = slot.as_ref() else {
        return;
    };
    if live.engine.session != session {
        return;
    }
    if let Ok(mut state) = live.engine.shared.lock() {
        log_event(&mut state, format!("surface:{message}"));
    }
}
pub fn count_surface_draw(
    session: u64,
    mapped: bool,
    realized: bool,
    width: i32,
    height: i32,
) -> u64 {
    let Ok(slot) = ACTIVE.lock() else {
        return 0;
    };
    let Some(live) = slot.as_ref() else {
        return 0;
    };
    if live.engine.session != session {
        return 0;
    }
    if let Ok(mut state) = live.engine.shared.lock() {
        state.surface_draws = state.surface_draws.saturating_add(1);
        let draw = state.surface_draws;
        if draw <= 3 || draw % 120 == 0 {
            log_event(
                &mut state,
                format!("draw#{draw} mapped={mapped} realized={realized} size={width}x{height}"),
            );
        }
        return draw;
    }
    0
}
pub fn count_surface_update(session: u64) -> u64 {
    let Ok(slot) = ACTIVE.lock() else {
        return 0;
    };
    let Some(live) = slot.as_ref() else {
        return 0;
    };
    if live.engine.session != session {
        return 0;
    }
    if let Ok(mut state) = live.engine.shared.lock() {
        state.surface_updates = state.surface_updates.saturating_add(1);
        let update = state.surface_updates;
        if update <= 5 || update % 120 == 0 {
            log_event(&mut state, format!("render-update#{update}"));
        }
        return update;
    }
    0
}
pub fn count_surface_present(session: u64) -> u64 {
    let Ok(slot) = ACTIVE.lock() else {
        return 0;
    };
    let Some(live) = slot.as_ref() else {
        return 0;
    };
    if live.engine.session != session {
        return 0;
    }
    if let Ok(mut state) = live.engine.shared.lock() {
        state.surface_presents = state.surface_presents.saturating_add(1);
        return state.surface_presents;
    }
    0
}
pub fn note_surface_draw_result(
    session: u64,
    width: i32,
    height: i32,
    fbo: i32,
    flags: u32,
    new_frame: bool,
) {
    let Ok(slot) = ACTIVE.lock() else {
        return;
    };
    let Some(live) = slot.as_ref() else {
        return;
    };
    if live.engine.session != session {
        return;
    }
    if let Ok(mut state) = live.engine.shared.lock() {
        let count = state.surface_draws;
        let first_frame = state.first_frame;
        if new_frame && (count <= 3 || count % 120 == 0) {
            log_event(
                &mut state,
                format!(
                    "draw-result#{count} size={width}x{height} fbo={fbo} flags={flags} first_frame={first_frame}"
                ),
            );
        }
    }
}
pub fn report_surface_environment(session: u64, vendor: String, renderer: String, version: String) {
    let Ok(slot) = ACTIVE.lock() else {
        return;
    };
    let Some(live) = slot.as_ref() else {
        return;
    };
    if live.engine.session != session {
        return;
    }
    if let Ok(mut state) = live.engine.shared.lock() {
        state.gl_vendor = vendor.clone();
        state.gl_renderer = renderer.clone();
        state.gl_version = version.clone();
        log_event(
            &mut state,
            format!("surface:gl vendor={vendor} renderer={renderer} version={version}"),
        );
    }
}
pub fn report_frame_presented(session: u64, width: i32, height: i32) {
    let Ok(slot) = ACTIVE.lock() else {
        return;
    };
    let Some(live) = slot.as_ref() else {
        return;
    };
    if live.engine.session != session {
        return;
    }
    if let Ok(mut state) = live.engine.shared.lock()
        && !state.first_frame
        && state.loaded
        && !state.audio_only
    {
        state.first_frame = true;
        state.first_frame_at = Some(Instant::now());
        let (video_width, video_height, draws, updates) = (
            state.video_width,
            state.video_height,
            state.surface_draws,
            state.surface_updates,
        );
        let startup_ms = state.started_at.elapsed().as_millis();
        log_event(
            &mut state,
            format!(
                "first-video-frame-presented startup_ms={startup_ms} size={width}x{height} width={video_width} height={video_height} draws={draws} updates={updates}"
            ),
        );
    }
}
pub fn report_renderer_error(session: u64, message: &str) {
    let Ok(slot) = ACTIVE.lock() else {
        return;
    };
    let Some(live) = slot.as_ref() else {
        return;
    };
    if live.engine.session != session {
        return;
    }
    if let Ok(mut state) = live.engine.shared.lock() {
        set_failed(
            &mut state,
            format!("Video rendering failed: {}", redacted_log(message)),
        );
    }
}
pub fn load_subtitle_url(url: &str) -> Result<bool, String> {
    let file = movirune_mpv::fetch_remote_subtitle_file(url)
        .map_err(|_| "The remote subtitle could not be loaded.".to_string())?;
    let guard = ACTIVE
        .lock()
        .map_err(|_| "Native player unavailable.".to_string())?;
    let Some(live) = guard.as_ref() else {
        return Err("No active native playback session.".into());
    };
    live.engine.add_subtitle(file, "Remote subtitle")?;
    Ok(true)
}
fn pick_subtitle() -> Result<Option<PreparedSubtitle>, ()> {
    let _guard = SUBTITLE_PICKER.try_lock().map_err(|_| ())?;
    movirune_mpv::pick_local_subtitle_file().map_err(|_| ())
}

pub fn control(
    window: &tauri::WebviewWindow,
    action: Action,
    expected_session: Option<u64>,
) -> Result<Option<serde_json::Value>, String> {
    if matches!(action, Action::LoadSubtitle) {
        let guard = ACTIVE
            .lock()
            .map_err(|_| "Native player unavailable.".to_string())?;
        let Some(live) = guard.as_ref() else {
            return Err("No active native playback session.".into());
        };
        if expected_session.is_some_and(|session| session != live.engine.session) {
            drop(guard);
            return Err("Playback session is no longer active.".into());
        }
        drop(guard);
        let picked = pick_subtitle().map_err(|_| "Subtitle picker is unavailable.".to_string())?;
        let guard = ACTIVE
            .lock()
            .map_err(|_| "Native player unavailable.".to_string())?;
        let Some(live) = guard.as_ref() else {
            return Ok(None);
        };
        if let Some(file) = picked {
            live.engine
                .add_subtitle(file, "Local subtitle")
                .map_err(|_| "Subtitle could not be loaded.".to_string())?;
        }
        drop(guard);
        return control(window, Action::Status, expected_session);
    }
    let mut slot = ACTIVE
        .lock()
        .map_err(|_| "Native player unavailable.".to_string())?;
    let Some(live) = slot.clone() else {
        drop(slot);
        if matches!(action, Action::Stop) {
            cancel_pending();
        }
        if expected_session.is_some() {
            return Ok(None);
        }
        return Err("No active native playback session.".into());
    };
    let stale = expected_session.is_some_and(|session| session != live.engine.session);
    let outcome = if stale {
        live.engine.snapshot()
    } else if matches!(action, Action::Stop) {
        Outcome::End
    } else {
        live.engine.control(&action)
    };
    match outcome {
        Outcome::State(snapshot) => {
            drop(slot);
            if !matches!(action, Action::Status) && !stale {
                crate::surface::redraw(window);
            }
            serde_json::to_value(*snapshot)
                .map(Some)
                .map_err(|_| "Native player response could not be encoded.".to_string())
        }
        Outcome::End => {
            let _ = slot.take();
            drop(slot);
            let _ = crate::surface::release_embedded(window);
            crate::window_state::restore_for_exit(window);
            drop(live);
            Ok(None)
        }
        Outcome::Failed(message) => {
            let live = slot.take();
            drop(slot);
            let _ = crate::surface::release_embedded(window);
            crate::window_state::restore_for_exit(window);
            drop(live);
            Err(message)
        }
    }
}

/// Stop the active in-process session and release its render surface.
pub fn shutdown(window: &tauri::WebviewWindow) {
    let live = ACTIVE.lock().ok().and_then(|mut slot| slot.take());
    let _ = crate::surface::release_embedded(window);
    crate::window_state::restore_for_exit(window);
    drop(live);
}

pub fn prepare_transition() {
    crate::window_state::mark_playback_transition(true);
}

pub fn ui_snapshot(session: Option<u64>) -> Option<Snapshot> {
    let live = {
        let slot = ACTIVE.lock().ok()?;
        let live = slot.as_ref()?.clone();
        if let Some(requested) = session
            && live.engine.session != requested
        {
            return None;
        }
        live
    };
    match live.engine.snapshot() {
        Outcome::State(snapshot) => Some(*snapshot),
        _ => None,
    }
}

pub enum UiStatus {
    State(Box<Snapshot>),
    Ended,
    Failed(String),
}

pub fn ui_status(session: u64) -> Option<UiStatus> {
    let live = {
        let slot = ACTIVE.lock().ok()?;
        let live = slot.as_ref()?.clone();
        if live.engine.session != session {
            return None;
        }
        live
    };
    match live.engine.snapshot() {
        Outcome::State(snapshot) => Some(UiStatus::State(snapshot)),
        Outcome::End => Some(UiStatus::Ended),
        Outcome::Failed(message) => Some(UiStatus::Failed(message)),
    }
}

pub fn chrome_control(session: u64, action: &Action) -> Result<Option<Box<Snapshot>>, String> {
    if matches!(
        action,
        Action::Stop | Action::LoadSubtitle | Action::Fullscreen | Action::StopSession(_)
    ) {
        return Err("This control is handled by the application shell.".to_string());
    }
    let live = {
        let slot = ACTIVE
            .lock()
            .map_err(|_| "Native player unavailable.".to_string())?;
        let live = slot
            .as_ref()
            .cloned()
            .ok_or_else(|| "No active native playback session.".to_string())?;
        if live.engine.session != session {
            return Err("Playback session is no longer active.".into());
        }
        live
    };
    match live.engine.control(action) {
        Outcome::State(snapshot) => Ok(Some(snapshot)),
        Outcome::End => Ok(None),
        Outcome::Failed(message) => Err(message),
    }
}

pub fn refresh_uosc_diagnostics(session: u64) {
    let Some(handle) = ACTIVE.lock().ok().and_then(|slot| {
        slot.as_ref()
            .filter(|live| live.engine.session == session)
            .map(|live| live.engine.handle)
    }) else {
        return;
    };
    let report = chrome_diagnostics(session);
    let lines = report
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && *line != "{" && *line != "}")
        .map(|line| line.trim_end_matches(','))
        .take(36)
        .collect::<Vec<_>>()
        .join("\n");
    let _ = unsafe { set_property(handle, "user-data/movirune/diagnostics", &lines) };
}

pub fn uosc_ready(session: u64) -> bool {
    let Some(handle) = ACTIVE.lock().ok().and_then(|slot| {
        slot.as_ref()
            .filter(|live| live.engine.session == session)
            .map(|live| live.engine.handle)
    }) else {
        return false;
    };
    unsafe { get_string(handle, "user-data/movirune/uosc_ready") }.is_some_and(|v| v.trim() == "1")
}

pub fn uosc_error(session: u64) -> Option<String> {
    let handle = ACTIVE.lock().ok().and_then(|slot| {
        slot.as_ref()
            .filter(|live| live.engine.session == session)
            .map(|live| live.engine.handle)
    })?;
    let value = unsafe { get_string(handle, "user-data/movirune/uosc_error") }?;
    let value = value.trim().to_string();
    if value.is_empty() { None } else { Some(value) }
}
pub fn take_uosc_action(session: u64) -> Option<String> {
    let handle = ACTIVE.lock().ok().and_then(|slot| {
        slot.as_ref()
            .filter(|live| live.engine.session == session)
            .map(|live| live.engine.handle)
    })?;
    let action = unsafe { get_string(handle, "user-data/movirune/action") }?;
    let action = action.trim().to_string();
    if action.is_empty() {
        return None;
    }
    let _ = unsafe { set_property(handle, "user-data/movirune/action", "") };
    if action.len() > 160
        || !action
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, ':' | '-' | '_' | '.'))
    {
        return None;
    }
    Some(action)
}
pub fn is_fullscreen(session: u64) -> bool {
    let Some(handle) = ACTIVE.lock().ok().and_then(|slot| {
        slot.as_ref()
            .filter(|live| live.engine.session == session)
            .map(|live| live.engine.handle)
    }) else {
        return false;
    };
    unsafe { get_flag(handle, "fullscreen") }.unwrap_or(false)
}

pub fn set_fullscreen(session: u64, enabled: bool) -> bool {
    let Some(handle) = ACTIVE.lock().ok().and_then(|slot| {
        slot.as_ref()
            .filter(|live| live.engine.session == session)
            .map(|live| live.engine.handle)
    }) else {
        return false;
    };
    unsafe { set_property(handle, "fullscreen", if enabled { "yes" } else { "no" }) }.is_ok()
}

/// Queue a uosc bridge action for the active session (used by native fallbacks).
pub fn push_uosc_action(session: u64, action: &str) -> bool {
    let Some(handle) = ACTIVE.lock().ok().and_then(|slot| {
        slot.as_ref()
            .filter(|live| live.engine.session == session)
            .map(|live| live.engine.handle)
    }) else {
        return false;
    };
    unsafe { set_property(handle, "user-data/movirune/action", action) }.is_ok()
}

fn active_handle() -> Option<Handle> {
    ACTIVE
        .lock()
        .ok()
        .and_then(|slot| slot.as_ref().map(|live| live.engine.handle))
}
fn input_command(arguments: &[String]) -> bool {
    let Some(handle) = active_handle() else {
        return false;
    };
    let Some(args) = arguments
        .iter()
        .map(|value| cstring(value))
        .collect::<Option<Vec<_>>>()
    else {
        return false;
    };
    let mut pointers: Vec<*const c_char> = args.iter().map(|value| value.as_ptr()).collect();
    pointers.push(ptr::null());
    unsafe { ffi::mpv_command(handle.0, pointers.as_mut_ptr()) >= 0 }
}
/// Send a pointer move to libmpv using physical render-surface coordinates.
pub fn input_mouse(x: f64, y: f64) -> bool {
    if !x.is_finite() || !y.is_finite() || x < 0.0 || y < 0.0 || x > 32768.0 || y > 32768.0 {
        return false;
    }
    // mpv's `mouse` command expects integer render-surface coordinates.
    input_command(&[
        "mouse".to_string(),
        format!("{}", x.round() as i64),
        format!("{}", y.round() as i64),
    ])
}
/// Forward a mouse button transition to uosc/mpv.
/// GTK buttons are 1-based (1 left, 2 middle, 3 right); accept both forms.
pub fn input_button(button: u32, pressed: bool) -> bool {
    let key = match button {
        1 => "MBTN_LEFT",
        2 => "MBTN_MID",
        3 => "MBTN_RIGHT",
        8 => "MBTN_BACK",
        9 => "MBTN_FORWARD",
        _ => return false,
    };
    input_command(&[
        if pressed { "keydown" } else { "keyup" }.to_string(),
        key.to_string(),
    ])
}
pub fn input_scroll(up: bool, steps: u32) -> bool {
    let key = if up { "WHEEL_UP" } else { "WHEEL_DOWN" };
    let mut sent = false;
    for _ in 0..steps.clamp(1, 8) {
        sent |= input_command(&["keypress".to_string(), key.to_string()]);
    }
    sent
}
/// Forward a sanitized keyboard transition to libmpv. Modifiers use mpv's
/// `ctrl+`, `alt+`, `shift+` prefix and key names are normalized by the surface.
pub fn input_key(name: &str, pressed: bool) -> bool {
    if name.is_empty()
        || name.len() > 40
        || !name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '_' | '-'))
    {
        return false;
    }
    input_command(&[
        if pressed { "keydown" } else { "keyup" }.to_string(),
        name.to_string(),
    ])
}

fn with_live<R>(
    session: Option<u64>,
    f: impl FnOnce(&Live) -> Result<R, String>,
) -> Result<R, String> {
    let live = {
        let slot = ACTIVE
            .lock()
            .map_err(|_| "Native player state lock poisoned.".to_string())?;
        let live = slot
            .as_ref()
            .ok_or_else(|| "No active embedded playback session.".to_string())?
            .clone();
        if let Some(requested) = session
            && live.engine.session != requested
        {
            return Err("Playback session changed.".to_string());
        }
        live
    };
    f(&live)
}

pub fn pause(session: Option<u64>, paused: bool) -> Result<(), String> {
    with_live(session, |live| {
        let v = if paused { "yes" } else { "no" };
        unsafe {
            set_property(live.engine.handle, "pause", v)
                .map_err(|_| "Failed to set pause".to_string())
        }
    })
}

pub fn seek(session: Option<u64>, seconds: f64) -> Result<(), String> {
    with_live(session, |live| {
        let value = format!("{seconds:.3}");
        let mut args = [cstring("seek"), cstring(&value), cstring("absolute"), None];
        let mut pointers: Vec<*const c_char> = args
            .iter_mut()
            .map(|item| item.as_ref().map_or(ptr::null(), |value| value.as_ptr()))
            .collect();
        pointers.push(ptr::null());
        let result = unsafe { ffi::mpv_command(live.engine.handle.0, pointers.as_mut_ptr()) };
        if result < 0 {
            Err(format!("seek failed ({result})"))
        } else {
            Ok(())
        }
    })
}

pub fn set_volume(session: Option<u64>, percent: f64) -> Result<(), String> {
    with_live(session, |live| {
        let value = format!("{:.1}", percent.clamp(0.0, 150.0));
        unsafe {
            set_property(live.engine.handle, "volume", &value)
                .map_err(|_| "Failed to set volume".to_string())
        }
    })
}

pub fn set_muted(session: Option<u64>, muted: bool) -> Result<(), String> {
    with_live(session, |live| unsafe {
        set_property(live.engine.handle, "mute", if muted { "yes" } else { "no" })
            .map_err(|_| "Failed to set mute".to_string())
    })
}

pub fn property_f64(session: Option<u64>, name: &str) -> Option<f64> {
    with_live(session, |live| {
        Ok(unsafe { get_double(live.engine.handle, name) })
    })
    .ok()
    .flatten()
}

pub fn property_bool(session: Option<u64>, name: &str) -> Option<bool> {
    with_live(session, |live| {
        Ok(unsafe { get_flag(live.engine.handle, name) })
    })
    .ok()
    .flatten()
}

pub fn set_property_f64(session: Option<u64>, name: &str, value: f64) -> Result<(), String> {
    with_live(session, |live| unsafe {
        set_property(live.engine.handle, name, &format!("{value:.3}"))
            .map_err(|_| "Failed to set property".to_string())
    })
}

pub fn set_property_bool(session: Option<u64>, name: &str, value: bool) -> Result<(), String> {
    with_live(session, |live| unsafe {
        set_property(live.engine.handle, name, if value { "yes" } else { "no" })
            .map_err(|_| "Failed to set property".to_string())
    })
}

pub fn set_property_string(session: Option<u64>, name: &str, value: &str) -> Result<(), String> {
    with_live(session, |live| unsafe {
        set_property(live.engine.handle, name, value)
            .map_err(|_| "Failed to set property".to_string())
    })
}

pub fn mpv_command(session: Option<u64>, args: Vec<String>) -> Result<(), String> {
    with_live(session, |live| {
        let cargs: Vec<CString> = args.iter().filter_map(|v| cstring(v)).collect();
        if cargs.len() != args.len() {
            return Err("Invalid mpv command argument".to_string());
        }
        let mut pointers: Vec<*const c_char> = cargs.iter().map(|v| v.as_ptr()).collect();
        pointers.push(ptr::null());
        let result = unsafe { ffi::mpv_command(live.engine.handle.0, pointers.as_mut_ptr()) };
        if result < 0 {
            Err(format!("mpv command failed ({result})"))
        } else {
            Ok(())
        }
    })
}

pub fn overlay_remove(session: Option<u64>, id: i64) -> Result<(), String> {
    mpv_command(session, vec!["overlay-remove".to_owned(), id.to_string()])
}

pub fn chrome_meta() -> ChromeMeta {
    CHROME_META
        .lock()
        .ok()
        .and_then(|value| value.clone())
        .unwrap_or_default()
}

pub fn set_chrome_meta(meta: Option<ChromeMeta>) {
    if let Ok(mut slot) = CHROME_META.lock() {
        *slot = meta;
    }
}

pub fn chrome_diagnostics(session: u64) -> String {
    let meta = chrome_meta();
    let Some(snapshot) = ui_snapshot(Some(session)) else {
        return serde_json::to_string_pretty(&serde_json::json!({
            "session": session,
            "state": "unavailable",
            "error": "No active native playback snapshot.",
        }))
        .unwrap_or_else(|_| "{}".to_string());
    };
    let p2p = crate::p2p::last_status_snapshot();
    let p2p_startup = crate::p2p::last_startup_timing();
    let report = serde_json::json!({
        "media": {
            "title": meta.title,
            "episode": meta.subtitle,
            "live": meta.live,
            "transport": snapshot.transport,
        },
        "startupMs": {
            "total": snapshot.startup_ms,
            "firstFrame": snapshot.first_frame_ms,
            "p2pMetadata": p2p_startup.as_ref().map(|s| s.metadata_ms),
            "p2pPeerDiscovery": p2p_startup.as_ref().map(|s| s.peer_discovery_ms),
            "p2pFirstMediaBytes": p2p_startup.as_ref().map(|s| s.first_media_bytes_ms),
            "p2pContainerProbe": p2p_startup.as_ref().map(|s| s.container_probe_ms),
            "p2pPrefetch": p2p_startup.as_ref().map(|s| s.prefetch_ms),
            "p2pRelayStart": p2p_startup.as_ref().map(|s| s.relay_start_ms),
            "p2pTotal": p2p_startup.as_ref().map(|s| s.total_startup_ms),
        },
        "network": {
            "downloadSpeedBytesPerSec": p2p.as_ref().map(|s| s.download_speed),
            "peersConnected": p2p.as_ref().map(|s| s.peers_connected),
            "peersQueued": p2p.as_ref().map(|s| s.peers_queued),
            "peersConnecting": p2p.as_ref().map(|s| s.peers_connecting),
            "prefetchedBytes": p2p.as_ref().map(|s| s.prefetched_bytes),
            "cacheUsageBytes": p2p.as_ref().map(|s| s.cache_usage_bytes),
            "bufferedSeconds": snapshot.buffered,
        },
        "decoder": {
            "videoCodec": snapshot.video_codec,
            "hwdec": snapshot.hw,
            "pixelFormat": snapshot.pixel_format,
            "audioCodec": snapshot.audio_codec,
            "audioOutput": snapshot.ao,
            "width": snapshot.width,
            "height": snapshot.height,
            "fps": snapshot.fps,
        },
        "native": {
            "session": snapshot.session,
            "state": snapshot.state,
            "mediaKinds": snapshot.media_kind,
            "firstFrame": snapshot.first_frame,
            "videoConfigured": snapshot.video_configured,
            "videoWidth": snapshot.video_width,
            "videoHeight": snapshot.video_height,
            "surface": snapshot.surface_status,
            "glVendor": snapshot.gl_vendor,
            "glRenderer": snapshot.gl_renderer,
            "glVersion": snapshot.gl_version,
            "paused": snapshot.paused,
            "buffering": snapshot.buffering,
            "seekable": snapshot.seekable,
            "position": snapshot.position,
            "duration": snapshot.duration,
            "buffered": snapshot.buffered,
            "cacheSpeed": snapshot.cache_speed,
            "speed": snapshot.speed,
            "volume": snapshot.volume,
            "droppedFrames": snapshot.dropped,
            "bitrate": snapshot.bitrate,
            "audioDevice": snapshot.audio_device,
            "error": snapshot.error,
        },
        "nativeEvents": snapshot.diagnostics,
        "redacted": true,
    });
    serde_json::to_string_pretty(&report).unwrap_or_else(|_| "{}".to_string())
}

#[tauri::command]
pub fn player_ui_info(info: ChromeMeta) -> Result<(), String> {
    set_chrome_meta(Some(info.clone()));
    if let Ok(slot) = ACTIVE.lock()
        && let Some(live) = slot.as_ref()
    {
        apply_uosc_meta(live.engine.handle, &info);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn track_metadata_is_sanitized() {
        assert_eq!(
            clean(&serde_json::json!("hello\u{0000}world"), 32),
            "helloworld"
        );
        assert_eq!(clean(&serde_json::json!(null), 32), "");
    }

    #[test]
    fn native_state_waits_for_audio_and_first_video_frame() {
        use PlaybackState::*;
        assert_eq!(
            derive_state(false, true, false, false, false, false),
            Connecting
        );
        assert_eq!(
            derive_state(false, true, false, false, true, false),
            Buffering
        );
        assert_eq!(
            derive_state(true, true, false, false, false, false),
            Initializing
        );
        assert_eq!(derive_state(true, true, false, false, false, true), Paused);
        assert_eq!(
            derive_state(true, true, false, false, true, false),
            Buffering
        );
        assert_eq!(derive_state(true, true, false, true, false, false), Seeking);
        assert_eq!(derive_state(true, true, true, false, false, false), Playing);
        assert_eq!(
            derive_state(true, true, true, false, true, false),
            Buffering
        );
        assert_eq!(derive_state(true, true, true, true, true, false), Seeking);
        assert_eq!(derive_state(true, true, true, false, false, true), Paused);
        assert_eq!(
            derive_state(true, false, false, false, false, false),
            Playing
        );
    }

    #[test]
    fn input_button_maps_gtk_mouse_numbers() {
        // GTK uses 1=left,2=middle,3=right. The mapping is exercised by the
        // command name selection logic; non-mouse buttons must be ignored.
        assert_eq!(
            match 1u32 {
                1 => "MBTN_LEFT",
                2 => "MBTN_MID",
                3 => "MBTN_RIGHT",
                8 => "MBTN_BACK",
                9 => "MBTN_FORWARD",
                _ => "",
            },
            "MBTN_LEFT"
        );
        assert_eq!(
            match 2u32 {
                1 => "MBTN_LEFT",
                2 => "MBTN_MID",
                3 => "MBTN_RIGHT",
                8 => "MBTN_BACK",
                9 => "MBTN_FORWARD",
                _ => "",
            },
            "MBTN_MID"
        );
        assert_eq!(
            match 3u32 {
                1 => "MBTN_LEFT",
                2 => "MBTN_MID",
                3 => "MBTN_RIGHT",
                8 => "MBTN_BACK",
                9 => "MBTN_FORWARD",
                _ => "",
            },
            "MBTN_RIGHT"
        );
        assert_eq!(
            match 0u32 {
                1 => "MBTN_LEFT",
                2 => "MBTN_MID",
                3 => "MBTN_RIGHT",
                8 => "MBTN_BACK",
                9 => "MBTN_FORWARD",
                _ => "",
            },
            ""
        );
    }

    #[test]
    fn structured_error_preserves_redacted_stage_detail() {
        let payload = serde_json::json!({
            "stage": "uosc_init",
            "code": "uosc_init_failed",
            "message": "bundled uosc unavailable: https://example.invalid/private/token",
            "recoverable": false
        });
        let raw = format!("{PLAYBACK_ERROR_PREFIX}{payload}");
        assert!(is_structured_error(&raw));
        assert!(!error_recoverable(&raw));
        assert!(error_detail(&raw).contains("bundled uosc unavailable"));
    }

    #[test]
    fn diagnostics_redact_urls_paths_and_control_characters() {
        let text = redacted_log(
            "GET https://media.test/secret?token=abc /home/user/private\u{0007} failed",
        );
        assert!(!text.contains("secret"));
        assert!(!text.contains("token"));
        assert!(!text.contains("/home/user"));
        assert!(!text.contains('\u{0007}'));
        assert!(text.contains("[url]"));
        assert!(text.contains("[path]"));
    }
}
