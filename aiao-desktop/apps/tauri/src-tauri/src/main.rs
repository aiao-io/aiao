#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod backup;
mod engine_check;
mod exit;
mod external;
mod file_drag;
mod registry;
mod updater;
mod workspace;

use aiao_rxdb_tauri::commands::{self, DesktopHost};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::webview::PageLoadEvent;
use tauri::Manager;
use workspace::Workspace;

const MAIN_WINDOW: &str = "main";

#[derive(Default)]
struct WorkspaceState(Mutex<Option<Arc<Workspace>>>);

impl WorkspaceState {
    fn open(
        &self,
        initialize: impl FnOnce() -> Result<Workspace, String>,
    ) -> Result<Arc<Workspace>, String> {
        let mut opened = self.0.lock().unwrap();
        match opened.as_ref() {
            Some(workspace) => Ok(Arc::clone(workspace)),
            None => {
                let workspace = Arc::new(initialize()?);
                *opened = Some(Arc::clone(&workspace));
                Ok(workspace)
            }
        }
    }
}

#[tauri::command]
async fn desktop_workspace_path(app: tauri::AppHandle) -> Result<String, String> {
    workspace_io(app, |workspace, _| {
        Ok(workspace.root.to_string_lossy().into_owned())
    })
    .await
}

async fn workspace_io<T: Send + 'static>(
    app: tauri::AppHandle,
    work: impl FnOnce(&Workspace, &tauri::AppHandle) -> std::io::Result<T> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<WorkspaceState>();
        let workspace = state.open(|| {
            let path = app
                .path()
                .app_local_data_dir()
                .map_err(|error| error.to_string())?;
            let workspace = Workspace::open(path).map_err(|error| error.to_string())?;
            app.manage(DesktopHost::new(
                &app,
                workspace.root.clone(),
                &[MAIN_WINDOW],
            ));
            Ok(workspace)
        })?;
        work(&workspace, &app).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn desktop_workspace_metadata(
    app: tauri::AppHandle,
) -> Result<BTreeMap<String, String>, String> {
    app.state::<exit::ExitGate>().arm();
    workspace_io(app, |workspace, _| workspace.registry.read()).await
}

#[tauri::command]
async fn desktop_update_workspace_metadata(
    key: String,
    value: Option<String>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    workspace_io(app, move |workspace, _| {
        workspace.registry.set(&key, value.as_deref())
    })
    .await
}

#[tauri::command]
async fn desktop_probe_upgrade(
    generation: Option<String>,
    app: tauri::AppHandle,
) -> Result<serde_json::Value, String> {
    workspace_io(app, move |workspace, _| {
        workspace.probe_upgrade(generation.as_deref())
    })
    .await
}

#[tauri::command]
async fn desktop_stage_upgrade(
    expected: Option<String>,
    generation: String,
    app: tauri::AppHandle,
) -> Result<(), String> {
    workspace_io(app, move |workspace, _| {
        workspace.stage_upgrade(expected.as_deref(), &generation)
    })
    .await
}

#[tauri::command]
async fn desktop_discard_generation(
    generation: String,
    app: tauri::AppHandle,
) -> Result<(), String> {
    workspace_io(app, move |workspace, _| {
        workspace.registry.require_discard_intent(&generation)?;
        workspace::discard_generation(&workspace.root, &generation)
    })
    .await
}

#[tauri::command]
async fn desktop_erase_workspace(app: tauri::AppHandle) -> Result<(), String> {
    workspace_io(app, |workspace, app| {
        workspace.registry.require_erase_intent()?;
        app.state::<DesktopHost>().close_all();
        workspace::erase(&workspace.root)?;
        workspace.registry.set(registry::RETAINED_WORKSPACE, None)
    })
    .await
}

#[cfg(any(target_os = "macos", windows))]
async fn backup_destination(window: &tauri::WebviewWindow) -> Result<Option<PathBuf>, String> {
    Ok(rfd::AsyncFileDialog::new()
        .set_parent(window)
        .set_file_name("desktop.aiao-backup")
        .add_filter("Aiao Desktop Backup", &["aiao-backup"])
        .save_file()
        .await
        .map(|file| file.path().to_path_buf()))
}

#[cfg(not(any(target_os = "macos", windows)))]
async fn backup_destination(_: &tauri::WebviewWindow) -> Result<Option<PathBuf>, String> {
    Err("Native desktop packaging is only supported on macOS and Windows".into())
}

#[tauri::command]
async fn desktop_save_backup(window: tauri::WebviewWindow) -> Result<bool, String> {
    let app = window.app_handle();
    let archive = workspace_io(app.clone(), |workspace, _| {
        backup::StagedBackup::open(&workspace.root)
    })
    .await?;
    let Some(path) = backup_destination(&window).await? else {
        return Ok(false);
    };
    workspace_io(app.clone(), move |workspace, _| {
        archive.save_to(&path, &workspace.root)
    })
    .await?;
    Ok(true)
}

fn main() {
    let engine_plan = engine_check::plan_from_env().unwrap_or_else(|message| {
        eprintln!("{message}");
        std::process::exit(engine_check::CONFIG_EXIT_CODE);
    });
    let context = tauri::generate_context!();
    let builder = tauri::Builder::default()
        .manage(WorkspaceState::default())
        .manage(file_drag::FileDragState::default())
        .manage(exit::ExitGate::default())
        .manage(updater::UpdateOffers::default());
    let builder = if context.config().plugins.0.contains_key("updater") {
        builder.plugin(tauri_plugin_updater::Builder::new().build())
    } else {
        builder
    };
    let builder = match engine_plan {
        Some(check) => builder.manage(check).on_page_load(|webview, payload| {
            if payload.event() == PageLoadEvent::Finished && webview.label() == MAIN_WINDOW {
                if let Some(check) = webview.try_state::<engine_check::EngineCheck>() {
                    check.inject(webview);
                }
            }
        }),
        None => builder,
    };
    #[cfg(target_os = "macos")]
    let builder = builder.menu(exit::mac_menu).on_menu_event(|app, event| {
        if event.id() == exit::QUIT_ITEM {
            app.exit(0);
        }
    });
    builder
        .setup(|app| {
            if app.try_state::<engine_check::EngineCheck>().is_some() {
                engine_check::grant(app.handle())?;
                engine_check::spawn_watchdog(app.handle().clone());
            }
            // 主窗口在配置里是 `create: false`：从同一份配置建窗，才能装上新窗口与下载的处理。
            let config = app
                .config()
                .app
                .windows
                .iter()
                .find(|window| window.label == MAIN_WINDOW)
                .ok_or("The main window is missing from the configuration")?
                .clone();
            external::attach(tauri::WebviewWindowBuilder::from_config(
                app.handle(),
                &config,
            )?)
            .build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::rxdb_desktop_request,
            desktop_workspace_path,
            desktop_workspace_metadata,
            desktop_update_workspace_metadata,
            desktop_probe_upgrade,
            desktop_stage_upgrade,
            desktop_discard_generation,
            desktop_erase_workspace,
            desktop_save_backup,
            file_drag::desktop_wait_for_file_drag,
            file_drag::desktop_drag_file,
            updater::desktop_check_update,
            updater::desktop_save_update,
            exit::desktop_request_exit,
            exit::desktop_exit_pending,
            exit::desktop_resolve_exit,
            engine_check::desktop_engine_check_report,
            engine_check::desktop_engine_check_activate,
        ])
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::CloseRequested { api, .. } if window.label() == MAIN_WINDOW => {
                exit::protect(window.app_handle(), || api.prevent_close());
            }
            tauri::WindowEvent::Destroyed => {
                if let Some(host) = window.try_state::<DesktopHost>() {
                    host.close_window(window.label());
                }
            }
            _ => {}
        })
        .build(context)
        .expect("start Aiao Desktop")
        .run(|app, event| match event {
            tauri::RunEvent::ExitRequested { api, .. }
                if app.get_webview_window(MAIN_WINDOW).is_some() =>
            {
                exit::protect(app, || api.prevent_exit());
            }
            tauri::RunEvent::Exit => {
                app.state::<file_drag::FileDragState>().clear();
                if let Some(host) = app.try_state::<DesktopHost>() {
                    host.close_all();
                }
            }
            _ => {}
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retries_workspace_open_after_contention_and_keeps_one_lease() {
        let data = tempfile::tempdir().unwrap();
        let blocker = Workspace::open(data.path().into()).unwrap();
        let original_root = blocker.root.clone();
        let original_body = original_root.join("rxdb-files/keep");
        std::fs::write(&original_body, b"keep").unwrap();
        let state = WorkspaceState::default();
        let open = || Workspace::open(data.path().into()).map_err(|error| error.to_string());
        assert!(
            matches!(state.open(open), Err(message) if message.contains("using this workspace"))
        );

        drop(blocker);
        let recovered = state.open(open).unwrap();
        let reused = state
            .open(|| panic!("opened workspace must not be initialized again"))
            .unwrap();
        assert!(Arc::ptr_eq(&recovered, &reused));
        assert_eq!(recovered.root, original_root);
        assert_eq!(std::fs::read(original_body).unwrap(), b"keep");
        assert!(
            matches!(Workspace::open(data.path().into()), Err(error) if error.kind() == std::io::ErrorKind::WouldBlock)
        );
    }
}
