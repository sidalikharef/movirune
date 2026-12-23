use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{App, AppHandle, Emitter, Manager, State, WindowEvent};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct DesktopConfig {
    pub tray_enabled: bool,
    pub hide_on_close: bool,
    pub start_minimized: bool,
    pub autostart: bool,
}

impl Default for DesktopConfig {
    fn default() -> Self {
        Self {
            tray_enabled: true,
            hide_on_close: true,
            start_minimized: false,
            autostart: false,
        }
    }
}

pub struct DesktopState {
    config: Mutex<DesktopConfig>,
}

fn config_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|dir| dir.join("desktop-settings.json"))
}

fn load_config(app: &AppHandle) -> DesktopConfig {
    config_path(app)
        .and_then(|path| fs::read_to_string(path).ok())
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn save_config(app: &AppHandle, config: &DesktopConfig) -> Result<(), String> {
    let path =
        config_path(app).ok_or_else(|| "Desktop config directory is unavailable.".to_string())?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let text = serde_json::to_string_pretty(config).map_err(|error| error.to_string())?;
    fs::write(path, text).map_err(|error| error.to_string())
}

#[cfg(target_os = "linux")]
fn set_autostart(enabled: bool) -> Result<(), String> {
    let home = std::env::var_os("HOME").ok_or_else(|| "HOME is unavailable.".to_string())?;
    let autostart_dir = PathBuf::from(home).join(".config/autostart");
    let file = autostart_dir.join("org.movirune.desktop.desktop");
    if !enabled {
        if file.exists() {
            fs::remove_file(file).map_err(|error| error.to_string())?;
        }
        return Ok(());
    }
    let executable = std::env::current_exe().map_err(|error| error.to_string())?;
    let executable = executable.to_string_lossy().replace('"', "\\\"");
    fs::create_dir_all(&autostart_dir).map_err(|error| error.to_string())?;
    let entry = format!(
        "[Desktop Entry]\nType=Application\nName=Movirune\nComment=Movirune desktop media center\nExec=\"{executable}\" --minimized\nTerminal=false\nX-GNOME-Autostart-enabled=true\n"
    );
    fs::write(file, entry).map_err(|error| error.to_string())
}

#[cfg(not(target_os = "linux"))]
fn set_autostart(_enabled: bool) -> Result<(), String> {
    Err("Launch at startup is currently available in the Linux desktop build.".into())
}

pub fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn init(app: &mut App) -> Result<DesktopConfig, Box<dyn std::error::Error>> {
    let config = load_config(app.handle());
    #[cfg(target_os = "linux")]
    let _ = set_autostart(config.autostart);
    app.manage(DesktopState {
        config: Mutex::new(config.clone()),
    });

    let open = MenuItem::with_id(app, "open", "Open Movirune", true, None::<&str>)?;
    let resume = MenuItem::with_id(app, "resume", "Resume watching", true, None::<&str>)?;
    let settings = MenuItem::with_id(app, "settings", "Settings", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Movirune", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &resume, &settings, &quit])?;
    let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/icon.png"))?;
    let tray = TrayIconBuilder::with_id("main-tray")
        .icon(icon)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip("Movirune")
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main(tray.app_handle());
            }
        })
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_main(app),
            "resume" => {
                show_main(app);
                let _ = app.emit("movirune-tray-resume", ());
            }
            "settings" => {
                show_main(app);
                let _ = app.emit("movirune-tray-settings", ());
            }
            "quit" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = app.emit("movirune-quit-requested", ());
                    // Native fallback: stop playback even if the webview cannot react.
                    #[cfg(target_os = "linux")]
                    crate::player::shutdown(&window);
                    #[cfg(not(target_os = "linux"))]
                    let _ = window;
                }
                app.exit(0);
            }
            _ => {}
        })
        .build(app)?;
    let _ = tray.set_visible(config.tray_enabled);
    Ok(config)
}

pub fn install_close_handler(window: &tauri::WebviewWindow) {
    let app = window.app_handle().clone();
    #[cfg(target_os = "linux")]
    let target = window.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            let state = app.state::<DesktopState>();
            let config = state
                .config
                .lock()
                .map(|value| value.clone())
                .unwrap_or_default();
            api.prevent_close();
            if config.tray_enabled && config.hide_on_close {
                // Ask the frontend to save progress and stop playback before native cleanup.
                let _ = app.emit("movirune-hidden", ());
                // Native fallback: release player/GL/WebView even if JS is paused/stale.
                #[cfg(target_os = "linux")]
                crate::player::shutdown(&target);
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
            } else {
                let _ = app.emit("movirune-quit-requested", ());
                #[cfg(target_os = "linux")]
                crate::player::shutdown(&target);
                app.exit(0);
            }
        }
    });
}

#[tauri::command]
pub fn desktop_config_get(state: State<'_, DesktopState>) -> Result<DesktopConfig, String> {
    state
        .config
        .lock()
        .map(|value| value.clone())
        .map_err(|_| "Desktop settings are unavailable.".into())
}

#[tauri::command]
pub fn desktop_config_set(
    app: AppHandle,
    state: State<'_, DesktopState>,
    config: DesktopConfig,
) -> Result<DesktopConfig, String> {
    let previous = state
        .config
        .lock()
        .map(|value| value.clone())
        .map_err(|_| "Desktop settings are unavailable.".to_string())?;
    if previous.autostart != config.autostart {
        set_autostart(config.autostart)?;
    }
    save_config(&app, &config)?;
    if let Some(tray) = app.tray_by_id("main-tray") {
        let _ = tray.set_visible(config.tray_enabled);
    }
    *state
        .config
        .lock()
        .map_err(|_| "Desktop settings are unavailable.".to_string())? = config.clone();
    Ok(config)
}
