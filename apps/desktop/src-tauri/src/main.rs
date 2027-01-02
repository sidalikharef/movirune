#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#![recursion_limit = "512"]

use tauri::Manager;
#[cfg(any(windows, target_os = "linux"))]
mod account;
#[cfg(any(windows, target_os = "linux"))]
mod addons;
#[cfg(target_os = "linux")]
mod chrome;
#[cfg(any(windows, target_os = "linux"))]
mod p2p;
#[cfg(windows)]
#[path = "player_win.rs"]
mod player;
#[cfg(not(any(windows, target_os = "linux")))]
mod player {
    #[tauri::command]
    pub fn player_ui_info(_info: serde_json::Value) -> Result<(), String> {
        Ok(())
    }

    pub fn recent_startup_diagnostics() -> Vec<serde_json::Value> {
        Vec::new()
    }
}
#[cfg(target_os = "linux")]
mod player;
#[cfg(target_os = "linux")]
mod player_ui;
#[cfg(not(target_os = "linux"))]
mod player_ui {
    #[allow(dead_code)]
    pub fn is_active() -> bool {
        false
    }
    #[allow(dead_code)]
    pub fn is_attached() -> bool {
        false
    }
    #[allow(dead_code)]
    pub fn is_startup_ready() -> bool {
        false
    }
    #[allow(dead_code)]
    pub fn controls_visible() -> bool {
        false
    }
    #[allow(dead_code)]
    pub fn show_sources(_show: bool) {}
    #[allow(dead_code)]
    pub fn show_episodes(_show: bool) {}
    #[allow(dead_code)]
    pub fn hide() {}
    #[allow(dead_code)]
    pub fn detach() {}
    #[allow(dead_code)]
    pub fn push_now() {}
    #[allow(dead_code)]
    pub fn request_close() {}
    #[allow(dead_code)]
    pub fn request_close_modals() {}
    #[allow(dead_code)]
    pub fn snapshot_state() -> serde_json::Value {
        serde_json::json!({"active":false,"attached":false})
    }
    #[allow(dead_code)]
    pub fn attach(
        _window: tauri::WebviewWindow,
        _session: u64,
        _width: u32,
        _height: u32,
    ) -> Result<(), String> {
        Err("Nuvio player UI is currently available in the Linux desktop build.".into())
    }
}
mod desktop_lifecycle;
mod window_state;
#[cfg(not(any(windows, target_os = "linux")))]
mod p2p {
    #[derive(Default)]
    pub struct P2pManager;
    #[derive(serde::Serialize)]
    #[serde(rename_all = "camelCase")]
    pub struct P2pPlayResponse {
        pub session_id: String,
        pub file_name: String,
        pub file_size: u64,
        pub media_ext: String,
        pub player_session: u64,
    }
    #[derive(serde::Serialize)]
    #[serde(rename_all = "camelCase")]
    pub struct P2pStatus {
        pub session_id: String,
        pub state: String,
        pub progress: f64,
        pub downloaded_bytes: u64,
        pub uploaded_bytes: u64,
        pub total_bytes: u64,
        pub download_speed: f64,
        pub upload_speed: f64,
        pub peers: u32,
        pub file_name: String,
        pub file_size: u64,
        pub error: Option<String>,
    }
    #[derive(serde::Deserialize)]
    #[allow(dead_code)]
    pub struct P2pPlayRequest {
        pub magnet: Option<String>,
        pub info_hash: Option<String>,
        pub name: Option<String>,
        pub file_hint: Option<String>,
        pub file_index: Option<usize>,
        pub trackers: Option<Vec<String>>,
        pub max_bytes: Option<u64>,
        pub opt_in: bool,
        pub start: Option<u32>,
        pub external: Option<bool>,
        pub hwdec: Option<String>,
        pub launch_id: Option<u64>,
    }
    #[tauri::command]
    pub async fn p2p_play(
        _window: tauri::WebviewWindow,
        _manager: tauri::State<'_, P2pManager>,
        _request: P2pPlayRequest,
    ) -> Result<P2pPlayResponse, String> {
        Err("BitTorrent playback is currently available in the Linux desktop build.".into())
    }
    #[tauri::command]
    pub fn p2p_status(_manager: tauri::State<'_, P2pManager>) -> Vec<P2pStatus> {
        Vec::new()
    }
    #[tauri::command]
    pub async fn p2p_stop(
        _manager: tauri::State<'_, P2pManager>,
        _session_id: String,
    ) -> Result<(), String> {
        Ok(())
    }
    #[tauri::command]
    pub async fn p2p_stop_all(_manager: tauri::State<'_, P2pManager>) -> Result<(), String> {
        Ok(())
    }
    #[tauri::command]
    pub fn p2p_storage_get() -> Result<serde_json::Value, String> {
        Err("P2P storage management is currently available in the Linux desktop build.".into())
    }
    #[tauri::command]
    pub fn p2p_storage_set(
        _budget_bytes: Option<u64>,
        _auto_cleanup: Option<bool>,
    ) -> Result<serde_json::Value, String> {
        Err("P2P storage management is currently available in the Linux desktop build.".into())
    }
    #[tauri::command]
    pub fn p2p_storage_clear() -> Result<serde_json::Value, String> {
        Err("P2P storage management is currently available in the Linux desktop build.".into())
    }
    #[tauri::command]
    #[allow(clippy::too_many_arguments)]
    pub fn p2p_streaming_set(
        _consent_granted: Option<bool>,
        _p2p_enabled: Option<bool>,
        _recovery_enabled: Option<bool>,
        _fallback_enabled: Option<bool>,
        _bandwidth_limit_kbps: Option<u64>,
    ) -> Result<serde_json::Value, String> {
        Err("P2P streaming settings are currently available in the Linux desktop build.".into())
    }
}
#[cfg(not(any(windows, target_os = "linux")))]
mod addons {
    #[tauri::command]
    pub async fn addon_fetch(_url: String) -> Result<String, String> {
        Err("501:Native add-on command is unavailable on this platform or build.".into())
    }
    #[tauri::command]
    pub async fn livetv_fetch(_url: String) -> Result<String, u16> {
        Err(501)
    }
    #[tauri::command]
    pub async fn addon_secret_set(_scope: String, _key: String, _value: String) -> Result<(), u16> {
        Err(501)
    }
    #[tauri::command]
    pub async fn addon_secret_lookup(_scope: String, _key: String) -> Result<String, u16> {
        Err(501)
    }
    #[tauri::command]
    pub async fn addon_secret_delete(_scope: String, _key: String) -> Result<(), u16> {
        Err(501)
    }
    #[tauri::command]
    pub fn addon_config_get(_account: String, _origin: String) -> Result<String, u16> {
        Err(501)
    }
    #[tauri::command]
    pub fn addon_config_set(
        _account: String,
        _origin: String,
        _values: serde_json::Value,
    ) -> Result<(), u16> {
        Err(501)
    }
}
mod guest;
#[cfg(target_os = "linux")]
mod surface;
#[cfg(not(any(windows, target_os = "linux")))]
mod account {
    #[tauri::command]
    pub fn account_origin() -> Result<String, ()> {
        Err(())
    }
    #[tauri::command]
    pub fn account_request() -> Result<(), ()> {
        Err(())
    }
    #[tauri::command]
    pub fn account_environment_command() -> &'static str {
        "unavailable"
    }
}

#[cfg(target_os = "linux")]
fn should_disable_dmabuf(wayland: bool, nvidia: bool, already_configured: bool) -> bool {
    wayland && nvidia && !already_configured
}

#[cfg(target_os = "linux")]
fn nvidia_present() -> bool {
    std::path::Path::new("/proc/driver/nvidia/version").exists()
        || std::path::Path::new("/dev/nvidiactl").exists()
}

#[cfg(target_os = "linux")]
fn configure_graphics_compat() {
    let configured = std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_some();
    if should_disable_dmabuf(
        std::env::var_os("WAYLAND_DISPLAY").is_some(),
        nvidia_present(),
        configured,
    ) {
        // WebKitGTK's DMA-BUF renderer can fail to allocate GBM buffers on NVIDIA Wayland.
        unsafe {
            std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
        }
    }
}

#[cfg(not(target_os = "linux"))]
fn configure_graphics_compat() {}

fn graphics_compat_mode() -> &'static str {
    match std::env::var("WEBKIT_DISABLE_DMABUF_RENDERER") {
        Ok(value) if value == "1" => "webkit-dmabuf-disabled",
        Ok(_) => "user-configured",
        Err(_) => "default",
    }
}

#[derive(serde::Serialize)]
struct Diagnostics {
    version: &'static str,
    revision: &'static str,
    os: &'static str,
    arch: &'static str,
    session: &'static str,
    renderer: &'static str,
    graphics_compat: &'static str,
    playback_diagnostics: Vec<serde_json::Value>,
}

#[tauri::command]
fn diagnostics(window: tauri::WebviewWindow) -> Diagnostics {
    let _ = &window;
    let session = match std::env::var("XDG_SESSION_TYPE") {
        Ok(value) if value.eq_ignore_ascii_case("wayland") => "wayland",
        Ok(value) if value.eq_ignore_ascii_case("x11") => "x11",
        _ => "unknown",
    };
    #[cfg(target_os = "linux")]
    let renderer = surface::render_mode(&window);
    #[cfg(not(target_os = "linux"))]
    let renderer = "external-window";
    Diagnostics {
        version: env!("CARGO_PKG_VERSION"),
        revision: env!("MOVIRUNE_BUILD_REVISION"),
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        session,
        renderer,
        graphics_compat: graphics_compat_mode(),
        playback_diagnostics: player::recent_startup_diagnostics(),
    }
}

#[derive(serde::Serialize)]
struct PlaybackCapabilities {
    local_media: bool,
    progressive_https: bool,
    hls: bool,
    dash: bool,
    seeking: bool,
    audio_tracks: bool,
    subtitle_tracks: bool,
    external_subtitles: bool,
    speed: bool,
    aspect_ratio: bool,
    hwdec_auto_safe: bool,
    hwdec_software: bool,
    fullscreen: bool,
    chapters: bool,
    picture_in_picture: bool,
    hdr_metadata: bool,
    wayland_embedded: bool,
}

#[cfg(target_os = "linux")]
#[tauri::command]
fn player_prepare_transition() {
    player::prepare_transition();
}
#[cfg(not(target_os = "linux"))]
#[tauri::command]
fn player_prepare_transition() {}

#[tauri::command]
fn playback_capabilities() -> PlaybackCapabilities {
    #[cfg(target_os = "linux")]
    {
        let c = movirune_mpv::capabilities();
        PlaybackCapabilities {
            local_media: c.local_media,
            progressive_https: c.progressive_https,
            hls: c.hls,
            dash: c.dash,
            seeking: c.seeking,
            audio_tracks: c.audio_tracks,
            subtitle_tracks: c.subtitle_tracks,
            external_subtitles: c.external_subtitles,
            speed: c.speed,
            aspect_ratio: c.aspect_ratio,
            hwdec_auto_safe: c.hwdec_auto_safe,
            hwdec_software: c.hwdec_software,
            fullscreen: c.fullscreen,
            chapters: c.chapters,
            picture_in_picture: c.picture_in_picture,
            hdr_metadata: c.hdr_metadata,
            wayland_embedded: c.wayland_embedded,
        }
    }
    #[cfg(windows)]
    {
        PlaybackCapabilities {
            local_media: true,
            progressive_https: true,
            hls: true,
            dash: true,
            seeking: true,
            audio_tracks: true,
            subtitle_tracks: true,
            external_subtitles: true,
            speed: true,
            aspect_ratio: true,
            hwdec_auto_safe: true,
            hwdec_software: true,
            fullscreen: true,
            chapters: true,
            picture_in_picture: false,
            hdr_metadata: false,
            wayland_embedded: false,
        }
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        PlaybackCapabilities {
            local_media: false,
            progressive_https: false,
            hls: false,
            dash: false,
            seeking: false,
            audio_tracks: false,
            subtitle_tracks: false,
            external_subtitles: false,
            speed: false,
            aspect_ratio: false,
            hwdec_auto_safe: false,
            hwdec_software: false,
            fullscreen: false,
            chapters: false,
            picture_in_picture: false,
            hdr_metadata: false,
            wayland_embedded: false,
        }
    }
}

#[tauri::command]
async fn local_mp4(window: tauri::WebviewWindow) -> Result<bool, ()> {
    #[cfg(target_os = "linux")]
    {
        let _ = &window;
        static ACTIVE: std::sync::Mutex<()> = std::sync::Mutex::new(());
        tauri::async_runtime::spawn_blocking(|| {
            let _guard = ACTIVE.try_lock().map_err(|_| ())?;
            movirune_mpv::choose_and_play().map_err(|_| ())
        })
        .await
        .map_err(|_| ())?
    }
    #[cfg(windows)]
    {
        let Some(path) = tauri::async_runtime::spawn_blocking(player::choose_local_file)
            .await
            .map_err(|_| ())?
        else {
            return Ok(false);
        };
        tauri::async_runtime::spawn_blocking(move || {
            player::play_on(window, &path, 0, None)
                .map(|_| true)
                .map_err(|_| ())
        })
        .await
        .map_err(|_| ())?
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        let _ = window;
        Err(())
    }
}

#[cfg(target_os = "linux")]
#[tauri::command]
async fn choose_local_file(app: tauri::AppHandle) -> Result<Option<guest::LocalEntry>, ()> {
    let pick =
        tauri::async_runtime::spawn_blocking(|| movirune_mpv::choose_local().map_err(|_| ()))
            .await
            .map_err(|_| ())??;
    let Some(pick) = pick else {
        return Ok(None);
    };
    let entry = guest::register_local(&app, &pick.id, &pick.path.to_string_lossy(), &pick.name)
        .map_err(|_| ())?;
    Ok(Some(entry))
}
#[cfg(windows)]
#[tauri::command]
async fn choose_local_file(app: tauri::AppHandle) -> Result<Option<guest::LocalEntry>, ()> {
    let pick = tauri::async_runtime::spawn_blocking(player::choose_local_file)
        .await
        .map_err(|_| ())?;
    let Some(path) = pick else {
        return Ok(None);
    };
    let entry = guest::register_adhoc(&app, &path).map_err(|_| ())?;
    Ok(Some(entry))
}
#[cfg(not(any(windows, target_os = "linux")))]
#[tauri::command]
fn choose_local_file(_app: tauri::AppHandle) -> Result<Option<guest::LocalEntry>, ()> {
    Err(())
}

#[cfg(target_os = "linux")]
#[tauri::command]
async fn play_local(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    id: String,
    start: Option<u32>,
    external: Option<bool>,
    hwdec: Option<String>,
    launch_id: Option<u64>,
) -> Result<u64, String> {
    let path =
        guest::local_path(&app, &id).map_err(|_| "Local media is unavailable.".to_string())?;
    let start = start.unwrap_or(0);
    if external.unwrap_or(false) {
        tauri::async_runtime::spawn_blocking(move || {
            movirune_mpv::play_on(
                std::path::Path::new(&path),
                start,
                movirune_mpv::Output::External,
            )
            .map(|ok| if ok { 0 } else { 1 })
            .map_err(|_| "The external player could not be opened.".to_string())
        })
        .await
        .map_err(|_| "The external player task failed.".to_string())?
    } else {
        tauri::async_runtime::spawn_blocking(move || {
            player::play_on_with_launch(
                window,
                std::path::Path::new(&path),
                start,
                hwdec.as_deref(),
                launch_id,
            )
        })
        .await
        .map_err(|_| "The native player task failed.".to_string())?
    }
}
#[cfg(windows)]
#[tauri::command]
async fn play_local(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    id: String,
    start: Option<u32>,
    _external: Option<bool>,
    hwdec: Option<String>,
    launch_id: Option<u64>,
) -> Result<u64, String> {
    let path =
        guest::local_path(&app, &id).map_err(|_| "Local media is unavailable.".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        player::play_on_with_launch(
            window,
            std::path::Path::new(&path),
            start.unwrap_or(0),
            hwdec.as_deref(),
            launch_id,
        )
    })
    .await
    .map_err(|_| "The native player task failed.".to_string())?
}
#[cfg(not(any(windows, target_os = "linux")))]
#[tauri::command]
fn play_local(
    _app: tauri::AppHandle,
    _id: String,
    _start: Option<u32>,
    _external: Option<bool>,
    _hwdec: Option<String>,
    _launch_id: Option<u64>,
) -> Result<u64, String> {
    Err("Integrated playback is unavailable on this platform.".into())
}

#[cfg(target_os = "linux")]
#[tauri::command]
async fn playback(
    window: tauri::WebviewWindow,
    action: movirune_mpv::Action,
    session: Option<u64>,
) -> Result<Option<serde_json::Value>, String> {
    let toggle = matches!(action, movirune_mpv::Action::Fullscreen);
    let state = if player::active() {
        let target = window.clone();
        tauri::async_runtime::spawn_blocking(move || player::control(&target, action, session))
            .await
            .map_err(|_| "The native player task failed.".to_string())??
    } else if matches!(session, Some(value) if value != 0) {
        if matches!(action, movirune_mpv::Action::Stop) {
            player::cancel_pending();
        }
        return Ok(None);
    } else {
        tauri::async_runtime::spawn_blocking(move || {
            if matches!(action, movirune_mpv::Action::Stop) {
                player::cancel_pending();
            }
            movirune_mpv::control(action)
                .map_err(|_| "The player could not complete that action.".to_string())
                .and_then(|state| {
                    serde_json::to_value(state)
                        .map(Some)
                        .map_err(|_| "The player response could not be encoded.".to_string())
                })
        })
        .await
        .map_err(|_| "The native player task failed.".to_string())??
    };
    if toggle
        && state.as_ref().is_some_and(|value| {
            value.get("embedded").and_then(serde_json::Value::as_bool) == Some(true)
        })
    {
        window_state::toggle_player_fullscreen(&window)?;
    }
    Ok(state)
}
#[cfg(windows)]
#[tauri::command]
fn playback(
    window: tauri::WebviewWindow,
    action: serde_json::Value,
    session: Option<u64>,
) -> Result<Option<serde_json::Value>, String> {
    player::control_json(&window, &action, session)
}
#[cfg(not(any(windows, target_os = "linux")))]
#[tauri::command]
fn playback(
    _action: serde_json::Value,
    _session: Option<u64>,
) -> Result<Option<serde_json::Value>, String> {
    Err("Integrated playback is unavailable on this platform.".into())
}

#[cfg(target_os = "linux")]
#[tauri::command]
async fn play_stream(
    window: tauri::WebviewWindow,
    url: String,
    start: Option<u32>,
    external: Option<bool>,
    hwdec: Option<String>,
    launch_id: Option<u64>,
) -> Result<u64, String> {
    let start = start.unwrap_or(0);
    if external.unwrap_or(false) {
        tauri::async_runtime::spawn_blocking(move || {
            movirune_mpv::play_url(&url, start, movirune_mpv::Output::External)
                .map(|ok| if ok { 0 } else { 1 })
                .map_err(|_| "The external player could not be opened.".to_string())
        })
        .await
        .map_err(|_| "The external player task failed.".to_string())?
    } else {
        tauri::async_runtime::spawn_blocking(move || {
            player::play_url_with_launch(window, &url, start, hwdec.as_deref(), launch_id)
        })
        .await
        .map_err(|_| "The native player task failed.".to_string())?
    }
}
#[cfg(windows)]
#[tauri::command]
async fn play_stream(
    window: tauri::WebviewWindow,
    url: String,
    start: Option<u32>,
    _external: Option<bool>,
    hwdec: Option<String>,
    launch_id: Option<u64>,
) -> Result<u64, String> {
    tauri::async_runtime::spawn_blocking(move || {
        player::play_url_with_launch(
            window,
            &url,
            start.unwrap_or(0),
            hwdec.as_deref(),
            launch_id,
        )
    })
    .await
    .map_err(|_| "The native player task failed.".to_string())?
}
#[cfg(not(any(windows, target_os = "linux")))]
#[tauri::command]
fn play_stream(
    _url: String,
    _start: Option<u32>,
    _external: Option<bool>,
    _hwdec: Option<String>,
    _launch_id: Option<u64>,
) -> Result<u64, String> {
    Err("Integrated playback is unavailable on this platform.".into())
}

#[cfg(target_os = "linux")]
#[tauri::command]
async fn load_subtitle_url(url: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if player::active() {
            player::load_subtitle_url(&url)
        } else {
            movirune_mpv::load_remote_subtitle(&url)
                .map(|snapshot| snapshot.is_some())
                .map_err(|_| "The remote subtitle could not be loaded.".to_string())
        }
    })
    .await
    .map_err(|_| "The remote subtitle could not be loaded.".to_string())?
}
#[cfg(windows)]
#[tauri::command]
async fn load_subtitle_url(url: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || player::load_subtitle_url(&url))
        .await
        .map_err(|_| "The remote subtitle task failed.".to_string())?
}
#[cfg(not(any(windows, target_os = "linux")))]
#[tauri::command]
fn load_subtitle_url(_url: String) -> Result<bool, String> {
    Err("Remote subtitles are unavailable on this platform.".into())
}

fn allow_window_commands(
    mut capability: tauri::ipc::CapabilityBuilder,
) -> tauri::ipc::CapabilityBuilder {
    for permission in [
        "allow-diagnostics",
        "allow-playback-capabilities",
        "allow-account-origin",
        "allow-account-environment-command",
        "allow-account-request",
        "allow-guest-state",
        "allow-local-folder-pick",
        "allow-local-scan",
        "allow-local-scan-cancel",
        "allow-local-scan-status",
        "allow-local-media-progress",
        "allow-local-media-list",
        "allow-local-media-delete",
        "allow-local-media-set-watched",
        "allow-local-folders",
        "allow-local-folder-remove",
        "core:event:default",
        "allow-playback",
        "allow-player-ui-info",
        "allow-desktop-config-get",
        "allow-desktop-config-set",
        "allow-local-mp4",
        "allow-choose-local-file",
        "allow-play-local",
        "allow-play-stream",
        "allow-load-subtitle-url",
        "allow-addon-fetch",
        "allow-livetv-fetch",
        "allow-addon-secret-set",
        "allow-addon-secret-lookup",
        "allow-addon-secret-delete",
        "allow-addon-config-get",
        "allow-addon-config-set",
        "allow-p2p-play",
        "allow-p2p-status",
        "allow-p2p-stop",
        "allow-p2p-stop-all",
        "allow-p2p-storage-get",
        "allow-p2p-storage-set",
        "allow-p2p-storage-clear",
        "allow-p2p-streaming-set",
    ] {
        capability = capability.permission(permission);
    }
    capability
}

#[cfg(target_os = "linux")]
fn playback_probe(window: tauri::WebviewWindow) {
    use std::time::{Duration, Instant};
    std::thread::sleep(Duration::from_millis(350));
    let hwdec = std::env::var("MOVIRUNE_TEST_HWDEC").ok();
    let started = Instant::now();
    let result = if let Ok(path) = std::env::var("MOVIRUNE_TEST_PLAYBACK_FILE") {
        eprintln!("MVPROBE stage=start transport=local-file");
        player::play_on(
            window.clone(),
            std::path::Path::new(&path),
            0,
            hwdec.as_deref(),
        )
    } else if let Ok(url) = std::env::var("MOVIRUNE_TEST_PLAYBACK_URL") {
        eprintln!("MVPROBE stage=start transport=url");
        player::play_url(window.clone(), &url, 0, hwdec.as_deref())
    } else {
        Err("missing probe media".to_string())
    };
    let session = match result {
        Ok(session) => {
            eprintln!("MVPROBE stage=session_started session={session}");
            session
        }
        Err(error) => {
            eprintln!("MVPROBE stage=failed error={error}");
            window.app_handle().exit(1);
            return;
        }
    };
    let limit = std::env::var("MOVIRUNE_TEST_PLAYBACK_SECS")
        .ok()
        .and_then(|value| value.parse::<u64>().ok())
        .unwrap_or(12)
        .clamp(3, 700);
    let mut first_frame_logged = false;
    let mut last_position = -1.0;
    let mut exit_code = 1;
    while started.elapsed() < Duration::from_secs(limit) {
        std::thread::sleep(Duration::from_millis(120));
        match player::ui_status(session) {
            Some(player::UiStatus::State(snapshot)) => {
                if snapshot.first_frame && !first_frame_logged {
                    first_frame_logged = true;
                    eprintln!(
                        "MVPROBE stage=first_frame elapsed_ms={} transport={} codec={} hw={} width={:?} height={:?} uosc={} startup_ms={:?} prepare_ms={:?} engine_init_ms={:?} surface_attach_ms={:?} loadfile_ms={:?} first_frame_ms={:?}",
                        started.elapsed().as_millis(),
                        snapshot.transport,
                        snapshot.video_codec,
                        snapshot.hw,
                        snapshot.width,
                        snapshot.height,
                        if movirune_mpv::uosc_disabled() {
                            "disabled"
                        } else {
                            "enabled"
                        },
                        snapshot.startup_ms,
                        snapshot.prepare_ms,
                        snapshot.engine_init_ms,
                        snapshot.surface_attach_ms,
                        snapshot.loadfile_ms,
                        snapshot.first_frame_ms,
                    );
                    exit_code = 0;
                }
                if let Some(position) = snapshot.position
                    && (position - last_position).abs() >= 1.0
                {
                    last_position = position;
                    eprintln!(
                        "MVPROBE stage=playing elapsed_ms={} position={:.2} duration={:?} buffering={}",
                        started.elapsed().as_millis(),
                        position,
                        snapshot.duration,
                        snapshot.buffering,
                    );
                }
            }
            Some(player::UiStatus::Ended) => {
                eprintln!(
                    "MVPROBE stage=ended elapsed_ms={}",
                    started.elapsed().as_millis()
                );
                exit_code = 0;
                break;
            }
            Some(player::UiStatus::Failed(message)) => {
                eprintln!(
                    "MVPROBE stage=failed elapsed_ms={} error={message}",
                    started.elapsed().as_millis()
                );
                break;
            }
            None => {}
        }
    }
    player::shutdown(&window);
    eprintln!("MVPROBE stage=done exit={exit_code}");
    window.app_handle().exit(exit_code);
}

fn main() {
    // Offline packaging probe. Exercise the same commands as the account screen.
    #[cfg(any(windows, target_os = "linux"))]
    if std::env::args_os()
        .nth(1)
        .is_some_and(|arg| arg == "--verify-official-account")
    {
        let valid = account::account_origin().as_deref()
            == Ok("https://movirune-server.sidalikharef.cc")
            && account::account_environment_command() == "alpha";
        std::process::exit(if valid { 0 } else { 1 });
    }
    #[cfg(target_os = "linux")]
    unsafe {
        libc::setlocale(libc::LC_NUMERIC, c"C".as_ptr());
    }
    configure_graphics_compat();
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .ok()
        .and_then(|listener| listener.local_addr().ok())
        .map(|address| address.port())
        .unwrap_or(1430);
    #[cfg(any(windows, target_os = "linux"))]
    let p2p_manager = p2p::P2pManager::default();
    #[cfg(not(any(windows, target_os = "linux")))]
    let p2p_manager = p2p::P2pManager;
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(
            tauri_plugin_localhost::Builder::new(port)
                .host("127.0.0.1")
                .build(),
        )
        .setup(move |app| {
            desktop_lifecycle::init(app);
            #[cfg(dev)]
            let url = {
                let origin: tauri::Url = "http://localhost:5173".parse()?;
                app.add_capability(allow_window_commands(
                    tauri::ipc::CapabilityBuilder::new("main")
                        .remote(origin.to_string())
                        .window("main"),
                ))?;
                tauri::WebviewUrl::App(std::path::PathBuf::from("/"))
            };
            #[cfg(not(dev))]
            let url = {
                let url: tauri::Url = format!("http://127.0.0.1:{port}").parse()?;
                app.add_capability(allow_window_commands(
                    tauri::ipc::CapabilityBuilder::new("main")
                        .remote(url.to_string())
                        .window("main"),
                ))?;
                tauri::WebviewUrl::External(url)
            };
            let window = tauri::WebviewWindowBuilder::new(app, "main", url)
                .title("Movirune")
                .inner_size(1100.0, 720.0)
                .min_inner_size(720.0, 520.0)
                .visible(false)
                .build()?;
            #[cfg(target_os = "linux")]
            {
                use gtk::prelude::*;
                if let Some(screen) = gtk::gdk::Screen::default() {
                    let provider = gtk::CssProvider::new();
                    let _ = provider.load_from_data(b"window{background-color:#07070c;}");
                    gtk::StyleContext::add_provider_for_screen(
                        &screen,
                        &provider,
                        gtk::STYLE_PROVIDER_PRIORITY_APPLICATION,
                    );
                    if let Some(visual) = screen.rgba_visual()
                        && let Ok(gtk_window) = window.gtk_window()
                    {
                        gtk_window.set_visual(Some(&visual));
                        gtk_window.set_app_paintable(true);
                    }
                }
            }
            desktop_lifecycle::install_close_handler(&window);
            window.show()?;
            #[cfg(target_os = "linux")]
            {
                let probe_window = window.clone();
                if std::env::var_os("MOVIRUNE_TEST_PLAYBACK_FILE").is_some()
                    || std::env::var_os("MOVIRUNE_TEST_PLAYBACK_URL").is_some()
                {
                    std::thread::spawn(move || playback_probe(probe_window));
                }
            }
            #[cfg(not(target_os = "linux"))]
            let _ = window;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            diagnostics,
            player_prepare_transition,
            playback_capabilities,
            account::account_origin,
            account::account_environment_command,
            account::account_request,
            guest::guest_state,
            guest::local_folder_pick,
            guest::local_scan,
            guest::local_scan_cancel,
            guest::local_scan_status,
            guest::local_media_progress,
            guest::local_media_list,
            guest::local_media_delete,
            guest::local_media_set_watched,
            guest::local_folders,
            guest::local_folder_remove,
            playback,
            player::player_ui_info,
            desktop_lifecycle::desktop_config_get,
            desktop_lifecycle::desktop_config_set,
            local_mp4,
            choose_local_file,
            play_local,
            play_stream,
            load_subtitle_url,
            addons::addon_fetch,
            addons::livetv_fetch,
            addons::addon_secret_set,
            addons::addon_secret_lookup,
            addons::addon_secret_delete,
            addons::addon_config_get,
            addons::addon_config_set,
            p2p::p2p_play,
            p2p::p2p_status,
            p2p::p2p_stop,
            p2p::p2p_stop_all,
            p2p::p2p_storage_get,
            p2p::p2p_storage_set,
            p2p::p2p_storage_clear,
            p2p::p2p_streaming_set
        ])
        .manage(p2p_manager)
        .build(tauri::generate_context!())
        .expect("desktop runtime failed")
        .run(|app, event| {
            #[cfg(not(any(windows, target_os = "linux")))]
            let _ = app;
            if matches!(event, tauri::RunEvent::Exit) {
                #[cfg(target_os = "linux")]
                {
                    if let Some(window) = app.get_webview_window("main") {
                        player::shutdown(&window);
                    }
                    let _ = movirune_mpv::control(movirune_mpv::Action::Stop);
                    let manager = tauri::Manager::state::<p2p::P2pManager>(app);
                    tauri::async_runtime::block_on(manager.stop_all());
                }
                #[cfg(windows)]
                {
                    if let Some(window) = app.get_webview_window("main") {
                        player::shutdown(&window);
                    }
                    let manager = tauri::Manager::state::<p2p::P2pManager>(app);
                    tauri::async_runtime::block_on(manager.stop_all());
                }
            }
        });
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::should_disable_dmabuf;

    #[test]
    fn graphics_compat_only_disables_unconfigured_nvidia_wayland_dmabuf() {
        assert!(should_disable_dmabuf(true, true, false));
        assert!(!should_disable_dmabuf(true, true, true));
        assert!(!should_disable_dmabuf(false, true, false));
        assert!(!should_disable_dmabuf(true, false, false));
    }
}

#[cfg(all(test, any(windows, target_os = "linux")))]
mod native_addon_entry_tests {
    #[tokio::test]
    async fn registered_addon_entry_has_real_https_boundary() {
        // Calls the same Rust command registered by generate_handler!, without
        // making any network request or relying on a particular provider.
        for url in [
            "https://127.0.0.1/manifest.json",
            "https://192.168.1.10/stream/movie/test.json",
            "http://provider.example/manifest.json",
        ] {
            let error = super::addons::addon_fetch(url.into()).await.unwrap_err();
            assert!(error.starts_with("400:"), "{error}");
        }
    }
}
