//! Shared domain values. A source identifies media, never an executable command.
use serde::{Deserialize, Serialize};
use std::{path::PathBuf, time::Duration};

/// Catalog record, independent of its available encodings.
#[derive(Debug, Clone)]
pub struct MediaItem {
    pub id: String,
    pub title: String,
    pub kind: MediaKind,
}
/// Only playable records carry sources.
#[derive(Debug, Clone)]
pub enum MediaKind {
    Movie { sources: Vec<MediaSource> },
    Series { episodes: Vec<Episode> },
}
/// One entry in a series, numbered within a season.
#[derive(Debug, Clone)]
pub struct Episode {
    pub season: u16,
    pub number: u16,
    pub title: String,
    pub sources: Vec<MediaSource>,
}
/// Unverified locator. Resolve provider IDs through a policy boundary before use.
#[derive(Debug, Clone)]
pub enum MediaSource {
    Local(PathBuf),
    Provider { addon: String, resource: String },
}

macro_rules! types {
 ($($(#[$attr:meta])* $name:ident {$($value:ident),+})*) => {$(
 $(#[$attr])*
 #[derive(Debug,Clone,Copy,PartialEq,Eq,Serialize,Deserialize)]
 pub enum $name { $($value),+ }
 )*}
}
types! {
 /// File families recognized by the planner.
 Container {Mp4,Mkv,Unknown}
 /// Video compression, excluding profile and level.
 Video {H264,Hevc,Av1,Unknown}
 /// Audio compression, excluding channel layout.
 Audio {Aac,Ac3,Dts,Unknown}
 /// Subtitle representation.
 Subtitle {SubRip,WebVtt,Ass,Unknown}
}
/// Index in the input stream table, not the track's position within its kind.
#[derive(Debug, Clone)]
pub struct Track<C> {
    pub index: u32,
    pub codec: C,
}
/// Inspection result retaining alternative tracks.
#[derive(Debug, Clone)]
pub struct StreamDescriptor {
    pub container: Container,
    pub video: Vec<Track<Video>>,
    pub audio: Vec<Track<Audio>>,
    pub subtitles: Vec<Track<Subtitle>>,
}
/// One selected video/audio combination. None means silent.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Format {
    pub container: Container,
    pub video: Video,
    pub audio: Option<Audio>,
}
/// Explicit supported combinations in output preference order.
#[derive(Debug, Clone, Default)]
pub struct PlaybackCapabilities {
    pub formats: Vec<Format>,
}
/// Capabilities belong to a specific device/runtime pair.
#[derive(Debug, Clone)]
pub struct DeviceProfile {
    pub model: String,
    pub runtime: String,
    pub capabilities: PlaybackCapabilities,
}
/// State snapshot for a single playable item.
#[derive(Debug, Clone)]
pub struct PlaybackSession {
    pub source: MediaSource,
    pub position: Duration,
    pub paused: bool,
}
/// Backend failures suitable for display without exposing paths or tokens.
#[derive(Debug, thiserror::Error)]
pub enum PlaybackError {
    #[error("unsupported media format")]
    Unsupported,
    #[error("source inaccessible")]
    Inaccessible,
    #[error("playback engine unavailable")]
    Unavailable,
    #[error("no active session")]
    Idle,
}
