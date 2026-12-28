//! Saves and restores the main window state around player fullscreen.

#[cfg(target_os = "linux")]
mod imp {
    use std::sync::Mutex;
    use tauri::{LogicalPosition, LogicalSize, WebviewWindow};

    #[derive(Clone, Debug)]
    struct SavedWindowState {
        maximized: bool,
        width: f64,
        height: f64,
        x: Option<f64>,
        y: Option<f64>,
        decorations: bool,
    }

    static SAVED: Mutex<Option<SavedWindowState>> = Mutex::new(None);
    static KEEP_FULLSCREEN_FOR_TRANSITION: Mutex<bool> = Mutex::new(false);

    fn capture(window: &WebviewWindow) -> Option<SavedWindowState> {
        let maximized = window.is_maximized().ok()?;
        let decorations = window.is_decorated().ok().unwrap_or(true);
        let scale = window.scale_factor().ok().unwrap_or(1.0).max(0.1);
        let size = window.outer_size().ok()?;
        let pos = window.outer_position().ok();
        Some(SavedWindowState {
            maximized,
            width: (size.width as f64 / scale).max(640.0),
            height: (size.height as f64 / scale).max(420.0),
            x: pos.map(|p| p.x as f64 / scale),
            y: pos.map(|p| p.y as f64 / scale),
            decorations,
        })
    }

    pub fn mark_playback_transition(keep: bool) {
        if let Ok(mut slot) = KEEP_FULLSCREEN_FOR_TRANSITION.lock() {
            *slot = keep;
        }
    }

    fn take_transition_keep() -> bool {
        KEEP_FULLSCREEN_FOR_TRANSITION
            .lock()
            .map(|mut slot| {
                let keep = *slot;
                *slot = false;
                keep
            })
            .unwrap_or(false)
    }

    pub fn enter_player_fullscreen(window: &WebviewWindow) -> Result<(), String> {
        let mut saved = SAVED
            .lock()
            .map_err(|_| "Window state unavailable.".to_string())?;
        if saved.is_none() {
            *saved = capture(window);
        }
        drop(saved);
        window
            .set_fullscreen(true)
            .map_err(|_| "Fullscreen could not be enabled.".to_string())?;
        let _ = window.set_decorations(false);
        Ok(())
    }

    pub fn exit_player_fullscreen(window: &WebviewWindow) -> Result<(), String> {
        mark_playback_transition(false);
        let saved = SAVED
            .lock()
            .map_err(|_| "Window state unavailable.".to_string())?
            .take();
        let _ = window.set_fullscreen(false);
        if let Some(state) = saved {
            let _ = window.set_decorations(state.decorations);
            if state.maximized {
                let _ = window.unmaximize();
                let _ = window.set_size(LogicalSize::new(state.width, state.height));
                if let (Some(x), Some(y)) = (state.x, state.y) {
                    let _ = window.set_position(LogicalPosition::new(x, y));
                }
                let _ = window.maximize();
            } else {
                let _ = window.unmaximize();
                let _ = window.set_size(LogicalSize::new(state.width, state.height));
                if let (Some(x), Some(y)) = (state.x, state.y) {
                    let _ = window.set_position(LogicalPosition::new(x, y));
                }
            }
        } else {
            let _ = window.set_decorations(true);
            let _ = window.unmaximize();
        }
        // Restoring window geometry during player shutdown must not show or focus a closing window.
        Ok(())
    }

    pub fn restore_for_exit(window: &WebviewWindow) {
        if take_transition_keep() {
            return;
        }
        let is_fullscreen = window.is_fullscreen().unwrap_or(false);
        let has_saved = SAVED.lock().map(|s| s.is_some()).unwrap_or(false);
        if is_fullscreen || has_saved {
            let _ = exit_player_fullscreen(window);
        }
    }

    pub fn toggle_player_fullscreen(window: &WebviewWindow) -> Result<bool, String> {
        let is_fullscreen = window
            .is_fullscreen()
            .map_err(|_| "Fullscreen state is unavailable.".to_string())?;
        if is_fullscreen {
            exit_player_fullscreen(window)?;
            Ok(false)
        } else {
            enter_player_fullscreen(window)?;
            Ok(true)
        }
    }
}

#[cfg(target_os = "linux")]
pub use imp::*;

#[cfg(not(target_os = "linux"))]
#[allow(dead_code)]
pub fn mark_playback_transition(_keep: bool) {}
#[cfg(not(target_os = "linux"))]
#[allow(dead_code)]
pub fn enter_player_fullscreen(_window: &tauri::WebviewWindow) -> Result<(), String> {
    Ok(())
}
#[cfg(not(target_os = "linux"))]
#[allow(dead_code)]
pub fn exit_player_fullscreen(_window: &tauri::WebviewWindow) -> Result<(), String> {
    Ok(())
}
#[cfg(not(target_os = "linux"))]
#[allow(dead_code)]
pub fn restore_for_exit(_window: &tauri::WebviewWindow) {}
#[cfg(not(target_os = "linux"))]
#[allow(dead_code)]
pub fn toggle_player_fullscreen(_window: &tauri::WebviewWindow) -> Result<bool, String> {
    Ok(false)
}
