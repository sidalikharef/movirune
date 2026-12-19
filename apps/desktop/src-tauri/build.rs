fn main() {
    println!("cargo:rerun-if-env-changed=MOVIRUNE_ALPHA_ACCOUNT_ORIGIN");
    let attributes =
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
            "diagnostics",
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
            "local_mp4",
            "choose_local_file",
            "play_local",
            "play_stream",
            "addon_fetch",
            "addon_secret_set",
            "addon_secret_lookup",
            "addon_secret_delete",
        ]));
    tauri_build::try_build(attributes).expect("failed to run tauri-build");
}
