//! NuvioDesktop-derived HTML player controls bridge for Movirune desktop.
//!
//! X11/XWayland path: renders the vendored Nuvio player-ui in a redirected
//! offscreen WebKitGTK window, snapshots it, and composites it into the
//! existing in-process libmpv renderer via `overlay-add`. The Rust/Tauri
//! player engine and transport remain Movirune-owned; only the UI assets and
//! bridge concept are adapted from NuvioDesktop (GPL-3.0, rev 1e3982b6aa5bca5b198fbd56c2077d58a1dcedae).
//! See apps/desktop/src-tauri/player-ui/NOTICE.md.

#![allow(dead_code)]

use std::cell::{Cell, RefCell};
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::PathBuf;
use std::rc::Rc;
use std::time::Duration;

#[allow(unused_imports)]
use glib::translate::ToGlibPtr;
use gtk::glib;
use gtk::prelude::*;
use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager};
use webkit2gtk::gio;
use webkit2gtk::{
    CacheModel, JavascriptResult, SettingsExt, SnapshotOptions, SnapshotRegion, TLSErrorsPolicy,
    UserContentManager, UserContentManagerExt, WebContextExt, WebView, WebViewExt,
};

use crate::player;

const PUSH_INTERVAL_MS: u64 = 200;
const SNAPSHOT_INTERVAL_MS: u64 = 33;
const MAX_OVERLAY_TEXTURES: u64 = 48;

static CONTROLS_HTML: &str = include_str!("../player-ui/controls.html");
static CONTROLS_CSS: &str = include_str!("../player-ui/controls.css");
static CONTROLS_JS: &str = include_str!("../player-ui/controls.js");
static LOADING_JS: &str = include_str!("../player-ui/loading-indicator.js");
static PARTY_CSS: &str = include_str!("../player-ui/party.css");
static PARTY_JS: &str = include_str!("../player-ui/party.js");

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct UiTrack {
    id: i64,
    label: String,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct UiSource {
    id: String,
    label: String,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct UiEpisode {
    id: i64,
    index: usize,
    season: i64,
    episode: i64,
    label: String,
    title: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiInfo {
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub subtitle: String,
    #[serde(default)]
    pub streams: Vec<String>,
    #[serde(default)]
    pub episodes: Vec<player::ChromeEpisode>,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct UiState<'a> {
    title: &'a str,
    season_label: &'a str,
    episode_label: &'a str,
    is_playing: bool,
    is_loading: bool,
    controls_visible: bool,
    duration_ms: i64,
    position_ms: i64,
    buffered_position_ms: i64,
    volume_level: f64,
    is_muted: bool,
    is_fullscreen: bool,
    audio_tracks: Vec<UiTrack>,
    subtitle_tracks: Vec<UiTrack>,
    source_items: Vec<UiSource>,
    episode_items: Vec<UiEpisode>,
    episode_seasons: Vec<i64>,
    show_sources: bool,
    show_episodes: bool,
    show_subtitle_style: bool,
    show_audio_tracks: bool,
    show_video_settings: bool,
    close_modals_token: u64,
    theme_accent_color: &'static str,
    theme_accent_strong_color: &'static str,
    theme_focus_color: &'static str,
    theme_selected_surface_color: &'static str,
    theme_selected_surface_hover_color: &'static str,
    theme_selected_ring_color: &'static str,
    theme_surface_elevated_color: &'static str,
}

struct Overlay {
    window: gtk::Window,
    webview: WebView,
    session: u64,
    xid: Cell<u64>,
    mapped: Cell<bool>,
    redirected: Cell<bool>,
    visible: Cell<bool>,
    dirty: Cell<bool>,
    controls_ready: Cell<bool>,
    latest_state: RefCell<String>,
    last_sent_state: RefCell<String>,
    last_overlay_key: RefCell<u64>,
    generation_id: Cell<u64>,
    close_modals_token: Cell<u64>,
    push_source: Cell<Option<glib::SourceId>>,
    snapshot_source: Cell<Option<glib::SourceId>>,
    show_sources: Cell<bool>,
    show_episodes: Cell<bool>,
    app: tauri::AppHandle,
}

thread_local! {
  static OVERLAY: RefCell<Option<Rc<Overlay>>> = const { RefCell::new(None) };
}

fn log(msg: impl AsRef<str>) {
    eprintln!("[MOVIRUNE_PLAYER_UI] {}", msg.as_ref());
}

fn bool_env(name: &str) -> bool {
    std::env::var(name)
        .ok()
        .map(|v| matches!(v.to_ascii_lowercase().as_str(), "1" | "true" | "yes" | "on"))
        .unwrap_or(false)
}

pub fn supported() -> bool {
    std::env::var_os("DISPLAY").is_some() && !bool_env("MOVIRUNE_DISABLE_HTML_PLAYER_UI")
}

fn root_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let root = app
        .path()
        .app_cache_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(|e| e.to_string())?
        .join("player-ui");
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    Ok(root)
}

fn write_if_changed(path: &std::path::Path, bytes: &[u8]) -> Result<(), String> {
    let same = std::fs::read(path).map(|cur| cur == bytes).unwrap_or(false);
    if !same {
        std::fs::write(path, bytes).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn materialize(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let root = root_dir(app)?;
    write_if_changed(&root.join("controls.html"), CONTROLS_HTML.as_bytes())?;
    write_if_changed(&root.join("controls.css"), CONTROLS_CSS.as_bytes())?;
    write_if_changed(&root.join("controls.js"), CONTROLS_JS.as_bytes())?;
    write_if_changed(&root.join("loading-indicator.js"), LOADING_JS.as_bytes())?;
    write_if_changed(&root.join("party.css"), PARTY_CSS.as_bytes())?;
    write_if_changed(&root.join("party.js"), PARTY_JS.as_bytes())?;
    Ok(root.join("controls.html"))
}

fn js_string(value: &str) -> String {
    serde_json::to_string(value).unwrap_or_else(|_| "\"\"".to_owned())
}

#[allow(deprecated)]
fn run_js(webview: &WebView, js: String) {
    webview.run_javascript(&js, gio::Cancellable::NONE, |_| {});
}

fn push_controls_now(overlay: &Rc<Overlay>, force: bool) {
    if !overlay.controls_ready.get() {
        return;
    }
    push_state(overlay, force);
}

fn x11_window_id(window: &impl gtk::prelude::WidgetExt) -> Option<u64> {
    let gdk_window = window.window()?;
    let ptr = gdk_window.as_ptr() as *mut std::ffi::c_void;
    unsafe extern "C" {
        fn gdk_x11_window_get_xid(window: *mut std::ffi::c_void) -> u64;
    }
    let xid = unsafe { gdk_x11_window_get_xid(ptr) };
    (xid != 0).then_some(xid)
}

fn x11_redirect(xid: u64) {
    unsafe extern "C" {
        fn XOpenDisplay(name: *const std::ffi::c_char) -> *mut std::ffi::c_void;
        fn XCloseDisplay(display: *mut std::ffi::c_void) -> i32;
        fn XCompositeRedirectWindow(display: *mut std::ffi::c_void, window: u64, update: i32);
    }
    const COMPOSITE_REDIRECT_MANUAL: i32 = 1;
    unsafe {
        let display = XOpenDisplay(std::ptr::null());
        if display.is_null() {
            return;
        }
        XCompositeRedirectWindow(display, xid, COMPOSITE_REDIRECT_MANUAL);
        XCloseDisplay(display);
    }
}

fn x11_reparent(child: u64, parent: u64, x: i32, y: i32) -> bool {
    unsafe extern "C" {
        fn XOpenDisplay(name: *const std::ffi::c_char) -> *mut std::ffi::c_void;
        fn XCloseDisplay(display: *mut std::ffi::c_void) -> i32;
        fn XReparentWindow(
            display: *mut std::ffi::c_void,
            window: u64,
            parent: u64,
            x: i32,
            y: i32,
        ) -> i32;
        fn XMapWindow(display: *mut std::ffi::c_void, window: u64) -> i32;
        fn XFlush(display: *mut std::ffi::c_void) -> i32;
    }
    unsafe {
        let display = XOpenDisplay(std::ptr::null());
        if display.is_null() {
            return false;
        }
        XReparentWindow(display, child, parent, x, y);
        XMapWindow(display, child);
        XFlush(display);
        XCloseDisplay(display);
    }
    true
}

fn x11_raise(xid: u64) {
    unsafe extern "C" {
        fn XOpenDisplay(name: *const std::ffi::c_char) -> *mut std::ffi::c_void;
        fn XCloseDisplay(display: *mut std::ffi::c_void) -> i32;
        fn XRaiseWindow(display: *mut std::ffi::c_void, window: u64) -> i32;
        fn XFlush(display: *mut std::ffi::c_void) -> i32;
    }
    unsafe {
        let display = XOpenDisplay(std::ptr::null());
        if display.is_null() {
            return;
        }
        XRaiseWindow(display, xid);
        XFlush(display);
        XCloseDisplay(display);
    }
}

fn x11_focus(xid: u64) {
    unsafe extern "C" {
        fn XOpenDisplay(name: *const std::ffi::c_char) -> *mut std::ffi::c_void;
        fn XCloseDisplay(display: *mut std::ffi::c_void) -> i32;
        fn XSetInputFocus(
            display: *mut std::ffi::c_void,
            window: u64,
            revert_to: i32,
            time: u64,
        ) -> i32;
        fn XFlush(display: *mut std::ffi::c_void) -> i32;
    }
    const REVERT_TO_PARENT: i32 = 2;
    const CURRENT_TIME: u64 = 0;
    unsafe {
        let display = XOpenDisplay(std::ptr::null());
        if display.is_null() {
            return;
        }
        XSetInputFocus(display, xid, REVERT_TO_PARENT, CURRENT_TIME);
        XFlush(display);
        XCloseDisplay(display);
    }
}

fn set_overlay_cursor_hidden(overlay: &Overlay, hidden: bool) {
    let Some(overlay_gdk) = overlay.window.window() else {
        return;
    };
    let display = gtk::prelude::WidgetExt::display(&overlay.window);
    let name = if hidden { "none" } else { "default" };
    if let Some(cursor) = gtk::gdk::Cursor::from_name(&display, name) {
        overlay_gdk.set_cursor(Some(&cursor));
        if let Some(wv_gdk) = overlay.webview.window() {
            wv_gdk.set_cursor(Some(&cursor));
        }
        overlay_gdk.display().flush();
    }
}

use javascriptcore::ValueExt;

fn jsc_string(value: &javascriptcore::Value) -> Option<String> {
    if !value.is_string() {
        return None;
    }
    Some(value.to_str().to_string())
}

fn jsc_number(value: &javascriptcore::Value) -> Option<f64> {
    if !value.is_number() {
        return None;
    }
    Some(value.to_double())
}

fn jsc_object_property(obj: &javascriptcore::Value, name: &str) -> Option<javascriptcore::Value> {
    if !obj.is_object() {
        return None;
    }
    obj.object_get_property(name)
}

fn parse_bridge_message(result: &JavascriptResult) -> Option<(String, f64, String)> {
    let value = result.js_value()?;
    if !value.is_object() {
        return None;
    }
    let t = jsc_object_property(&value, "type")
        .and_then(|v| jsc_string(&v))
        .unwrap_or_default();
    if t.is_empty() {
        return None;
    }
    let v = jsc_object_property(&value, "value");
    let num = v.as_ref().and_then(jsc_number).unwrap_or(0.0);
    let text = v.as_ref().and_then(jsc_string).unwrap_or_default();
    Some((t, num, text))
}

fn build_state_json(overlay: &Overlay) -> String {
    let snap = player::ui_snapshot(Some(overlay.session));
    let meta = player::chrome_meta();
    let _p2p = crate::p2p::last_status_snapshot();

    let title = if meta.title.trim().is_empty() {
        String::new()
    } else {
        meta.title.clone()
    };
    let (season_label, episode_label) = split_episode_label(&meta.subtitle);
    let duration_s = snap.as_ref().and_then(|s| s.duration).unwrap_or(0.0);
    let position_s = snap.as_ref().and_then(|s| s.position).unwrap_or(0.0);
    let duration_ms = (duration_s.max(0.0) * 1000.0).round() as i64;
    let position_ms = (position_s.max(0.0) * 1000.0).round() as i64;
    let buffered_ms = snap
        .as_ref()
        .and_then(|s| s.buffered)
        .map(|s| (s.max(0.0) * 1000.0).round() as i64)
        .unwrap_or(0);
    let is_loading = snap.as_ref().map(|s| s.buffering).unwrap_or(false) || (snap.is_none());
    let paused = snap.as_ref().map(|s| s.paused).unwrap_or(true);
    let muted = snap.as_ref().map(|s| s.muted).unwrap_or(false);
    let volume = snap.as_ref().and_then(|s| s.volume).unwrap_or(100.0);
    let fullscreen = overlay
        .app
        .get_webview_window("main")
        .and_then(|w| w.is_fullscreen().ok())
        .unwrap_or(false);

    let mut audio_tracks = Vec::<UiTrack>::new();
    let mut subtitle_tracks = Vec::<UiTrack>::new();
    if let Some(s) = snap.as_ref() {
        for t in &s.tracks {
            let label = if !t.title.trim().is_empty() {
                t.title.clone()
            } else if !t.language.trim().is_empty() {
                t.language.clone()
            } else {
                format!("Track {}", t.id)
            };
            let item = UiTrack {
                id: t.id as i64,
                label,
            };
            if t.kind == "audio" {
                audio_tracks.push(item);
            } else if t.kind == "sub" {
                subtitle_tracks.push(item);
            }
        }
    }

    let mut episode_items = Vec::<UiEpisode>::new();
    let mut episode_seasons = Vec::<i64>::new();
    for (idx, ep) in meta.episodes.iter().enumerate() {
        let season = ep.season as i64;
        if season > 0 && !episode_seasons.contains(&season) {
            episode_seasons.push(season);
        }
        let episode = ep.number as i64;
        let ep_label = if season > 0 && episode > 0 {
            format!("S{season:02}E{episode:02}")
        } else if episode > 0 {
            format!("E{episode:02}")
        } else {
            format!("#{}", idx + 1)
        };
        let ep_title = if ep.title.trim().is_empty() {
            ep_label.clone()
        } else {
            ep.title.clone()
        };
        episode_items.push(UiEpisode {
            id: idx as i64,
            index: idx,
            season,
            episode,
            label: ep_label,
            title: ep_title,
        });
    }
    if episode_seasons.is_empty() {
        episode_seasons.push(0);
    }

    let state = UiState {
        title: &title,
        season_label: &season_label,
        episode_label: &episode_label,
        is_playing: !paused,
        is_loading,
        controls_visible: overlay.visible.get(),
        duration_ms,
        position_ms,
        buffered_position_ms: buffered_ms.max(position_ms),
        volume_level: (volume / 100.0).clamp(0.0, 1.0),
        is_muted: muted,
        is_fullscreen: fullscreen,
        audio_tracks,
        subtitle_tracks,
        source_items: vec![],
        episode_items,
        episode_seasons,
        show_sources: overlay.show_sources.get(),
        show_episodes: overlay.show_episodes.get(),
        show_subtitle_style: false,
        show_audio_tracks: false,
        show_video_settings: false,
        close_modals_token: overlay.close_modals_token.get(),
        theme_accent_color: "#a78bfa",
        theme_accent_strong_color: "#8b6cf6",
        theme_focus_color: "#c4b5fd",
        theme_selected_surface_color: "#2a2440",
        theme_selected_surface_hover_color: "#3a315c",
        theme_selected_ring_color: "rgba(167, 139, 250, .4)",
        theme_surface_elevated_color: "#161226",
    };
    serde_json::to_string(&state).unwrap_or_else(|_| "{}".to_owned())
}

fn split_episode_label(label: &str) -> (String, String) {
    let trimmed = label.trim();
    if trimmed.is_empty() {
        return (String::new(), String::new());
    }
    // "S01E02 · Title" / "S01E02 - Title" / plain
    for sep in [" · ", " - ", " — ", ": "] {
        if let Some((left, right)) = trimmed.split_once(sep) {
            let left = left.trim();
            if left.len() <= 12 && (left.contains('S') || left.contains('E')) {
                return (left.to_owned(), right.trim().to_owned());
            }
        }
    }
    (String::new(), trimmed.to_owned())
}

fn emit_command(app: &tauri::AppHandle, command: &str) {
    let _ = app.emit("movirune-player-command", command);
}

fn handle_bridge_message(overlay: &Rc<Overlay>, msg: &str, num: f64, text: &str) {
    let session = Some(overlay.session);
    match msg {
        "controlsReady" => {
            overlay.controls_ready.set(true);
            overlay.visible.set(true);
            overlay.dirty.set(true);
            push_state(overlay, true);
            log("controls ready");
        }
        "overlayDirty" => {
            overlay.dirty.set(true);
        }
        "toggleChrome" => {
            let visible = !overlay.visible.get();
            overlay.visible.set(visible);
            if !visible {
                set_overlay_cursor_hidden(overlay, true);
                overlay.last_overlay_key.replace(0);
                let _ = player::overlay_remove(Some(overlay.session), 1);
            } else {
                set_overlay_cursor_hidden(overlay, false);
            }
            overlay.dirty.set(true);
            push_state(overlay, true);
        }
        "hideChrome" => {
            if overlay.visible.get() {
                overlay.visible.set(false);
                overlay.dirty.set(true);
                set_overlay_cursor_hidden(overlay, true);
                overlay.last_overlay_key.replace(0);
                let _ = player::overlay_remove(Some(overlay.session), 1);
                // Keep X11/WebKit window mapped for input so mouse movement can reveal.
                push_state(overlay, true);
            }
        }
        "keepChromeVisible" | "cursorActivity" | "chromePointerEnter" | "chromePointerLeave"
        | "chromeFocusIn" | "chromeFocusOut" => {
            let was_hidden = !overlay.visible.get();
            overlay.visible.set(true);
            set_overlay_cursor_hidden(overlay, false);
            overlay.dirty.set(true);
            if was_hidden {
                // Force state + repaint so controls appear immediately after mouse move.
                push_state(overlay, true);
            }
        }
        "setPlaybackState" => {
            let want_play = num > 0.5 || text == "1" || text.eq_ignore_ascii_case("true");
            let _ = player::pause(Some(overlay.session), !want_play);
            overlay.dirty.set(true);
        }
        "scrubChange" | "scrubFinish" => {
            let seconds = (num / 1000.0).max(0.0);
            let _ = player::seek(Some(overlay.session), seconds);
            overlay.dirty.set(true);
        }
        "seekDelta" => {
            let seconds = num;
            let pos = player::ui_snapshot(session)
                .and_then(|s| s.position)
                .unwrap_or(0.0);
            let _ = player::seek(Some(overlay.session), (pos + seconds).max(0.0));
            overlay.dirty.set(true);
        }
        "volumeChange" => {
            let pct = if num <= 1.0 { num * 100.0 } else { num };
            let _ = player::set_volume(Some(overlay.session), pct.clamp(0.0, 150.0));
        }
        "volumeDelta" => {
            let current = player::ui_snapshot(session)
                .and_then(|s| s.volume)
                .unwrap_or(100.0);
            let delta = if num.abs() <= 1.0 { num * 100.0 } else { num };
            let _ = player::set_volume(Some(overlay.session), (current + delta).clamp(0.0, 150.0));
        }
        "toggleMute" => {
            let muted = player::ui_snapshot(session)
                .map(|s| s.muted)
                .unwrap_or(false);
            let _ = player::set_muted(Some(overlay.session), !muted);
        }
        "selectAudioTrack" => {
            let _ = player::mpv_command(
                Some(overlay.session),
                vec!["set".into(), "aid".into(), (num.round() as i64).to_string()],
            );
        }
        "selectBuiltInSubtitleTrack" => {
            let id = num.round() as i64;
            let value = if id <= 0 {
                "no".to_owned()
            } else {
                id.to_string()
            };
            let _ = player::mpv_command(
                Some(overlay.session),
                vec!["set".into(), "sid".into(), value],
            );
        }
        "subtitleDelayDelta" => {
            let cur = player::property_f64(Some(overlay.session), "sub-delay").unwrap_or(0.0);
            let _ = player::set_property_f64(Some(overlay.session), "sub-delay", cur + num);
        }
        "subtitleDelayReset" => {
            let _ = player::set_property_f64(Some(overlay.session), "sub-delay", 0.0);
        }
        "subtitleFontSizeDelta" => {
            let cur = player::property_f64(Some(overlay.session), "sub-font-size").unwrap_or(55.0);
            let _ = player::set_property_f64(
                Some(overlay.session),
                "sub-font-size",
                (cur + num).clamp(20.0, 120.0),
            );
        }
        "subtitleBottomOffsetDelta" => {
            let cur = player::property_f64(Some(overlay.session), "sub-pos").unwrap_or(100.0);
            // Nuvio uses pixels-ish offset in UI; mpv sub-pos is percent from top.
            let _ = player::set_property_f64(
                Some(overlay.session),
                "sub-pos",
                (cur - num).clamp(0.0, 150.0),
            );
        }
        "subtitleOutlineToggle" => {
            let cur = player::property_f64(Some(overlay.session), "sub-border-size").unwrap_or(3.0);
            let next = if cur > 0.1 { 0.0 } else { 3.0 };
            let _ = player::set_property_f64(Some(overlay.session), "sub-border-size", next);
        }
        "subtitleBoldToggle" => {
            let cur = player::property_bool(Some(overlay.session), "sub-bold").unwrap_or(false);
            let _ = player::set_property_bool(Some(overlay.session), "sub-bold", !cur);
        }
        "subtitleStyleReset" => {
            let _ = player::set_property_f64(Some(overlay.session), "sub-delay", 0.0);
            let _ = player::set_property_f64(Some(overlay.session), "sub-font-size", 55.0);
            let _ = player::set_property_f64(Some(overlay.session), "sub-pos", 100.0);
            let _ = player::set_property_f64(Some(overlay.session), "sub-border-size", 3.0);
            let _ = player::set_property_bool(Some(overlay.session), "sub-bold", false);
        }
        "toggleFullscreen" => {
            if let Some(window) = overlay.app.get_webview_window("main") {
                let next = crate::window_state::toggle_player_fullscreen(&window).unwrap_or(false);
                let _ = window.eval(format!("window.__MOVIRUNE_DESKTOP_FULLSCREEN__={next};"));
            }
        }
        "seekBack" => {
            let pos = player::ui_snapshot(session)
                .and_then(|s| s.position)
                .unwrap_or(0.0);
            let _ = player::seek(session, (pos - 10.0).max(0.0));
        }
        "seekForward" => {
            let pos = player::ui_snapshot(session)
                .and_then(|s| s.position)
                .unwrap_or(0.0);
            let _ = player::seek(session, (pos + 10.0).max(0.0));
        }
        "togglePlay" | "playPause" => {
            let paused = player::ui_snapshot(session)
                .map(|s| s.paused)
                .unwrap_or(true);
            let _ = player::pause(session, !paused);
        }
        "play" => {
            let _ = player::pause(session, false);
        }
        "pause" => {
            let _ = player::pause(session, true);
        }
        "setPlaybackSpeed" => {
            let speed = if num <= 0.0 { 1.0 } else { num };
            let _ = player::set_property_f64(session, "speed", speed.clamp(0.25, 4.0));
        }
        "subtitleVisibility" => {
            let show = num > 0.5 || text == "1" || text.eq_ignore_ascii_case("true");
            let value = if show { "auto" } else { "no" };
            let _ = player::mpv_command(
                session,
                vec!["set".into(), "sub-visibility".into(), value.into()],
            );
        }
        "subtitleTextOpacity" => {
            let alpha = (num.clamp(0.0, 100.0) / 100.0 * 255.0).round() as u8;
            let _ =
                player::set_property_string(session, "sub-color", &format!("#{alpha:02X}FFFFFF"));
            overlay.dirty.set(true);
        }
        "subtitleBackgroundOpacity" => {
            let alpha = (num.clamp(0.0, 100.0) / 100.0 * 255.0).round() as u8;
            let _ = player::set_property_string(
                session,
                "sub-back-color",
                &format!("#{alpha:02X}000000"),
            );
            overlay.dirty.set(true);
        }
        "subtitleShadowSizeDelta" => {
            let cur = player::property_f64(session, "sub-shadow-offset").unwrap_or(0.0);
            let _ = player::set_property_f64(
                session,
                "sub-shadow-offset",
                (cur + num).clamp(0.0, 10.0),
            );
            overlay.dirty.set(true);
        }
        "subtitleShadowOpacityDelta" => {
            let cur = player::property_f64(session, "sub-shadow-offset").unwrap_or(0.0);
            let next = if cur > 0.1 { 0.0 } else { 1.0 };
            let _ = player::set_property_f64(session, "sub-shadow-offset", next);
            overlay.dirty.set(true);
        }
        "selectAddonSubtitle" => {
            emit_command(&overlay.app, "subtitles");
        }
        "playNextEpisode" => {
            emit_command(&overlay.app, "nextEpisode");
        }
        "selectChapter" => {
            let idx = num.round() as i64;
            if idx >= 0 {
                let _ = player::mpv_command(
                    session,
                    vec!["set".into(), "chapter".into(), idx.to_string()],
                );
            }
        }
        "streamInfo" => {
            emit_command(&overlay.app, "diagnostics");
        }
        "reloadEpisodeStreams" => {
            emit_command(&overlay.app, "episodes");
        }
        "enableP2pForPlayerControls" => {
            emit_command(&overlay.app, "p2p:enable");
        }
        "cancelP2pForPlayerControls" => {
            emit_command(&overlay.app, "p2p:cancel");
        }
        "sources" | "openSources" | "qualityMenu" | "reloadSources" | "selectSource" => {
            if msg == "selectSource" {
                let idx = num.round() as i64;
                if idx >= 0 {
                    emit_command(&overlay.app, &format!("quality:{idx}"));
                    return;
                }
            }
            emit_command(&overlay.app, "quality");
        }
        "episodes" => {
            overlay.show_episodes.set(!overlay.show_episodes.get());
            overlay.show_sources.set(false);
            overlay
                .close_modals_token
                .set(overlay.close_modals_token.get().wrapping_add(1));
            overlay.dirty.set(true);
            emit_command(&overlay.app, "episodes");
        }
        "selectEpisode" | "episodeSelect" | "playEpisode" | "selectEpisodeStream" => {
            let idx = num.round() as i64;
            if idx >= 0 {
                emit_command(&overlay.app, &format!("episode:{idx}"));
            }
            overlay.show_episodes.set(false);
            overlay.dirty.set(true);
        }
        "backToEpisodes" => {
            overlay.show_episodes.set(true);
            overlay.show_sources.set(false);
            overlay.dirty.set(true);
        }
        "back" | "stop" | "close" | "requestStop" => {
            emit_command(&overlay.app, "stop");
        }
        "quality" => {
            emit_command(&overlay.app, "quality");
        }
        "keyboardSeekBack" => {
            let pos = player::ui_snapshot(session)
                .and_then(|s| s.position)
                .unwrap_or(0.0);
            let _ = player::seek(session, (pos - 10.0).max(0.0));
        }
        "keyboardSeekForward" => {
            let pos = player::ui_snapshot(session)
                .and_then(|s| s.position)
                .unwrap_or(0.0);
            let _ = player::seek(session, (pos + 10.0).max(0.0));
        }
        "keyboardFineSeekBack" => {
            let pos = player::ui_snapshot(session)
                .and_then(|s| s.position)
                .unwrap_or(0.0);
            let _ = player::seek(session, (pos - 3.0).max(0.0));
        }
        "keyboardFineSeekForward" => {
            let pos = player::ui_snapshot(session)
                .and_then(|s| s.position)
                .unwrap_or(0.0);
            let _ = player::seek(session, (pos + 3.0).max(0.0));
        }
        "keyboardToggle" => {
            let paused = player::ui_snapshot(session)
                .map(|s| s.paused)
                .unwrap_or(true);
            let _ = player::pause(session, !paused);
        }
        "keyboardVolumeUp" => {
            let current = player::ui_snapshot(session)
                .and_then(|s| s.volume)
                .unwrap_or(100.0);
            let _ = player::set_volume(session, (current + 5.0).min(150.0));
        }
        "keyboardVolumeDown" => {
            let current = player::ui_snapshot(session)
                .and_then(|s| s.volume)
                .unwrap_or(100.0);
            let _ = player::set_volume(session, (current - 5.0).max(0.0));
        }
        "keyboardMute" => {
            let muted = player::ui_snapshot(session)
                .map(|s| s.muted)
                .unwrap_or(false);
            let _ = player::set_muted(session, !muted);
        }
        // Known Nuvio UI actions with no Movirune-native equivalent yet.
        "pictureInPicture"
        | "dragWindow"
        | "resizeWindow"
        | "resizeStart"
        | "resizeMove"
        | "resizeEnd"
        | "submitIntroStart"
        | "submitIntroSegment"
        | "submitIntroEnd"
        | "submitIntroCommit"
        | "subtitleFontImport"
        | "subtitleFontRemove"
        | "subtitleFont"
        | "subtitleCustomStyleToggle"
        | "subtitleAutoSyncCapture"
        | "subtitleAutoSyncReload"
        | "subtitleAutoSyncCue"
        | "subtitleShadowToggle"
        | "dismissNextEpisode"
        | "exitStillWatching"
        | "parentalGuideComplete"
        | "volumeChangeTemporary"
        | "skipInterval" => {
            // Intentionally ignored (UI-only / not supported / not wired).
        }
        _ => {
            if !msg.is_empty() && !msg.starts_with("keyboard") {
                log(format!("unhandled ui message: {msg} ({num}, {text})"));
            }
        }
    }
}

fn overlay_surface_key(w: i32, h: i32, stride: i32, data: &[u8]) -> u64 {
    let mut hasher = DefaultHasher::new();
    w.hash(&mut hasher);
    h.hash(&mut hasher);
    stride.hash(&mut hasher);
    data.len().hash(&mut hasher);
    let sample = (data.len() / 256).max(1);
    for (idx, b) in data.iter().enumerate() {
        if idx % sample == 0 {
            b.hash(&mut hasher);
        }
    }
    data.first().copied().unwrap_or(0).hash(&mut hasher);
    data.last().copied().unwrap_or(0).hash(&mut hasher);
    hasher.finish()
}

fn push_overlay_surface(overlay: &Rc<Overlay>, surface: &gtk::cairo::ImageSurface) {
    if !overlay.visible.get() {
        return;
    }
    unsafe extern "C" {
        fn cairo_image_surface_get_width(s: *mut std::ffi::c_void) -> i32;
        fn cairo_image_surface_get_height(s: *mut std::ffi::c_void) -> i32;
        fn cairo_image_surface_get_stride(s: *mut std::ffi::c_void) -> i32;
        fn cairo_image_surface_get_data(s: *mut std::ffi::c_void) -> *mut u8;
    }
    let raw = surface.to_raw_none() as *mut std::ffi::c_void;
    let w = unsafe { cairo_image_surface_get_width(raw) };
    let h = unsafe { cairo_image_surface_get_height(raw) };
    let stride = unsafe { cairo_image_surface_get_stride(raw) };
    let data_ptr = unsafe { cairo_image_surface_get_data(raw) };
    if w <= 0 || h <= 0 || stride <= 0 || data_ptr.is_null() {
        return;
    }
    let len = (stride as usize) * (h as usize);
    let data_ref: &[u8] = unsafe { std::slice::from_raw_parts(data_ptr, len) };
    if w <= 0 || h <= 0 || stride <= 0 {
        return;
    }
    let key = overlay_surface_key(w, h, stride, data_ref);
    if *overlay.last_overlay_key.borrow() == key {
        return;
    }
    overlay.last_overlay_key.replace(key);

    let bytes: Vec<u8> = data_ref.to_vec();
    let ptr = bytes.as_ptr() as usize;
    // mpv copies overlay bitmap bytes during command handling.
    let args = vec![
        "overlay-add".to_owned(),
        "1".to_owned(),
        "0".to_owned(),
        "0".to_owned(),
        format!("&{ptr}"),
        "0".to_owned(),
        "bgra".to_owned(),
        w.to_string(),
        h.to_string(),
        stride.to_string(),
    ];
    let _ = player::mpv_command(Some(overlay.session), args);
    drop(bytes);

    let gen_id = overlay.generation_id.get().wrapping_add(1);
    overlay.generation_id.set(gen_id);
    if gen_id.is_multiple_of(MAX_OVERLAY_TEXTURES) {
        let _ = player::overlay_remove(Some(overlay.session), 0);
        overlay.last_overlay_key.replace(0);
        overlay.dirty.set(true);
    }
}

fn snapshot_overlay(overlay: &Rc<Overlay>) {
    if !overlay.mapped.get() {
        return;
    }
    // Keep painting while loading/not-ready/visible so controls animate (progress,
    // buffering spinner) and appear before playback starts.
    let loading = player::ui_snapshot(Some(overlay.session))
        .map(|s| s.buffering)
        .unwrap_or(true);
    let should_paint =
        !overlay.controls_ready.get() || overlay.visible.get() || loading || overlay.dirty.get();
    if !should_paint {
        // ensure stale overlay removed once
        if *overlay.last_overlay_key.borrow() != 0 {
            let _ = player::overlay_remove(Some(overlay.session), 1);
            overlay.last_overlay_key.replace(0);
        }
        return;
    }
    // Keep repainting while controls are visible/loading so CSS transitions/progress
    // stay smooth, but avoid an unbounded 30fps loop when fully hidden and idle.
    overlay
        .dirty
        .set(overlay.visible.get() || loading || !overlay.controls_ready.get());
    let weak = Rc::downgrade(overlay);
    overlay.webview.snapshot(
        SnapshotRegion::Visible,
        SnapshotOptions::TRANSPARENT_BACKGROUND,
        gio::Cancellable::NONE,
        move |result: Result<gtk::cairo::Surface, glib::Error>| {
            let Some(overlay) = weak.upgrade() else {
                return;
            };
            match result {
                Ok(surface) => {
                    // Paint the WebKit snapshot surface into an ARGB32 image surface for mpv.
                    // Use cairo C API for dimensions to avoid gtk prelude method ambiguity.
                    unsafe extern "C" {
                        fn cairo_image_surface_get_width(s: *mut std::ffi::c_void) -> i32;
                        fn cairo_image_surface_get_height(s: *mut std::ffi::c_void) -> i32;
                    }
                    let raw = surface.to_raw_none() as *mut std::ffi::c_void;
                    let w = unsafe { cairo_image_surface_get_width(raw) };
                    let h = unsafe { cairo_image_surface_get_height(raw) };
                    if w <= 0 || h <= 0 {
                        return;
                    }
                    let Ok(image) =
                        gtk::cairo::ImageSurface::create(gtk::cairo::Format::ARgb32, w, h)
                    else {
                        return;
                    };
                    {
                        let Ok(ctx) = gtk::cairo::Context::new(&image) else {
                            return;
                        };
                        let _ = ctx.set_source_surface(&surface, 0.0, 0.0);
                        let _ = ctx.paint();
                    }
                    image.flush();
                    push_overlay_surface(&overlay, &image);
                }
                Err(err) => {
                    log(format!("snapshot failed: {err}"));
                    overlay.dirty.set(true);
                }
            }
        },
    );
}

fn push_state(overlay: &Rc<Overlay>, force: bool) {
    let json = build_state_json(overlay);
    if !force && *overlay.last_sent_state.borrow() == json {
        return;
    }
    overlay.last_sent_state.replace(json.clone());
    overlay.latest_state.replace(json.clone());
    // Always attempt delivery; controls.js sets window.playerControls.
    run_js(
        &overlay.webview,
        format!("(function(){{if(window.playerControls){{window.playerControls({json});}}}})()"),
    );
}

fn schedule_timers(overlay: &Rc<Overlay>) {
    let weak_push = Rc::downgrade(overlay);
    let push_id = glib::timeout_add_local(Duration::from_millis(PUSH_INTERVAL_MS), move || {
        let Some(overlay) = weak_push.upgrade() else {
            return glib::ControlFlow::Break;
        };
        push_state(&overlay, false);
        glib::ControlFlow::Continue
    });
    overlay.push_source.replace(Some(push_id));

    let weak_snap = Rc::downgrade(overlay);
    let snap_id = glib::timeout_add_local(Duration::from_millis(SNAPSHOT_INTERVAL_MS), move || {
        let Some(overlay) = weak_snap.upgrade() else {
            return glib::ControlFlow::Break;
        };
        snapshot_overlay(&overlay);
        glib::ControlFlow::Continue
    });
    overlay.snapshot_source.replace(Some(snap_id));
}

fn clear_timers(overlay: &Overlay) {
    if let Some(id) = overlay.push_source.replace(None) {
        id.remove();
    }
    if let Some(id) = overlay.snapshot_source.replace(None) {
        id.remove();
    }
}

pub fn attach(
    app: &tauri::AppHandle,
    host_window: &gtk::ApplicationWindow,
    session: u64,
) -> Result<(), String> {
    if !supported() {
        return Err("HTML player UI requires X11/XWayland (DISPLAY)".to_owned());
    }
    detach();

    let controls_path = materialize(app)?;
    let (w, h) = host_window.size();
    let (dw, dh) = host_window.default_size();
    let (width, height) = if w > 100 && h > 100 {
        (w, h)
    } else if dw > 0 && dh > 0 {
        (dw, dh)
    } else {
        (1280, 720)
    };

    let overlay_window = gtk::Window::new(gtk::WindowType::Toplevel);
    overlay_window.set_decorated(false);
    overlay_window.set_app_paintable(true);
    overlay_window.set_accept_focus(true);
    overlay_window.set_can_focus(true);
    overlay_window.set_focus_on_map(true);
    overlay_window.set_default_size(width, height);
    overlay_window.set_transient_for(Some(host_window.upcast_ref::<gtk::Window>()));
    if let Some(screen) = gtk::prelude::WidgetExt::screen(&overlay_window)
        && let Some(visual) = screen.rgba_visual()
    {
        overlay_window.set_visual(Some(&visual));
    }

    let manager = UserContentManager::new();
    let webview = WebView::with_user_content_manager(&manager);
    webview.set_hexpand(true);
    webview.set_vexpand(true);
    if let Some(settings) = webkit2gtk::WebViewExt::settings(&webview) {
        settings.set_enable_javascript(true);
        settings.set_enable_media_stream(false);
        settings.set_enable_developer_extras(false);
        settings.set_javascript_can_open_windows_automatically(false);
        settings.set_allow_file_access_from_file_urls(true);
        settings.set_allow_universal_access_from_file_urls(false);
        settings.set_disable_web_security(false);
    }
    if let Some(context) = webview.context() {
        // Keep webview local-only; it only loads vendored local controls.
        context.set_cache_model(CacheModel::DocumentViewer);
        #[allow(deprecated)]
        context.set_tls_errors_policy(TLSErrorsPolicy::Fail);
    }

    overlay_window.add(&webview);
    overlay_window.show_all();
    overlay_window.present();
    webview.grab_focus();

    let host_xid = x11_window_id(host_window).unwrap_or(0);
    let xid = x11_window_id(&overlay_window).unwrap_or(0);
    if host_xid == 0 || xid == 0 {
        overlay_window.close();
        return Err("X11 window IDs unavailable (native Wayland backend?)".to_owned());
    }

    // Reparent through GDK (not raw XReparentWindow) so GTK/GDK dispatches pointer
    // events to the overlay. Raw X reparent breaks input delivery on XWayland.
    if let (Some(overlay_gdk), Some(host_gdk)) = (overlay_window.window(), host_window.window()) {
        overlay_gdk.reparent(&host_gdk, 0, 0);
        overlay_gdk.raise();
        overlay_gdk.set_event_compression(false);
        overlay_gdk.set_events(
            overlay_gdk.events()
                | gtk::gdk::EventMask::POINTER_MOTION_MASK
                | gtk::gdk::EventMask::BUTTON_PRESS_MASK
                | gtk::gdk::EventMask::BUTTON_RELEASE_MASK
                | gtk::gdk::EventMask::ENTER_NOTIFY_MASK
                | gtk::gdk::EventMask::LEAVE_NOTIFY_MASK
                | gtk::gdk::EventMask::SCROLL_MASK
                | gtk::gdk::EventMask::KEY_PRESS_MASK
                | gtk::gdk::EventMask::KEY_RELEASE_MASK,
        );
        if let Some(wv_gdk) = webview.window() {
            wv_gdk.set_event_compression(false);
            wv_gdk.set_events(
                wv_gdk.events()
                    | gtk::gdk::EventMask::POINTER_MOTION_MASK
                    | gtk::gdk::EventMask::BUTTON_PRESS_MASK
                    | gtk::gdk::EventMask::BUTTON_RELEASE_MASK
                    | gtk::gdk::EventMask::ENTER_NOTIFY_MASK
                    | gtk::gdk::EventMask::LEAVE_NOTIFY_MASK
                    | gtk::gdk::EventMask::SCROLL_MASK
                    | gtk::gdk::EventMask::KEY_PRESS_MASK
                    | gtk::gdk::EventMask::KEY_RELEASE_MASK,
            );
        }
        let display = gtk::prelude::WidgetExt::display(&overlay_window);
        if let Some(cursor) = gtk::gdk::Cursor::from_name(&display, "default") {
            overlay_gdk.set_cursor(Some(&cursor));
            if let Some(wv_gdk) = webview.window() {
                wv_gdk.set_cursor(Some(&cursor));
            }
        }
    } else {
        let _ = x11_reparent(xid, host_xid, 0, 0);
    }
    x11_redirect(xid);

    let overlay = Rc::new(Overlay {
        window: overlay_window.clone(),
        webview: webview.clone(),
        session,
        xid: Cell::new(xid),
        mapped: Cell::new(true),
        redirected: Cell::new(true),
        visible: Cell::new(true),
        dirty: Cell::new(true),
        controls_ready: Cell::new(false),
        latest_state: RefCell::new(String::new()),
        last_sent_state: RefCell::new(String::new()),
        last_overlay_key: RefCell::new(0),
        generation_id: Cell::new(0),
        close_modals_token: Cell::new(0),
        push_source: Cell::new(None),
        snapshot_source: Cell::new(None),
        show_sources: Cell::new(false),
        show_episodes: Cell::new(false),
        app: app.clone(),
    });

    // "player" message handler
    let weak = Rc::downgrade(&overlay);
    manager.register_script_message_handler("player");
    let _handler = manager.connect_script_message_received(Some("player"), move |_, result| {
        let Some(overlay) = weak.upgrade() else {
            return;
        };
        if let Some((msg, num, text)) = parse_bridge_message(result) {
            handle_bridge_message(&overlay, &msg, num, &text);
        }
    });
    // Keep signal handler alive by leaking it into overlay lifetime via window data.
    // (connect_* returns SignalHandlerId; dropping it does not disconnect in gtk-rs 0.18, so no keep needed.)

    // "overlayDirty" handler
    let weak_dirty = Rc::downgrade(&overlay);
    manager.register_script_message_handler("overlayDirty");
    let _dirty_handler =
        manager.connect_script_message_received(Some("overlayDirty"), move |_, _| {
            let Some(overlay) = weak_dirty.upgrade() else {
                return;
            };
            overlay.dirty.set(true);
        });

    // Keep overlay above host for pointer/keyboard input. Do not gate on
    // controls visibility: hidden chrome still needs mouse movement to reveal.
    let weak_raise = Rc::downgrade(&overlay);
    glib::timeout_add_local(Duration::from_millis(500), move || {
        let Some(overlay) = weak_raise.upgrade() else {
            return glib::ControlFlow::Break;
        };
        if overlay.mapped.get() {
            x11_raise(overlay.xid.get());
        }
        glib::ControlFlow::Continue
    });
    x11_focus(xid);

    let uri = format!("file://{}", controls_path.display());
    webview.load_uri(&uri);
    schedule_timers(&overlay);
    // Prime state so controls can render before first frame / during buffering.
    overlay.dirty.set(true);
    push_state(&overlay, true);

    OVERLAY.with(|slot| {
        *slot.borrow_mut() = Some(overlay.clone());
    });

    overlay.dirty.set(true);
    push_state(&overlay, true);
    log(format!(
        "attached Nuvio player UI overlay xid={} session={session} uri={uri}",
        xid
    ));
    Ok(())
}

fn sync_geometry(overlay: &Overlay, host: &gtk::ApplicationWindow) {
    let (x, y) = host.position();
    let (w, h) = host.size();
    if w > 0 && h > 0 {
        overlay.window.resize(w, h);
        overlay.window.move_(x, y);
    }
}

pub fn emit_close_command() {
    OVERLAY.with(|slot| {
        if let Some(overlay) = slot.borrow().as_ref() {
            let _ = overlay.app.emit("movirune-player-command", "close");
        }
    });
}

pub fn detach() {
    OVERLAY.with(|slot| {
        let Some(overlay) = slot.borrow_mut().take() else {
            return;
        };
        clear_timers(&overlay);
        let _ = player::overlay_remove(Some(overlay.session), 1);
        overlay.window.hide();
        overlay.window.close();
        log("detached player UI overlay");
    });
}

pub fn is_active() -> bool {
    OVERLAY.with(|slot| slot.borrow().is_some())
}

pub fn hide_for_external() {
    OVERLAY.with(|slot| {
        if let Some(overlay) = slot.borrow().as_ref() {
            overlay.visible.set(false);
            let _ = player::overlay_remove(Some(overlay.session), 1);
            overlay.window.hide();
        }
    });
}

pub fn show_after_external(host: &gtk::ApplicationWindow) {
    OVERLAY.with(|slot| {
        if let Some(overlay) = slot.borrow().as_ref() {
            sync_geometry(overlay, host);
            overlay.window.show_all();
            overlay.window.present();
            overlay.visible.set(true);
            overlay.dirty.set(true);
            overlay.mapped.set(true);
            push_state(overlay, true);
            x11_raise(overlay.xid.get());
            x11_focus(overlay.xid.get());
        }
    });
}

pub fn handle_host_resize(host: &gtk::ApplicationWindow) {
    OVERLAY.with(|slot| {
        if let Some(overlay) = slot.borrow().as_ref() {
            sync_geometry(overlay, host);
            if overlay.visible.get() || !overlay.controls_ready.get() {
                overlay.dirty.set(true);
            }
        }
    });
}

pub fn notify_controls_ready_probe() {
    OVERLAY.with(|slot| {
        if let Some(overlay) = slot.borrow().as_ref()
            && !overlay.controls_ready.get()
        {
            // The page will send controlsReady; keep nudging state.
            push_state(overlay, false);
        }
    });
}

pub fn player_ui_info_payload(info: UiInfo) {
    // Store metadata where build_state_json can read it (session-scoped).
    // For now metadata comes from player::chrome_meta(); source list extension can follow.
    let _ = info;
}

#[cfg(test)]
mod tests {
    use super::split_episode_label;

    #[test]
    fn splits_episode_label() {
        assert_eq!(split_episode_label("S01E02 · Pilot").0, "S01E02");
        assert_eq!(split_episode_label("S01E02 · Pilot").1, "Pilot");
        assert_eq!(split_episode_label("Just a title").1, "Just a title");
    }
}
