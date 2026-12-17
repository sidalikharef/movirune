//! Linux external mpv adapter for explicitly selected local MP4 files.
#![cfg(target_os = "linux")]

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
            c.stdin(file).args(["--demuxer=lavf", "/proc/self/fd/0"]);
        }
        _ => return Err(io::ErrorKind::InvalidInput.into()),
    }
    Ok(c)
}
fn safe_stream(raw: &str) -> io::Result<String> {
    let lower = raw.to_ascii_lowercase();
    if !lower.starts_with("https://")
        || raw.contains(['\n', '\r', '\0', ' '])
        || raw.contains('@')
        || raw.contains('#')
    {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let rest = &raw[8..];
    let hostport = rest.split('/').next().unwrap_or("");
    let host = hostport
        .split(':')
        .next()
        .unwrap_or("")
        .trim_end_matches('.');
    let port = hostport.split(':').nth(1);
    if host.is_empty()
        || host.eq_ignore_ascii_case("localhost")
        || host.ends_with(".local")
        || host.ends_with(".internal")
    {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    if let Ok(ip) = host.parse::<std::net::IpAddr>() {
        let ok = match ip {
            std::net::IpAddr::V4(v4) => {
                !(v4.is_private()
                    || v4.is_loopback()
                    || v4.is_link_local()
                    || v4.is_unspecified()
                    || v4.is_multicast()
                    || (v4.octets()[0] == 100 && (64..=127).contains(&v4.octets()[1]))
                    || v4.octets()[0] == 0)
            }
            std::net::IpAddr::V6(_) => false,
        };
        if !ok {
            return Err(io::ErrorKind::InvalidInput.into());
        }
    } else {
        let ok = host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.')
            && host.contains('.')
            && host.parse::<f64>().is_err();
        if !ok {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        use std::net::ToSocketAddrs;
        let addrs = (host, 443u16)
            .to_socket_addrs()
            .map_err(|_| io::ErrorKind::InvalidInput)?;
        let mut any = false;
        for addr in addrs {
            any = true;
            match addr.ip() {
                std::net::IpAddr::V4(v4) => {
                    if v4.is_private()
                        || v4.is_loopback()
                        || v4.is_link_local()
                        || v4.is_unspecified()
                        || v4.is_multicast()
                        || (v4.octets()[0] == 100 && (64..=127).contains(&v4.octets()[1]))
                        || v4.octets()[0] == 0
                    {
                        return Err(io::ErrorKind::InvalidInput.into());
                    }
                }
                std::net::IpAddr::V6(_) => return Err(io::ErrorKind::InvalidInput.into()),
            }
        }
        if !any {
            return Err(io::ErrorKind::InvalidInput.into());
        }
    }
    if !(port.is_none() || port == Some("443")) {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    Ok(raw.to_string())
}
fn resume_arg(start: u32) -> io::Result<String> {
    if start > 31536000 {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    Ok(format!("--start={start}"))
}
fn stream_player(url: &str, start: u32) -> io::Result<Command> {
    let url = safe_stream(url)?;
    let resume = resume_arg(start)?;
    let mut c = base_player();
    c.args([
        "--network-timeout=10",
        "--http-max-redirects=0",
        "--load-unsafe-playlists=no",
        "--demuxer-max-bytes=67108864",
        "--demuxer-max-back-bytes=33554432",
    ]);
    c.arg(resume);
    c.arg("--");
    c.arg(url);
    Ok(c)
}
/// Starts a controlled player for an explicit HTTPS media URL. No shell/options.
pub fn play_url(url: &str, start: u32) -> io::Result<bool> {
    let _guard = PICKER.try_lock().map_err(|_| io::ErrorKind::WouldBlock)?;
    if control(Action::Status)?.is_some() {
        return Err(io::ErrorKind::AlreadyExists.into());
    }
    let mut slot = ACTIVE.lock().map_err(|_| io::Error::other("player lock"))?;
    let session = Player::start(stream_player(url, start)?)?;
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
    let mut slot = ACTIVE.lock().map_err(|_| io::Error::other("player lock"))?;
    let session = Player::start(player(file, start, &ext)?)?;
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

mod control;
use control::Player;
pub use control::{Action, Snapshot, control};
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
        assert!(safe_stream(url).is_err(), "{url}");
    }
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
