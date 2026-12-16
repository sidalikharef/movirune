#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod guest;

#[derive(serde::Serialize)]
struct Diagnostics {
    version: &'static str,
    os: &'static str,
    arch: &'static str,
}

#[tauri::command]
fn diagnostics() -> Diagnostics {
    Diagnostics {
        version: env!("CARGO_PKG_VERSION"),
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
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

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            diagnostics,
            guest::guest_state,
            local_mp4
        ])
        .run(tauri::generate_context!())
        .expect("desktop runtime failed");
}
