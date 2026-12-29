#[cfg(target_os = "linux")]
fn pkg_config_probe(name: &str) -> Option<()> {
    let output = std::process::Command::new("pkg-config")
        .args(["--libs", name])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let libs = String::from_utf8(output.stdout).ok()?;
    for token in libs.split_whitespace() {
        if let Some(path) = token.strip_prefix("-L") {
            println!("cargo:rustc-link-search=native={path}");
        } else if let Some(lib) = token.strip_prefix("-l") {
            println!("cargo:rustc-link-lib={lib}");
        }
    }
    if std::process::Command::new("pkg-config")
        .args(["--cflags", name])
        .output()
        .is_ok_and(|o| o.status.success())
    {
        // include paths are consumed by manual FFI only when needed.
    }
    Some(())
}
fn main() {
    println!("cargo:rerun-if-env-changed=MOVIRUNE_ALPHA_ACCOUNT_ORIGIN");
    #[cfg(target_os = "linux")]
    {
        // Nuvio-derived HTML player overlay uses X11/XComposite from Rust.
        // Use pkg-config for include/lib discovery; fall back to plain -l.
        for lib in ["x11", "xcomposite", "xext"] {
            if pkg_config_probe(lib).is_none() {
                let name = match lib {
                    "x11" => "X11",
                    "xcomposite" => "Xcomposite",
                    "xext" => "Xext",
                    _ => lib,
                };
                println!("cargo:rustc-link-lib={name}");
            }
        }
    }
    println!("cargo:rerun-if-env-changed=MOVIRUNE_BUILD_REVISION");
    let revision = std::env::var("MOVIRUNE_BUILD_REVISION")
        .ok()
        .filter(|value| {
            !value.is_empty()
                && value.len() <= 64
                && value
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'.')
        })
        .or_else(|| {
            std::process::Command::new("git")
                .args(["rev-parse", "--short=12", "HEAD"])
                .current_dir(std::path::Path::new(
                    &std::env::var("CARGO_MANIFEST_DIR").ok()?,
                ))
                .output()
                .ok()
                .filter(|output| output.status.success())
                .and_then(|output| String::from_utf8(output.stdout).ok())
                .map(|value| value.trim().to_owned())
                .filter(|value| !value.is_empty())
        })
        .unwrap_or_else(|| "unknown".to_owned());
    println!("cargo:rustc-env=MOVIRUNE_BUILD_REVISION={revision}");
    let attributes =
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
            "diagnostics",
            "desktop_update",
            "playback_capabilities",
            "account_origin",
            "account_environment_command",
            "account_request",
            "guest_state",
            "local_folder_pick",
            "local_scan",
            "local_scan_cancel",
            "local_scan_status",
            "local_media_progress",
            "local_media_list",
            "local_media_delete",
            "local_media_set_watched",
            "local_folders",
            "local_folder_remove",
            "playback",
            "player_ui_info",
            "desktop_config_get",
            "desktop_config_set",
            "local_mp4",
            "choose_local_file",
            "play_local",
            "play_stream",
            "load_subtitle_url",
            "addon_fetch",
            "livetv_fetch",
            "addon_secret_set",
            "addon_secret_lookup",
            "addon_secret_delete",
            "addon_config_get",
            "addon_config_set",
            "p2p_play",
            "p2p_status",
            "p2p_stop",
            "p2p_stop_all",
            "p2p_storage_get",
            "p2p_storage_set",
            "p2p_storage_clear",
            "p2p_streaming_set",
        ]));
    tauri_build::try_build(attributes).expect("failed to run tauri-build");
}
