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
    snapshot(clean)
}

fn snapshot(clean: &str) -> io::Result<Subtitle> {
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

fn timestamp_text(ms: u32) -> String {
    let h = ms / 3_600_000;
    let m = ms / 60_000 % 60;
    let sec = ms / 1000 % 60;
    let frac = ms % 1000;
    format!("{h:02}:{m:02}:{sec:02},{frac:03}")
}
fn parse_clock(raw: &str) -> Option<u32> {
    let raw = raw.trim();
    let (main, frac) = raw.rsplit_once(['.', ','])?;
    let parts: Vec<&str> = main.split(':').collect();
    let (h, m, s) = match parts.as_slice() {
        [m, s] => (0u32, m.parse::<u32>().ok()?, s.parse::<u32>().ok()?),
        [h, m, s] => (h.parse().ok()?, m.parse().ok()?, s.parse().ok()?),
        _ => return None,
    };
    let frac = frac.trim();
    if frac.is_empty() || frac.len() > 3 || !frac.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let millis = match frac.len() {
        1 => frac.parse::<u32>().ok()? * 100,
        2 => frac.parse::<u32>().ok()? * 10,
        _ => frac.parse::<u32>().ok()?,
    };
    if m >= 60 || s >= 60 || h > 99 {
        return None;
    }
    Some(((h * 60 + m) * 60 + s) * 1000 + millis)
}
fn clean_text(raw: &str, markup: bool) -> String {
    let mut out = String::new();
    let mut chars = raw.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '{' {
            for inner in chars.by_ref() {
                if inner == '}' {
                    break;
                }
            }
            continue;
        }
        if markup && c == '<' {
            for inner in chars.by_ref() {
                if inner == '>' {
                    break;
                }
            }
            continue;
        }
        out.push(c);
    }
    let out = if markup {
        out.replace("&amp;", "&")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&nbsp;", " ")
            .replace("&quot;", "\"")
    } else {
        out
    };
    out.replace("\\N", "\n")
        .replace("\\n", "\n")
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}
fn push_cue(out: &mut String, count: &mut usize, a: u32, b: u32, text: &str) -> io::Result<()> {
    if *count >= 20000 || a >= b || text.is_empty() || text.len() > 4000 {
        return Err(invalid());
    }
    *count += 1;
    out.push_str(&format!(
        "{}\n{} --> {}\n{}\n\n",
        *count,
        timestamp_text(a),
        timestamp_text(b),
        text
    ));
    Ok(())
}
fn from_vtt(body: &str) -> io::Result<String> {
    let mut out = String::new();
    let mut count = 0;
    for block in body.replace("\r\n", "\n").split("\n\n") {
        let block = block.trim();
        if block.is_empty()
            || block.starts_with("WEBVTT")
            || block.starts_with("NOTE")
            || block.starts_with("STYLE")
            || block.starts_with("REGION")
        {
            continue;
        }
        let mut lines = block.lines();
        let first = lines.next().unwrap_or("").trim();
        let timing = if first.contains("-->") {
            first
        } else {
            lines.next().unwrap_or("").trim()
        };
        let Some((start, rest)) = timing.split_once("-->") else {
            return Err(invalid());
        };
        let end = rest.split_whitespace().next().unwrap_or("");
        let (a, b) = (
            parse_clock(start).ok_or_else(invalid)?,
            parse_clock(end).ok_or_else(invalid)?,
        );
        let text = lines
            .map(|line| clean_text(line, true))
            .filter(|line| !line.is_empty())
            .collect::<Vec<_>>()
            .join("\n");
        push_cue(&mut out, &mut count, a, b, &text)?;
    }
    if count == 0 {
        return Err(invalid());
    }
    Ok(out)
}
fn from_ass(body: &str) -> io::Result<String> {
    let mut out = String::new();
    let mut count = 0;
    let mut cues: Vec<(u32, u32, String)> = Vec::new();
    for line in body.lines() {
        let Some(rest) = line.strip_prefix("Dialogue:") else {
            continue;
        };
        let fields: Vec<&str> = rest.splitn(10, ',').collect();
        if fields.len() != 10 {
            return Err(invalid());
        }
        let (a, b) = (
            parse_clock(fields[1]).ok_or_else(invalid)?,
            parse_clock(fields[2]).ok_or_else(invalid)?,
        );
        if fields[9].contains("\\p") {
            continue;
        }
        let text = clean_text(fields[9], false);
        if text.is_empty() {
            continue;
        }
        cues.push((a, b, text));
    }
    cues.sort_by_key(|cue| (cue.0, cue.1));
    for (a, b, text) in cues {
        push_cue(&mut out, &mut count, a, b, &text)?;
    }
    if count == 0 {
        return Err(invalid());
    }
    Ok(out)
}
/// Normalize a provider subtitle to validated plain SubRip before it is written
/// as a private snapshot for mpv. Rich ASS/VTT markup is stripped.
pub(super) fn from_remote(text: &str) -> io::Result<Subtitle> {
    let body = text.trim_start_matches('\u{feff}').replace("\r\n", "\n");
    let upper = body.trim_start().to_ascii_uppercase();
    let srt = if upper.starts_with("WEBVTT") {
        from_vtt(&body)?
    } else if upper.contains("[SCRIPT INFO]")
        || body.lines().any(|line| line.starts_with("Dialogue:"))
    {
        from_ass(&body)?
    } else {
        body.trim_end_matches('\n').to_string()
    };
    snapshot(&srt)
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
fn remote_vtt_and_ass_are_normalized() {
    let vtt = "WEBVTT\n\nNOTE ignored\n\nid-1\n00:00:01.500 --> 00:00:03.000 align:start\n<v Speaker>Hello &amp; <b>welcome</b></v>\n\n00:04.000 --> 00:05.250\nSecond line\n";
    let file = from_remote(vtt).unwrap();
    let body = std::fs::read_to_string(&file.0).unwrap();
    assert!(body.contains("1\n00:00:01,500 --> 00:00:03,000\nHello & welcome\n"));
    assert!(body.contains("2\n00:00:04,000 --> 00:00:05,250\nSecond line\n"));
    drop(file);
    let ass = "[Script Info]\nTitle: fixture\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:02.00,0:00:04.25,Default,,0,0,0,,{\\i1}Bonjour{\\i0}\\Nmonde\nDialogue: 0,0:00:01.00,0:00:01.50,Default,,0,0,0,,{\\p1}m 0 0 l 1 1{\\p0}\n";
    let file = from_remote(ass).unwrap();
    let body = std::fs::read_to_string(&file.0).unwrap();
    assert!(body.contains("1\n00:00:02,000 --> 00:00:04,250\nBonjour\nmonde\n"));
    assert!(!body.contains("m 0 0"));
    assert!(from_remote("WEBVTT\n\n00:00:02.000 --> 00:00:01.000\nbackwards\n").is_err());
    assert!(
        from_remote("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n<script>alert(1)</script>\n").is_ok()
    );
    assert!(
        from_remote("not a subtitle at all").is_err() && snapshot("not a subtitle at all").is_err()
    );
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
