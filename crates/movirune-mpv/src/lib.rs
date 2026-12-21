//! Linux mpv adapter for authorized local media.
#![cfg(target_os = "linux")]
mod uosc;
pub use uosc::{license_notice, runtime as uosc_runtime, uosc_disabled};

use std::{
    fs::{File, OpenOptions},
    io::{self, Read, Seek},
    os::unix::fs::OpenOptionsExt,
    path::Path,
    process::{Command, Stdio},
};

fn selected(path: &Path) -> io::Result<File> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !path.is_absolute() || !matches!(ext.as_str(), "mp4" | "m4v" | "mkv" | "webm") {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let mut file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)?;
    if !file.metadata()?.is_file() {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let mut head = [0; 12];
    file.read_exact(&mut head)?;
    let ok = match ext.as_str() {
        "mp4" | "m4v" => &head[4..8] == b"ftyp",
        "mkv" | "webm" => &head[0..4] == b"\x1aE\xdf\xa3",
        _ => false,
    };
    if !ok {
        return Err(io::ErrorKind::InvalidData.into());
    }
    file.rewind()?;
    Ok(file)
}

fn desktop(program: &str) -> Command {
    let mut c = Command::new(program);
    c.env_clear().env("PATH", "/usr/bin:/bin");
    for k in [
        "DISPLAY",
        "WAYLAND_DISPLAY",
        "XAUTHORITY",
        "HOME",
        "LANG",
        "XDG_RUNTIME_DIR",
        "DBUS_SESSION_BUS_ADDRESS",
        "PULSE_SERVER",
        "XDG_DATA_DIRS",
    ] {
        if let Some(value) = std::env::var_os(k) {
            c.env(k, value);
        }
    }
    c.stderr(Stdio::null());
    c
}

fn base_player() -> Command {
    let mut c = desktop("/usr/bin/mpv");
    c.stdout(Stdio::null()).args([
        "--no-config",
        "--load-scripts=no",
        "--ytdl=no",
        "--no-resume-playback",
        "--no-save-position-on-quit",
        "--no-sub-auto",
        "--audio-file-auto=no",
        "--no-ordered-chapters",
        "--access-references=no",
        "--cover-art-auto=no",
        "--hwdec=auto-safe",
        "--title=Movirune",
    ]);
    c
}
fn player(file: File, start: u32, ext: &str) -> io::Result<Command> {
    let resume = resume_arg(start)?;
    let mut c = base_player();
    c.arg(resume);
    match ext {
        "mp4" | "m4v" => {
            c.stdin(file).args([
                "--demuxer=lavf",
                "--demuxer-lavf-format=mov",
                "--demuxer-lavf-o=enable_drefs=0",
                "/proc/self/fd/0",
            ]);
        }
        "mkv" | "webm" => {
            c.stdin(file).args([
                "--demuxer=lavf",
                "--demuxer-lavf-format=matroska",
                "/proc/self/fd/0",
            ]);
        }
        _ => return Err(io::ErrorKind::InvalidInput.into()),
    }
    Ok(c)
}
fn resume_value(start: u32) -> io::Result<String> {
    if start > 31536000 {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    Ok(start.to_string())
}
fn resume_arg(start: u32) -> io::Result<String> {
    Ok(format!("--start={}", resume_value(start)?))
}

fn remote_command(stream: &remote::Stream, start: u32) -> io::Result<Command> {
    let mut cmd = base_player();
    cmd.stdin(Stdio::null()).arg(resume_arg(start)?).args([
        "--demuxer=lavf",
        "--demuxer-max-bytes=8MiB",
        "--demuxer-max-back-bytes=2MiB",
        "--idle=once",
    ]);
    match stream.ext {
        "mp4" | "mov" => {
            cmd.args([
                "--demuxer-lavf-format=mov",
                "--demuxer-lavf-o=enable_drefs=0",
            ]);
        }
        "mkv" | "webm" => {
            cmd.arg("--demuxer-lavf-format=matroska");
        }
        "adaptive" => {
            // All adaptive requests must resolve through the loopback capability proxy;
            // nested references are allowed only for loopback http/crypto/tcp protocols.
            cmd.args([
                "--access-references=yes",
                "--stream-lavf-o=protocol_whitelist=\"http,crypto,tcp\"",
            ]);
        }
        _ => {}
    }
    Ok(cmd)
}
/// Validated media prepared for an in-process libmpv engine. The loopback
/// server or local file descriptor stays alive for the lifetime of this value.
pub struct PreparedStream {
    pub address: String,
    pub options: Vec<(String, String)>,
    _stream: Option<remote::Stream>,
    _file: Option<File>,
}
fn engine_base_options(start: u32) -> io::Result<Vec<(String, String)>> {
    let mut options: Vec<(String, String)> = [
        ("vo", "libmpv"),
        ("load-scripts", "no"),
        ("ytdl", "no"),
        ("resume-playback", "no"),
        ("save-position-on-quit", "no"),
        ("sub-auto", "no"),
        ("audio-file-auto", "no"),
        ("ordered-chapters", "no"),
        ("access-references", "no"),
        ("cover-art-auto", "no"),
        ("hwdec", "auto-safe"),
        ("title", "Movirune"),
        ("terminal", "no"),
        ("idle", "yes"),
        ("osc", "no"),
        ("osd-level", "0"),
        ("input-default-bindings", "no"),
        ("input-vo-keyboard", "no"),
        ("input-media-keys", "no"),
        ("pause", "no"),
        ("keep-open", "no"),
    ]
    .into_iter()
    .map(|(key, value)| (key.to_string(), value.to_string()))
    .collect();
    options.push(("start".to_string(), resume_value(start)?));
    Ok(options)
}
fn replace_option(options: &mut Vec<(String, String)>, key: &str, value: &str) {
    if let Some(item) = options.iter_mut().find(|(name, _)| name == key) {
        item.1 = value.to_string();
    } else {
        options.push((key.to_string(), value.to_string()));
    }
}
fn prepared_options(ext: &str) -> Vec<(String, String)> {
    let mut options = Vec::new();
    options.push(("demuxer".to_string(), "lavf".to_string()));
    match ext {
        "mp4" | "mov" => {
            options.push(("demuxer-lavf-format".to_string(), "mov".to_string()));
            options.push(("demuxer-lavf-o".to_string(), "enable_drefs=0".to_string()));
        }
        "mkv" | "webm" => {
            options.push(("demuxer-lavf-format".to_string(), "matroska".to_string()));
        }
        "adaptive" => {
            options.push(("access-references".to_string(), "yes".to_string()));
            options.push((
                "stream-lavf-o".to_string(),
                "protocol_whitelist=\"http,crypto,tcp\"".to_string(),
            ));
        }
        _ => {}
    }
    options
}
/// Prepare a user-authorized HTTPS progressive or adaptive URL for libmpv.
pub fn prepare_url(url: &str, start: u32) -> io::Result<PreparedStream> {
    let stream = remote::Stream::open(url)?;
    let mut options = engine_base_options(start)?;
    uosc::apply(&mut options)
        .map_err(|error| io::Error::new(error.kind(), format!("UOSC_INIT|{error}")))?;
    let ext = stream.ext;
    for (key, value) in prepared_options(ext) {
        replace_option(&mut options, &key, &value);
    }
    if ext != "adaptive" {
        replace_option(
            &mut options,
            "stream-lavf-o",
            "protocol_whitelist=\"http,tcp\"",
        );
    }
    let address = stream.address.clone();
    Ok(PreparedStream {
        address,
        options,
        _stream: Some(stream),
        _file: None,
    })
}
/// Prepare the native loopback capability URL generated by the P2P transport.
pub fn prepare_local_url(url: &str, ext: &str, start: u32) -> io::Result<PreparedStream> {
    let parsed = url::Url::parse(url).map_err(|_| io::ErrorKind::InvalidInput)?;
    if parsed.scheme() != "http"
        || parsed.host_str() != Some("127.0.0.1")
        || parsed.port().is_none()
        || parsed.path().len() < 8
    {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let ext: &'static str = match ext {
        "mp4" | "m4v" => "mp4",
        "mov" => "mov",
        "mkv" => "mkv",
        "webm" => "webm",
        "avi" => "avi",
        "ts" => "ts",
        _ => return Err(io::ErrorKind::InvalidInput.into()),
    };
    let stream = remote::Stream::trusted(url.to_owned(), ext);
    let mut options = engine_base_options(start)?;
    uosc::apply(&mut options)
        .map_err(|error| io::Error::new(error.kind(), format!("UOSC_INIT|{error}")))?;
    for (key, value) in prepared_options(ext) {
        replace_option(&mut options, &key, &value);
    }
    replace_option(
        &mut options,
        "stream-lavf-o",
        "protocol_whitelist=\"http,tcp\"",
    );
    let address = stream.address.clone();
    Ok(PreparedStream {
        address,
        options,
        _stream: Some(stream),
        _file: None,
    })
}
/// Open an authorized local file through an inherited descriptor path rather
/// than exposing a caller-supplied path argument to the player.
pub fn prepare_local(path: &Path, start: u32) -> io::Result<PreparedStream> {
    use std::os::fd::AsRawFd;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let file = selected(path)?;
    let address = format!("/proc/self/fd/{}", file.as_raw_fd());
    let mut options = engine_base_options(start)?;
    uosc::apply(&mut options)
        .map_err(|error| io::Error::new(error.kind(), format!("UOSC_INIT|{error}")))?;
    for (key, value) in prepared_options(&ext) {
        replace_option(&mut options, &key, &value);
    }
    Ok(PreparedStream {
        address,
        options,
        _stream: None,
        _file: Some(file),
    })
}
/// Validated external subtitle snapshot used by the in-process engine.
pub struct PreparedSubtitle(subtitle::Subtitle);
impl PreparedSubtitle {
    pub fn path(&self) -> &Path {
        &self.0.0
    }
}
pub fn fetch_remote_subtitle_file(url: &str) -> io::Result<PreparedSubtitle> {
    let text = remote::subtitle(url)?;
    Ok(PreparedSubtitle(subtitle::from_remote(&text)?))
}
pub fn pick_local_subtitle_file() -> io::Result<Option<PreparedSubtitle>> {
    Ok(subtitle::choose()?.map(PreparedSubtitle))
}

/// Fetch and install a validated remote subtitle into the active player.
pub fn load_remote_subtitle(url: &str) -> io::Result<Option<Snapshot>> {
    let text = remote::subtitle(url)?;
    control::load_subtitle_text(&text)
}

/// Open a restricted HTTPS resource. Only the native host selects the surface.
pub fn play_url(url: &str, start: u32, output: Output) -> io::Result<bool> {
    let _guard = PICKER.try_lock().map_err(|_| io::ErrorKind::WouldBlock)?;
    if control(Action::Status)?.is_some() {
        return Err(io::ErrorKind::AlreadyExists.into());
    }
    let stream = remote::Stream::open(url)?;
    let cmd = remote_command(&stream, start)?;
    launch(cmd, output, Some(stream))
}

/// Play a native-generated loopback capability URL (for example from the local
/// torrent transport). Only loopback HTTP capability URLs are accepted here.
pub fn play_local_url(url: &str, ext: &str, start: u32, output: Output) -> io::Result<bool> {
    let _guard = PICKER.try_lock().map_err(|_| io::ErrorKind::WouldBlock)?;
    if control(Action::Status)?.is_some() {
        return Err(io::ErrorKind::AlreadyExists.into());
    }
    let parsed = url::Url::parse(url).map_err(|_| io::ErrorKind::InvalidInput)?;
    if parsed.scheme() != "http"
        || parsed.host_str() != Some("127.0.0.1")
        || parsed.port().is_none()
        || parsed.path().len() < 8
    {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let ext: &'static str = match ext {
        "mp4" | "m4v" => "mp4",
        "mov" => "mov",
        "mkv" => "mkv",
        "webm" => "webm",
        "avi" => "avi",
        "ts" => "ts",
        _ => return Err(io::ErrorKind::InvalidInput.into()),
    };
    let stream = remote::Stream::trusted(url.to_owned(), ext);
    let cmd = remote_command(&stream, start)?;
    launch(cmd, output, Some(stream))
}

pub struct LocalPick {
    pub id: String,
    pub name: String,
    pub path: std::path::PathBuf,
}

pub fn choose_local() -> io::Result<Option<LocalPick>> {
    let pick = desktop("/usr/bin/zenity")
        .args([
            "--file-selection",
            "--title=Open local video",
            "--file-filter=Video | *.mp4 *.MP4 *.m4v *.M4V *.mkv *.MKV *.webm *.WEBM",
        ])
        .stdin(Stdio::null())
        .output()?;
    if pick.status.code() == Some(1) {
        return Ok(None);
    }
    if !pick.status.success() {
        return Err(io::Error::other("picker failed"));
    }
    let path = std::str::from_utf8(&pick.stdout).map_err(|_| io::ErrorKind::InvalidInput)?;
    let path = path.strip_suffix('\n').unwrap_or(path);
    if path.contains(['\n', '\r']) {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let file = selected(Path::new(path))?;
    drop(file);
    let canon = Path::new(path).canonicalize()?;
    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};
    let mut h = DefaultHasher::new();
    canon.hash(&mut h);
    let name = canon
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Local video")
        .to_string();
    let id = format!("local:{:016x}", h.finish());
    Ok(Some(LocalPick {
        id,
        name,
        path: canon,
    }))
}

pub fn play_path(path: &Path, start: u32) -> io::Result<bool> {
    play_on(path, start, Output::External)
}
/// Native destination. The webview never supplies a window handle.
#[derive(Default)]
pub enum Output {
    #[default]
    External,
    X11 {
        xid: libc::c_ulong,
        lease: std::sync::Arc<()>,
    },
}
/// Open the indexed file on a platform-owned surface or in an external window.
pub fn play_on(path: &Path, start: u32, output: Output) -> io::Result<bool> {
    let _guard = PICKER.try_lock().map_err(|_| io::ErrorKind::WouldBlock)?;
    if control(Action::Status)?.is_some() {
        return Err(io::ErrorKind::AlreadyExists.into());
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let file = selected(path)?;
    launch(player(file, start, &ext)?, output, None)
}
fn launch(mut cmd: Command, output: Output, stream: Option<remote::Stream>) -> io::Result<bool> {
    let mut slot = ACTIVE.lock().map_err(|_| io::Error::other("player lock"))?;

    if let Output::X11 { xid, .. } = &output {
        cmd.arg(format!("--wid={xid}")).args([
            "--vo=x11",
            "--no-input-default-bindings",
            "--no-osc",
        ]);
    }
    let mut session = Player::start(cmd)?;
    session.output = output;
    if let Some(stream) = stream {
        session.load(stream)?;
    }
    let pid = session.pid();
    *slot = Some(session);
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(std::time::Duration::from_secs(1));
            let Ok(mut slot) = ACTIVE.lock() else { break };
            match slot.as_mut() {
                Some(p) if p.pid() == pid => {
                    if p.finished() {
                        *slot = None;
                        break;
                    }
                }
                _ => break,
            }
        }
    });
    Ok(true)
}

/// Opens a trusted picker and starts a controlled, separate player window.
/// No caller-provided path, URL, options or shell. False means cancelled.
pub fn choose_and_play() -> io::Result<bool> {
    let Some(choice) = choose_local()? else {
        return Ok(false);
    };
    play_path(&choice.path, 0)
}

mod adaptive;
mod control;
mod lifecycle;
mod remote;
mod subtitle;
use control::Player;
pub use control::{Action, Snapshot, control};
pub use lifecycle::PlaybackState;

#[derive(serde::Serialize)]
pub struct Capabilities {
    pub local_media: bool,
    pub progressive_https: bool,
    pub hls: bool,
    pub dash: bool,
    pub seeking: bool,
    pub audio_tracks: bool,
    pub subtitle_tracks: bool,
    pub external_subtitles: bool,
    pub speed: bool,
    pub aspect_ratio: bool,
    pub hwdec_auto_safe: bool,
    pub hwdec_software: bool,
    pub fullscreen: bool,
    pub chapters: bool,
    pub picture_in_picture: bool,
    pub hdr_metadata: bool,
    pub wayland_embedded: bool,
}

pub fn capabilities() -> Capabilities {
    Capabilities {
        local_media: true,
        progressive_https: true,
        hls: false,
        dash: false,
        seeking: true,
        audio_tracks: true,
        subtitle_tracks: true,
        external_subtitles: true,
        speed: true,
        aspect_ratio: true,
        hwdec_auto_safe: true,
        hwdec_software: true,
        fullscreen: true,
        chapters: false,
        picture_in_picture: false,
        hdr_metadata: true,
        wayland_embedded: true,
    }
}
use std::sync::Mutex;
static ACTIVE: Mutex<Option<Player>> = Mutex::new(None);
static PICKER: Mutex<()> = Mutex::new(());

#[test]
fn rejects_non_media() {
    for path in [
        "https://example.org/test.mp4",
        "--script=x.mp4",
        "/dev/null",
        "/proc/self/status",
    ] {
        assert!(selected(Path::new(path)).is_err())
    }
}

#[test]
fn rejects_unsafe_streams() {
    for url in [
        "http://example.com/v.mp4",
        "https://localhost/v.mp4",
        "https://127.0.0.1/v.mp4",
        "https://169.254.169.254/v.mp4",
        "https://10.0.0.1/v.mp4",
        "https://user@example.com/v.mp4",
        "https://example.com:8080/v.mp4",
        "https://example.com/v.mp4#frag",
        "file:///etc/passwd",
    ] {
        assert!(play_url(url, 0, Output::External).is_err(), "{url}");
    }
}

#[test]
fn validates_direct_remote_urls() {
    assert!(remote::validate_destination("https://93.184.216.34/v.mp4").is_ok());
    assert!(remote::validate_destination("http://93.184.216.34/v.mp4").is_err());
    assert!(remote::validate_destination("https://localhost/v.mp4").is_err());
    assert!(remote::validate_destination("https://127.0.0.1/v.mp4").is_err());
    assert!(remote::validate_destination("https://10.0.0.1/v.mp4").is_err());
    assert!(remote::validate_destination("https://user@93.184.216.34/v.mp4").is_err());
    assert!(remote::validate_destination("https://93.184.216.34:8080/v.mp4").is_err());
    assert!(remote::validate_destination("https://93.184.216.34/v.mp4#f").is_err());
    assert!(remote::validate_destination("https://93.184.216.34/playlist.m3u8").is_ok());
}

#[test]
fn validates_resume_position() {
    assert_eq!(resume_arg(0).unwrap(), "--start=0");
    assert_eq!(resume_arg(42).unwrap(), "--start=42");
    assert!(resume_arg(31536001).is_err());
}

#[test]
#[ignore = "requires system mpv and a local MP4"]
fn native_mp4() {
    let path = std::env::var_os("MOVIRUNE_TEST_MP4").unwrap();
    let file = selected(Path::new(&path)).unwrap();
    let status = player(file, 0, "mp4")
        .unwrap()
        .args(["--vo=null", "--no-audio", "--frames=3"])
        .status()
        .unwrap();
    assert!(status.success());
}
