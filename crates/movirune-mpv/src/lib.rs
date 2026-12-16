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
    if !path.is_absolute()
        || !path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("mp4"))
    {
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
    if &head[4..8] != b"ftyp" {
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

fn player(file: File) -> Command {
    let mut c = desktop("/usr/bin/mpv");
    c.stdin(file).stdout(Stdio::null()).args([
        "--no-config",
        "--load-scripts=no",
        "--ytdl=no",
        "--no-resume-playback",
        "--no-save-position-on-quit",
        "--demuxer=lavf",
        "--demuxer-lavf-format=mov",
        "--demuxer-lavf-o=enable_drefs=0",
        "--no-sub-auto",
        "--audio-file-auto=no",
        "--no-ordered-chapters",
        "--access-references=no",
        "--cover-art-auto=no",
        "--hwdec=auto-safe",
        "--title=Movirune",
        "/proc/self/fd/0",
    ]);
    c
}

/// Opens one trusted OS picker and waits for a separate player window to close.
/// No caller-provided path, URL, options or shell. False means cancelled.
pub fn choose_and_play() -> io::Result<bool> {
    let pick = desktop("/usr/bin/zenity")
        .args([
            "--file-selection",
            "--title=Open authorized MP4",
            "--file-filter=MP4 | *.mp4 *.MP4",
        ])
        .stdin(Stdio::null())
        .output()?;
    if pick.status.code() == Some(1) {
        return Ok(false);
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
    if !player(file).status()?.success() {
        return Err(io::Error::other("player failed"));
    }
    Ok(true)
}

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
#[ignore = "requires system mpv and a local MP4"]
fn native_mp4() {
    let path = std::env::var_os("MOVIRUNE_TEST_MP4").unwrap();
    let file = selected(Path::new(&path)).unwrap();
    let status = player(file)
        .args(["--vo=null", "--no-audio", "--frames=3"])
        .status()
        .unwrap();
    assert!(status.success());
}
