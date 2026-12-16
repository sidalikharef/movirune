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

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![diagnostics, guest::guest_state])
        .run(tauri::generate_context!())
        .expect("desktop runtime failed");
}
