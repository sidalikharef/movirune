#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::Manager;
#[cfg(target_os = "linux")]
mod account;
#[cfg(target_os = "linux")]
mod addons;
#[cfg(not(target_os = "linux"))]
mod addons {
    #[tauri::command]
    pub async fn addon_fetch(_url: String) -> Result<String, u16> {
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
#[cfg(not(target_os = "linux"))]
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
    #[cfg(not(target_os = "linux"))]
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
async fn local_mp4() -> Result<bool, ()> {
    #[cfg(target_os = "linux")]
    {
        static ACTIVE: std::sync::Mutex<()> = std::sync::Mutex::new(());
        tauri::async_runtime::spawn_blocking(|| {
            let _guard = ACTIVE.try_lock().map_err(|_| ())?;
            movirune_mpv::choose_and_play().map_err(|_| ())
        })
        .await
        .map_err(|_| ())?
    }
    #[cfg(not(target_os = "linux"))]
    Err(())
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
#[cfg(not(target_os = "linux"))]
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
) -> Result<bool, ()> {
    let path = guest::local_path(&app, &id).map_err(|_| ())?;
    tauri::async_runtime::spawn_blocking(move || {
        let output = if external.unwrap_or(false) {
            movirune_mpv::Output::External
        } else {
            surface::output(window)
        };
        movirune_mpv::play_on(std::path::Path::new(&path), start.unwrap_or(0), output)
            .map_err(|_| ())
    })
    .await
    .map_err(|_| ())?
}
#[cfg(not(target_os = "linux"))]
#[tauri::command]
fn play_local(_app: tauri::AppHandle, _id: String, _start: Option<u32>) -> Result<bool, ()> {
    Err(())
}

#[cfg(target_os = "linux")]
#[tauri::command]
async fn playback(
    window: tauri::WebviewWindow,
    action: movirune_mpv::Action,
) -> Result<Option<movirune_mpv::Snapshot>, ()> {
    let toggle = matches!(action, movirune_mpv::Action::Fullscreen);
    let state =
        tauri::async_runtime::spawn_blocking(move || movirune_mpv::control(action).map_err(|_| ()))
            .await
            .map_err(|_| ())??;
    if toggle && state.as_ref().is_some_and(|s| s.embedded) {
        window
            .set_fullscreen(!window.is_fullscreen().map_err(|_| ())?)
            .map_err(|_| ())?;
    }
    Ok(state)
}
#[cfg(not(target_os = "linux"))]
#[tauri::command]
fn playback() -> Result<(), ()> {
    Err(())
}

#[cfg(target_os = "linux")]
#[tauri::command]
async fn play_stream(
    window: tauri::WebviewWindow,
    url: String,
    start: Option<u32>,
    external: Option<bool>,
) -> Result<bool, ()> {
    tauri::async_runtime::spawn_blocking(move || {
        movirune_mpv::play_url(
            &url,
            start.unwrap_or(0),
            if external.unwrap_or(false) {
                movirune_mpv::Output::External
            } else {
                surface::output(window)
            },
        )
        .map_err(|_| ())
    })
    .await
    .map_err(|_| ())?
}
#[cfg(not(target_os = "linux"))]
#[tauri::command]
fn play_stream(_url: String, _start: Option<u32>, _external: Option<bool>) -> Result<bool, ()> {
    Err(())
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
        "allow-playback",
        "allow-local-mp4",
        "allow-choose-local-file",
        "allow-play-local",
        "allow-play-stream",
        "allow-addon-fetch",
        "allow-addon-secret-set",
        "allow-addon-secret-lookup",
        "allow-addon-secret-delete",
        "allow-addon-config-get",
        "allow-addon-config-set",
    ] {
        capability = capability.permission(permission);
    }
    capability
}

fn main() {
    configure_graphics_compat();
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .ok()
        .and_then(|listener| listener.local_addr().ok())
        .map(|address| address.port())
        .unwrap_or(1430);
    tauri::Builder::default()
        .plugin(
            tauri_plugin_localhost::Builder::new(port)
                .host("127.0.0.1")
                .build(),
        )
        .setup(move |app| {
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
            tauri::WebviewWindowBuilder::new(app, "main", url)
                .title("Movirune")
                .inner_size(1100.0, 720.0)
                .min_inner_size(720.0, 520.0)
                .build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            diagnostics,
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
            local_mp4,
            choose_local_file,
            play_local,
            play_stream,
            addons::addon_fetch,
            addons::addon_secret_set,
            addons::addon_secret_lookup,
            addons::addon_secret_delete,
            addons::addon_config_get,
            addons::addon_config_set
        ])
        .build(tauri::generate_context!())
        .expect("desktop runtime failed")
        .run(|_, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                #[cfg(target_os = "linux")]
                let _ = movirune_mpv::control(movirune_mpv::Action::Stop);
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
