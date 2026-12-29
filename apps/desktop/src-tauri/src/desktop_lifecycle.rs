use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{App, AppHandle, Emitter, Manager, State, WindowEvent};

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct DesktopConfig {
    pub autostart: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub updates_disabled: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub preview_updates: bool,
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
        "[Desktop Entry]\nType=Application\nName=Movirune\nComment=Movirune desktop media center\nExec=\"{executable}\"\nTerminal=false\nX-GNOME-Autostart-enabled=true\n"
    );
    fs::write(file, entry).map_err(|error| error.to_string())
}

#[cfg(not(target_os = "linux"))]
fn set_autostart(_enabled: bool) -> Result<(), String> {
    Err("Launch at startup is currently available in the Linux desktop build.".into())
}

pub fn init(app: &mut App) {
    // Keep startup and update preferences. Older tray settings are ignored.
    let config = load_config(app.handle());
    #[cfg(target_os = "linux")]
    let _ = set_autostart(config.autostart);
    app.manage(DesktopState {
        config: Mutex::new(config),
    });
}

pub fn install_close_handler(window: &tauri::WebviewWindow) {
    let app = window.app_handle().clone();
    #[cfg(target_os = "linux")]
    let target = window.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            // Explicitly quit the application. No settings, launch arguments or
            // legacy config files can keep the process running after close.
            api.prevent_close();
            let _ = app.emit("movirune-quit-requested", ());
            #[cfg(target_os = "linux")]
            {
                crate::player::cancel_pending();
                crate::player::shutdown(&target);
            }
            app.exit(0);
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
    *state
        .config
        .lock()
        .map_err(|_| "Desktop settings are unavailable.".to_string())? = config.clone();
    Ok(config)
}

#[cfg(test)]
mod tests {
    use super::DesktopConfig;

    #[test]
    fn legacy_tray_options_are_ignored_and_autostart_is_preserved() {
        let old: DesktopConfig = serde_json::from_str(
            r#"{"trayEnabled":true,"hideOnClose":true,"startMinimized":true,"autostart":true}"#,
        )
        .unwrap();
        assert!(old.autostart);
        assert_eq!(
            serde_json::to_value(old).unwrap(),
            serde_json::json!({ "autostart": true })
        );
        assert!(!DesktopConfig::default().autostart);
        assert_eq!(
            serde_json::from_str::<DesktopConfig>(r#"{"hideOnClose":true}"#).unwrap(),
            DesktopConfig::default()
        );
    }
}
