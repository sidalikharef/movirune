//! Backend contract for native adapters and browser bridges.
use movirune_core::{MediaSource, PlaybackCapabilities, PlaybackError, PlaybackSession};
use std::time::Duration;
/// Implementations may run on the UI thread. Completion signals acceptance by the engine.
#[allow(async_fn_in_trait)]
pub trait PlaybackBackend {
    /// Return known combinations for the current runtime.
    fn capabilities(&self) -> PlaybackCapabilities;
    /// Replace any previous session with a policy-approved source.
    async fn open(&mut self, source: MediaSource) -> Result<(), PlaybackError>;
    /// Pause or resume the active session.
    async fn set_paused(&mut self, paused: bool) -> Result<(), PlaybackError>;
    /// Seek to an absolute timestamp.
    async fn seek(&mut self, to: Duration) -> Result<(), PlaybackError>;
    /// Report the last observed state, or None when idle.
    fn session(&self) -> Option<PlaybackSession>;
    /// Release playback resources. Safe when idle.
    async fn stop(&mut self) -> Result<(), PlaybackError>;
}
