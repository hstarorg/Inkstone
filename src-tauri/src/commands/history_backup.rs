use crate::{backup, config, history, paths, session::WorkspaceSession, vault};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri_plugin_opener::OpenerExt;

#[derive(Default, Clone)]
pub(crate) struct BackupRunLock(Arc<Mutex<()>>);

#[tauri::command]
pub(crate) async fn backup_get_settings(
    config_store: tauri::State<'_, config::ConfigStore>,
) -> Result<backup::BackupSettings, String> {
    let store = config_store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.get_backup_settings())
        .await
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub(crate) async fn backup_set_settings(
    app: tauri::AppHandle,
    config_store: tauri::State<'_, config::ConfigStore>,
    session: tauri::State<'_, WorkspaceSession>,
    settings: backup::BackupSettings,
) -> Result<backup::BackupSettings, String> {
    let store = config_store.inner().clone();
    let active_vault = session.active_vault.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let sanitized = settings.sanitized();
        if let Some(custom) = sanitized.custom_directory.as_deref() {
            let custom_path = Path::new(custom);
            if !custom_path.is_absolute() {
                return Err("backup directory must be an absolute path".to_string());
            }
            if let Some(current_vault) = active_vault.get() {
                if let Ok(canonical_vault) = paths::canonicalize_clean(Path::new(&current_vault)) {
                    let default_root = config::default_backups_root(&app)?;
                    backup::resolve_vault_backup_directory(
                        &canonical_vault,
                        &default_root,
                        Some(custom),
                    )?;
                }
            }
        }
        Ok(store.set_backup_settings(sanitized))
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) async fn backup_get_vault_status(
    app: tauri::AppHandle,
    config_store: tauri::State<'_, config::ConfigStore>,
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
) -> Result<backup::VaultBackupStatus, String> {
    let store = config_store.inner().clone();
    let active_vault = session.active_vault.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let active = active_vault.verify(&vault)?;
        let default_root = config::default_backups_root(&app)?;
        let settings = store.get_backup_settings();
        let last_record = store.get_vault_backup_record(&active);
        backup::inspect_vault_backup_status(&active, &default_root, &settings, last_record)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) async fn backup_run(
    app: tauri::AppHandle,
    config_store: tauri::State<'_, config::ConfigStore>,
    session: tauri::State<'_, WorkspaceSession>,
    run_lock: tauri::State<'_, BackupRunLock>,
    vault: String,
    trigger: Option<String>,
) -> Result<backup::BackupRunResult, String> {
    let store = config_store.inner().clone();
    let active_vault = session.active_vault.clone();
    let lock = run_lock.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock
            .0
            .lock()
            .map_err(|_| "backup execution lock poisoned".to_string())?;
        let mode = match trigger.as_deref() {
            Some("scheduled") => backup::BackupTrigger::Scheduled,
            Some("exit") => backup::BackupTrigger::ExitOrSwitch,
            _ => backup::BackupTrigger::Manual,
        };
        let active = if mode == backup::BackupTrigger::ExitOrSwitch {
            active_vault.verify_active_or_previous(&vault)?
        } else {
            active_vault.verify(&vault)?
        };
        let default_root = config::default_backups_root(&app)?;
        let settings = store.get_backup_settings();
        let prev = store.get_vault_backup_record(&active);
        let res = backup::execute_vault_backup(
            &active,
            &default_root,
            &settings,
            prev.as_ref(),
            mode,
            None,
        )?;
        if res.performed {
            let still_valid = if mode == backup::BackupTrigger::ExitOrSwitch {
                active_vault.verify_active_or_previous(&active).is_ok()
            } else {
                active_vault.verify(&active).is_ok()
            };
            if still_valid {
                if let Some(ref record) = res.record {
                    store.set_vault_backup_record(&active, record.clone());
                }
            }
        }
        Ok(res)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) async fn backup_reveal_dir(
    app: tauri::AppHandle,
    config_store: tauri::State<'_, config::ConfigStore>,
    session: tauri::State<'_, WorkspaceSession>,
    vault: Option<String>,
) -> Result<(), String> {
    let store = config_store.inner().clone();
    let active_vault = session.active_vault.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let default_root = config::default_backups_root(&app)?;
        let settings = store.get_backup_settings();
        let target_dir = if let Some(req_vault) = vault {
            let active = active_vault.verify(&req_vault)?;
            let canonical_vault = paths::canonicalize_clean(Path::new(&active))?;
            let (dir, _) = backup::resolve_vault_backup_directory(
                &canonical_vault,
                &default_root,
                settings.custom_directory.as_deref(),
            )?;
            dir
        } else if let Some(custom) = settings.custom_directory.as_deref() {
            let custom_path = PathBuf::from(custom);
            if !custom_path.is_absolute()
                || custom_path
                    .components()
                    .any(|c| matches!(c, std::path::Component::ParentDir))
            {
                return Err("backup directory must be a clean absolute path".to_string());
            }
            if let Some(current_vault) = active_vault.get() {
                if let Ok(canonical_vault) = paths::canonicalize_clean(Path::new(&current_vault)) {
                    backup::validate_backup_dir_outside_vault(&canonical_vault, &custom_path)?;
                }
            }
            custom_path
        } else {
            default_root
        };

        std::fs::create_dir_all(&target_dir)
            .map_err(|err| format!("failed to open backup directory: {err}"))?;
        let target_str = target_dir
            .to_str()
            .ok_or_else(|| "backup directory path contains invalid UTF-8".to_string())?;
        app.opener()
            .open_path(target_str, None::<&str>)
            .map_err(|err| err.to_string())
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) async fn history_list_snapshots(
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    path: String,
) -> Result<Vec<history::SnapshotEntry>, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || session.list_snapshots(&vault, &path))
        .await
        .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) async fn history_read_snapshot(
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    path: String,
    snapshot_id: String,
) -> Result<String, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || session.read_snapshot(&vault, &path, &snapshot_id))
        .await
        .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) async fn history_create_snapshot(
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    path: String,
    label: Option<String>,
) -> Result<history::SnapshotEntry, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        session.create_manual_snapshot(&vault, &path, label)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) async fn history_diff_snapshot(
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    path: String,
    snapshot_id: String,
    current_content: Option<String>,
) -> Result<history::TextDiffResult, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        session.diff_snapshot(&vault, &path, &snapshot_id, current_content.as_deref())
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) async fn history_restore_snapshot(
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    path: String,
    snapshot_id: String,
) -> Result<vault::DocPayload, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        session.restore_snapshot(&vault, &path, &snapshot_id)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) async fn history_list_deleted_docs(
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    query: Option<String>,
) -> Result<Vec<history::DeletedDocHistoryEntry>, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        session.list_deleted_docs(&vault, query.as_deref())
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) async fn history_storage_stats(
    session: tauri::State<'_, WorkspaceSession>,
    vault: Option<String>,
) -> Result<history::HistoryStorageStats, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || session.history_storage_stats(vault.as_deref()))
        .await
        .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) async fn history_clear_vault(
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
) -> Result<history::HistoryStorageStats, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || session.clear_vault_history(&vault))
        .await
        .map_err(|err| err.to_string())?
}
