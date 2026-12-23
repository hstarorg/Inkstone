use crate::{index, session::WorkspaceSession, vault};
use std::path::PathBuf;
use tauri_plugin_opener::OpenerExt;

#[tauri::command]
pub(crate) async fn doc_read(
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    path: String,
) -> Result<vault::DocPayload, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || session.read_doc(&vault, &path))
        .await
        .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) async fn doc_write(
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    path: String,
    content: String,
    expected_hash: Option<String>,
) -> Result<vault::WriteResult, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        session.write_doc(&vault, &path, &content, expected_hash.as_deref())
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) async fn doc_create(
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    path: String,
    initial_content: Option<String>,
) -> Result<vault::DocPayload, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        session.create_doc(&vault, &path, initial_content.as_deref())
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) async fn folder_create(
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    path: String,
) -> Result<String, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || session.create_folder(&vault, &path))
        .await
        .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) async fn entry_rename(
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    old_path: String,
    new_path: String,
) -> Result<String, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || session.rename_entry(&vault, &old_path, &new_path))
        .await
        .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) async fn entry_delete(
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    path: String,
) -> Result<(), String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || session.delete_entry(&vault, &path))
        .await
        .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) async fn entry_reveal(
    app: tauri::AppHandle,
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    path: Option<String>,
) -> Result<(), String> {
    let session = session.inner().clone();

    tauri::async_runtime::spawn_blocking(move || {
        let target = session.resolve_entry_path(&vault, path.as_deref())?;
        app.opener()
            .reveal_item_in_dir(&target)
            .map_err(|err| err.to_string())
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) async fn entry_resolve_path(
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    path: Option<String>,
) -> Result<String, String> {
    let session = session.inner().clone();

    tauri::async_runtime::spawn_blocking(move || {
        let target = session.resolve_entry_path(&vault, path.as_deref())?;
        target
            .into_os_string()
            .into_string()
            .map_err(|_| "path contains invalid UTF-8".to_string())
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) async fn asset_save(
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    doc_path: String,
    data: String,
    ext: String,
) -> Result<String, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || session.save_asset(&vault, &doc_path, &data, &ext))
        .await
        .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) async fn asset_paste_clipboard(
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    doc_path: String,
) -> Result<Vec<String>, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || session.paste_clipboard_assets(&vault, &doc_path))
        .await
        .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) async fn asset_import_files(
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    doc_path: String,
    file_paths: Vec<String>,
) -> Result<Vec<String>, String> {
    let session = session.inner().clone();
    let paths: Vec<PathBuf> = file_paths.into_iter().map(PathBuf::from).collect();
    tauri::async_runtime::spawn_blocking(move || {
        session.import_asset_files(&vault, &doc_path, &paths)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) async fn search_docs(
    session: tauri::State<'_, WorkspaceSession>,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<index::SearchHit>, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || session.search_docs(&query, limit.unwrap_or(30)))
        .await
        .map_err(|err| err.to_string())
}
