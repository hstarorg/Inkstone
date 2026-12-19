pub mod assets;
pub mod backup;
pub mod config;
pub mod history;
pub mod index;
pub mod paths;
pub mod vault;
pub mod watcher;

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;
#[cfg(target_os = "macos")]
use tauri::Emitter;
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;

pub const APP_QUIT_REQUESTED_EVENT: &str = "inkstone://quit-requested";
pub const APP_MENU_ACTION_EVENT: &str = "inkstone://menu-action";

#[cfg(target_os = "macos")]
fn build_macos_menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{
        AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu, WINDOW_SUBMENU_ID,
    };

    let pkg_info = app.package_info();
    let config = app.config();
    let about_metadata = AboutMetadata {
        name: Some(pkg_info.name.clone()),
        version: Some(pkg_info.version.to_string()),
        copyright: config.bundle.copyright.clone(),
        authors: config.bundle.publisher.clone().map(|p| vec![p]),
        website: config.bundle.homepage.clone(),
        ..Default::default()
    };

    let app_submenu = Submenu::with_items(
        app,
        pkg_info.name.clone(),
        true,
        &[
            &PredefinedMenuItem::about(app, None, Some(about_metadata))?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(
                app,
                "preferences",
                "Preferences…",
                true,
                Some("CmdOrCtrl+,"),
            )?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, None)?,
        ],
    )?;

    let file_submenu = Submenu::with_items(
        app,
        "File",
        true,
        &[
            &MenuItem::with_id(app, "new_note", "New Note", true, Some("CmdOrCtrl+N"))?,
            &MenuItem::with_id(app, "new_tab", "New Tab", true, Some("CmdOrCtrl+T"))?,
            &MenuItem::with_id(app, "open_folder", "Open Folder…", true, None::<&str>)?,
            &MenuItem::with_id(app, "manage_vaults", "Manage Vaults…", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "save", "Save", true, Some("CmdOrCtrl+S"))?,
            &MenuItem::with_id(
                app,
                "version_history",
                "Version History…",
                true,
                None::<&str>,
            )?,
            &PredefinedMenuItem::separator(app)?,
            // Replace Tauri's stock `PredefinedMenuItem::close_window` so `Cmd+W` closes the active
            // document tab first and only hides the window to the Dock when no tabs are open.
            &MenuItem::with_id(
                app,
                "close_tab_or_window",
                "Close Tab",
                true,
                Some("CmdOrCtrl+W"),
            )?,
        ],
    )?;

    let edit_submenu = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(
                app,
                "search_notes",
                "Search Notes…",
                true,
                Some("CmdOrCtrl+K"),
            )?,
            &MenuItem::with_id(
                app,
                "find_in_note",
                "Find in Note…",
                true,
                Some("CmdOrCtrl+F"),
            )?,
        ],
    )?;

    let view_submenu = Submenu::with_items(
        app,
        "View",
        true,
        &[
            &MenuItem::with_id(app, "toggle_sidebar", "Toggle Sidebar", true, None::<&str>)?,
            &MenuItem::with_id(app, "toggle_outline", "Toggle Outline", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(
                app,
                "toggle_view_mode",
                "Toggle Edit / Source View",
                true,
                None::<&str>,
            )?,
            &MenuItem::with_id(app, "toggle_lock", "Lock / Unlock Note", true, None::<&str>)?,
            &MenuItem::with_id(app, "toggle_zen", "Expanded Editor", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::fullscreen(app, None)?,
        ],
    )?;

    // Omit `PredefinedMenuItem::close_window` here as well so AppKit never binds `Cmd+W` to native window close.
    let window_submenu = Submenu::with_id_and_items(
        app,
        WINDOW_SUBMENU_ID,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::bring_all_to_front(app, None)?,
        ],
    )?;

    Menu::with_items(
        app,
        &[
            &app_submenu,
            &file_submenu,
            &edit_submenu,
            &view_submenu,
            &window_submenu,
        ],
    )
}

#[derive(Default)]
struct QuitGuardState {
    approved: AtomicBool,
    in_flight: AtomicBool,
}

#[derive(Default)]
struct ActiveVaultInner {
    current: Option<String>,
    previous: Option<String>,
}

#[derive(Default, Clone)]
pub struct ActiveVault(Arc<Mutex<ActiveVaultInner>>);

impl ActiveVault {
    pub fn get(&self) -> Option<String> {
        self.0.lock().ok().and_then(|guard| guard.current.clone())
    }

    pub fn set(&self, canonical_path: Option<String>) {
        if let Ok(mut guard) = self.0.lock() {
            if guard.current != canonical_path {
                if let Some(prev) = guard.current.take() {
                    guard.previous = Some(prev);
                }
                guard.current = canonical_path;
            }
        }
    }

    pub fn verify(&self, requested: &str) -> Result<String, String> {
        verify_active_vault(self, requested, false)
    }

    pub fn verify_active_or_previous(&self, requested: &str) -> Result<String, String> {
        verify_active_vault(self, requested, true)
    }
}

#[derive(Default, Clone)]
pub struct WorkspaceSession {
    pub active_vault: ActiveVault,
    pub search_index: index::SearchIndex,
    pub watcher: watcher::VaultWatcher,
    pub history: history::HistoryManager,
    history_root: Arc<Mutex<Option<PathBuf>>>,
}

fn collect_markdown_files_for_pre_delete(
    dir: &Path,
    rel_prefix: &str,
    out: &mut Vec<(String, Vec<u8>)>,
) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let os_name = entry.file_name();
        let Some(name) = os_name.to_str() else {
            continue;
        };
        if paths::is_ignored_name(name) {
            continue;
        }
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if ft.is_symlink() {
            continue;
        }
        let abs = entry.path();
        let rel = if rel_prefix.is_empty() {
            name.to_string()
        } else {
            format!("{rel_prefix}/{name}")
        };
        if ft.is_dir() {
            collect_markdown_files_for_pre_delete(&abs, &rel, out);
        } else if ft.is_file() && paths::is_markdown_file(&abs) {
            if let Ok(bytes) = std::fs::read(&abs) {
                out.push((rel, bytes));
            }
        }
    }
}

impl WorkspaceSession {
    pub fn with_history_root(root: PathBuf) -> Self {
        Self {
            active_vault: ActiveVault::default(),
            search_index: index::SearchIndex::default(),
            watcher: watcher::VaultWatcher::default(),
            history: history::HistoryManager::with_root(root.clone()),
            history_root: Arc::new(Mutex::new(Some(root))),
        }
    }

    pub fn set_default_history_root(&self, root: PathBuf) {
        if let Ok(mut slot) = self.history_root.lock() {
            *slot = Some(root);
        }
    }

    pub fn resolved_history_root(&self) -> Option<PathBuf> {
        let fallback = self.history_root.lock().ok().and_then(|g| g.clone());
        self.history.resolve_root(fallback.as_deref())
    }

    pub fn history_hook(&self) -> Option<watcher::HistoryHook> {
        let root = self.resolved_history_root()?;
        Some(watcher::HistoryHook {
            manager: self.history.clone(),
            root,
        })
    }

    fn require_history_root(&self) -> Result<PathBuf, String> {
        self.resolved_history_root()
            .ok_or_else(|| "version history storage directory is not configured".to_string())
    }

    pub fn open_vault(&self, path: &str) -> Result<vault::VaultInfo, String> {
        let info = vault::open_vault(path)?;
        self.active_vault.set(Some(info.path.clone()));
        if let Some(h_root) = self.resolved_history_root() {
            let _ = self.history.bind_vault(&h_root, &info.path);
        }
        let _ = self.search_index.rebuild(&info.path);
        Ok(info)
    }

    /// Opens a vault without blocking on full-vault search indexing or stale temp-file sweeping.
    pub fn open_vault_fast(&self, path: &str) -> Result<(vault::VaultInfo, PathBuf, u64), String> {
        let (info, canonical) = vault::validate_vault_root(path)?;
        self.active_vault.set(Some(info.path.clone()));
        let generation = self.search_index.begin_async_rebuild();
        let search_index = self.search_index.clone();
        let canonical_for_bg = canonical.clone();
        let vault_path_for_bg = info.path.clone();
        let history = self.history.clone();
        let history_root = self.resolved_history_root();

        std::thread::spawn(move || {
            if search_index.is_current_gen(generation) {
                paths::sweep_temp_files(&canonical_for_bg);
                if let Some(ref h_root) = history_root {
                    let _ = history.bind_vault(h_root, &vault_path_for_bg);
                }
            }
            let _ = search_index.finish_async_rebuild(&vault_path_for_bg, generation);
        });

        Ok((info, canonical, generation))
    }

    pub fn create_vault(&self, parent_dir: &str, name: &str) -> Result<vault::VaultInfo, String> {
        let (info, _) = vault::create_vault_dir(parent_dir, name)?;
        self.open_vault(&info.path)
    }

    pub fn create_vault_fast(
        &self,
        parent_dir: &str,
        name: &str,
    ) -> Result<(vault::VaultInfo, PathBuf, u64), String> {
        let (info, _) = vault::create_vault_dir(parent_dir, name)?;
        self.open_vault_fast(&info.path)
    }

    pub fn close_vault(&self) {
        self.active_vault.set(None);
        self.watcher.stop();
        self.search_index.clear();
    }

    pub fn list_tree(&self, vault: &str) -> Result<Vec<vault::TreeNode>, String> {
        let active = self.active_vault.verify(vault)?;
        vault::list_tree(&active)
    }

    pub fn read_doc(&self, vault: &str, path: &str) -> Result<vault::DocPayload, String> {
        let active = self.active_vault.verify(vault)?;
        let (payload, raw_bytes) = vault::read_doc_with_bytes(&active, path)?;
        if let Some(h_root) = self.resolved_history_root() {
            let _ = self
                .history
                .record_baseline(&h_root, &active, &payload.path, &raw_bytes, None);
        }
        Ok(payload)
    }

    pub fn write_doc(
        &self,
        vault: &str,
        path: &str,
        content: &str,
        expected_hash: Option<&str>,
    ) -> Result<vault::WriteResult, String> {
        let active = self.active_vault.verify(vault)?;
        if let Ok(target) = paths::resolve_vault_path(Path::new(&active), path) {
            self.watcher.expect_self_write(&target, None);
        }
        let outcome = vault::write_doc_with_bytes(&active, path, content, expected_hash)?;
        self.watcher
            .expect_self_write(&outcome.abs_path, Some(outcome.result.content_hash.clone()));
        self.search_index.upsert_doc(
            outcome.result.path.clone(),
            content.to_string(),
            outcome.result.mtime_ms,
        );
        if let Some(h_root) = self.resolved_history_root() {
            let _ = self.history.record_autosave(
                &h_root,
                &active,
                &outcome.result.path,
                outcome.previous_bytes.as_deref(),
                &outcome.outgoing_bytes,
                None,
            );
        }
        Ok(outcome.result)
    }

    pub fn create_doc(
        &self,
        vault: &str,
        path: &str,
        initial_content: Option<&str>,
    ) -> Result<vault::DocPayload, String> {
        let active = self.active_vault.verify(vault)?;
        let content = initial_content.unwrap_or_default();
        let (payload, abs) = vault::create_file(&active, path, content)?;
        self.watcher
            .expect_self_write(&abs, Some(payload.content_hash.clone()));
        self.search_index.upsert_doc(
            payload.path.clone(),
            payload.content.clone(),
            payload.mtime_ms,
        );
        if !payload.content.is_empty() {
            if let Some(h_root) = self.resolved_history_root() {
                let _ = self.history.record_baseline(
                    &h_root,
                    &active,
                    &payload.path,
                    payload.content.as_bytes(),
                    None,
                );
            }
        }
        Ok(payload)
    }

    pub fn create_folder(&self, vault: &str, path: &str) -> Result<String, String> {
        let active = self.active_vault.verify(vault)?;
        if let Ok(target) = paths::resolve_vault_path(Path::new(&active), path) {
            self.watcher.expect_self_write(&target, None);
        }
        let (created, abs) = vault::create_folder(&active, path)?;
        self.watcher.expect_self_write(&abs, None);
        Ok(created)
    }

    pub fn rename_entry(
        &self,
        vault: &str,
        old_path: &str,
        new_path: &str,
    ) -> Result<String, String> {
        let active = self.active_vault.verify(vault)?;
        let was_dir = paths::resolve_vault_path(Path::new(&active), old_path)
            .map(|p| p.is_dir())
            .unwrap_or(false);
        if was_dir {
            if let Ok(old_target) = paths::resolve_vault_path(Path::new(&active), old_path) {
                self.watcher.expect_self_write_dir_prefix(&old_target);
            }
        } else if let Ok(old_target) = paths::resolve_vault_path(Path::new(&active), old_path) {
            self.watcher.expect_self_write(&old_target, None);
        }

        let (renamed, old_abs, new_abs) = vault::rename_entry(&active, old_path, new_path)?;
        let old_norm = paths::normalize_rel_posix(old_path)?;
        if was_dir {
            self.watcher.expect_self_write_dir_prefix(&old_abs);
            let mut nested = Vec::new();
            collect_markdown_files_for_pre_delete(&new_abs, &renamed, &mut nested);
            for (doc_rel, bytes) in nested {
                if let Ok(child_abs) = paths::resolve_vault_path(Path::new(&active), &doc_rel) {
                    self.watcher
                        .expect_self_write(&child_abs, Some(paths::sha256_hex(&bytes)));
                }
            }
            self.watcher.expect_self_write(&new_abs, None);
        } else {
            self.watcher.expect_self_write(&old_abs, None);
            let hash = std::fs::read(&new_abs)
                .ok()
                .map(|bytes| paths::sha256_hex(&bytes));
            self.watcher.expect_self_write(&new_abs, hash);
        }
        self.search_index.rename_path(&old_norm, &renamed);
        if let Some(h_root) = self.resolved_history_root() {
            let _ = self
                .history
                .rename_entry(&h_root, &active, &old_norm, &renamed);
        }
        Ok(renamed)
    }

    pub fn delete_entry(&self, vault: &str, path: &str) -> Result<(), String> {
        self.delete_entry_with(vault, path, vault::move_to_os_trash)
    }

    pub fn delete_entry_with<F>(&self, vault: &str, path: &str, remover: F) -> Result<(), String>
    where
        F: FnOnce(&Path) -> Result<(), String>,
    {
        let active = self.active_vault.verify(vault)?;
        let norm = paths::normalize_rel_posix(path)?;
        let mut was_dir = false;
        if let Ok(target) = paths::resolve_vault_path(Path::new(&active), &norm) {
            was_dir = target.is_dir();
            if was_dir {
                self.watcher.expect_self_write_dir_prefix(&target);
            } else {
                self.watcher.expect_self_write(&target, None);
            }
            if let Some(h_root) = self.resolved_history_root() {
                if target.is_file() && paths::is_markdown_file(&target) {
                    if let Ok(bytes) = std::fs::read(&target) {
                        let _ = self
                            .history
                            .record_before_delete(&h_root, &active, &norm, &bytes, None);
                    }
                } else if was_dir {
                    let mut nested = Vec::new();
                    collect_markdown_files_for_pre_delete(&target, &norm, &mut nested);
                    for (doc_rel, bytes) in nested {
                        let _ = self
                            .history
                            .record_before_delete(&h_root, &active, &doc_rel, &bytes, None);
                    }
                }
            }
        }
        let abs = vault::delete_entry_with(&active, &norm, remover)?;
        if was_dir {
            self.watcher.expect_self_write_dir_prefix(&abs);
        } else {
            self.watcher.expect_self_write(&abs, None);
        }
        self.search_index.remove_path(&norm);
        Ok(())
    }

    pub fn list_snapshots(
        &self,
        vault: &str,
        path: &str,
    ) -> Result<Vec<history::SnapshotEntry>, String> {
        let active = self.active_vault.verify(vault)?;
        let h_root = self.require_history_root()?;
        self.history.list_snapshots(&h_root, &active, path)
    }

    pub fn read_snapshot(
        &self,
        vault: &str,
        path: &str,
        snapshot_id: &str,
    ) -> Result<String, String> {
        let active = self.active_vault.verify(vault)?;
        let h_root = self.require_history_root()?;
        self.history
            .read_snapshot_content(&h_root, &active, path, snapshot_id)
    }

    pub fn create_manual_snapshot(
        &self,
        vault: &str,
        path: &str,
        label: Option<String>,
    ) -> Result<history::SnapshotEntry, String> {
        let active = self.active_vault.verify(vault)?;
        let h_root = self.require_history_root()?;
        let (payload, raw_bytes) = vault::read_doc_with_bytes(&active, path)?;
        self.history.record_manual_snapshot(
            &h_root,
            &active,
            &payload.path,
            &raw_bytes,
            label,
            None,
        )
    }

    pub fn diff_snapshot(
        &self,
        vault: &str,
        path: &str,
        snapshot_id: &str,
        current_content: Option<&str>,
    ) -> Result<history::TextDiffResult, String> {
        let active = self.active_vault.verify(vault)?;
        let h_root = self.require_history_root()?;
        let target_text = match current_content {
            Some(text) => text.to_string(),
            None => vault::read_doc(&active, path)
                .map(|d| d.content)
                .unwrap_or_default(),
        };
        self.history
            .diff_snapshot_against_text(&h_root, &active, path, snapshot_id, &target_text)
    }

    pub fn restore_snapshot(
        &self,
        vault: &str,
        path: &str,
        snapshot_id: &str,
    ) -> Result<vault::DocPayload, String> {
        let active = self.active_vault.verify(vault)?;
        let h_root = self.require_history_root()?;
        let norm = paths::normalize_rel_posix(path)?;
        let target = paths::resolve_vault_path(Path::new(&active), &norm)?;
        if !paths::is_markdown_file(&target) {
            return Err(format!("not a Markdown file: {norm}"));
        }

        let current_disk_bytes = if target.is_file() {
            std::fs::read(&target).ok()
        } else {
            None
        };
        let restored_bytes = self.history.prepare_restore_bytes(
            &h_root,
            &active,
            &norm,
            snapshot_id,
            current_disk_bytes.as_deref(),
            None,
        )?;

        let raw_str = std::str::from_utf8(&restored_bytes)
            .map_err(|_| "historical snapshot contains invalid UTF-8".to_string())?;
        let content = raw_str
            .strip_prefix('\u{feff}')
            .unwrap_or(raw_str)
            .to_string();

        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(|err| err.to_string())?;
        }
        self.watcher.expect_self_write(&target, None);
        paths::atomic_write(&target, &restored_bytes)?;
        let content_hash = paths::sha256_hex(&restored_bytes);
        let mtime = paths::mtime_ms(&target);
        self.watcher
            .expect_self_write(&target, Some(content_hash.clone()));
        self.search_index
            .upsert_doc(norm.clone(), content.clone(), mtime);

        Ok(vault::DocPayload {
            path: norm,
            content,
            mtime_ms: mtime,
            content_hash,
        })
    }

    pub fn list_deleted_docs(
        &self,
        vault: &str,
        query: Option<&str>,
    ) -> Result<Vec<history::DeletedDocHistoryEntry>, String> {
        let active = self.active_vault.verify(vault)?;
        let h_root = self.require_history_root()?;
        self.history.list_deleted_docs(&h_root, &active, query)
    }

    pub fn history_storage_stats(
        &self,
        vault: Option<&str>,
    ) -> Result<history::HistoryStorageStats, String> {
        let h_root = self.require_history_root()?;
        let verified_vault = match vault {
            Some(v) => Some(self.active_vault.verify(v)?),
            None => None,
        };
        self.history
            .storage_stats(&h_root, verified_vault.as_deref())
    }

    pub fn clear_vault_history(&self, vault: &str) -> Result<history::HistoryStorageStats, String> {
        let active = self.active_vault.verify(vault)?;
        let h_root = self.require_history_root()?;
        self.history.clear_vault_history(&h_root, &active)
    }

    pub fn save_asset(
        &self,
        vault: &str,
        doc_path: &str,
        base64_data: &str,
        ext: &str,
    ) -> Result<String, String> {
        let active = self.active_vault.verify(vault)?;
        let (markdown_rel, abs) = assets::save_asset(&active, doc_path, base64_data, ext)?;
        if let Some(assets_dir) = abs.parent() {
            self.watcher.expect_self_write(assets_dir, None);
        }
        self.watcher.expect_self_write(&abs, None);
        Ok(markdown_rel)
    }

    pub fn paste_clipboard_assets(
        &self,
        vault: &str,
        doc_path: &str,
    ) -> Result<Vec<String>, String> {
        let active = self.active_vault.verify(vault)?;
        let saved = assets::paste_system_clipboard_images(&active, doc_path)?;
        let mut markdown_paths = Vec::with_capacity(saved.len());
        for (markdown_rel, abs) in saved {
            if let Some(assets_dir) = abs.parent() {
                self.watcher.expect_self_write(assets_dir, None);
            }
            self.watcher.expect_self_write(&abs, None);
            markdown_paths.push(markdown_rel);
        }
        Ok(markdown_paths)
    }

    pub fn import_asset_files(
        &self,
        vault: &str,
        doc_path: &str,
        file_paths: &[PathBuf],
    ) -> Result<Vec<String>, String> {
        let active = self.active_vault.verify(vault)?;
        let saved = assets::save_assets_from_paths(&active, doc_path, file_paths)?;
        let mut markdown_paths = Vec::with_capacity(saved.len());
        for (markdown_rel, abs) in saved {
            if let Some(assets_dir) = abs.parent() {
                self.watcher.expect_self_write(assets_dir, None);
            }
            self.watcher.expect_self_write(&abs, None);
            markdown_paths.push(markdown_rel);
        }
        Ok(markdown_paths)
    }

    pub fn search_docs(&self, query: &str, limit: usize) -> Vec<index::SearchHit> {
        self.search_index.search(query, limit)
    }
}

fn verify_active_vault(
    active: &ActiveVault,
    requested: &str,
    allow_previous: bool,
) -> Result<String, String> {
    let guard = active
        .0
        .lock()
        .map_err(|_| "active vault state lock poisoned".to_string())?;
    let canonical_req = paths::canonicalize_clean(Path::new(requested))
        .map_err(|err| format!("failed to resolve vault path: {err}"))?;
    let canonical_str = canonical_req
        .to_str()
        .ok_or_else(|| "vault path contains invalid UTF-8".to_string())?;

    if let Some(current) = guard.current.as_deref() {
        if canonical_str == current {
            return Ok(current.to_string());
        }
    }
    if allow_previous {
        if let Some(previous) = guard.previous.as_deref() {
            if canonical_str == previous {
                return Ok(previous.to_string());
            }
        }
    }
    if guard.current.is_none() && (!allow_previous || guard.previous.is_none()) {
        return Err("no active vault is open".to_string());
    }
    Err("requested path does not match active vault".to_string())
}

fn allow_vault_assets(app: &tauri::AppHandle, vault_path: &str) {
    let _ = app
        .asset_protocol_scope()
        .allow_directory(PathBuf::from(vault_path), true);
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultSessionSnapshot {
    pub recent_vaults: Vec<String>,
    pub vault: Option<vault::VaultInfo>,
    pub tree: Vec<vault::TreeNode>,
    pub open_tabs: Vec<String>,
    pub active_doc: Option<vault::DocPayload>,
    pub rust_elapsed_ms: u64,
}

pub type BootstrapPayload = VaultSessionSnapshot;

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoveRecentVaultResult {
    pub session_changed: bool,
    pub recent_vaults: Vec<String>,
    pub snapshot: Option<VaultSessionSnapshot>,
}

#[derive(Default)]
struct StartupPrefetch(Mutex<Option<tauri::async_runtime::JoinHandle<VaultSessionSnapshot>>>);

#[derive(Default, Clone)]
struct BackupRunLock(Arc<Mutex<()>>);

fn spawn_vault_watcher(
    app: tauri::AppHandle,
    session: WorkspaceSession,
    canonical: PathBuf,
    generation: u64,
) {
    std::thread::spawn(move || {
        if !session.search_index.is_current_gen(generation) {
            return;
        }
        let hook = session.history_hook();
        session
            .watcher
            .watch(app, session.search_index.clone(), hook, canonical);
    });
}

fn load_existing_recent_vaults(app: &tauri::AppHandle) -> Vec<String> {
    let mut out = Vec::new();
    for raw in config::load(app).recent_vaults {
        let Ok(canonical) = paths::canonicalize_clean(Path::new(&raw)) else {
            continue;
        };
        if !canonical.is_dir() {
            continue;
        }
        let Some(canon_str) = canonical.to_str() else {
            continue;
        };
        if !out.iter().any(|existing| existing == canon_str) {
            out.push(canon_str.to_string());
        }
    }
    out
}

fn empty_vault_snapshot(recent_vaults: Vec<String>, started: Instant) -> VaultSessionSnapshot {
    VaultSessionSnapshot {
        recent_vaults,
        vault: None,
        tree: Vec::new(),
        open_tabs: Vec::new(),
        active_doc: None,
        rust_elapsed_ms: started.elapsed().as_millis() as u64,
    }
}

fn finalize_activated_vault(
    app: &tauri::AppHandle,
    session: &WorkspaceSession,
    info: vault::VaultInfo,
    canonical: PathBuf,
    generation: u64,
    started: Instant,
) -> VaultSessionSnapshot {
    config::record_recent_vault(app, &info.path);
    let recent_vaults = load_existing_recent_vaults(app);

    allow_vault_assets(app, &info.path);
    spawn_vault_watcher(app.clone(), session.clone(), canonical, generation);

    let cfg = config::load(app);
    let tree = vault::list_tree(&info.path).unwrap_or_default();
    let saved_tabs = cfg.open_tabs.get(&info.path).cloned().unwrap_or_default();
    let last_doc = cfg.last_docs.get(&info.path).cloned();

    let mut open_tabs: Vec<String> = Vec::new();
    for tab_path in saved_tabs {
        if vault::tree_contains_file(&tree, &tab_path) && !open_tabs.contains(&tab_path) {
            open_tabs.push(tab_path);
        }
    }
    if let Some(ref last) = last_doc {
        if vault::tree_contains_file(&tree, last) && !open_tabs.contains(last) {
            open_tabs.push(last.clone());
        }
    }

    let active_path = last_doc
        .filter(|p| open_tabs.contains(p))
        .or_else(|| open_tabs.first().cloned())
        .or_else(|| {
            let first = vault::find_first_file(&tree)?;
            open_tabs.push(first.clone());
            Some(first)
        });

    let active_doc = active_path.as_deref().and_then(|rel| {
        let (payload, raw_bytes) = vault::read_doc_with_bytes(&info.path, rel).ok()?;
        if let Some(h_root) = session.resolved_history_root() {
            let history = session.history.clone();
            let vault_for_bg = info.path.clone();
            let rel_for_bg = payload.path.clone();
            std::thread::spawn(move || {
                let _ =
                    history.record_baseline(&h_root, &vault_for_bg, &rel_for_bg, &raw_bytes, None);
            });
        }
        Some(payload)
    });

    let resolved_active_path = active_doc.as_ref().map(|doc| doc.path.clone());
    if resolved_active_path.is_none() && active_path.is_some() {
        open_tabs.retain(|p| Some(p.as_str()) != active_path.as_deref());
    }
    config::set_open_tabs(app, &info.path, open_tabs.clone());
    config::set_last_doc(app, &info.path, resolved_active_path);

    VaultSessionSnapshot {
        recent_vaults,
        vault: Some(info),
        tree,
        open_tabs,
        active_doc,
        rust_elapsed_ms: started.elapsed().as_millis() as u64,
    }
}

fn compute_bootstrap(app: &tauri::AppHandle, session: &WorkspaceSession) -> VaultSessionSnapshot {
    let started = Instant::now();
    let cfg = config::load(app);
    let recent_vaults = load_existing_recent_vaults(app);

    if cfg.active_vault_closed {
        return empty_vault_snapshot(recent_vaults, started);
    }

    for candidate in &recent_vaults {
        if let Ok((info, canonical, generation)) = session.open_vault_fast(candidate) {
            return finalize_activated_vault(app, session, info, canonical, generation, started);
        }
    }

    empty_vault_snapshot(recent_vaults, started)
}

#[tauri::command]
async fn vault_bootstrap(
    app: tauri::AppHandle,
    session: tauri::State<'_, WorkspaceSession>,
    prefetch: tauri::State<'_, StartupPrefetch>,
) -> Result<VaultSessionSnapshot, String> {
    let handle = prefetch.0.lock().ok().and_then(|mut slot| slot.take());

    if let Some(handle) = handle {
        if let Ok(payload) = handle.await {
            return Ok(payload);
        }
    }

    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || compute_bootstrap(&app, &session))
        .await
        .map_err(|err| err.to_string())
}

#[tauri::command]
async fn vault_open(
    app: tauri::AppHandle,
    session: tauri::State<'_, WorkspaceSession>,
    path: String,
) -> Result<VaultSessionSnapshot, String> {
    let session = session.inner().clone();

    tauri::async_runtime::spawn_blocking(move || {
        let started = Instant::now();
        let (info, canonical, generation) = session.open_vault_fast(&path)?;
        Ok(finalize_activated_vault(
            &app, &session, info, canonical, generation, started,
        ))
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn vault_create(
    app: tauri::AppHandle,
    session: tauri::State<'_, WorkspaceSession>,
    parent_dir: String,
    name: String,
) -> Result<VaultSessionSnapshot, String> {
    let session = session.inner().clone();

    tauri::async_runtime::spawn_blocking(move || {
        let started = Instant::now();
        let (info, canonical, generation) = session.create_vault_fast(&parent_dir, &name)?;
        Ok(finalize_activated_vault(
            &app, &session, info, canonical, generation, started,
        ))
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn vault_close(
    app: tauri::AppHandle,
    session: tauri::State<'_, WorkspaceSession>,
) -> Result<VaultSessionSnapshot, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let started = Instant::now();
        session.close_vault();
        config::set_active_vault_closed(&app, true);
        let recent_vaults = load_existing_recent_vaults(&app);
        empty_vault_snapshot(recent_vaults, started)
    })
    .await
    .map_err(|err| err.to_string())
}

#[tauri::command]
async fn vault_remove_recent(
    app: tauri::AppHandle,
    session: tauri::State<'_, WorkspaceSession>,
    path: String,
) -> Result<RemoveRecentVaultResult, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let started = Instant::now();
        let target_canonical = paths::canonicalize_clean(Path::new(&path)).ok();
        let was_active = session.active_vault.get().is_some_and(|cur| {
            cur == path
                || cur.trim_end_matches(['/', '\\']) == path.trim_end_matches(['/', '\\'])
                || (target_canonical.is_some()
                    && paths::canonicalize_clean(Path::new(&cur)).ok() == target_canonical)
        });

        let _ = config::remove_recent_vault(&app, &path);
        let recent_vaults = load_existing_recent_vaults(&app);

        if !was_active {
            return RemoveRecentVaultResult {
                session_changed: false,
                recent_vaults,
                snapshot: None,
            };
        }

        for candidate in &recent_vaults {
            if let Ok((info, canonical, generation)) = session.open_vault_fast(candidate) {
                let snap =
                    finalize_activated_vault(&app, &session, info, canonical, generation, started);
                return RemoveRecentVaultResult {
                    session_changed: true,
                    recent_vaults: snap.recent_vaults.clone(),
                    snapshot: Some(snap),
                };
            }
        }

        session.close_vault();
        config::set_active_vault_closed(&app, true);
        let snap = empty_vault_snapshot(recent_vaults.clone(), started);
        RemoveRecentVaultResult {
            session_changed: true,
            recent_vaults,
            snapshot: Some(snap),
        }
    })
    .await
    .map_err(|err| err.to_string())
}

#[tauri::command]
async fn vault_reveal(
    app: tauri::AppHandle,
    session: tauri::State<'_, WorkspaceSession>,
    path: String,
) -> Result<(), String> {
    let active_vault = session.active_vault.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let canonical = paths::canonicalize_clean(Path::new(&path))?;
        if !canonical.is_dir() {
            return Err(format!("path is not a directory: {path}"));
        }
        let is_active = active_vault
            .get()
            .and_then(|cur| paths::canonicalize_clean(Path::new(&cur)).ok())
            .is_some_and(|cur| cur == canonical);
        let is_known_recent = config::load(&app).recent_vaults.iter().any(|entry| {
            entry == &path
                || paths::canonicalize_clean(Path::new(entry))
                    .ok()
                    .is_some_and(|c| c == canonical)
        });
        if !is_active && !is_known_recent {
            return Err("requested path is not a registered vault".to_string());
        }
        app.opener()
            .reveal_item_in_dir(&canonical)
            .map_err(|err| err.to_string())
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn vault_recent(app: tauri::AppHandle) -> Vec<String> {
    tauri::async_runtime::spawn_blocking(move || load_existing_recent_vaults(&app))
        .await
        .unwrap_or_default()
}

#[tauri::command]
async fn vault_get_last_doc(
    app: tauri::AppHandle,
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
) -> Result<Option<String>, String> {
    let active_vault = session.active_vault.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let active = active_vault.verify(&vault).ok()?;
        config::get_last_doc(&app, &active)
    })
    .await
    .map_err(|err| err.to_string())
}

#[tauri::command]
async fn vault_set_last_doc(
    app: tauri::AppHandle,
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    path: Option<String>,
) -> Result<(), String> {
    let active_vault = session.active_vault.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Ok(active) = active_vault.verify(&vault) {
            config::set_last_doc(&app, &active, path);
        }
    })
    .await
    .map_err(|err| err.to_string())
}

#[tauri::command]
async fn vault_get_open_tabs(
    app: tauri::AppHandle,
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
) -> Result<Vec<String>, String> {
    let active_vault = session.active_vault.clone();
    tauri::async_runtime::spawn_blocking(move || {
        active_vault
            .verify(&vault)
            .map(|active| config::get_open_tabs(&app, &active))
            .unwrap_or_default()
    })
    .await
    .map_err(|err| err.to_string())
}

#[tauri::command]
async fn vault_set_open_tabs(
    app: tauri::AppHandle,
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    paths: Vec<String>,
) -> Result<(), String> {
    let active_vault = session.active_vault.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Ok(active) = active_vault.verify(&vault) {
            config::set_open_tabs(&app, &active, paths);
        }
    })
    .await
    .map_err(|err| err.to_string())
}

#[tauri::command]
async fn vault_list_tree(
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
) -> Result<Vec<vault::TreeNode>, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || session.list_tree(&vault))
        .await
        .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn doc_read(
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
async fn doc_write(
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
async fn doc_create(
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
async fn folder_create(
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
async fn entry_rename(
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
async fn entry_delete(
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
async fn entry_reveal(
    app: tauri::AppHandle,
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    path: Option<String>,
) -> Result<(), String> {
    let active_vault = session.active_vault.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let active = active_vault.verify(&vault)?;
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
async fn asset_paste_clipboard(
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
async fn asset_import_files(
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
async fn search_docs(
    session: tauri::State<'_, WorkspaceSession>,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<index::SearchHit>, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || session.search_docs(&query, limit.unwrap_or(30)))
        .await
        .map_err(|err| err.to_string())
}

pub const RELEASES_LATEST_URL: &str = "https://github.com/hstarorg/Inkstone/releases/latest";

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCapability {
    pub current_version: String,
    pub mode: String,
    pub release_url: String,
}

/// All desktop platforms attempt verified in-place updates first and fall back
/// to opening GitHub Releases in the browser if download or installation fails.
pub fn resolve_update_mode(target_os: &str, _has_appimage_env: bool) -> &'static str {
    match target_os {
        "macos" | "windows" | "linux" => "install",
        _ => "download",
    }
}

#[cfg(target_os = "macos")]
fn configure_macos_unified_toolbar(window: &tauri::WebviewWindow) {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSToolbar, NSWindow, NSWindowToolbarStyle};
    use objc2_foundation::ns_string;

    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    let Ok(ns_win_ptr) = window.ns_window() else {
        return;
    };
    if ns_win_ptr.is_null() {
        return;
    }
    // SAFETY: `window.ns_window()` yields a valid `NSWindow*` on the AppKit main thread.
    let ns_window = unsafe { &*(ns_win_ptr as *const NSWindow) };
    let toolbar = NSToolbar::initWithIdentifier(mtm.alloc(), ns_string!("InkstoneUnifiedToolbar"));
    toolbar.setAllowsUserCustomization(false);
    toolbar.setAllowsDisplayModeCustomization(false);
    ns_window.setToolbar(Some(&toolbar));
    ns_window.setToolbarStyle(NSWindowToolbarStyle::UnifiedCompact);
}

#[tauri::command]
async fn app_set_window_theme(
    app: tauri::AppHandle,
    theme: String,
    follow_system: Option<bool>,
) -> Result<(), String> {
    let follow = follow_system.unwrap_or(false);
    if let Some(window) = app.get_webview_window("main") {
        let native_theme = config::resolve_native_window_theme(Some(&theme), follow);
        let _ = window.set_theme(native_theme);
        let system_dark = matches!(window.theme(), Ok(tauri::Theme::Dark));
        let (r, g, b) = config::theme_background_rgb(Some(&theme), system_dark);
        let _ = window.set_background_color(Some(tauri::window::Color(r, g, b, 255)));
    }
    tauri::async_runtime::spawn_blocking(move || {
        config::set_window_theme(&app, &theme, follow);
    })
    .await
    .map_err(|err| err.to_string())
}

#[tauri::command]
fn app_update_capability(app: tauri::AppHandle) -> UpdateCapability {
    let has_appimage_env = std::env::var_os("APPIMAGE").is_some();
    UpdateCapability {
        current_version: app.package_info().version.to_string(),
        mode: resolve_update_mode(std::env::consts::OS, has_appimage_env).to_string(),
        release_url: RELEASES_LATEST_URL.to_string(),
    }
}

#[tauri::command]
fn app_confirm_exit(app: tauri::AppHandle, quit_guard: tauri::State<'_, QuitGuardState>) {
    quit_guard.approved.store(true, Ordering::SeqCst);
    quit_guard.in_flight.store(false, Ordering::SeqCst);
    app.exit(0);
}

#[tauri::command]
fn app_cancel_exit(quit_guard: tauri::State<'_, QuitGuardState>) {
    quit_guard.in_flight.store(false, Ordering::SeqCst);
}

#[tauri::command]
async fn backup_get_settings(app: tauri::AppHandle) -> Result<backup::BackupSettings, String> {
    tauri::async_runtime::spawn_blocking(move || config::get_backup_settings(&app))
        .await
        .map_err(|err| err.to_string())
}

#[tauri::command]
async fn backup_set_settings(
    app: tauri::AppHandle,
    session: tauri::State<'_, WorkspaceSession>,
    settings: backup::BackupSettings,
) -> Result<backup::BackupSettings, String> {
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
                    backup::validate_backup_dir_outside_vault(&canonical_vault, custom_path)?;
                }
            }
        }
        Ok(config::set_backup_settings(&app, sanitized))
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
fn backup_default_excludes() -> Vec<String> {
    backup::default_exclude_patterns()
}

#[tauri::command]
async fn backup_get_vault_status(
    app: tauri::AppHandle,
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
) -> Result<backup::VaultBackupStatus, String> {
    let active_vault = session.active_vault.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let active = active_vault.verify(&vault)?;
        let default_root = config::default_backups_root(&app)?;
        let settings = config::get_backup_settings(&app);
        let last_record = config::get_vault_backup_record(&app, &active);
        backup::inspect_vault_backup_status(&active, &default_root, &settings, last_record)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn backup_run(
    app: tauri::AppHandle,
    session: tauri::State<'_, WorkspaceSession>,
    run_lock: tauri::State<'_, BackupRunLock>,
    vault: String,
    trigger: Option<String>,
) -> Result<backup::BackupRunResult, String> {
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
        let settings = config::get_backup_settings(&app);
        let prev = config::get_vault_backup_record(&app, &active);
        let res = backup::execute_vault_backup(
            &active,
            &default_root,
            &settings,
            prev.as_ref(),
            mode,
            None,
        )?;
        if res.performed {
            if let Some(ref record) = res.record {
                config::set_vault_backup_record(&app, &active, record.clone());
            }
        }
        Ok(res)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn backup_reveal_dir(
    app: tauri::AppHandle,
    session: tauri::State<'_, WorkspaceSession>,
    vault: Option<String>,
) -> Result<(), String> {
    let active_vault = session.active_vault.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let default_root = config::default_backups_root(&app)?;
        let settings = config::get_backup_settings(&app);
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
            PathBuf::from(custom)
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
async fn history_list_snapshots(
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
async fn history_read_snapshot(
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
async fn history_create_snapshot(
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
async fn history_diff_snapshot(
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
async fn history_restore_snapshot(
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
async fn history_list_deleted_docs(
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
async fn history_storage_stats(
    session: tauri::State<'_, WorkspaceSession>,
    vault: Option<String>,
) -> Result<history::HistoryStorageStats, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || session.history_storage_stats(vault.as_deref()))
        .await
        .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn history_clear_vault(
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
) -> Result<history::HistoryStorageStats, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || session.clear_vault_history(&vault))
        .await
        .map_err(|err| err.to_string())?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init());

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());

    #[cfg(feature = "e2e-webdriver")]
    let builder = builder.plugin(tauri_plugin_wdio_webdriver::init());

    #[cfg(target_os = "macos")]
    let builder = builder
        .menu(build_macos_menu)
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
            // Paint the native window with the persisted theme color and show it immediately
            // so the window appears alongside the Dock icon with zero white flash.
            let cfg = config::load(&handle);
            if let Some(window) = app.get_webview_window("main") {
                #[cfg(target_os = "macos")]
                configure_macos_unified_toolbar(&window);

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
            let prefetch_task =
                tauri::async_runtime::spawn_blocking(move || compute_bootstrap(&handle, &session));
            if let Ok(mut slot) = app.state::<StartupPrefetch>().0.lock() {
                *slot = Some(prefetch_task);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            vault_bootstrap,
            vault_open,
            vault_create,
            vault_close,
            vault_recent,
            vault_remove_recent,
            vault_reveal,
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
            asset_paste_clipboard,
            asset_import_files,
            search_docs,
            app_set_window_theme,
            app_update_capability,
            app_confirm_exit,
            app_cancel_exit,
            backup_get_settings,
            backup_set_settings,
            backup_default_excludes,
            backup_get_vault_status,
            backup_run,
            backup_reveal_dir,
            history_list_snapshots,
            history_read_snapshot,
            history_create_snapshot,
            history_diff_snapshot,
            history_restore_snapshot,
            history_list_deleted_docs,
            history_storage_stats,
            history_clear_vault,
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
                    if !quit_guard.approved.load(Ordering::SeqCst) {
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
