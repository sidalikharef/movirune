use super::ACTIVE;
use super::lifecycle::{Event, PlaybackState, next};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    io::{self, BufRead, BufReader, Read, Write},
    os::{fd::OwnedFd, unix::net::UnixStream},
    process::{Child, Command, Stdio},
    sync::atomic::{AtomicU64, Ordering},
    time::{Duration, Instant},
};
static SESSION: AtomicU64 = AtomicU64::new(1);

/// Closed command vocabulary. No file paths, options or IPC strings from the UI.
#[derive(Clone, Debug, Deserialize)]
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
    AudioTrack(u32),
    SubtitleTrack(u32),
    SubtitleDelay(i32),
    AudioDelay(i32),
    LoadSubtitle,
    AudioDevice(String),
    SubtitleOutline(u8),
    SubtitleBackground(u8),
    AspectMode(u8),
    FontSize(u8),
    SubtitlePosition(u8),
    SubtitleColor(u8),
    Aspect(u8),
    Zoom(u16),
    Hwdec(u8),
    StopSession(u64),
}
impl Action {
    fn command(self) -> io::Result<Value> {
        Ok(match self {
            Self::AudioDevice(_)
            | Self::SubtitleOutline(_)
            | Self::SubtitleBackground(_)
            | Self::AspectMode(_) => return Err(io::ErrorKind::InvalidInput.into()),
            Self::FontSize(v) if (18..=72).contains(&v) => {
                json!(["set_property", "sub-font-size", v])
            }
            Self::SubtitlePosition(v) if (50..=100).contains(&v) => {
                json!(["set_property", "sub-pos", v])
            }
            Self::SubtitleColor(v) if v < 3 => json!([
                "set_property",
                "sub-color",
                (["#FFFFFFFF", "#FFFF80FF", "#80FFFFFF"][v as usize])
            ]),
            Self::Aspect(v) if v < 4 => json!([
                "set_property",
                "video-aspect-override",
                ([-2., 16. / 9., 4. / 3., 2.39][v as usize])
            ]),
            Self::Zoom(v) if (100..=300).contains(&v) => {
                json!(["set_property", "video-zoom", ((v as f32 / 100.0).log2())])
            }
            Self::Hwdec(0) => json!(["set_property", "hwdec", "auto-safe"]),
            Self::Hwdec(2) => json!(["set_property", "hwdec", "nvdec-copy"]),
            Self::Hwdec(1) => json!(["set_property", "hwdec", "no"]),
            Self::StopSession(_) => return Err(io::ErrorKind::InvalidInput.into()),
            Self::Pause => json!(["cycle", "pause"]),
            Self::Mute => json!(["cycle", "mute"]),
            Self::Fullscreen => json!(["cycle", "fullscreen"]),
            Self::Audio => json!(["cycle", "audio"]),
            Self::Subtitle => json!(["cycle", "sub"]),
            Self::AudioTrack(v) if (1..=65535).contains(&v) => json!(["set_property", "aid", v]),
            Self::SubtitleTrack(0) => json!(["set_property", "sid", "no"]),
            Self::SubtitleTrack(v) if v <= 65535 => json!(["set_property", "sid", v]),
            Self::SubtitleDelay(ms) if ms.unsigned_abs() <= 60000 => {
                json!(["set_property", "sub-delay", ms as f64 / 1000.])
            }
            Self::AudioDelay(ms) if ms.unsigned_abs() <= 10000 => {
                json!(["set_property", "audio-delay", ms as f64 / 1000.])
            }
            Self::Volume(v) if v <= 100 => json!(["set_property", "volume", v]),
            Self::Speed(v) if (0.25..=3.0).contains(&v) => json!(["set_property", "speed", v]),
            Self::Seek(v) if v <= 31536000 => json!(["seek", v, "absolute"]),
            _ => return Err(io::ErrorKind::InvalidInput.into()),
        })
    }
}
#[derive(Serialize)]
struct Track {
    id: u64,
    kind: String,
    language: String,
    title: String,
    codec: String,
    channels: Option<u64>,
    layout: String,
    selected: bool,
    default: bool,
}
fn label(s: &Value) -> String {
    s.as_str()
        .unwrap_or_default()
        .chars()
        .filter(|c| !c.is_control())
        .take(64)
        .collect()
}
fn tracks(list: Value) -> Vec<Track> {
    list.as_array()
        .into_iter()
        .flatten()
        .filter_map(|t| {
            let kind = t["type"].as_str()?;
            let id = t["id"].as_u64()?;
            if !matches!(kind, "audio" | "sub") || !(1..=65535).contains(&id) {
                return None;
            }
            let title = label(&t["title"]);
            Some(Track {
                id,
                kind: kind.to_owned(),
                title: if title.contains(['/', '\\']) || t["external"] == true {
                    String::new()
                } else {
                    title
                },
                language: label(&t["lang"]),
                codec: label(&t["codec"]),
                channels: t["demux-channel-count"].as_u64(),
                layout: label(&t["demux-channels"]),
                selected: t["selected"] == true,
                default: t["default"] == true,
            })
        })
        .take(64)
        .collect()
}
/// Selected properties only. Never forward raw track objects or file names.
#[derive(Serialize, Default)]
pub struct Snapshot {
    pub embedded: bool,
    pub session: u64,
    pub state: PlaybackState,
    transport: String,
    video_codec: String,
    pixel_format: String,
    primaries: String,
    gamma: String,
    color_matrix: String,
    display_fps: Option<f64>,
    audio_channels: Option<u64>,
    audio_rate: Option<u64>,
    audio_layout: String,
    tracks: Vec<Track>,
    subtitle_delay: Option<f64>,
    audio_delay: Option<f64>,
    buffered: Option<f64>,
    ao: String,
    paused: bool,
    muted: bool,
    buffering: bool,
    pub(super) position: Option<f64>,
    pub(super) duration: Option<f64>,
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
    pub(super) output: super::Output,
    session: u64,
    state: PlaybackState,
    child: Child,
    stream: Option<super::remote::Stream>,
    subtitles: Vec<super::subtitle::Subtitle>,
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
            session: SESSION.fetch_add(1, Ordering::Relaxed),
            state: PlaybackState::Initializing,
            output: super::Output::External,
            stream: None,
            subtitles: Vec::new(),
            socket: BufReader::new(parent),
            seq: 0,
            deadline: Instant::now(),
        })
    }
    pub(super) fn load(&mut self, stream: super::remote::Stream) -> io::Result<()> {
        self.deadline = Instant::now() + Duration::from_secs(5);
        self.request(json!(["loadfile", stream.address, "replace"]))?;
        self.stream = Some(stream);
        Ok(())
    }
    fn add_subtitle(&mut self, file: super::subtitle::Subtitle) -> io::Result<()> {
        if self.subtitles.len() >= 4 {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        // sub-add inherits the forced container. Only open validated SubRip
        // during this synchronous IPC operation, then restore the video format.
        let key = "options/demuxer-lavf-format";
        let format = self.request(json!(["get_property", key]))?;
        if !matches!(format.as_str(), Some("mov" | "matroska")) {
            return Err(io::ErrorKind::InvalidData.into());
        }
        self.request(json!(["set_property", key, "srt"]))?;
        let result = self.request(json!(["sub-add", file.0, "select", "Local subtitles"]));
        self.request(json!(["set_property", key, format]))?;
        result?;
        self.subtitles.push(file);
        Ok(())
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
                .take(131072)
                .read_until(b'\n', &mut line)?;
            if !line.ends_with(b"\n") {
                return Err(io::ErrorKind::UnexpectedEof.into());
            }
            let response: Value = serde_json::from_slice(&line)?;
            if response["request_id"] == self.seq {
                if matches!(
                    response["error"].as_str(),
                    Some("property unavailable" | "property not found")
                ) {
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
        let embedded = matches!(self.output, super::Output::X11 { .. });
        let session = self.session;
        let state = self.state;
        let transport = if self.stream.is_some() {
            "https-loopback"
        } else {
            "local-file"
        };
        let mut get = |name: &str| self.request(json!(["get_property", name]));
        Ok(Snapshot {
            embedded,
            session,
            state,
            transport: transport.into(),
            video_codec: label(&get("video-codec")?),
            pixel_format: label(&get("video-params/pixelformat")?),
            primaries: label(&get("video-params/primaries")?),
            gamma: label(&get("video-params/gamma")?),
            color_matrix: label(&get("video-params/colormatrix")?),
            display_fps: get("display-fps")?.as_f64(),
            audio_channels: get("audio-params/channel-count")?.as_u64(),
            audio_rate: get("audio-params/samplerate")?.as_u64(),
            audio_layout: label(&get("audio-params/channel-layout")?),
            tracks: tracks(get("track-list")?),
            subtitle_delay: get("sub-delay")?.as_f64(),
            audio_delay: get("audio-delay")?.as_f64(),
            buffered: get("demuxer-cache-time")?.as_f64(),
            ao: label(&get("current-ao")?),
            paused: get("pause")? == true,
            muted: get("mute")? == true,
            buffering: get("paused-for-cache")? == true,
            position: get("time-pos")?.as_f64(),
            duration: get("duration")?.as_f64(),
            volume: get("volume")?.as_f64(),
            speed: get("speed")?.as_f64(),
            hw: label(&get("hwdec-current")?),
            video: label(&get("video-format")?),
            audio: label(&get("audio-codec-name")?),
            width: get("width")?.as_u64(),
            height: get("height")?.as_u64(),
            fps: get("container-fps")?.as_f64(),
            dropped: get("frame-drop-count")?.as_u64(),
        })
    }
}
/// Install a validated remote subtitle into the active player without exposing
/// a filesystem path or raw mpv command to the web view.
pub fn load_subtitle_text(text: &str) -> io::Result<Option<Snapshot>> {
    let file = super::subtitle::from_remote(text)?;
    let mut slot = ACTIVE.lock().map_err(|_| io::Error::other("player lock"))?;
    let Some(player) = slot.as_mut() else {
        return Err(io::ErrorKind::NotConnected.into());
    };
    player.deadline = Instant::now() + Duration::from_secs(5);
    player.add_subtitle(file)?;
    let mut snapshot = player.snapshot()?;
    snapshot.state = player.state;
    Ok(Some(snapshot))
}

/// Apply a typed action and return the current state, or None if closed.
pub fn control(action: Action) -> io::Result<Option<Snapshot>> {
    // Never block stop or status behind a native file chooser.
    let picked = if matches!(action, Action::LoadSubtitle) {
        let id = ACTIVE
            .lock()
            .map_err(|_| io::Error::other("player lock"))?
            .as_ref()
            .map(Player::pid)
            .ok_or(io::ErrorKind::NotConnected)?;
        Some((id, super::subtitle::choose()?))
    } else {
        None
    };
    let mut slot = ACTIVE.lock().map_err(|_| io::Error::other("player lock"))?;
    if let Action::StopSession(id) = &action {
        let Some(player) = slot.as_mut() else {
            return Ok(None);
        };
        if player.session == *id {
            *slot = None;
            return Ok(None);
        }
        let mut snapshot = player.snapshot()?;
        snapshot.state = player.state;
        return Ok(Some(snapshot));
    }
    let Some(player) = slot.as_mut() else {
        return Ok(None);
    };
    if matches!(action, Action::Stop) {
        player.state = PlaybackState::Cancelled;
        *slot = None;
        return Ok(None);
    }
    if let Some(status) = player.child.try_wait()? {
        player.state = if status.success() {
            PlaybackState::Ended
        } else {
            PlaybackState::Failed
        };
        *slot = None;
        return if status.success() {
            Ok(None)
        } else {
            Err(io::Error::other("player exited"))
        };
    }
    player.deadline = Instant::now() + Duration::from_secs(if player.seq == 0 { 5 } else { 2 });
    let seek = matches!(action, Action::Seek(_));
    let fullscreen =
        matches!(action, Action::Fullscreen) && matches!(player.output, super::Output::X11 { .. });
    if let Some((id, file)) = picked {
        if player.pid() != id {
            return Err(io::ErrorKind::Interrupted.into());
        }
        if let Some(file) = file {
            player.add_subtitle(file)?
        }
    } else if !matches!(action, Action::Status) && !fullscreen {
        player.request(action.command()?)?;
        if seek {
            player.state = PlaybackState::Seeking;
        }
    }
    let mut snapshot = player.snapshot()?;
    if !seek {
        player.state = next(
            player.state,
            Event::Observed {
                paused: snapshot.paused,
                buffering: snapshot.buffering,
                ready: snapshot.position.is_some() || snapshot.duration.is_some(),
            },
        );
    }
    snapshot.state = player.state;
    Ok(Some(snapshot))
}

#[test]
fn command_limits() {
    assert!(Action::FontSize(0).command().is_err());
    assert!(Action::SubtitlePosition(101).command().is_err());
    assert!(Action::SubtitleColor(3).command().is_err());
    assert!(Action::Aspect(4).command().is_err());
    assert!(Action::AudioTrack(0).command().is_err());
    assert!(Action::AudioDelay(i32::MIN).command().is_err());
    assert!(Action::SubtitleDelay(60001).command().is_err());
    assert!(Action::Volume(101).command().is_err());
    assert!(Action::Speed(f32::NAN).command().is_err());
    assert!(Action::Seek(u32::MAX).command().is_err());
    assert!(Action::Hwdec(3).command().is_err());
    assert!(Action::Zoom(99).command().is_err());
    assert!(Action::Zoom(301).command().is_err());
    assert!(Action::StopSession(1).command().is_err());
    assert_eq!(
        Action::Hwdec(0).command().unwrap(),
        json!(["set_property", "hwdec", "auto-safe"])
    );
    assert_eq!(
        Action::Hwdec(1).command().unwrap(),
        json!(["set_property", "hwdec", "no"])
    );
    assert_eq!(
        Action::Hwdec(2).command().unwrap(),
        json!(["set_property", "hwdec", "nvdec-copy"])
    );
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
    assert!(status.session > 0);
    assert_eq!(status.state, PlaybackState::Paused);
    assert_eq!(status.transport, "local-file");
    assert!(status.paused && status.duration.is_some());
    assert_eq!(status.volume, Some(35.0));
    assert!(control(Action::Mute).unwrap().unwrap().muted);
    assert_eq!(
        control(Action::Speed(1.25)).unwrap().unwrap().speed,
        Some(1.25)
    );
    let stale = control(Action::StopSession(status.session.wrapping_add(1)))
        .unwrap()
        .unwrap();
    assert_eq!(stale.session, status.session);
    assert_eq!(
        control(Action::Hwdec(1)).unwrap().unwrap().state,
        PlaybackState::Paused
    );
    assert_eq!(
        control(Action::Seek(1)).unwrap().unwrap().state,
        PlaybackState::Seeking
    );
    assert!(!control(Action::Pause).unwrap().unwrap().paused);
    let with_subtitle =
        load_subtitle_text("1\n00:00:00,100 --> 00:00:01,000\nNative fixture subtitle\n")
            .unwrap()
            .unwrap();
    assert!(
        with_subtitle
            .tracks
            .iter()
            .any(|track| track.kind == "sub" && track.selected)
    );
    assert!(
        control(Action::StopSession(status.session))
            .unwrap()
            .is_none()
    );
    assert!(!std::path::Path::new(&format!("/proc/{pid}")).exists());
}

#[test]
#[ignore = "requires isolated HTTPS range fixture and generated MP4"]
fn remote_subtitle_playback_tls() {
    let root = std::path::PathBuf::from(std::env::var_os("MOVIRUNE_TLS_FIXTURE").unwrap());
    let cert =
        reqwest::Certificate::from_pem(&std::fs::read(root.join("ca.pem")).unwrap()).unwrap();
    let port = std::fs::read_to_string(root.join("port")).unwrap();
    let client = reqwest::blocking::Client::builder()
        .no_proxy()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(8))
        .connect_timeout(Duration::from_secs(4))
        .add_root_certificate(cert)
        .resolve("media.test", format!("127.0.0.1:{port}").parse().unwrap())
        .build()
        .unwrap();
    let mut cmd =
        super::player(super::selected(&root.join("video.mp4")).unwrap(), 0, "mp4").unwrap();
    cmd.args(["--vo=null", "--ao=null", "--really-quiet"]);
    let p = Player::start(cmd).unwrap();
    let pid = p.child.id();
    *ACTIVE.lock().unwrap() = Some(p);
    for _ in 0..100 {
        if control(Action::Status)
            .unwrap()
            .and_then(|state| state.position)
            .is_some()
        {
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    for path in ["subtitle.srt", "subtitle.vtt", "subtitle.ass"] {
        let body =
            crate::remote::subtitle_with(client.clone(), &format!("https://media.test/{path}"))
                .unwrap();
        let state = load_subtitle_text(&body).unwrap().unwrap();
        assert!(
            state
                .tracks
                .iter()
                .any(|track| track.kind == "sub" && track.selected),
            "{path} selected in active mpv playback"
        );
    }
    let state = control(Action::Status).unwrap().unwrap();
    assert!(state.position.unwrap_or_default() > 0.0);
    drop(control(Action::Stop).unwrap());
    assert!(!std::path::Path::new(&format!("/proc/{pid}")).exists());
}

#[test]
#[ignore = "requires generated Matroska fixture"]
fn native_tracks() {
    let file = std::env::var_os("MOVIRUNE_TEST_TRACKS").unwrap();
    let mut cmd = super::player(
        super::selected(std::path::Path::new(&file)).unwrap(),
        3,
        "mkv",
    )
    .unwrap();
    cmd.args(["--pause", "--vo=null", "--ao=null", "--hwdec=no"]);
    let mut p = Player::start(cmd).unwrap();
    p.deadline = Instant::now() + Duration::from_secs(12);
    for _ in 0..100 {
        let s = p.snapshot().unwrap();
        if s.position.is_some() && s.tracks.len() == 3 {
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let state = p.snapshot().unwrap();
    assert!(state.position.is_some_and(|v| v >= 2.9));
    assert_eq!(state.tracks.len(), 3);
    for (action, kind, lang) in [
        (Action::AudioTrack(2), "audio", "fra"),
        (Action::SubtitleTrack(1), "sub", "spa"),
        (Action::AudioTrack(1), "audio", "eng"),
    ] {
        p.request(action.command().unwrap()).unwrap();
        assert!(
            p.snapshot()
                .unwrap()
                .tracks
                .iter()
                .any(|t| t.kind == kind && t.language == lang && t.selected)
        );
    }
    p.request(Action::SubtitleTrack(0).command().unwrap())
        .unwrap();
    p.request(Action::SubtitleDelay(-500).command().unwrap())
        .unwrap();
    p.request(Action::AudioDelay(250).command().unwrap())
        .unwrap();
    let state = p.snapshot().unwrap();
    assert!(!state.tracks.iter().any(|t| t.kind == "sub" && t.selected));
    assert_eq!(state.subtitle_delay, Some(-0.5));
    assert_eq!(state.audio_delay, Some(0.25));
    for command in [
        Action::FontSize(46),
        Action::SubtitlePosition(85),
        Action::SubtitleColor(1),
        Action::Aspect(2),
    ] {
        p.request(command.command().unwrap()).unwrap();
    }
    assert_eq!(
        p.request(json!(["get_property", "sub-font-size"]))
            .unwrap()
            .as_f64(),
        Some(46.)
    );
    let sub =
        super::subtitle::read(&std::path::Path::new(&file).with_file_name("test.srt")).unwrap();
    let temp = sub.0.clone();
    p.add_subtitle(sub).unwrap();
    for _ in 0..50 {
        if p.snapshot().unwrap().tracks.len() == 4 {
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let tracks = p.snapshot().unwrap().tracks;
    assert!(
        tracks
            .iter()
            .any(|t| t.kind == "sub" && t.id == 2 && t.selected && t.title.is_empty())
    );
    drop(p);
    assert!(!temp.exists());
}
