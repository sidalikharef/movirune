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

#[cfg(target_os = "linux")]
#[tauri::command]
async fn playback(action: movirune_mpv::Action) -> Result<Option<movirune_mpv::Snapshot>, ()> {
    tauri::async_runtime::spawn_blocking(move || movirune_mpv::control(action).map_err(|_| ()))
        .await
        .map_err(|_| ())?
}
#[cfg(not(target_os = "linux"))]
#[tauri::command]
fn playback() -> Result<(), ()> {
    Err(())
}

#[cfg(target_os = "linux")]
#[tauri::command]
async fn play_stream(url: String, start: Option<u32>) -> Result<bool, ()> {
    tauri::async_runtime::spawn_blocking(move || {
        movirune_mpv::play_url(&url, start.unwrap_or(0)).map_err(|_| ())
    })
    .await
    .map_err(|_| ())?
}
#[cfg(not(target_os = "linux"))]
#[tauri::command]
fn play_stream(_url: String, _start: Option<u32>) -> Result<bool, ()> {
    Err(())
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            diagnostics,
            guest::guest_state,
            playback,
            local_mp4,
            play_stream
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
