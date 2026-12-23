pub mod assets;
pub mod backup;
mod commands;
pub mod config;
pub mod history;
pub mod index;
#[cfg(target_os = "macos")]
mod macos_shell;
pub mod paths;
pub mod session;
pub mod vault;
pub mod watcher;

pub use commands::app::{resolve_update_mode, RELEASES_LATEST_URL};
pub use session::WorkspaceSession;

use commands::app::QuitGuardState;
use commands::history_backup::BackupRunLock;
use commands::vault::{compute_bootstrap_cancellable, StartupPrefetch};
use std::sync::atomic::Ordering;
#[cfg(target_os = "macos")]
use tauri::Emitter;
use tauri::Manager;

pub const APP_QUIT_REQUESTED_EVENT: &str = "inkstone://quit-requested";
pub const APP_MENU_ACTION_EVENT: &str = "inkstone://menu-action";

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .on_page_load(|window, payload| {
            if window.label() == "main"
                && matches!(payload.event(), tauri::webview::PageLoadEvent::Started)
            {
                let quit_guard = window.state::<QuitGuardState>();
                quit_guard.listener_ready.store(false, Ordering::SeqCst);
                quit_guard.in_flight.store(false, Ordering::SeqCst);
                window.state::<StartupPrefetch>().on_page_load_started();
            }
        })
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init());

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());

    #[cfg(feature = "e2e-webdriver")]
    let builder = builder.plugin(tauri_plugin_wdio_webdriver::init());

    #[cfg(target_os = "macos")]
    let builder = builder
        .menu(macos_shell::build_macos_menu)
        .on_menu_event(|app_handle, event| {
            let action_id = event.id().as_ref();
            if action_id != "close_tab_or_window" {
                if let Some(window) = app_handle.get_webview_window("main") {
                    if !window.is_visible().unwrap_or(true) {
                        let _ = window.unminimize();
                        let _ = window.show();
                        let _ = window.set_focus();
                    }
                }
            }
            let _ = app_handle.emit(APP_MENU_ACTION_EVENT, action_id);
        });

    let app = builder
        .manage(WorkspaceSession::default())
        .manage(StartupPrefetch::default())
        .manage(BackupRunLock::default())
        .manage(QuitGuardState::default())
        .setup(|app| {
            let handle = app.handle().clone();
            let config_store = config::ConfigStore::for_app(&handle);
            app.manage(config_store.clone());

            // Paint the native window with the persisted theme color and show it immediately
            // so the window appears alongside the Dock icon with zero white flash.
            let cfg = config_store.load();
            if let Some(window) = app.get_webview_window("main") {
                #[cfg(target_os = "macos")]
                macos_shell::configure_macos_unified_toolbar(&window);

                let native_theme = config::resolve_native_window_theme(
                    cfg.window_theme.as_deref(),
                    cfg.window_follow_system,
                );
                let _ = window.set_theme(native_theme);
                let system_dark = matches!(window.theme(), Ok(tauri::Theme::Dark));
                let (r, g, b) =
                    config::theme_background_rgb(cfg.window_theme.as_deref(), system_dark);
                let _ = window.set_background_color(Some(tauri::window::Color(r, g, b, 255)));
                let _ = window.show();
            }

            let session = app.state::<WorkspaceSession>().inner().clone();
            if let Ok(default_h_root) = config::default_history_root(&handle) {
                session.set_default_history_root(default_h_root);
            }
            let prefetch_state = app.state::<StartupPrefetch>();
            let cancelled = prefetch_state.begin();
            let task_token = cancelled.clone();
            let prefetch_task = tauri::async_runtime::spawn_blocking(move || {
                compute_bootstrap_cancellable(&handle, &session, &config_store, Some(&task_token))
            });
            prefetch_state.attach_handle(&cancelled, prefetch_task);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::vault::vault_bootstrap,
            commands::vault::vault_open,
            commands::vault::vault_create,
            commands::vault::vault_close,
            commands::vault::vault_recent,
            commands::vault::vault_remove_recent,
            commands::vault::vault_reveal,
            commands::vault::vault_get_last_doc,
            commands::vault::vault_set_last_doc,
            commands::vault::vault_get_open_tabs,
            commands::vault::vault_set_open_tabs,
            commands::vault::vault_list_tree,
            commands::document::doc_read,
            commands::document::doc_write,
            commands::document::doc_create,
            commands::document::folder_create,
            commands::document::entry_rename,
            commands::document::entry_delete,
            commands::document::entry_reveal,
            commands::document::entry_resolve_path,
            commands::document::asset_save,
            commands::document::asset_paste_clipboard,
            commands::document::asset_import_files,
            commands::document::search_docs,
            commands::app::app_set_window_theme,
            commands::app::app_update_capability,
            commands::app::app_mark_quit_guard_ready,
            commands::app::app_unmark_quit_guard_ready,
            commands::app::app_confirm_exit,
            commands::app::app_cancel_exit,
            commands::history_backup::backup_get_settings,
            commands::history_backup::backup_set_settings,
            commands::history_backup::backup_get_vault_status,
            commands::history_backup::backup_run,
            commands::history_backup::backup_reveal_dir,
            commands::history_backup::history_list_snapshots,
            commands::history_backup::history_read_snapshot,
            commands::history_backup::history_create_snapshot,
            commands::history_backup::history_diff_snapshot,
            commands::history_backup::history_restore_snapshot,
            commands::history_backup::history_list_deleted_docs,
            commands::history_backup::history_storage_stats,
            commands::history_backup::history_clear_vault,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        #[cfg(not(target_os = "macos"))]
        let _ = app_handle;

        match event {
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen {
                has_visible_windows,
                ..
            } => {
                if !has_visible_windows {
                    if let Some(window) = app_handle.get_webview_window("main") {
                        let _ = window.unminimize();
                        let _ = window.show();
                        let _ = window.set_focus();
                    }
                }
            }
            #[cfg(target_os = "macos")]
            tauri::RunEvent::ExitRequested { code, api, .. } => {
                // Only intercept user-initiated macOS quits (Cmd+Q / Dock Quit / menu Quit, where `code` is `None`)
                // so the frontend can flush pending saves, resolve external conflicts, and finalize backups first.
                // Programmatic `app.exit(...)` or `app.restart()` calls carry `Some(code)` and pass straight through.
                if code.is_none() {
                    let quit_guard = app_handle.state::<QuitGuardState>();
                    if !quit_guard.approved.load(Ordering::SeqCst)
                        && quit_guard.listener_ready.load(Ordering::SeqCst)
                    {
                        api.prevent_exit();
                        if !quit_guard.in_flight.swap(true, Ordering::SeqCst)
                            && app_handle.emit(APP_QUIT_REQUESTED_EVENT, ()).is_err()
                        {
                            quit_guard.in_flight.store(false, Ordering::SeqCst);
                            quit_guard.approved.store(true, Ordering::SeqCst);
                            app_handle.exit(0);
                        }
                    }
                }
            }
            _ => {}
        }
    });
}
