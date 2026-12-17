use super::ACTIVE;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    io::{self, BufRead, BufReader, Read, Write},
    os::{fd::OwnedFd, unix::net::UnixStream},
    process::{Child, Command, Stdio},
    time::{Duration, Instant},
};

/// Closed command vocabulary. No file paths, options or IPC strings from the UI.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Status,
    Pause,
    Mute,
    Fullscreen,
    Stop,
    Seek(u32),
    Volume(u8),
    Speed(f32),
    Audio,
    Subtitle,
}
impl Action {
    fn command(self) -> io::Result<Value> {
        Ok(match self {
            Self::Pause => json!(["cycle", "pause"]),
            Self::Mute => json!(["cycle", "mute"]),
            Self::Fullscreen => json!(["cycle", "fullscreen"]),
            Self::Audio => json!(["cycle", "audio"]),
            Self::Subtitle => json!(["cycle", "sub"]),
            Self::Volume(v) if v <= 100 => json!(["set_property", "volume", v]),
            Self::Speed(v) if (0.25..=3.0).contains(&v) => json!(["set_property", "speed", v]),
            Self::Seek(v) if v <= 31536000 => json!(["seek", v, "absolute"]),
            _ => return Err(io::ErrorKind::InvalidInput.into()),
        })
    }
}
/// Numeric and short diagnostic properties only. No file or track titles.
#[derive(Serialize, Default)]
pub struct Snapshot {
    paused: bool,
    muted: bool,
    buffering: bool,
    position: Option<f64>,
    duration: Option<f64>,
    volume: Option<f64>,
    speed: Option<f64>,
    hw: String,
    video: String,
    audio: String,
    width: Option<u64>,
    height: Option<u64>,
    fps: Option<f64>,
    dropped: Option<u64>,
}
pub(super) struct Player {
    child: Child,
    socket: BufReader<UnixStream>,
    seq: u64,
    deadline: Instant,
}
impl Drop for Player {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
impl Player {
    pub(super) fn pid(&self) -> u32 {
        self.child.id()
    }
    pub(super) fn finished(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(Some(_)))
    }
    pub(super) fn start(mut cmd: Command) -> io::Result<Self> {
        let (parent, child) = UnixStream::pair()?;
        let timeout = Some(Duration::from_secs(5));
        parent.set_read_timeout(timeout)?;
        parent.set_write_timeout(timeout)?;
        let child = cmd
            .args(["--terminal=no", "--input-ipc-client=fd://1"])
            .stdout(Stdio::from(OwnedFd::from(child)))
            .spawn()?;
        Ok(Self {
            child,
            socket: BufReader::new(parent),
            seq: 0,
            deadline: Instant::now(),
        })
    }
    fn remaining(&self) -> io::Result<Duration> {
        self.deadline
            .checked_duration_since(Instant::now())
            .filter(|d| !d.is_zero())
            .ok_or_else(|| io::ErrorKind::TimedOut.into())
    }
    fn request(&mut self, cmd: Value) -> io::Result<Value> {
        self.socket
            .get_ref()
            .set_write_timeout(Some(self.remaining()?))?;
        self.seq += 1;
        writeln!(
            self.socket.get_mut(),
            "{}",
            json!({"command":cmd,"request_id":self.seq})
        )?;
        for _ in 0..64 {
            self.socket
                .get_ref()
                .set_read_timeout(Some(self.remaining()?))?;
            let mut line = Vec::new();
            self.socket
                .by_ref()
                .take(16384)
                .read_until(b'\n', &mut line)?;
            if !line.ends_with(b"\n") {
                return Err(io::ErrorKind::UnexpectedEof.into());
            }
            let response: Value = serde_json::from_slice(&line)?;
            if response["request_id"] == self.seq {
                if response["error"] == "property unavailable" {
                    return Ok(Value::Null);
                }
                if response["error"] != "success" {
                    return Err(io::Error::other("mpv rejected request"));
                }
                return Ok(response["data"].clone());
            }
        }
        Err(io::ErrorKind::InvalidData.into())
    }
    fn snapshot(&mut self) -> io::Result<Snapshot> {
        let mut get = |name: &str| self.request(json!(["get_property", name]));
        let label = |s: Value| {
            s.as_str()
                .unwrap_or_default()
                .chars()
                .filter(|c| !c.is_control())
                .take(64)
                .collect()
        };
        Ok(Snapshot {
            paused: get("pause")? == true,
            muted: get("mute")? == true,
            buffering: get("paused-for-cache")? == true,
            position: get("time-pos")?.as_f64(),
            duration: get("duration")?.as_f64(),
            volume: get("volume")?.as_f64(),
            speed: get("speed")?.as_f64(),
            hw: label(get("hwdec-current")?),
            video: label(get("video-format")?),
            audio: label(get("audio-codec-name")?),
            width: get("width")?.as_u64(),
            height: get("height")?.as_u64(),
            fps: get("container-fps")?.as_f64(),
            dropped: get("frame-drop-count")?.as_u64(),
        })
    }
}
/// Apply a typed action and return the current state, or None if closed.
pub fn control(action: Action) -> io::Result<Option<Snapshot>> {
    let mut slot = ACTIVE.lock().map_err(|_| io::Error::other("player lock"))?;
    let Some(player) = slot.as_mut() else {
        return Ok(None);
    };
    if matches!(action, Action::Stop) {
        *slot = None;
        return Ok(None);
    }
    if let Some(status) = player.child.try_wait()? {
        *slot = None;
        return if status.success() {
            Ok(None)
        } else {
            Err(io::Error::other("player exited"))
        };
    }
    player.deadline = Instant::now() + Duration::from_secs(if player.seq == 0 { 5 } else { 2 });
    if !matches!(action, Action::Status) {
        player.request(action.command()?)?;
    }
    player.snapshot().map(Some)
}
#[test]
fn command_limits() {
    assert!(Action::Volume(101).command().is_err());
    assert!(Action::Speed(f32::NAN).command().is_err());
    assert!(Action::Seek(u32::MAX).command().is_err());
    assert!(serde_json::from_str::<Action>(r#"{"run":"anything"}"#).is_err());
}
#[test]
#[ignore = "requires system mpv and a generated MP4"]
fn native_mp4_controls() {
    let path = std::env::var_os("MOVIRUNE_TEST_MP4").unwrap();
    let mut cmd = super::player(
        super::selected(std::path::Path::new(&path)).unwrap(),
        0,
        "mp4",
    )
    .unwrap();
    cmd.args(["--pause", "--vo=null", "--ao=null"]);
    let p = Player::start(cmd).unwrap();
    let pid = p.child.id();
    *ACTIVE.lock().unwrap() = Some(p);
    for _ in 0..80 {
        if control(Action::Status).unwrap().unwrap().duration.is_some() {
            break;
        }
        std::thread::sleep(Duration::from_millis(50))
    }
    let status = control(Action::Volume(35)).unwrap().unwrap();
    assert!(status.paused && status.duration.is_some());
    assert_eq!(status.volume, Some(35.0));
    assert!(control(Action::Mute).unwrap().unwrap().muted);
    assert_eq!(
        control(Action::Speed(1.25)).unwrap().unwrap().speed,
        Some(1.25)
    );
    control(Action::Seek(1)).unwrap();
    assert!(!control(Action::Pause).unwrap().unwrap().paused);
    assert!(control(Action::Stop).unwrap().is_none());
    assert!(!std::path::Path::new(&format!("/proc/{pid}")).exists());
}
