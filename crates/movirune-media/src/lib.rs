//! Bounded local inspection. The caller authorizes and opens the file.
use movirune_core::{Audio, Container, StreamDescriptor, Subtitle, Track, Video};
use serde::Deserialize;
use std::{fs::File, process::Stdio, time::Duration};
use tokio::{io::AsyncReadExt, process::Command, time::timeout};
const LIMIT: usize = 512 * 1024;

/// Redacted inspection errors. Never propagate media metadata or process stderr.
#[derive(Debug, thiserror::Error)]
pub enum ProbeError {
    #[error("expected regular file")]
    InvalidFile,
    #[error("ffprobe I/O failed")]
    Io(#[from] std::io::Error),
    #[error("inspection timed out")]
    Timeout,
    #[error("ffprobe rejected input")]
    Rejected,
    #[error("inspection limit exceeded")]
    Limit,
    #[error("invalid probe data")]
    InvalidData,
}
#[derive(Deserialize)]
struct Report {
    format: Format,
    streams: Vec<Stream>,
}
#[derive(Deserialize)]
struct Format {
    format_name: String,
}
#[derive(Deserialize)]
struct Stream {
    index: u32,
    codec_type: String,
    codec_name: Option<String>,
}

/// Decode the selected ffprobe fields. Unknown codecs remain explicit.
pub fn parse(data: &[u8]) -> Result<StreamDescriptor, ProbeError> {
    if data.len() > LIMIT {
        return Err(ProbeError::Limit);
    }
    let report: Report = serde_json::from_slice(data).map_err(|_| ProbeError::InvalidData)?;
    if report.streams.len() > 128 {
        return Err(ProbeError::Limit);
    }
    let container = match report.format.format_name.as_str() {
        "mov,mp4,m4a,3gp,3g2,mj2" | "mp4" => Container::Mp4,
        "matroska,webm" | "matroska" => Container::Mkv,
        _ => Container::Unknown,
    };
    let mut result = StreamDescriptor {
        container,
        video: vec![],
        audio: vec![],
        subtitles: vec![],
    };
    for s in report.streams {
        let index = s.index;
        let name = s.codec_name.as_deref().unwrap_or("");
        match s.codec_type.as_str() {
            "video" => result.video.push(Track {
                index,
                codec: match name {
                    "h264" => Video::H264,
                    "hevc" => Video::Hevc,
                    "av1" => Video::Av1,
                    _ => Video::Unknown,
                },
            }),
            "audio" => result.audio.push(Track {
                index,
                codec: match name {
                    "aac" => Audio::Aac,
                    "ac3" => Audio::Ac3,
                    "dts" => Audio::Dts,
                    _ => Audio::Unknown,
                },
            }),
            "subtitle" => result.subtitles.push(Track {
                index,
                codec: match name {
                    "subrip" => Subtitle::SubRip,
                    "webvtt" => Subtitle::WebVtt,
                    "ass" => Subtitle::Ass,
                    _ => Subtitle::Unknown,
                },
            }),
            _ => (),
        }
    }
    Ok(result)
}

/// Probe a regular file at offset zero in a Tokio runtime with I/O and timers enabled.
/// Requires a trusted ffprobe on PATH. No input locator reaches the command line.
pub async fn inspect(file: File) -> Result<StreamDescriptor, ProbeError> {
    if !file.metadata()?.is_file() {
        return Err(ProbeError::InvalidFile);
    }
    let mut cmd = Command::new("ffprobe");
    cmd.args([
        "-v",
        "error",
        "-protocol_whitelist",
        "pipe",
        "-format_whitelist",
        "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm",
        "-show_entries",
        "format=format_name:stream=index,codec_type,codec_name",
        "-of",
        "json",
        "-i",
        "pipe:0",
    ])
    .stdin(Stdio::from(file))
    .env_remove("FFREPORT");
    run(cmd, Duration::from_secs(10)).await
}
async fn run(mut cmd: Command, deadline: Duration) -> Result<StreamDescriptor, ProbeError> {
    let mut child = cmd
        .kill_on_drop(true)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    let mut bytes = Vec::new();
    let status = timeout(deadline, async {
        child
            .stdout
            .take()
            .ok_or(ProbeError::InvalidData)?
            .take(LIMIT as u64 + 1)
            .read_to_end(&mut bytes)
            .await?;
        if bytes.len() > LIMIT {
            return Err(ProbeError::Limit);
        }
        Ok(child.wait().await?)
    })
    .await;
    match status {
        Ok(Ok(code)) if code.success() => parse(&bytes),
        Ok(Ok(_)) => Err(ProbeError::Rejected),
        Ok(Err(error)) => {
            let _ = child.kill().await;
            Err(error)
        }
        Err(_) => {
            let _ = child.kill().await;
            Err(ProbeError::Timeout)
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tracks() {
        let r = parse(include_bytes!("../fixtures/mkv.json")).unwrap();
        assert_eq!(r.container, Container::Mkv);
        assert_eq!(r.video[0].codec, Video::Hevc);
        assert_eq!(r.audio[0].codec, Audio::Dts);
        assert_eq!(r.audio[1].index, 2);
        assert_eq!(r.subtitles[0].codec, Subtitle::SubRip);
    }
    #[test]
    fn invalid() {
        assert!(matches!(parse(b"{}"), Err(ProbeError::InvalidData)));
        assert!(matches!(parse(&vec![0; LIMIT + 1]), Err(ProbeError::Limit)));
    }
    #[cfg(unix)]
    #[tokio::test]
    async fn times_out() {
        let mut cmd = Command::new("sleep");
        cmd.arg("5");
        assert!(matches!(
            run(cmd, Duration::from_millis(50)).await,
            Err(ProbeError::Timeout)
        ));
    }
    #[tokio::test]
    #[ignore = "set MOVIRUNE_TEST_MP4 to an authorized H.264 MP4"]
    async fn local_mp4() {
        let result = inspect(File::open(std::env::var_os("MOVIRUNE_TEST_MP4").unwrap()).unwrap())
            .await
            .unwrap();
        assert_eq!(result.container, Container::Mp4);
        assert_eq!(result.video[0].codec, Video::H264);
    }
}
