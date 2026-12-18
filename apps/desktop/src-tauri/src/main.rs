#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#[cfg(target_os = "linux")]
mod account;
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
}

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
fn play_stream(_url: String, _start: Option<u32>) -> Result<bool, ()> {
    Err(())
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            diagnostics,
            account::account_origin,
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
