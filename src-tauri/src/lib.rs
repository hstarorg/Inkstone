mod assets;
mod config;
mod index;
mod paths;
mod vault;
mod watcher;

use std::path::PathBuf;
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;

fn allow_vault_assets(app: &tauri::AppHandle, vault_path: &str) {
    let _ = app
        .asset_protocol_scope()
        .allow_directory(PathBuf::from(vault_path), true);
}

#[tauri::command]
fn vault_open(
    app: tauri::AppHandle,
    search_index: tauri::State<index::SearchIndex>,
    vault_watcher: tauri::State<watcher::VaultWatcher>,
    path: String,
) -> Result<vault::VaultInfo, String> {
    let info = vault::open_vault(&path)?;
    config::record_recent_vault(&app, &info.path);
    allow_vault_assets(&app, &info.path);
    let _ = search_index.rebuild(&info.path);
    vault_watcher.watch(
        app.clone(),
        search_index.inner().clone(),
        PathBuf::from(&info.path),
    );
    Ok(info)
}

#[tauri::command]
fn vault_recent(app: tauri::AppHandle) -> Vec<String> {
    config::load(&app)
        .recent_vaults
        .into_iter()
        .filter(|path| std::path::Path::new(path).is_dir())
        .collect()
}

#[tauri::command]
fn vault_get_last_doc(app: tauri::AppHandle, vault: String) -> Option<String> {
    config::get_last_doc(&app, &vault)
}

#[tauri::command]
fn vault_set_last_doc(app: tauri::AppHandle, vault: String, path: Option<String>) {
    config::set_last_doc(&app, &vault, path);
}

#[tauri::command]
fn vault_get_open_tabs(app: tauri::AppHandle, vault: String) -> Vec<String> {
    config::get_open_tabs(&app, &vault)
}

#[tauri::command]
fn vault_set_open_tabs(app: tauri::AppHandle, vault: String, paths: Vec<String>) {
    config::set_open_tabs(&app, &vault, paths);
}

#[tauri::command]
fn vault_list_tree(vault: String) -> Result<Vec<vault::TreeNode>, String> {
    vault::list_tree(&vault)
}

#[tauri::command]
fn doc_read(vault: String, path: String) -> Result<vault::DocPayload, String> {
    vault::read_doc(&vault, &path)
}

#[tauri::command]
fn doc_write(
    search_index: tauri::State<index::SearchIndex>,
    vault_watcher: tauri::State<watcher::VaultWatcher>,
    vault: String,
    path: String,
    content: String,
    expected_hash: Option<String>,
) -> Result<vault::WriteResult, String> {
    let (result, abs) = vault::write_doc(&vault, &path, &content, expected_hash.as_deref())?;
    vault_watcher.mark_self_write(&abs);
    search_index.upsert_doc(result.path.clone(), content, result.mtime_ms);
    Ok(result)
}

#[tauri::command]
fn doc_create(
    search_index: tauri::State<index::SearchIndex>,
    vault_watcher: tauri::State<watcher::VaultWatcher>,
    vault: String,
    path: String,
    initial_content: Option<String>,
) -> Result<vault::DocPayload, String> {
    let content = initial_content.unwrap_or_default();
    let (payload, abs) = vault::create_file(&vault, &path, &content)?;
    vault_watcher.mark_self_write(&abs);
    search_index.upsert_doc(payload.path.clone(), payload.content.clone(), payload.mtime_ms);
    Ok(payload)
}

#[tauri::command]
fn folder_create(
    vault_watcher: tauri::State<watcher::VaultWatcher>,
    vault: String,
    path: String,
) -> Result<String, String> {
    let (created, abs) = vault::create_folder(&vault, &path)?;
    vault_watcher.mark_self_write(&abs);
    Ok(created)
}

#[tauri::command]
fn entry_rename(
    search_index: tauri::State<index::SearchIndex>,
    vault_watcher: tauri::State<watcher::VaultWatcher>,
    vault: String,
    old_path: String,
    new_path: String,
) -> Result<String, String> {
    let (renamed, old_abs, new_abs) = vault::rename_entry(&vault, &old_path, &new_path)?;
    vault_watcher.mark_self_write(&old_abs);
    vault_watcher.mark_self_write(&new_abs);
    search_index.rename_path(&old_path, &renamed);
    Ok(renamed)
}

#[tauri::command]
fn entry_delete(
    search_index: tauri::State<index::SearchIndex>,
    vault_watcher: tauri::State<watcher::VaultWatcher>,
    vault: String,
    path: String,
) -> Result<(), String> {
    let abs = vault::delete_entry(&vault, &path)?;
    vault_watcher.mark_self_write(&abs);
    search_index.remove_path(&path);
    Ok(())
}

#[tauri::command]
fn entry_reveal(app: tauri::AppHandle, vault: String, path: Option<String>) -> Result<(), String> {
    let target = match path.as_deref() {
        Some(rel) if !rel.is_empty() => {
            paths::resolve_vault_path(std::path::Path::new(&vault), rel)?
        }
        _ => std::fs::canonicalize(&vault).map_err(|err| err.to_string())?,
    };
    app.opener()
        .reveal_item_in_dir(&target)
        .map_err(|err| err.to_string())
}

#[tauri::command]
fn asset_save(
    vault_watcher: tauri::State<watcher::VaultWatcher>,
    vault: String,
    doc_path: String,
    data: String,
    ext: String,
) -> Result<String, String> {
    let (markdown_rel, abs) = assets::save_asset(&vault, &doc_path, &data, &ext)?;
    vault_watcher.mark_self_write(&abs);
    Ok(markdown_rel)
}

#[tauri::command]
fn search_docs(
    search_index: tauri::State<index::SearchIndex>,
    query: String,
    limit: Option<usize>,
) -> Vec<index::SearchHit> {
    search_index.search(&query, limit.unwrap_or(30))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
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
