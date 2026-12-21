//! Bundled, pinned uosc assets and explicit libmpv configuration.
//!
//! The assets are embedded in the binary and materialized into a per-user
//! temporary directory. Only the reviewed entry script and input bindings are
//! loaded; mpv's automatic script loading and user configuration stay disabled.
use std::{
    fs, io,
    os::unix::fs::{OpenOptionsExt, PermissionsExt},
    path::{Path, PathBuf},
    sync::OnceLock,
};

const ASSETS: &[(&str, &[u8])] = include!(concat!(env!("OUT_DIR"), "/uosc_assets.rs"));
const TREE: &str = "uosc-d124c2c930d69446448022851373e00ae592390d";

#[derive(Clone, Debug)]
pub struct Runtime {
    root: PathBuf,
}

impl Runtime {
    fn entry(&self) -> PathBuf {
        // Loaded as `uosc.lua` so mpv registers bindings under the `uosc/*`
        // namespace expected by bundled menus while the bridge keeps `movirune/*`.
        self.root.join("scripts/uosc.lua")
    }
    fn input_conf(&self) -> PathBuf {
        self.root.join("runtime/input.conf")
    }
    fn fonts_dir(&self) -> PathBuf {
        self.root.join("fonts")
    }
}

fn verify(root: &Path, relative: &str, expected: &[u8]) -> bool {
    let path = root.join(relative);
    let Ok(meta) = fs::symlink_metadata(&path) else {
        return false;
    };
    if !meta.file_type().is_file() || meta.len() != expected.len() as u64 {
        return false;
    }
    fs::read(path).is_ok_and(|bytes| bytes == expected)
}

fn write_asset(root: &Path, relative: &str, bytes: &[u8]) -> io::Result<()> {
    let target = root.join(relative);
    if verify(root, relative, bytes) {
        return Ok(());
    }
    let parent = target
        .parent()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "invalid uosc asset path"))?;
    fs::create_dir_all(parent)?;
    if fs::symlink_metadata(parent).is_ok_and(|meta| meta.file_type().is_symlink()) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "uosc runtime directory is a symbolic link",
        ));
    }
    let temporary = parent.join(format!(
        ".{}.{}.tmp",
        target
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("asset"),
        std::process::id()
    ));
    match fs::remove_file(&temporary) {
        Ok(()) => {}
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(error) => return Err(error),
    }
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&temporary)
        .and_then(|mut file| io::Write::write_all(&mut file, bytes))?;
    fs::rename(temporary, target)
}

fn materialize() -> io::Result<Runtime> {
    let base = std::env::var_os("XDG_RUNTIME_DIR")
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("XDG_CACHE_HOME").map(|value| PathBuf::from(value).join("movirune"))
        })
        .or_else(|| {
            std::env::var_os("HOME").map(|value| PathBuf::from(value).join(".cache/movirune"))
        })
        .unwrap_or_else(|| {
            std::env::temp_dir().join(format!("movirune-{}", unsafe { libc::getuid() }))
        });
    let root = base.join(TREE);
    if fs::symlink_metadata(&root).is_ok_and(|meta| meta.file_type().is_symlink()) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "uosc runtime directory is a symbolic link",
        ));
    }
    fs::create_dir_all(&root)?;
    let _ = fs::set_permissions(&root, fs::Permissions::from_mode(0o700));
    for (relative, bytes) in ASSETS {
        write_asset(&root, relative, bytes)?;
    }
    let runtime = Runtime { root };
    for path in [runtime.entry(), runtime.input_conf(), runtime.fonts_dir()] {
        if !path.exists() {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                "bundled uosc runtime is incomplete",
            ));
        }
    }
    Ok(runtime)
}

pub fn runtime() -> io::Result<Runtime> {
    static RUNTIME: OnceLock<Result<Runtime, String>> = OnceLock::new();
    RUNTIME
        .get_or_init(|| materialize().map_err(|error| error.to_string()))
        .clone()
        .map_err(|message| io::Error::other(format!("bundled uosc unavailable: {message}")))
}

/// Explicitly configure libmpv to load only the bundled uosc release and
/// bundled Movirune input bindings. Automatic script loading stays disabled.
pub fn uosc_disabled() -> bool {
    // Default off: uosc script loading is opt-in. Alpha acceptance requires proven
    // native GTK controls and uosc startup regressions can leave no controls.
    if let Ok(value) = std::env::var("MOVIRUNE_DISABLE_UOSC")
        && matches!(
            value.trim().to_ascii_lowercase().as_str(),
            "1" | "true" | "yes" | "on"
        )
    {
        return true;
    }
    !std::env::var("MOVIRUNE_ENABLE_UOSC")
        .ok()
        .is_some_and(|value| {
            matches!(
                value.trim().to_ascii_lowercase().as_str(),
                "1" | "true" | "yes" | "on"
            )
        })
}
pub fn apply(options: &mut Vec<(String, String)>) -> io::Result<()> {
    apply_with(options, !uosc_disabled())
}
fn apply_with(options: &mut Vec<(String, String)>, enabled: bool) -> io::Result<()> {
    let runtime = if enabled { Some(runtime()?) } else { None };
    let mut set = |key: &str, value: String| {
        if let Some(item) = options.iter_mut().find(|(name, _)| name == key) {
            item.1 = value;
        } else {
            options.push((key.to_string(), value));
        }
    };
    set("config", "no".to_string());
    set("load-scripts", "no".to_string());
    set("input-default-bindings", "no".to_string());
    set("input-vo-keyboard", "no".to_string());
    set("input-media-keys", "no".to_string());
    set("osc", "no".to_string());
    if let Some(runtime) = runtime {
        apply_enabled(&mut set, runtime);
    } else {
        set("osd-level", "0".to_string());
        set("osd-bar", "no".to_string());
        set("osd-on-seek", "no".to_string());
    }
    Ok(())
}
fn apply_enabled(set: &mut impl FnMut(&str, String), runtime: Runtime) {
    // `--script` is a CLI-only alias. libmpv exposes the actual option as
    // `scripts`; using the alias here makes option initialization fail with
    // MPV_ERROR_OPTION_NOT_FOUND before playback starts.
    set("scripts", runtime.entry().to_string_lossy().to_string());
    set(
        "input-conf",
        runtime.input_conf().to_string_lossy().to_string(),
    );
    set("input-default-bindings", "no".to_string());
    set("input-vo-keyboard", "no".to_string());
    set("input-media-keys", "no".to_string());
    set("osc", "no".to_string());
    set("osd-level", "1".to_string());
    set("osd-bar", "no".to_string());
    set("osd-on-seek", "no".to_string());
    set(
        "osd-fonts-dir",
        runtime.fonts_dir().to_string_lossy().to_string(),
    );
    let controls = concat!(
        "command:arrow_back:script-binding movirune/back?Back,",
        "command:skip_previous:script-binding movirune/previous-episode?Previous episode,",
        "command:replay_10:seek -10?Rewind 10s,",
        "play-pause,",
        "command:forward_10:seek 10?Forward 10s,",
        "command:skip_next:script-binding movirune/next-episode?Next episode,",
        "gap,",
        "space,",
        "command:subtitles:script-binding uosc/subtitles?Subtitles,",
        "command:graphic_eq:script-binding uosc/audio?Audio,",
        "command:high_quality:script-binding movirune/quality?Quality,",
        "command:list:script-binding movirune/episodes?Episodes,",
        "command:swap_horiz:script-binding movirune/change-source?Change source,",
        "command:live_tv:script-binding movirune/live-channels?Live TV,",
        "command:settings:script-binding movirune/menu?Settings,",
        "fullscreen"
    );
    let colors = "foreground=f5f2ff,foreground_text=0b0a14,background=120b24,background_text=f5f2ff,curtain=0b0a14,success=a78bfa,error=ff6b7a,heatmap=6d5a96";
    let opacity = "timeline=0.18,position=1,chapters=0.45,slider=0.9,slider_gauge=1,controls=0.28,speed=0.6,menu=1,submenu=0.55,top_bar=0.18,top_bar_title=0.3,top_bar_alt_title=0.2,border=0.35,title=1,tooltip=1,thumbnail=1,curtain=0.72,idle_indicator=0,audio_indicator=0,buffering_indicator=0.9,playlist_position=0.8,heatmap=0";
    let script_opts = format!(
        concat!(
            "uosc-color=\"{}\",uosc-opacity=\"{}\",uosc-controls=\"{}\",",
            "uosc-timeline_style=line,uosc-timeline_line_width=3,uosc-timeline_line_width_fullscreen=4,uosc-timeline_line_width_minimized_scale=8,",
            "uosc-timeline_size_min=3,uosc-timeline_size_max=42,uosc-timeline_size_min_fullscreen=4,uosc-timeline_size_max_fullscreen=64,",
            "uosc-timeline_persistency=paused,audio,fullscreen,",
            "uosc-timeline_heatmap=no,uosc-timeline_cache=yes,",
            "uosc-timeline_border=0,uosc-timeline_step=5,",
            "uosc-progress=windowed,uosc-progress_size=3,uosc-progress_line_width=28,",
            "uosc-controls_size=42,uosc-controls_margin=10,uosc-controls_spacing=4,uosc-controls_persistency=paused,audio,fullscreen,",
            "uosc-top_bar=always,uosc-top_bar_size=56,uosc-top_bar_size_fullscreen=72,uosc-top_bar_controls=no,uosc-top_bar_alt_title_place=below,",
            "uosc-top_bar_persistency=paused,audio,fullscreen,uosc-top_bar_flash_on=video,",
            "uosc-volume=right,uosc-volume_size=46,uosc-volume_size_fullscreen=66,uosc-volume_persistency=paused,audio,fullscreen,",
            "uosc-click_threshold=120,uosc-click_command=cycle pause; script-binding uosc/flash-pause-indicator,",
            "uosc-menu_type_to_search=yes,uosc-pause_indicator=flash,",
            "uosc-animation_duration=120,uosc-refine=text_width,uosc-flash_duration=1200,uosc-proximity_in=72,uosc-proximity_out=160"
        ),
        colors, opacity, controls
    );
    set("script-opts", script_opts);
}

pub fn license_notice() -> &'static str {
    "uosc 5.13.0 (d124c2c930d69446448022851373e00ae592390d), LGPL-2.1; Material Icons Round (Apache-2.0); ziggy helper binaries excluded"
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundled_uosc_materializes_without_auto_scripts() {
        let mut options = Vec::new();
        apply_with(&mut options, true).expect("bundled uosc should materialize");
        let get = |key: &str| {
            options
                .iter()
                .find(|(name, _)| name == key)
                .map(|(_, value)| value.as_str())
        };
        assert_eq!(get("load-scripts"), Some("no"));
        assert_eq!(get("osc"), Some("no"));
        assert_eq!(get("input-default-bindings"), Some("no"));
        let script = get("scripts").expect("explicit bundle script option");
        assert!(options.iter().all(|(name, _)| name != "script"));
        assert!(script.ends_with("scripts/uosc.lua"));
        assert!(Path::new(script).is_file());
        assert!(get("script-opts").unwrap().contains("uosc-color="));
        assert!(Path::new(get("input-conf").unwrap()).is_file());
        let mut disabled = Vec::new();
        apply_with(&mut disabled, false).expect("uosc-disabled options should apply");
        assert_eq!(
            disabled
                .iter()
                .find(|(name, _)| name == "load-scripts")
                .map(|(_, v)| v.as_str()),
            Some("no")
        );
        assert!(disabled.iter().all(|(name, _)| name != "scripts"));
        assert!(disabled.iter().all(|(name, _)| name != "script-opts"));
        assert_eq!(
            disabled
                .iter()
                .find(|(name, _)| name == "osd-level")
                .map(|(_, v)| v.as_str()),
            Some("0")
        );
        assert_eq!(
            disabled
                .iter()
                .find(|(name, _)| name == "osc")
                .map(|(_, v)| v.as_str()),
            Some("no")
        );
    }
}
