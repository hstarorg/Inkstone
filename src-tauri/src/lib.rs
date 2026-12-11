mod assets;
mod config;
mod index;
mod paths;
mod vault;
mod watcher;

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;

#[derive(Default, Clone)]
struct ActiveVault(Arc<Mutex<Option<String>>>);

fn verify_active_vault(active: &ActiveVault, requested: &str) -> Result<String, String> {
    let guard = active
        .0
        .lock()
        .map_err(|_| "active vault state lock poisoned".to_string())?;
    let current = guard
        .as_deref()
        .ok_or_else(|| "no active vault is open".to_string())?;
    let canonical_req = paths::canonicalize_clean(Path::new(requested))
        .map_err(|err| format!("failed to resolve vault path: {err}"))?;
    let canonical_str = canonical_req
        .to_str()
        .ok_or_else(|| "vault path contains invalid UTF-8".to_string())?;
    if canonical_str != current {
        return Err("requested path does not match active vault".to_string());
    }
    Ok(current.to_string())
}

fn allow_vault_assets(app: &tauri::AppHandle, vault_path: &str) {
    let _ = app
        .asset_protocol_scope()
        .allow_directory(PathBuf::from(vault_path), true);
}

#[tauri::command]
async fn vault_open(
    app: tauri::AppHandle,
    active_vault: tauri::State<'_, ActiveVault>,
    search_index: tauri::State<'_, index::SearchIndex>,
    vault_watcher: tauri::State<'_, watcher::VaultWatcher>,
    path: String,
) -> Result<vault::VaultInfo, String> {
    let active_vault = active_vault.inner().clone();
    let search_index = search_index.inner().clone();
    let vault_watcher = vault_watcher.inner().clone();

    tauri::async_runtime::spawn_blocking(move || {
        let info = vault::open_vault(&path)?;
        if let Ok(mut guard) = active_vault.0.lock() {
            *guard = Some(info.path.clone());
        }
        config::record_recent_vault(&app, &info.path);
        allow_vault_assets(&app, &info.path);
        let _ = search_index.rebuild(&info.path);
        vault_watcher.watch(app.clone(), search_index, PathBuf::from(&info.path));
        Ok(info)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn vault_recent(app: tauri::AppHandle) -> Vec<String> {
    tauri::async_runtime::spawn_blocking(move || {
        config::load(&app)
            .recent_vaults
            .into_iter()
            .filter(|path| Path::new(path).is_dir())
            .collect()
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
async fn vault_get_last_doc(
    app: tauri::AppHandle,
    active_vault: tauri::State<'_, ActiveVault>,
    vault: String,
) -> Result<Option<String>, String> {
    let active_vault = active_vault.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let active = verify_active_vault(&active_vault, &vault).ok()?;
        config::get_last_doc(&app, &active)
    })
    .await
    .map_err(|err| err.to_string())
}

#[tauri::command]
async fn vault_set_last_doc(
    app: tauri::AppHandle,
    active_vault: tauri::State<'_, ActiveVault>,
    vault: String,
    path: Option<String>,
) -> Result<(), String> {
    let active_vault = active_vault.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Ok(active) = verify_active_vault(&active_vault, &vault) {
            config::set_last_doc(&app, &active, path);
        }
    })
    .await
    .map_err(|err| err.to_string())
}

#[tauri::command]
async fn vault_get_open_tabs(
    app: tauri::AppHandle,
    active_vault: tauri::State<'_, ActiveVault>,
    vault: String,
) -> Result<Vec<String>, String> {
    let active_vault = active_vault.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        verify_active_vault(&active_vault, &vault)
            .map(|active| config::get_open_tabs(&app, &active))
            .unwrap_or_default()
    })
    .await
    .map_err(|err| err.to_string())
}

#[tauri::command]
async fn vault_set_open_tabs(
    app: tauri::AppHandle,
    active_vault: tauri::State<'_, ActiveVault>,
    vault: String,
    paths: Vec<String>,
) -> Result<(), String> {
    let active_vault = active_vault.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Ok(active) = verify_active_vault(&active_vault, &vault) {
            config::set_open_tabs(&app, &active, paths);
        }
    })
    .await
    .map_err(|err| err.to_string())
}

#[tauri::command]
async fn vault_list_tree(
    active_vault: tauri::State<'_, ActiveVault>,
    vault: String,
) -> Result<Vec<vault::TreeNode>, String> {
    let active_vault = active_vault.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let active = verify_active_vault(&active_vault, &vault)?;
        vault::list_tree(&active)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn doc_read(
    active_vault: tauri::State<'_, ActiveVault>,
    vault: String,
    path: String,
) -> Result<vault::DocPayload, String> {
    let active_vault = active_vault.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let active = verify_active_vault(&active_vault, &vault)?;
        vault::read_doc(&active, &path)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn doc_write(
    active_vault: tauri::State<'_, ActiveVault>,
    search_index: tauri::State<'_, index::SearchIndex>,
    vault_watcher: tauri::State<'_, watcher::VaultWatcher>,
    vault: String,
    path: String,
    content: String,
    expected_hash: Option<String>,
) -> Result<vault::WriteResult, String> {
    let active_vault = active_vault.inner().clone();
    let search_index = search_index.inner().clone();
    let vault_watcher = vault_watcher.inner().clone();

    tauri::async_runtime::spawn_blocking(move || {
        let active = verify_active_vault(&active_vault, &vault)?;
        if let Ok(target) = paths::resolve_vault_path(Path::new(&active), &path) {
            vault_watcher.expect_self_write(&target, None);
        }
        let (result, abs) = vault::write_doc(&active, &path, &content, expected_hash.as_deref())?;
        vault_watcher.expect_self_write(&abs, Some(result.content_hash.clone()));
        search_index.upsert_doc(result.path.clone(), content, result.mtime_ms);
        Ok(result)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn doc_create(
    active_vault: tauri::State<'_, ActiveVault>,
    search_index: tauri::State<'_, index::SearchIndex>,
    vault_watcher: tauri::State<'_, watcher::VaultWatcher>,
    vault: String,
    path: String,
    initial_content: Option<String>,
) -> Result<vault::DocPayload, String> {
    let active_vault = active_vault.inner().clone();
    let search_index = search_index.inner().clone();
    let vault_watcher = vault_watcher.inner().clone();

    tauri::async_runtime::spawn_blocking(move || {
        let active = verify_active_vault(&active_vault, &vault)?;
        let content = initial_content.unwrap_or_default();
        let (payload, abs) = vault::create_file(&active, &path, &content)?;
        vault_watcher.expect_self_write(&abs, Some(payload.content_hash.clone()));
        search_index.upsert_doc(
            payload.path.clone(),
            payload.content.clone(),
            payload.mtime_ms,
        );
        Ok(payload)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn folder_create(
    active_vault: tauri::State<'_, ActiveVault>,
    vault_watcher: tauri::State<'_, watcher::VaultWatcher>,
    vault: String,
    path: String,
) -> Result<String, String> {
    let active_vault = active_vault.inner().clone();
    let vault_watcher = vault_watcher.inner().clone();

    tauri::async_runtime::spawn_blocking(move || {
        let active = verify_active_vault(&active_vault, &vault)?;
        if let Ok(target) = paths::resolve_vault_path(Path::new(&active), &path) {
            vault_watcher.expect_self_write(&target, None);
        }
        let (created, abs) = vault::create_folder(&active, &path)?;
        vault_watcher.expect_self_write(&abs, None);
        Ok(created)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn entry_rename(
    active_vault: tauri::State<'_, ActiveVault>,
    search_index: tauri::State<'_, index::SearchIndex>,
    vault_watcher: tauri::State<'_, watcher::VaultWatcher>,
    vault: String,
    old_path: String,
    new_path: String,
) -> Result<String, String> {
    let active_vault = active_vault.inner().clone();
    let search_index = search_index.inner().clone();
    let vault_watcher = vault_watcher.inner().clone();

    tauri::async_runtime::spawn_blocking(move || {
        let active = verify_active_vault(&active_vault, &vault)?;
        if let Ok(old_target) = paths::resolve_vault_path(Path::new(&active), &old_path) {
            vault_watcher.expect_self_write(&old_target, None);
        }
        if let Ok(new_target) = paths::resolve_vault_path(Path::new(&active), &new_path) {
            vault_watcher.expect_self_write(&new_target, None);
        }
        let (renamed, old_abs, new_abs) = vault::rename_entry(&active, &old_path, &new_path)?;
        vault_watcher.expect_self_write(&old_abs, None);
        vault_watcher.expect_self_write(&new_abs, None);
        search_index.rename_path(&old_path, &renamed);
        Ok(renamed)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn entry_delete(
    active_vault: tauri::State<'_, ActiveVault>,
    search_index: tauri::State<'_, index::SearchIndex>,
    vault_watcher: tauri::State<'_, watcher::VaultWatcher>,
    vault: String,
    path: String,
) -> Result<(), String> {
    let active_vault = active_vault.inner().clone();
    let search_index = search_index.inner().clone();
    let vault_watcher = vault_watcher.inner().clone();

    tauri::async_runtime::spawn_blocking(move || {
        let active = verify_active_vault(&active_vault, &vault)?;
        if let Ok(target) = paths::resolve_vault_path(Path::new(&active), &path) {
            vault_watcher.expect_self_write(&target, None);
        }
        let abs = vault::delete_entry(&active, &path)?;
        vault_watcher.expect_self_write(&abs, None);
        search_index.remove_path(&path);
        Ok(())
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn entry_reveal(
    app: tauri::AppHandle,
    active_vault: tauri::State<'_, ActiveVault>,
    vault: String,
    path: Option<String>,
) -> Result<(), String> {
    let active_vault = active_vault.inner().clone();

    tauri::async_runtime::spawn_blocking(move || {
        let active = verify_active_vault(&active_vault, &vault)?;
        let target = match path.as_deref() {
            Some(rel) if !rel.is_empty() => paths::resolve_vault_path(Path::new(&active), rel)?,
            _ => paths::canonicalize_clean(Path::new(&active))?,
        };
        app.opener()
            .reveal_item_in_dir(&target)
            .map_err(|err| err.to_string())
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn asset_save(
    active_vault: tauri::State<'_, ActiveVault>,
    vault_watcher: tauri::State<'_, watcher::VaultWatcher>,
    vault: String,
    doc_path: String,
    data: String,
    ext: String,
) -> Result<String, String> {
    let active_vault = active_vault.inner().clone();
    let vault_watcher = vault_watcher.inner().clone();

    tauri::async_runtime::spawn_blocking(move || {
        let active = verify_active_vault(&active_vault, &vault)?;
        let (markdown_rel, abs) = assets::save_asset(&active, &doc_path, &data, &ext)?;
        vault_watcher.expect_self_write(&abs, None);
        Ok(markdown_rel)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn search_docs(
    search_index: tauri::State<'_, index::SearchIndex>,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<index::SearchHit>, String> {
    let search_index = search_index.inner().clone();
    tauri::async_runtime::spawn_blocking(move || search_index.search(&query, limit.unwrap_or(30)))
        .await
        .map_err(|err| err.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(ActiveVault::default())
        .manage(index::SearchIndex::default())
        .manage(watcher::VaultWatcher::default())
        .invoke_handler(tauri::generate_handler![
            vault_open,
            vault_recent,
            vault_get_last_doc,
            vault_set_last_doc,
            vault_get_open_tabs,
            vault_set_open_tabs,
            vault_list_tree,
            doc_read,
            doc_write,
            doc_create,
            folder_create,
            entry_rename,
            entry_delete,
            entry_reveal,
            asset_save,
            search_docs,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verifies_active_vault_boundary() {
        let dir_a = tempfile::tempdir().unwrap();
        let dir_b = tempfile::tempdir().unwrap();
        let path_a = dir_a.path().to_str().unwrap();
        let path_b = dir_b.path().to_str().unwrap();

        let active = ActiveVault::default();
        assert!(verify_active_vault(&active, path_a).is_err());

        let info = vault::open_vault(path_a).unwrap();
        *active.0.lock().unwrap() = Some(info.path.clone());

        assert_eq!(verify_active_vault(&active, path_a).unwrap(), info.path);
        assert!(verify_active_vault(&active, path_b).is_err());
    }
}
