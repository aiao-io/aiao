fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "rxdb_desktop_request",
            "desktop_workspace_path",
            "desktop_workspace_metadata",
            "desktop_update_workspace_metadata",
            "desktop_probe_upgrade",
            "desktop_stage_upgrade",
            "desktop_discard_generation",
            "desktop_erase_workspace",
            "desktop_save_backup",
            "desktop_wait_for_file_drag",
            "desktop_drag_file",
            "desktop_check_update",
            "desktop_save_update",
            "desktop_request_exit",
            "desktop_exit_pending",
            "desktop_resolve_exit",
            "desktop_engine_check_report",
            "desktop_engine_check_activate",
        ]),
    ))
    .expect("build desktop workspace permissions");
}
