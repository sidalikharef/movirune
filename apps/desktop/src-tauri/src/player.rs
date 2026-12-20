//! In-process libmpv engine for the Linux desktop player. Video is rendered
//! into the application's own GLArea via the libmpv OpenGL render API; no
//! secondary player window or process is created for integrated playback.
use libmpv_sys as ffi;
use movirune_mpv::{Action, PlaybackState, PreparedStream, PreparedSubtitle};
use serde::Serialize;
use std::{
    ffi::{CStr, CString, c_char, c_int, c_void},
    path::Path,
    ptr,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    thread::{self, JoinHandle},
};

static ACTIVE: Mutex<Option<Arc<Live>>> = Mutex::new(None);
static START: Mutex<()> = Mutex::new(());
static SUBTITLE_PICKER: Mutex<()> = Mutex::new(());
static SESSION: AtomicU64 = AtomicU64::new(1);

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
    seeking: bool,
    ended: bool,
    failed: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct Track {
    id: u64,
    kind: String,
    language: String,
    title: String,
    codec: String,
    channels: Option<u64>,
    layout: String,
    selected: bool,
    default: bool,
    forced: bool,
    external: bool,
}

#[derive(Clone, Serialize)]
pub struct AudioDevice {
    name: String,
    description: String,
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
}

enum Outcome {
    State(Box<Snapshot>),
    End,
    Failed,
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

fn end_file(end: &ffi::mpv_event_end_file, shared: &Mutex<Shared>, running: bool) {
    if let Ok(mut state) = shared.lock() {
        state.seeking = false;
        if end.error != 0
            || (end.reason as u32) == ffi::mpv_end_file_reason_MPV_END_FILE_REASON_ERROR
        {
            state.failed = Some("Native playback failed.".into());
        } else if matches!(
            end.reason as u32,
            ffi::mpv_end_file_reason_MPV_END_FILE_REASON_EOF
        ) || (running
            && (end.reason as u32) == ffi::mpv_end_file_reason_MPV_END_FILE_REASON_STOP)
        {
            state.ended = true;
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
                    state.seeking = false;
                    state.ended = false;
                    state.failed = None;
                }
            }
            ffi::mpv_event_id_MPV_EVENT_FILE_LOADED => {
                if let Ok(mut state) = thread_shared.lock() {
                    state.loaded = true;
                }
            }
            ffi::mpv_event_id_MPV_EVENT_SEEK => {
                if let Ok(mut state) = thread_shared.lock() {
                    state.seeking = true;
                }
            }
            ffi::mpv_event_id_MPV_EVENT_PLAYBACK_RESTART => {
                if let Ok(mut state) = thread_shared.lock() {
                    state.seeking = false;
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
            _ => {}
        }
    }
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
    fn new(prepared: PreparedStream, transport: String) -> Result<Self, String> {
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
            if unsafe { ffi::mpv_set_option_string(handle.0, key.as_ptr(), value.as_ptr()) } < 0 {
                unsafe { ffi::mpv_terminate_destroy(handle.0) };
                return Err("Native player option was rejected.".into());
            }
        }
        let init_code = unsafe { ffi::mpv_initialize(handle.0) };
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
        let shared = Arc::new(Mutex::new(Shared {
            loaded: false,
            seeking: false,
            ended: false,
            failed: None,
        }));
        let shutdown = Arc::new(AtomicBool::new(false));
        let thread_shared = shared.clone();
        let thread_shutdown = shutdown.clone();
        let event_thread = thread::Builder::new()
            .name("movirune-mpv-events".into())
            .spawn(move || event_loop(handle, thread_shared, thread_shutdown))
            .map_err(|_| "Native player event loop could not start.".to_string())?;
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
        if unsafe { ffi::mpv_command(self.handle.0, pointers.as_mut_ptr()) } < 0 {
            return Err("Native media could not be opened.".into());
        }
        Ok(())
    }
    fn snapshot(&self) -> Outcome {
        let shared = self.shared.lock().ok();
        let Some(shared) = shared else {
            return Outcome::Failed;
        };
        if let Some(message) = &shared.failed {
            let _ = message;
            return Outcome::Failed;
        }
        if shared.ended {
            return Outcome::End;
        }
        let handle = self.handle;
        let paused = unsafe { get_flag(handle, "pause") }.unwrap_or(false);
        let buffering = unsafe { get_flag(handle, "paused-for-cache") }.unwrap_or(false);
        let position = unsafe { get_double(handle, "time-pos") };
        let duration = unsafe { get_double(handle, "duration") };
        let seeking = shared.seeking;
        let loaded = shared.loaded;
        let state = if !loaded {
            PlaybackState::Buffering
        } else if seeking {
            PlaybackState::Seeking
        } else if buffering {
            PlaybackState::Buffering
        } else if paused {
            PlaybackState::Paused
        } else if position.is_some() {
            PlaybackState::Playing
        } else {
            PlaybackState::Buffering
        };
        let value = |name: &str| unsafe { get_string(handle, name) }.unwrap_or_default();
        let number_u64 =
            |name: &str| unsafe { get_i64(handle, name) }.and_then(|v| u64::try_from(v).ok());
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
            subtitle_delay: unsafe { get_double(handle, "sub-delay") },
            audio_delay: unsafe { get_double(handle, "audio-delay") },
            buffered: unsafe { get_double(handle, "demuxer-cache-time") },
            ao: value("current-ao"),
            paused,
            muted: unsafe { get_flag(handle, "mute") }.unwrap_or(false),
            buffering,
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
                if let Ok(mut state) = self.shared.lock() {
                    state.seeking = true;
                }
                let _ = unsafe { command(handle, &["seek", &v.to_string(), "absolute"]) };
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
            Action::Hwdec(v) => {
                let _ = unsafe {
                    set_property(handle, "hwdec", if *v == 0 { "auto-safe" } else { "no" })
                };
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
fn prepare_engine(prepared: PreparedStream, transport: &str) -> Result<Arc<Engine>, ()> {
    Engine::new(prepared, transport.to_string())
        .map(Arc::new)
        .map_err(|_| ())
}

fn start_playback(
    window: tauri::WebviewWindow,
    prepared: PreparedStream,
    transport: &str,
) -> Result<bool, ()> {
    let guard = START.try_lock().map_err(|_| ())?;
    if active() {
        return Err(());
    }
    let engine = prepare_engine(prepared, transport)?;
    let handle = engine.handle.0 as *mut c_void;
    if crate::surface::attach_embedded(window.clone(), handle as usize).is_err() {
        let _ = crate::surface::release_embedded(&window);
        return Err(());
    }
    if engine.start_loading().is_err() {
        let _ = crate::surface::release_embedded(&window);
        return Err(());
    }
    let live = Arc::new(Live { engine });
    let mut slot = ACTIVE.lock().map_err(|_| ())?;
    if slot.is_some() {
        drop(slot);
        let _ = crate::surface::release_embedded(&window);
        return Err(());
    }
    *slot = Some(live);
    drop(slot);
    drop(guard);
    Ok(true)
}

pub fn play_on(window: tauri::WebviewWindow, path: &Path, start: u32) -> Result<bool, ()> {
    let prepared = movirune_mpv::prepare_local(path, start).map_err(|_| ())?;
    start_playback(window, prepared, "local-file")
}
pub fn play_url(window: tauri::WebviewWindow, url: &str, start: u32) -> Result<bool, ()> {
    let prepared = movirune_mpv::prepare_url(url, start).map_err(|_| ())?;
    let transport = if url.contains(".m3u8") || url.contains(".mpd") {
        "adaptive"
    } else {
        "https-loopback"
    };
    start_playback(window, prepared, transport)
}
pub fn play_local_url(
    window: tauri::WebviewWindow,
    url: &str,
    ext: &str,
    start: u32,
) -> Result<bool, ()> {
    let prepared = movirune_mpv::prepare_local_url(url, ext, start).map_err(|_| ())?;
    start_playback(window, prepared, "p2p-loopback")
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
) -> Result<Option<serde_json::Value>, ()> {
    if matches!(action, Action::LoadSubtitle) {
        let picked = pick_subtitle()?;
        let guard = ACTIVE.lock().map_err(|_| ())?;
        let Some(live) = guard.as_ref() else {
            return Ok(None);
        };
        if let Some(file) = picked {
            live.engine
                .add_subtitle(file, "Local subtitle")
                .map_err(|_| ())?;
        }
        drop(guard);
        return control(window, Action::Status);
    }
    let mut slot = ACTIVE.lock().map_err(|_| ())?;
    let Some(live) = slot.clone() else {
        drop(slot);
        return Err(());
    };
    let outcome = if matches!(action, Action::Stop) {
        Outcome::End
    } else {
        live.engine.control(&action)
    };
    match outcome {
        Outcome::State(snapshot) => {
            drop(slot);
            if !matches!(action, Action::Status) {
                crate::surface::redraw(window);
            }
            serde_json::to_value(*snapshot).map(Some).map_err(|_| ())
        }
        Outcome::End => {
            let _ = slot.take();
            drop(slot);
            let _ = crate::surface::release_embedded(window);
            drop(live);
            Ok(None)
        }
        Outcome::Failed => {
            let live = slot.take();
            drop(slot);
            let _ = crate::surface::release_embedded(window);
            drop(live);
            Err(())
        }
    }
}

/// Stop the active in-process session and release its render surface.
pub fn shutdown(window: &tauri::WebviewWindow) {
    let live = ACTIVE.lock().ok().and_then(|mut slot| slot.take());
    let _ = crate::surface::release_embedded(window);
    drop(live);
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
}
