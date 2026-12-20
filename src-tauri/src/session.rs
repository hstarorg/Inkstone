use crate::{assets, history, index, paths, vault, watcher};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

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
        self.watcher.stop();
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
        self.watcher.stop();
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
        let target = paths::resolve_vault_path(Path::new(&active), path).ok();
        if let Some(ref t) = target {
            self.watcher.expect_self_write(t, None);
        }
        let outcome = match vault::write_doc_with_bytes(&active, path, content, expected_hash) {
            Ok(out) => out,
            Err(err) => {
                if let Some(ref t) = target {
                    self.watcher.clear_unhashed_self_write(t);
                }
                return Err(err);
            }
        };
        self.watcher
            .expect_self_write(&outcome.abs_path, Some(outcome.result.content_hash.clone()));
        let indexed_text = std::str::from_utf8(&outcome.outgoing_bytes)
            .map(|s| s.strip_prefix('\u{feff}').unwrap_or(s).to_string())
            .unwrap_or_else(|_| content.to_string());
        self.search_index.upsert_doc(
            outcome.result.path.clone(),
            indexed_text,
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
        let disk_doc = vault::read_doc(&active, path).ok();
        let target_text = match current_content {
            Some(text) if !text.contains("\r\n") => {
                if disk_doc
                    .as_ref()
                    .is_some_and(|d| d.content.contains("\r\n"))
                {
                    text.replace('\n', "\r\n")
                } else {
                    text.to_string()
                }
            }
            Some(text) => text.to_string(),
            None => disk_doc.map(|d| d.content).unwrap_or_default(),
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
