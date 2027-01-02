//! Native Windows playback through the bundled mpv executable and its local
//! named-pipe JSON IPC. Movirune remains the authorization boundary: local
//! paths are validated, remote URLs pass through the pinned loopback transport
//! in `movirune-mpv`, and P2P URLs are loopback capabilities from `p2p`.
use serde_json::{Value, json};
use std::{
    collections::VecDeque,
    fs::{File, OpenOptions},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

static ACTIVE: Mutex<Option<Active>> = Mutex::new(None);
static START_GENERATION: AtomicU64 = AtomicU64::new(1);
static NEXT_SESSION: AtomicU64 = AtomicU64::new(1);
static DIAGNOSTICS: Mutex<VecDeque<Value>> = Mutex::new(VecDeque::new());

struct Pipe {
    file: File,
    pending: Vec<u8>,
    next_id: u64,
}
impl Pipe {
    fn connect(path: &str) -> io::Result<Self> {
        let deadline = Instant::now() + Duration::from_secs(3);
        loop {
            match OpenOptions::new().read(true).write(true).open(path) {
                Ok(file) => {
                    return Ok(Self {
                        file,
                        pending: Vec::new(),
                        next_id: 1,
                    });
                }
                Err(error) if Instant::now() < deadline => {
                    let _ = error;
                    thread::sleep(Duration::from_millis(15));
                }
                Err(error) => return Err(error),
            }
        }
    }
    fn send(&mut self, args: Vec<Value>) -> io::Result<Value> {
        let id = self.next_id;
        self.next_id += 1;
        let request = json!({"command": args, "request_id": id});
        let mut bytes = serde_json::to_vec(&request).map_err(io::Error::other)?;
        bytes.push(b'\n');
        self.file.write_all(&bytes)?;
        self.file.flush()?;
        let deadline = Instant::now() + Duration::from_secs(8);
        loop {
            if let Some(newline) = self.pending.iter().position(|byte| *byte == b'\n') {
                let line: Vec<u8> = self.pending.drain(..=newline).collect();
                let Ok(value) = serde_json::from_slice::<Value>(&line) else {
                    continue;
                };
                if value.get("request_id").and_then(Value::as_u64) != Some(id) {
                    continue;
                }
                if value
                    .get("error")
                    .and_then(Value::as_str)
                    .is_some_and(|error| error != "success")
                {
                    return Err(io::Error::other(
                        value
                            .get("error")
                            .and_then(Value::as_str)
                            .unwrap_or("mpv command failed")
                            .to_string(),
                    ));
                }
                return Ok(value.get("data").cloned().unwrap_or(Value::Null));
            }
            if Instant::now() > deadline {
                return Err(io::Error::new(io::ErrorKind::TimedOut, "mpv IPC timed out"));
            }
            let available = pipe_available(&self.file)?;
            if available == 0 {
                thread::sleep(Duration::from_millis(4));
                continue;
            }
            let mut chunk = [0u8; 8192];
            let count = self.file.read(&mut chunk)?;
            if count == 0 {
                return Err(io::Error::new(
                    io::ErrorKind::UnexpectedEof,
                    "mpv IPC closed",
                ));
            }
            if self.pending.len() + count > 1024 * 1024 {
                return Err(io::Error::other("mpv IPC response too large"));
            }
            self.pending.extend_from_slice(&chunk[..count]);
        }
    }
    fn command(&mut self, args: &[&str]) -> io::Result<Value> {
        self.send(
            args.iter()
                .map(|arg| Value::String((*arg).to_string()))
                .collect(),
        )
    }
    fn property(&mut self, name: &str) -> Option<Value> {
        self.send(vec![json!("get_property"), json!(name)]).ok()
    }
    fn set_property(&mut self, name: &str, value: Value) -> io::Result<()> {
        self.send(vec![json!("set_property"), json!(name), value])
            .map(|_| ())
    }
}

fn pipe_available(file: &File) -> io::Result<u32> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::System::Pipes::PeekNamedPipe;
    let mut available = 0u32;
    let ok = unsafe {
        PeekNamedPipe(
            file.as_raw_handle() as _,
            std::ptr::null_mut(),
            0,
            std::ptr::null_mut(),
            &mut available,
            std::ptr::null_mut(),
        )
    };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(available)
}

struct Active {
    child: Child,
    pipe: Pipe,
    session: u64,
    transport: String,
    _stream: Option<movirune_mpv::Stream>,
    started: Instant,
    first_frame_emitted: bool,
}

fn record_event(stage: &str, code: &str, detail: &str, recoverable: bool) -> String {
    let payload =
        json!({"stage": stage, "code": code, "message": detail, "recoverable": recoverable});
    if let Ok(mut recent) = DIAGNOSTICS.lock() {
        recent.push_back(payload.clone());
        while recent.len() > 40 {
            recent.pop_front();
        }
    }
    format!("PLAYER_ERROR|{payload}")
}
pub fn record_startup_failure(
    _app: &tauri::AppHandle,
    stage: &str,
    code: &str,
    detail: &str,
    recoverable: bool,
    _transport: Option<&str>,
    _session: Option<u64>,
) -> String {
    record_event(stage, code, detail, recoverable)
}
pub fn recent_startup_diagnostics() -> Vec<Value> {
    DIAGNOSTICS
        .lock()
        .map(|items| items.iter().cloned().collect())
        .unwrap_or_default()
}
pub fn error_detail(raw: &str) -> String {
    raw.strip_prefix("PLAYER_ERROR|").unwrap_or(raw).to_string()
}
pub fn is_structured_error(raw: &str) -> bool {
    raw.starts_with("PLAYER_ERROR|")
}
pub fn error_recoverable(raw: &str) -> bool {
    raw.strip_prefix("PLAYER_ERROR|")
        .and_then(|v| serde_json::from_str::<Value>(v).ok())
        .and_then(|v| v["recoverable"].as_bool())
        .unwrap_or(false)
}
#[allow(dead_code)]
pub fn prepare_transition() {}
#[tauri::command]
pub fn player_ui_info(_info: serde_json::Value) -> Result<(), String> {
    Ok(())
}
pub fn active() -> bool {
    ACTIVE.lock().map(|slot| slot.is_some()).unwrap_or(false)
}
#[allow(dead_code)]
pub fn cancel_pending() {
    START_GENERATION.fetch_add(1, Ordering::AcqRel);
}
pub fn shutdown(_window: &tauri::WebviewWindow) {
    START_GENERATION.fetch_add(1, Ordering::AcqRel);
    if let Ok(mut slot) = ACTIVE.lock() {
        *slot = None;
    }
}

fn resolve_mpv() -> Result<PathBuf, String> {
    let exe = std::env::current_exe()
        .map_err(|_| "Movirune executable path is unavailable.".to_string())?;
    let dir = exe
        .parent()
        .ok_or_else(|| "Movirune executable directory is unavailable.".to_string())?;
    for candidate in [
        dir.join("mpv.exe"),
        dir.join("mpv").join("mpv.exe"),
        dir.join("resources").join("mpv.exe"),
        dir.join("resources").join("mpv").join("mpv.exe"),
    ] {
        if candidate.is_file() {
            return Ok(candidate);
        }
    }
    Err("Bundled mpv playback engine is missing from this Movirune installation.".to_string())
}

fn valid_media_path(path: &Path) -> Result<PathBuf, String> {
    if !path.is_absolute() {
        return Err("Local media path must be absolute.".into());
    }
    let ext = path
        .extension()
        .and_then(|v| v.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !matches!(
        ext.as_str(),
        "mp4" | "m4v" | "mov" | "mkv" | "webm" | "avi" | "ts"
    ) {
        return Err("Unsupported local media format.".into());
    }
    let canonical = path
        .canonicalize()
        .map_err(|_| "Local media file is unavailable.".to_string())?;
    if !canonical.is_file() {
        return Err("Local media path is not a file.".into());
    }
    Ok(canonical)
}

fn valid_loopback(raw: &str) -> Result<&str, String> {
    if raw.len() > 2048
        || !raw.starts_with("http://127.0.0.1:")
        || raw.chars().any(|c| c.is_control() || c == ' ')
    {
        return Err("P2P capability URL is invalid.".into());
    }
    Ok(raw)
}

fn emitted_window(
    window: &tauri::WebviewWindow,
    stage: &str,
    started: Instant,
    detail: &str,
    launch_id: Option<u64>,
) {
    use tauri::Emitter as _;
    let _ = window.emit(
        "movirune-player-stage",
        json!({
            "stage": stage,
            "elapsedMs": started.elapsed().as_millis().min(u128::from(u64::MAX)) as u64,
            "detail": detail,
            "launchId": launch_id,
        }),
    );
}

#[allow(clippy::too_many_arguments)]
fn start_mpv(
    window: &tauri::WebviewWindow,
    source: &str,
    ext: Option<&str>,
    transport: &str,
    start: u32,
    hwdec: Option<&str>,
    launch_id: Option<u64>,
    stream: Option<movirune_mpv::Stream>,
    started: Instant,
) -> Result<u64, String> {
    if active() {
        return Err(record_event(
            "session_lock",
            "session_already_active",
            "Another playback session is already active.",
            false,
        ));
    }
    let mpv = resolve_mpv()?;
    let token = START_GENERATION.load(Ordering::Acquire) + 1;
    START_GENERATION.store(token, Ordering::Release);
    let session = NEXT_SESSION.fetch_add(1, Ordering::Relaxed);
    let pipe_name = format!(r"\\.\pipe\movirune-mpv-{}-{}", std::process::id(), session);
    let hwdec = match hwdec.unwrap_or("auto-safe") {
        "no" => "no",
        "nvdec-copy" | "nvdec" | "cuda-copy" | "cuda" => "d3d11va-copy",
        _ => "auto-safe",
    };
    let mut command = Command::new(&mpv);
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .args([
            "--no-config",
            "--load-scripts=no",
            "--ytdl=no",
            "--no-resume-playback",
            "--no-save-position-on-quit",
            "--sub-auto=no",
            "--audio-file-auto=no",
            "--ordered-chapters=no",
            "--cover-art-auto=no",
            &format!("--hwdec={hwdec}"),
            "--title=Movirune",
            "--force-window=yes",
            "--osc=yes",
            "--keep-open=no",
            "--idle=no",
            &format!("--start={}", start.min(31536000)),
            &format!("--input-ipc-server={pipe_name}"),
        ]);
    if let Some(ext) = ext {
        match ext {
            "mp4" | "m4v" | "mov" => {
                command.args([
                    "--demuxer=lavf",
                    "--demuxer-lavf-format=mov",
                    "--demuxer-lavf-o=enable_drefs=0",
                ]);
            }
            "mkv" => {
                command.args(["--demuxer=lavf", "--demuxer-lavf-format=matroska"]);
            }
            "webm" => {
                command.args(["--demuxer=lavf", "--demuxer-lavf-format=webm"]);
            }
            "avi" => {
                command.args(["--demuxer=lavf", "--demuxer-lavf-format=avi"]);
            }
            "ts" | "mpegts" | "m2ts" => {
                command.args(["--demuxer=lavf", "--demuxer-lavf-format=mpegts"]);
            }
            "adaptive" => {
                command.args([
                    "--access-references=yes",
                    "--stream-lavf-o=protocol_whitelist=\"http,crypto,tcp\"",
                ]);
            }
            _ => {}
        }
    }
    if transport != "local-file" {
        command.args(["--demuxer-max-bytes=8MiB", "--demuxer-max-back-bytes=2MiB"]);
    }
    command.arg("--").arg(source);
    emitted_window(
        window,
        "engine_init",
        started,
        "Starting bundled mpv playback engine",
        launch_id,
    );
    let child = command.spawn().map_err(|_| {
        record_event(
            "libmpv_init",
            "mpv_start_failed",
            "Bundled mpv playback engine could not start.",
            false,
        )
    })?;
    let mut child = child;
    let pipe = match Pipe::connect(&pipe_name) {
        Ok(pipe) => pipe,
        Err(_) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(record_event(
                "libmpv_init",
                "mpv_ipc_failed",
                "Bundled mpv IPC did not become ready.",
                true,
            ));
        }
    };
    if START_GENERATION.load(Ordering::Acquire) != token {
        let _ = child.kill();
        let _ = child.wait();
        return Err(record_event(
            "cancelled",
            "playback_cancelled_before_start",
            "Playback was cancelled before it started.",
            false,
        ));
    }
    *ACTIVE.lock().map_err(|_| {
        record_event(
            "session_lock",
            "session_lock_poisoned",
            "Player state unavailable.",
            false,
        )
    })? = Some(Active {
        child,
        pipe,
        session,
        transport: transport.to_string(),
        _stream: stream,
        started,
        first_frame_emitted: false,
    });
    emitted_window(
        window,
        "waiting_first_frame",
        started,
        "Waiting for the first decoded video frame",
        launch_id,
    );
    Ok(session)
}

pub fn play_on_with_launch(
    window: tauri::WebviewWindow,
    path: &Path,
    start: u32,
    hwdec: Option<&str>,
    launch_id: Option<u64>,
) -> Result<u64, String> {
    let started = Instant::now();
    emitted_window(
        &window,
        "source_validation",
        started,
        "Validating local media",
        launch_id,
    );
    let canonical = valid_media_path(path)
        .map_err(|e| record_event("local_prepare", "local_prepare_failed", &e, false))?;
    let ext = canonical
        .extension()
        .and_then(|v| v.to_str())
        .unwrap_or("mp4")
        .to_ascii_lowercase();
    emitted_window(
        &window,
        "source_ready",
        started,
        "Local media validated; starting native player",
        launch_id,
    );
    start_mpv(
        &window,
        &canonical.to_string_lossy(),
        Some(&ext),
        "local-file",
        start,
        hwdec,
        launch_id,
        None,
        started,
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
pub fn play_url_with_launch(
    window: tauri::WebviewWindow,
    url: &str,
    start: u32,
    hwdec: Option<&str>,
    launch_id: Option<u64>,
) -> Result<u64, String> {
    let started = Instant::now();
    emitted_window(
        &window,
        "source_validation",
        started,
        "Validating source URL and secure transport",
        launch_id,
    );
    let stream = movirune_mpv::Stream::open(url).map_err(|error| {
        record_event(
            "stream_prepare",
            "stream_prepare_failed",
            &format!("Unable to open stream: {error}"),
            true,
        )
    })?;
    let ext = stream.ext.to_string();
    let address = stream.address.clone();
    emitted_window(
        &window,
        "source_ready",
        started,
        "Source validated; starting native player",
        launch_id,
    );
    start_mpv(
        &window,
        &address,
        Some(&ext),
        if ext == "adaptive" {
            "adaptive"
        } else {
            "https-loopback"
        },
        start,
        hwdec,
        launch_id,
        Some(stream),
        started,
    )
}
#[allow(dead_code)]
pub fn play_url(
    window: tauri::WebviewWindow,
    url: &str,
    start: u32,
    hwdec: Option<&str>,
) -> Result<u64, String> {
    play_url_with_launch(window, url, start, hwdec, None)
}
pub fn play_local_url_with_launch(
    window: tauri::WebviewWindow,
    url: &str,
    ext: &str,
    start: u32,
    hwdec: Option<&str>,
    launch_id: Option<u64>,
) -> Result<u64, String> {
    let started = Instant::now();
    emitted_window(
        &window,
        "source_validation",
        started,
        "Validating local P2P capability stream",
        launch_id,
    );
    let source = valid_loopback(url)
        .map_err(|e| record_event("loopback_prepare", "loopback_prepare_failed", &e, false))?;
    let ext = ext.to_ascii_lowercase();
    if !matches!(
        ext.as_str(),
        "mp4" | "m4v" | "mkv" | "webm" | "mov" | "avi" | "ts"
    ) {
        return Err(record_event(
            "loopback_prepare",
            "loopback_prepare_failed",
            "Unsupported P2P media format.",
            false,
        ));
    }
    emitted_window(
        &window,
        "source_ready",
        started,
        "P2P stream validated; starting native player",
        launch_id,
    );
    start_mpv(
        &window,
        source,
        Some(&ext),
        "p2p-loopback",
        start,
        hwdec,
        launch_id,
        None,
        started,
    )
}

fn snapshot(active: &mut Active) -> Result<Option<Value>, String> {
    if let Ok(Some(status)) = active.child.try_wait() {
        if status.success() {
            return Ok(None);
        }
        return Err(record_event(
            "player_exit",
            "player_exit_failed",
            &format!("Bundled mpv exited with status {status}."),
            false,
        ));
    }
    let pos = active.pipe.property("time-pos").and_then(|v| v.as_f64());
    let duration = active.pipe.property("duration").and_then(|v| v.as_f64());
    let pause = active
        .pipe
        .property("pause")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let buffering = active
        .pipe
        .property("paused-for-cache")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let eof = active
        .pipe
        .property("eof-reached")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    if eof {
        return Ok(None);
    }
    let configured = active
        .pipe
        .property("vo-configured")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let width = active.pipe.property("width").and_then(|v| v.as_i64());
    let height = active.pipe.property("height").and_then(|v| v.as_i64());
    let seekable = active.pipe.property("seekable").and_then(|v| v.as_bool());
    let volume = active.pipe.property("volume").and_then(|v| v.as_f64());
    let mute = active
        .pipe
        .property("mute")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let speed = active.pipe.property("speed").and_then(|v| v.as_f64());
    let hw = active
        .pipe
        .property("hwdec-current")
        .and_then(|v| v.as_str().map(str::to_owned))
        .unwrap_or_default();
    let video_codec = active
        .pipe
        .property("video-codec")
        .and_then(|v| v.as_str().map(str::to_owned))
        .unwrap_or_default();
    let audio_codec = active
        .pipe
        .property("audio-codec-name")
        .and_then(|v| v.as_str().map(str::to_owned))
        .unwrap_or_default();
    let ao = active
        .pipe
        .property("current-ao")
        .and_then(|v| v.as_str().map(str::to_owned))
        .unwrap_or_default();
    let buffered = active
        .pipe
        .property("demuxer-cache-time")
        .and_then(|v| v.as_f64());
    let cache_speed = active.pipe.property("cache-speed").and_then(|v| v.as_f64());
    let dropped = active
        .pipe
        .property("frame-drop-count")
        .and_then(|v| v.as_i64())
        .and_then(|v| u64::try_from(v).ok());
    let bitrate = active
        .pipe
        .property("video-bitrate")
        .and_then(|v| v.as_f64());
    let subtitle_delay = active.pipe.property("sub-delay").and_then(|v| v.as_f64());
    let audio_delay = active.pipe.property("audio-delay").and_then(|v| v.as_f64());
    let tracks = active.pipe.property("track-list").and_then(|value| value.as_array().cloned()).unwrap_or_default().into_iter().filter_map(|track| {
        let kind = track["type"].as_str()?;
        if !matches!(kind, "audio" | "sub") { return None; }
        let id = track["id"].as_u64()?;
        Some(json!({
            "id": id, "kind": kind,
            "title": track["title"].as_str().unwrap_or("").chars().filter(|c| !c.is_control()).take(64).collect::<String>(),
            "language": track["lang"].as_str().unwrap_or("").chars().filter(|c| !c.is_control()).take(32).collect::<String>(),
            "codec": track["codec"].as_str().unwrap_or("").chars().filter(|c| !c.is_control()).take(32).collect::<String>(),
            "channels": track["demux-channel-count"].as_u64(),
            "layout": track["demux-channels"].as_str().unwrap_or(""),
            "selected": track["selected"] == true,
            "default": track["default"] == true,
            "forced": track["forced"] == true,
            "external": track["external"] == true,
        }))
    }).collect::<Vec<_>>();
    let chapters = active.pipe.property("chapter-list").and_then(|value| value.as_array().cloned()).unwrap_or_default().into_iter().filter_map(|chapter| {
        let time = chapter["time"].as_f64()?;
        if !time.is_finite() || time < 0.0 { return None; }
        Some(json!({"title": chapter["title"].as_str().unwrap_or("Chapter").chars().filter(|c| !c.is_control()).take(120).collect::<String>(), "time": time}))
    }).take(200).collect::<Vec<_>>();
    let audio_only = !tracks.iter().any(|track| track["kind"] == "audio")
        && !tracks.iter().any(|track| track["kind"] == "sub");
    let has_video = width.unwrap_or(0) > 0 && height.unwrap_or(0) > 0;
    let first_frame = configured && (has_video || audio_only) && (pos.is_some() || audio_only);
    if first_frame {
        active.first_frame_emitted = true;
    }
    let state = if eof {
        "ended"
    } else if buffering {
        "buffering"
    } else if pause {
        "paused"
    } else if first_frame {
        "playing"
    } else if pos.is_some() || configured {
        "ready"
    } else {
        "initializing"
    };
    let startup_ms = active.started.elapsed().as_millis() as u64;
    Ok(Some(json!({
        "embedded": false,
        "session": active.session,
        "state": state,
        "transport": active.transport,
        "video_codec": video_codec,
        "pixel_format": "", "primaries": "", "gamma": "", "color_matrix": "",
        "display_fps": null, "audio_channels": null, "audio_rate": null, "audio_layout": "",
        "tracks": tracks, "chapters": chapters,
        "subtitle_delay": subtitle_delay, "audio_delay": audio_delay,
        "buffered": buffered, "ao": ao,
        "paused": pause, "muted": mute, "buffering": buffering,
        "position": pos, "duration": duration, "volume": volume, "speed": speed,
        "hw": hw, "video": "", "audio": audio_codec, "audio_codec": audio_codec,
        "width": width, "height": height, "fps": null, "dropped": dropped,
        "bitrate": bitrate, "audio_device": "", "audio_devices": [],
        "subtitle_font_size": null, "subtitle_position": null,
        "first_frame": first_frame, "rebuffering": buffering && first_frame,
        "media_kind": if audio_only { "audio" } else { "video" },
        "video_configured": configured,
        "video_width": width, "video_height": height,
        "surface_status": if first_frame { "mpv-native-window frame=presented" } else { "mpv-native-window frame=waiting" },
        "gl_vendor": "", "gl_renderer": "mpv-native-window", "gl_version": "",
        "seekable": seekable,
        "panscan": null, "video_zoom": null, "cache_speed": cache_speed,
        "startup_ms": startup_ms,
        "first_frame_ms": if first_frame { Some(startup_ms) } else { None },
        "prepare_ms": null, "engine_init_ms": null, "surface_attach_ms": null, "loadfile_ms": null,
        "error": null, "diagnostics": [],
    })))
}

pub fn control_json(
    _window: &tauri::WebviewWindow,
    action: &Value,
    session: Option<u64>,
) -> Result<Option<Value>, String> {
    let mut slot = ACTIVE
        .lock()
        .map_err(|_| "Native player state is unavailable.".to_string())?;
    let Some(active) = slot.as_mut() else {
        return Ok(None);
    };
    if session.is_some_and(|expected| expected != 0 && expected != active.session) {
        return Ok(None);
    }
    if action.as_str() == Some("status") {
        match snapshot(active) {
            Ok(Some(value)) => return Ok(Some(value)),
            Ok(None) => {
                *slot = None;
                return Ok(None);
            }
            Err(error) => {
                *slot = None;
                return Err(error);
            }
        }
    }
    if action.as_str() == Some("stop") {
        *slot = None;
        return Ok(None);
    }
    if action.as_str() == Some("loadSubtitle") {
        return snapshot(active);
    }
    let result = if let Some(name) = action.as_str() {
        match name {
            "pause" => active.pipe.command(&["cycle", "pause"]),
            "mute" => active.pipe.command(&["cycle", "mute"]),
            "fullscreen" => active.pipe.command(&["cycle", "fullscreen"]),
            "audio" => active.pipe.command(&["cycle", "audio"]),
            "subtitle" => active.pipe.command(&["cycle", "sub"]),
            _ => Ok(Value::Null),
        }
    } else if let Some(object) = action.as_object() {
        if let Some(value) = object.get("seek").and_then(Value::as_u64) {
            active
                .pipe
                .command(&["seek", &value.min(31536000).to_string(), "absolute"])
        } else if let Some(value) = object.get("volume").and_then(Value::as_u64) {
            active
                .pipe
                .set_property("volume", json!(value.min(100)))
                .map(|_| Value::Null)
        } else if let Some(value) = object.get("speed").and_then(Value::as_f64) {
            active
                .pipe
                .set_property("speed", json!(value.clamp(0.25, 3.0)))
                .map(|_| Value::Null)
        } else if let Some(value) = object.get("audioTrack").and_then(Value::as_u64) {
            active
                .pipe
                .set_property("aid", json!(value.min(65535)))
                .map(|_| Value::Null)
        } else if let Some(value) = object.get("subtitleTrack").and_then(Value::as_u64) {
            active
                .pipe
                .set_property(
                    "sid",
                    if value == 0 {
                        json!("no")
                    } else {
                        json!(value.min(65535))
                    },
                )
                .map(|_| Value::Null)
        } else if let Some(value) = object.get("subtitleDelay").and_then(Value::as_i64) {
            active
                .pipe
                .set_property(
                    "sub-delay",
                    json!(value.clamp(-60000, 60000) as f64 / 1000.0),
                )
                .map(|_| Value::Null)
        } else if let Some(value) = object.get("audioDelay").and_then(Value::as_i64) {
            active
                .pipe
                .set_property(
                    "audio-delay",
                    json!(value.clamp(-10000, 10000) as f64 / 1000.0),
                )
                .map(|_| Value::Null)
        } else if let Some(value) = object.get("fontSize").and_then(Value::as_u64) {
            active
                .pipe
                .set_property("sub-font-size", json!(value.clamp(18, 72)))
                .map(|_| Value::Null)
        } else if let Some(value) = object.get("subtitlePosition").and_then(Value::as_u64) {
            active
                .pipe
                .set_property("sub-pos", json!(value.clamp(50, 100)))
                .map(|_| Value::Null)
        } else if let Some(value) = object.get("subtitleColor").and_then(Value::as_u64) {
            let color = ["#FFFFFFFF", "#FFFF80FF", "#80FFFFFF"]
                .get(value as usize)
                .unwrap_or(&"#FFFFFFFF");
            active
                .pipe
                .set_property("sub-color", json!(color))
                .map(|_| Value::Null)
        } else if let Some(value) = object.get("subtitleOutline").and_then(Value::as_u64) {
            active
                .pipe
                .set_property("sub-border-size", json!(value.min(6)))
                .map(|_| Value::Null)
        } else if let Some(value) = object.get("subtitleBackground").and_then(Value::as_u64) {
            active
                .pipe
                .set_property(
                    "sub-back-color",
                    json!(format!("#000000{:02X}", value.clamp(0, 100) * 255 / 100)),
                )
                .map(|_| Value::Null)
        } else if let Some(value) = object.get("zoom").and_then(Value::as_u64) {
            active
                .pipe
                .set_property(
                    "video-zoom",
                    json!((value.clamp(100, 300) as f64 / 100.0).log2()),
                )
                .map(|_| Value::Null)
        } else if let Some(value) = object.get("aspect").and_then(Value::as_u64) {
            let aspect = [-2.0, 16.0 / 9.0, 4.0 / 3.0, 2.39]
                .get(value as usize)
                .copied()
                .unwrap_or(-2.0);
            active
                .pipe
                .set_property("video-aspect-override", json!(aspect))
                .map(|_| Value::Null)
        } else if let Some(value) = object.get("aspectMode").and_then(Value::as_u64) {
            let _ = value;
            Ok(Value::Null)
        } else if let Some(value) = object.get("hwdec").and_then(Value::as_u64) {
            let hw = match value {
                0 => "auto-safe",
                2 => "d3d11va-copy",
                _ => "no",
            };
            active
                .pipe
                .set_property("hwdec", json!(hw))
                .map(|_| Value::Null)
        } else if let Some(value) = object.get("audioDevice").and_then(Value::as_str) {
            active
                .pipe
                .set_property("audio-device", json!(value))
                .map(|_| Value::Null)
        } else {
            Ok(Value::Null)
        }
    } else {
        Ok(Value::Null)
    };
    result.map(|_| None).map_err(|error| {
        record_event(
            "player_control",
            "player_control_failed",
            &error.to_string(),
            true,
        )
    })
}

pub fn load_subtitle_url(url: &str) -> Result<bool, String> {
    let text = movirune_mpv::fetch_subtitle(url)
        .map_err(|error| record_event("subtitle", "subtitle_failed", &error.to_string(), true))?;
    let mut slot = ACTIVE
        .lock()
        .map_err(|_| "Native player state is unavailable.".to_string())?;
    let Some(active) = slot.as_mut() else {
        return Ok(false);
    };
    let mut random = [0u8; 12];
    getrandom::fill(&mut random).map_err(|_| "Subtitle storage unavailable.".to_string())?;
    let name: String = random.iter().map(|byte| format!("{byte:02x}")).collect();
    let path = std::env::temp_dir().join(format!("movirune-{name}.srt"));
    OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&path)
        .and_then(|mut file| file.write_all(text.as_bytes()))
        .map_err(|_| "Subtitle file could not be stored.".to_string())?;
    let result = active
        .pipe
        .send(vec![
            json!("sub-add"),
            json!(path.to_string_lossy()),
            json!("select"),
        ])
        .map(|_| true)
        .map_err(|error| error.to_string());
    let _ = std::fs::remove_file(&path);
    result
}

pub fn choose_local_file() -> Option<PathBuf> {
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::UI::Controls::Dialogs::{
        GetOpenFileNameW, OFN_FILEMUSTEXIST, OFN_NOCHANGEDIR, OFN_PATHMUSTEXIST, OPENFILENAMEW,
    };
    let mut buffer = vec![0u16; 32768];
    let filter: Vec<u16> =
        "Video files\0*.mp4;*.m4v;*.mov;*.mkv;*.webm;*.avi;*.ts\0All files\0*.*\0\0"
            .encode_utf16()
            .collect();
    let mut dialog = OPENFILENAMEW {
        lStructSize: std::mem::size_of::<OPENFILENAMEW>() as u32,
        lpstrFilter: filter.as_ptr(),
        lpstrFile: buffer.as_mut_ptr(),
        nMaxFile: buffer.len() as u32,
        Flags: OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR,
        ..Default::default()
    };
    let ok = unsafe { GetOpenFileNameW(&mut dialog) };
    if ok == 0 {
        return None;
    }
    let len = buffer.iter().position(|value| *value == 0).unwrap_or(0);
    let wide: Vec<u16> = buffer[..len].to_vec();
    Some(PathBuf::from(std::ffi::OsString::from_wide(&wide)))
}
