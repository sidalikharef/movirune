use serde::Serialize;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum PlaybackState {
    #[default]
    Idle,
    Resolving,
    Connecting,
    Buffering,
    Initializing,
    Ready,
    Playing,
    Paused,
    Seeking,
    Stalled,
    Reconnecting,
    Ended,
    Failed,
    Cancelled,
    Disposed,
}

#[allow(dead_code)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Event {
    ResolveStarted,
    ConnectStarted,
    Initialized,
    MediaReady,
    PlayRequested,
    PauseRequested,
    SeekRequested,
    Buffering,
    Stalled,
    Reconnecting,
    Ended,
    Failed,
    Cancelled,
    Disposed,
    Observed {
        paused: bool,
        buffering: bool,
        ready: bool,
    },
}

pub fn next(state: PlaybackState, event: Event) -> PlaybackState {
    use PlaybackState::*;
    match (state, event) {
        (Disposed, _) => Disposed,
        (_, Event::Disposed) => Disposed,
        (Ended, _) => Ended,
        (_, Event::Cancelled) => Cancelled,
        (_, Event::Failed) => Failed,
        (Failed | Cancelled, _) => state,
        (Idle, Event::ResolveStarted) => Resolving,
        (Idle | Resolving, Event::ConnectStarted) => Connecting,
        (Idle | Resolving | Connecting, Event::Initialized) => Initializing,
        (Idle | Resolving | Connecting | Initializing, Event::MediaReady) => Ready,
        (
            Idle | Resolving | Connecting,
            Event::Observed {
                paused,
                buffering,
                ready,
            },
        ) => {
            if buffering {
                Buffering
            } else if ready {
                if paused { Paused } else { Playing }
            } else {
                Initializing
            }
        }
        (Initializing, Event::Buffering) => Buffering,
        (Initializing | Ready, Event::PlayRequested) => Playing,
        (Initializing | Ready, Event::PauseRequested) => Paused,
        (Initializing | Ready, Event::SeekRequested) => Seeking,
        (
            Initializing | Ready,
            Event::Observed {
                paused,
                buffering,
                ready,
            },
        ) => {
            if buffering {
                Buffering
            } else if ready {
                if paused { Paused } else { Playing }
            } else if paused {
                Paused
            } else {
                Initializing
            }
        }
        (Ready, Event::Stalled) => Stalled,
        (Ready, Event::Reconnecting) => Reconnecting,
        (Ready, Event::Buffering) => Buffering,
        (Playing, Event::PauseRequested) => Paused,
        (Playing, Event::SeekRequested) => Seeking,
        (Playing, Event::Buffering) => Buffering,
        (Playing, Event::Stalled) => Stalled,
        (Playing, Event::Reconnecting) => Reconnecting,
        (Playing, Event::Ended) => Ended,
        (Playing, Event::PlayRequested) => Playing,
        (
            Playing,
            Event::Observed {
                paused,
                buffering,
                ready: _,
            },
        ) => {
            if buffering {
                Buffering
            } else if paused {
                Paused
            } else {
                Playing
            }
        }
        (Paused, Event::PlayRequested) => Playing,
        (Paused, Event::SeekRequested) => Seeking,
        (Paused, Event::Buffering) => Buffering,
        (Paused, Event::Reconnecting) => Reconnecting,
        (Paused, Event::Ended) => Ended,
        (Paused, Event::PauseRequested) => Paused,
        (
            Paused,
            Event::Observed {
                paused,
                buffering,
                ready: _,
            },
        ) => {
            if buffering {
                Buffering
            } else if paused {
                Paused
            } else {
                Playing
            }
        }
        (
            Seeking,
            Event::Observed {
                paused,
                buffering,
                ready,
            },
        ) => {
            if buffering {
                Buffering
            } else if ready {
                if paused { Paused } else { Playing }
            } else {
                Seeking
            }
        }
        (Seeking, Event::Ended) => Ended,
        (Seeking, Event::PauseRequested) => Seeking,
        (Seeking, Event::PlayRequested) => Seeking,
        (
            Buffering | Stalled | Reconnecting,
            Event::Observed {
                paused,
                buffering,
                ready,
            },
        ) => {
            if buffering {
                Buffering
            } else if ready {
                if paused { Paused } else { Playing }
            } else {
                Initializing
            }
        }
        (Buffering | Stalled | Reconnecting, Event::Stalled) => Stalled,
        (Buffering | Stalled | Reconnecting, Event::Buffering) => Buffering,
        (Buffering | Stalled | Reconnecting, Event::Reconnecting) => Reconnecting,
        (Buffering | Stalled | Reconnecting, Event::SeekRequested) => Seeking,
        (Buffering | Stalled | Reconnecting, Event::Ended) => Ended,
        (Buffering | Stalled | Reconnecting, Event::PlayRequested) => Playing,
        (Buffering | Stalled | Reconnecting, Event::PauseRequested) => Paused,
        (
            _,
            Event::ResolveStarted | Event::ConnectStarted | Event::Initialized | Event::MediaReady,
        ) => state,
        _ => state,
    }
}

#[cfg(test)]
mod tests {
    use super::{Event as E, PlaybackState as S, next};

    #[test]
    fn loading_and_ready_paths_are_deterministic() {
        assert_eq!(next(S::Idle, E::ResolveStarted), S::Resolving);
        assert_eq!(next(S::Resolving, E::ConnectStarted), S::Connecting);
        assert_eq!(next(S::Connecting, E::Initialized), S::Initializing);
        assert_eq!(next(S::Initializing, E::MediaReady), S::Ready);
        assert_eq!(next(S::Ready, E::PlayRequested), S::Playing);
        assert_eq!(next(S::Ready, E::PauseRequested), S::Paused);
        assert_eq!(next(S::Ready, E::SeekRequested), S::Seeking);
    }

    #[test]
    fn observations_resolve_buffering_pause_and_completion() {
        let playing = E::Observed {
            paused: false,
            buffering: false,
            ready: true,
        };
        let paused = E::Observed {
            paused: true,
            buffering: false,
            ready: true,
        };
        let buffering = E::Observed {
            paused: false,
            buffering: true,
            ready: true,
        };
        assert_eq!(next(S::Initializing, playing), S::Playing);
        assert_eq!(next(S::Initializing, paused), S::Paused);
        assert_eq!(next(S::Initializing, buffering), S::Buffering);
        assert_eq!(next(S::Playing, paused), S::Paused);
        assert_eq!(next(S::Paused, playing), S::Playing);
        assert_eq!(next(S::Seeking, paused), S::Paused);
        assert_eq!(next(S::Seeking, playing), S::Playing);
        assert_eq!(next(S::Buffering, playing), S::Playing);
        assert_eq!(next(S::Stalled, paused), S::Paused);
        assert_eq!(next(S::Reconnecting, playing), S::Playing);
        assert_eq!(next(S::Playing, E::Ended), S::Ended);
    }

    #[test]
    fn failure_and_disposal_are_sticky() {
        for state in [
            S::Idle,
            S::Connecting,
            S::Playing,
            S::Paused,
            S::Seeking,
            S::Buffering,
            S::Stalled,
        ] {
            assert_eq!(next(state, E::Failed), S::Failed);
            assert_eq!(next(state, E::Cancelled), S::Cancelled);
            assert_eq!(next(state, E::Disposed), S::Disposed);
        }
        assert_eq!(
            next(
                S::Failed,
                E::Observed {
                    paused: false,
                    buffering: false,
                    ready: true
                }
            ),
            S::Failed
        );
        assert_eq!(next(S::Cancelled, E::PlayRequested), S::Cancelled);
        assert_eq!(next(S::Ended, E::PlayRequested), S::Ended);
        assert_eq!(next(S::Disposed, E::Failed), S::Disposed);
    }

    #[test]
    fn stalled_reconnecting_and_buffering_remain_bounded() {
        assert_eq!(next(S::Playing, E::Stalled), S::Stalled);
        assert_eq!(next(S::Playing, E::Reconnecting), S::Reconnecting);
        assert_eq!(next(S::Playing, E::Buffering), S::Buffering);
        assert_eq!(next(S::Stalled, E::Buffering), S::Buffering);
        assert_eq!(next(S::Buffering, E::Stalled), S::Stalled);
        assert_eq!(next(S::Reconnecting, E::SeekRequested), S::Seeking);
        assert_eq!(next(S::Buffering, E::Ended), S::Ended);
        assert_eq!(next(S::Buffering, E::PauseRequested), S::Paused);
    }
}
