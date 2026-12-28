//! Pure playback planning. Plans describe required work, not engine availability.
use movirune_core::{Audio, Container, DeviceProfile, Format, Video};
/// Required processing in increasing cost order.
#[derive(Debug, PartialEq, Eq, PartialOrd, Ord, Clone, Copy)]
pub enum Action {
    Direct,
    Remux,
    TranscodeAudio,
    TranscodeVideo,
}
/// Target includes any concurrent audio and container conversions.
#[derive(Debug, PartialEq, Eq)]
pub struct Plan {
    pub action: Action,
    pub target: Format,
}
/// Refuse to guess about unknown inputs or invent device support.
#[derive(Debug, PartialEq, Eq)]
pub enum Unsupported {
    UnknownInput,
    NoCompatibleOutput,
}

fn known(f: Format) -> bool {
    f.container != Container::Unknown
        && f.video != Video::Unknown
        && f.audio != Some(Audio::Unknown)
}
/// Preserve audio presence and prefer copying video, then audio, then the container.
/// Equally costly options follow the profile order.
pub fn plan(input: Format, device: &DeviceProfile) -> Result<Plan, Unsupported> {
    if !known(input) {
        return Err(Unsupported::UnknownInput);
    }
    device
        .capabilities
        .formats
        .iter()
        .copied()
        .filter(|f| known(*f) && f.audio.is_some() == input.audio.is_some())
        .map(|target| {
            let action = if input.video != target.video {
                Action::TranscodeVideo
            } else if input.audio != target.audio {
                Action::TranscodeAudio
            } else if input.container != target.container {
                Action::Remux
            } else {
                Action::Direct
            };
            Plan { action, target }
        })
        .min_by_key(|p| {
            (
                p.action,
                p.target.audio != input.audio,
                p.target.container != input.container,
            )
        })
        .ok_or(Unsupported::NoCompatibleOutput)
}
#[cfg(test)]
mod tests {
    use super::*;
    use movirune_core::PlaybackCapabilities;
    fn profile(formats: Vec<Format>) -> DeviceProfile {
        DeviceProfile {
            model: "fixture".into(),
            runtime: "test".into(),
            capabilities: PlaybackCapabilities { formats },
        }
    }
    const BASE: Format = Format {
        container: Container::Mp4,
        video: Video::H264,
        audio: Some(Audio::Aac),
    };
    #[test]
    fn conversion_matrix() {
        use Action::*;
        let device = profile(vec![BASE]);
        for (input, action) in [
            (BASE, Direct),
            (
                Format {
                    container: Container::Mkv,
                    ..BASE
                },
                Remux,
            ),
            (
                Format {
                    audio: Some(Audio::Ac3),
                    ..BASE
                },
                TranscodeAudio,
            ),
            (
                Format {
                    container: Container::Mkv,
                    audio: Some(Audio::Dts),
                    ..BASE
                },
                TranscodeAudio,
            ),
            (
                Format {
                    video: Video::Hevc,
                    ..BASE
                },
                TranscodeVideo,
            ),
            (
                Format {
                    video: Video::Av1,
                    audio: Some(Audio::Dts),
                    ..BASE
                },
                TranscodeVideo,
            ),
        ] {
            assert_eq!(
                plan(input, &device),
                Ok(Plan {
                    action,
                    target: BASE
                })
            )
        }
    }
    #[test]
    fn model_specific_and_cost_ordered() {
        let modern = Format {
            video: Video::Hevc,
            container: Container::Mkv,
            audio: Some(Audio::Ac3),
        };
        assert_eq!(
            plan(modern, &profile(vec![BASE, modern])).unwrap().action,
            Action::Direct
        );
        assert_eq!(
            plan(modern, &profile(vec![BASE])).unwrap().action,
            Action::TranscodeVideo
        );
    }
    #[test]
    fn fail_closed() {
        assert_eq!(
            plan(BASE, &profile(vec![])),
            Err(Unsupported::NoCompatibleOutput)
        );
        assert_eq!(
            plan(
                Format {
                    audio: None,
                    ..BASE
                },
                &profile(vec![BASE])
            ),
            Err(Unsupported::NoCompatibleOutput)
        );
        assert_eq!(
            plan(
                Format {
                    video: Video::Unknown,
                    ..BASE
                },
                &profile(vec![BASE])
            ),
            Err(Unsupported::UnknownInput)
        );
    }
}
