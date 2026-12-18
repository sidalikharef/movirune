//! Local-only subtitle import. Only a native picker can supply the path.
use super::{PICKER, desktop};
use std::{
    fs::{File, OpenOptions},
    io::{self, Read, Write},
    os::unix::fs::OpenOptionsExt,
    path::{Path, PathBuf},
    process::Stdio,
};

fn invalid() -> io::Error {
    io::ErrorKind::InvalidData.into()
}

fn timestamp(s: &str) -> Option<u32> {
    let digit = |i: usize| {
        s.as_bytes()
            .get(i)
            .copied()
            .filter(u8::is_ascii_digit)
            .map(|d| u32::from(d - b'0'))
    };
    if s.len() != 12
        || s.as_bytes()[2] != b':'
        || s.as_bytes()[5] != b':'
        || s.as_bytes()[8] != b','
    {
        return None;
    }
    let h = digit(0)? * 10 + digit(1)?;
    let m = digit(3)? * 10 + digit(4)?;
    let sec = digit(6)? * 10 + digit(7)?;
    if m >= 60 || sec >= 60 {
        return None;
    }
    Some(((h * 60 + m) * 60 + sec) * 1000 + digit(9)? * 100 + digit(10)? * 10 + digit(11)?)
}

// Keep the initial format deliberately narrow. No ASS overrides, rich text,
// playlists, NULs, alternate streams or unbounded individual cues.
fn validate(body: &str) -> io::Result<()> {
    if body.is_empty()
        || body.contains(['<', '{', '}', '\\'])
        || body.chars().any(|c| c.is_control() && c != '\n')
    {
        return Err(invalid());
    }
    for (index, cue) in body.split("\n\n").enumerate() {
        let mut lines = cue.lines();
        if index >= 20000
            || cue.len() > 4096
            || lines.next().and_then(|s| s.parse::<u32>().ok()).is_none()
        {
            return Err(invalid());
        }
        let (from, to) = lines
            .next()
            .and_then(|s| s.split_once(" --> "))
            .ok_or_else(invalid)?;
        if timestamp(from).ok_or_else(invalid)? >= timestamp(to).ok_or_else(invalid)?
            || lines.next().is_none()
        {
            return Err(invalid());
        }
    }
    Ok(())
}

pub(super) struct Subtitle(pub(super) PathBuf);
impl Drop for Subtitle {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

pub(super) fn read(path: &Path) -> io::Result<Subtitle> {
    if !path.is_absolute()
        || !path
            .extension()
            .is_some_and(|s| s.eq_ignore_ascii_case("srt"))
    {
        return Err(invalid());
    }
    let f = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)?;
    if !f.metadata()?.is_file() {
        return Err(invalid());
    }
    const LIMIT: usize = 1024 * 1024;
    let mut text = String::new();
    f.take(LIMIT as u64 + 1).read_to_string(&mut text)?;
    if text.len() > LIMIT {
        return Err(invalid());
    }
    let clean = text.trim_start_matches('\u{feff}').replace("\r\n", "\n");
    let clean = clean.trim_end_matches('\n');
    validate(clean)?;
    // Snapshot exactly the validated content, never reopen the user's selection in mpv.
    let mut random = [0; 16];
    File::open("/dev/urandom")?.read_exact(&mut random)?;
    let path = Path::new("/tmp").join(format!("movirune-{:032x}.srt", u128::from_le_bytes(random)));
    let mut out = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&path)?;
    let guard = Subtitle(path);
    writeln!(out, "{clean}")?;
    Ok(guard)
}
pub(super) fn choose() -> io::Result<Option<Subtitle>> {
    let _picker = PICKER.try_lock().map_err(|_| io::ErrorKind::WouldBlock)?;
    let result = desktop("/usr/bin/zenity")
        .args([
            "--file-selection",
            "--title=Open plain UTF-8 subtitles",
            "--file-filter=SubRip | *.srt *.SRT",
        ])
        .stdin(Stdio::null())
        .output()?;
    if result.status.code() == Some(1) {
        return Ok(None);
    }
    if !result.status.success() {
        return Err(invalid());
    }
    let raw = std::str::from_utf8(&result.stdout)
        .map_err(|_| invalid())?
        .trim_end_matches('\n');
    if raw.chars().any(char::is_control) {
        return Err(invalid());
    }
    read(Path::new(raw)).map(Some)
}

#[test]
fn plain_subrip_only() {
    let cue = "1\n00:00:01,000 --> 00:00:02,500\n";
    assert!(validate(&format!("{cue}Bonjour !")).is_ok());
    for bad in [
        "#EXTM3U\nhttp://localhost",
        "1\n00:99:00,000 --> 00:00:01,500\na",
        "1\n00:00:03,000 --> 00:00:01,500\na",
        "[Script Info]",
    ] {
        assert!(validate(bad).is_err())
    }
    for body in ["<script>", "{\\p1}", "a\0", &"a".repeat(4096)] {
        assert!(validate(&format!("{cue}{body}")).is_err())
    }
}
