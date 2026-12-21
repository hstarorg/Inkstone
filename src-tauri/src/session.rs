use crate::{assets, history, index, paths, vault, watcher};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

#[derive(Default)]
struct ActiveVaultInner {
    current: Option<String>,
    previous: Option<String>,
    generation: u64,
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
                guard.generation = guard.generation.wrapping_add(1);
                if let Some(prev) = guard.current.take() {
                    guard.previous = Some(prev);
                }
                guard.current = canonical_path;
            }
        }
    }

    pub fn is_gen(&self, expected: u64) -> bool {
        self.0
            .lock()
            .ok()
            .is_some_and(|guard| guard.generation == expected && guard.current.is_some())
    }

    pub fn clear_previous_matching(&self, target_canonical: &str) {
        if let Ok(mut guard) = self.0.lock() {
            if guard.previous.as_deref() == Some(target_canonical) {
                guard.previous = None;
            }
        }
    }

    pub fn verify(&self, requested: &str) -> Result<String, String> {
        self.verify_with_gen(requested).map(|(path, _)| path)
    }

    pub fn verify_with_gen(&self, requested: &str) -> Result<(String, u64), String> {
        verify_active_vault(self, requested, false)
    }

    pub fn verify_active_or_previous(&self, requested: &str) -> Result<String, String> {
        verify_active_vault(self, requested, true).map(|(path, _)| path)
    }
}

fn verify_active_vault(
    active: &ActiveVault,
    requested: &str,
    allow_previous: bool,
) -> Result<(String, u64), String> {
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
            return Ok((current.to_string(), guard.generation));
        }
    }
    if allow_previous {
        if let Some(previous) = guard.previous.as_deref() {
            if canonical_str == previous {
                return Ok((previous.to_string(), guard.generation));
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
    lifecycle_lock: Arc<Mutex<()>>,
}

impl WorkspaceSession {
    pub fn with_history_root(root: PathBuf) -> Self {
        Self {
            active_vault: ActiveVault::default(),
            search_index: index::SearchIndex::default(),
            watcher: watcher::VaultWatcher::default(),
            history: history::HistoryManager::with_root(root.clone()),
            history_root: Arc::new(Mutex::new(Some(root))),
            lifecycle_lock: Arc::new(Mutex::new(())),
        }
    }

    pub(crate) fn lock_lifecycle(&self) -> Result<std::sync::MutexGuard<'_, ()>, String> {
        self.lifecycle_lock
            .lock()
            .map_err(|_| "workspace lifecycle lock poisoned".to_string())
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
            if !search_index.is_current_gen(generation) {
                return;
            }
            paths::sweep_temp_files(&canonical_for_bg);
            if !search_index.is_current_gen(generation) {
                return;
            }
            if let Some(ref h_root) = history_root {
                let _ = history.bind_vault(h_root, &vault_path_for_bg);
            }
            if search_index.is_current_gen(generation) {
                let _ = search_index.finish_async_rebuild(&vault_path_for_bg, generation);
            }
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
        let (active, v_gen) = self.active_vault.verify_with_gen(vault)?;
        let target = paths::resolve_vault_path(Path::new(&active), path).ok();
        if let Some(ref t) = target {
            if self.active_vault.is_gen(v_gen) {
                self.watcher.expect_self_write(t, None);
            }
        }
        let outcome = match vault::write_doc_with_bytes(&active, path, content, expected_hash) {
            Ok(out) => out,
            Err(err) => {
                if let Some(ref t) = target {
                    if self.active_vault.is_gen(v_gen) {
                        self.watcher.clear_unhashed_self_write(t);
                    }
                }
                return Err(err);
            }
        };
        if self.active_vault.is_gen(v_gen) {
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
        }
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
        let (active, v_gen) = self.active_vault.verify_with_gen(vault)?;
        let content = initial_content.unwrap_or_default();
        let pre_target = paths::resolve_vault_path(Path::new(&active), path)
            .ok()
            .filter(|p| !p.exists());
        if let Some(ref t) = pre_target {
            if self.active_vault.is_gen(v_gen) {
                self.watcher.expect_self_write(t, None);
            }
        }
        let (payload, abs) = match vault::create_file(&active, path, content) {
            Ok(res) => res,
            Err(err) => {
                if let Some(ref t) = pre_target {
                    if self.active_vault.is_gen(v_gen) {
                        self.watcher.clear_unhashed_self_write(t);
                    }
                }
                return Err(err);
            }
        };
        if self.active_vault.is_gen(v_gen) {
            self.watcher
                .expect_self_write(&abs, Some(payload.content_hash.clone()));
            self.search_index.upsert_doc(
                payload.path.clone(),
                payload.content.clone(),
                payload.mtime_ms,
            );
        }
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
        let (active, v_gen) = self.active_vault.verify_with_gen(vault)?;
        let pre_target = paths::resolve_vault_path(Path::new(&active), path)
            .ok()
            .filter(|p| !p.exists());
        if let Some(ref target) = pre_target {
            if self.active_vault.is_gen(v_gen) {
                self.watcher.expect_self_write(target, None);
            }
        }
        let (created, abs) = match vault::create_folder(&active, path) {
            Ok(res) => res,
            Err(err) => {
                if let Some(ref target) = pre_target {
                    if self.active_vault.is_gen(v_gen) {
                        self.watcher.clear_unhashed_self_write(target);
                    }
                }
                return Err(err);
            }
        };
        if self.active_vault.is_gen(v_gen) {
            self.watcher.expect_self_write(&abs, None);
        }
        Ok(created)
    }

    pub fn rename_entry(
        &self,
        vault: &str,
        old_path: &str,
        new_path: &str,
    ) -> Result<String, String> {
        let (active, v_gen) = self.active_vault.verify_with_gen(vault)?;
        let old_target = paths::resolve_vault_path(Path::new(&active), old_path).ok();
        let old_actual = old_target
            .as_ref()
            .filter(|p| p.exists())
            .and_then(|p| paths::to_rel_posix(Path::new(&active), p).ok());
        let was_dir = old_target.as_ref().is_some_and(|p| p.is_dir());
        if let Some(ref t) = old_target {
            if self.active_vault.is_gen(v_gen) {
                if was_dir {
                    self.watcher.expect_self_write_dir_prefix(t);
                } else {
                    self.watcher.expect_self_write(t, None);
                }
            }
        }

        let (renamed, old_abs, new_abs) = match vault::rename_entry(&active, old_path, new_path) {
            Ok(res) => res,
            Err(err) => {
                if let Some(ref t) = old_target {
                    if self.active_vault.is_gen(v_gen) {
                        self.watcher.clear_unhashed_self_write(t);
                    }
                }
                return Err(err);
            }
        };
        let old_rel = match old_actual {
            Some(rel) => rel,
            None => paths::normalize_rel_posix(old_path)?,
        };
        let affects_markdown = was_dir || paths::is_markdown_file(&new_abs);
        if self.active_vault.is_gen(v_gen) {
            if affects_markdown {
                self.search_index.rename_path(&old_rel, &renamed);
            }
            if was_dir {
                self.watcher.expect_self_write_dir_prefix(&old_abs);
                let mut nested = Vec::new();
                paths::collect_dir_markdown_files(&new_abs, &renamed, &mut nested);
                for (doc_rel, bytes) in nested {
                    if let Ok(child_abs) = paths::resolve_vault_path(Path::new(&active), &doc_rel) {
                        self.watcher
                            .expect_self_write(&child_abs, Some(paths::sha256_hex(&bytes)));
                        if self.search_index.get_doc_content(&doc_rel).is_none() {
                            if let Ok(raw) = std::str::from_utf8(&bytes) {
                                let text = raw.strip_prefix('\u{feff}').unwrap_or(raw).to_string();
                                self.search_index.upsert_doc(
                                    doc_rel,
                                    text,
                                    paths::mtime_ms(&child_abs),
                                );
                            }
                        }
                    }
                }
                self.watcher.expect_self_write_dir_prefix(&new_abs);
            } else {
                self.watcher.expect_self_write(&old_abs, None);
                let bytes = std::fs::read(&new_abs).ok();
                let hash = bytes.as_deref().map(paths::sha256_hex);
                self.watcher.expect_self_write(&new_abs, hash);
                if affects_markdown && self.search_index.get_doc_content(&renamed).is_none() {
                    if let Some(raw) = bytes.as_deref().and_then(|b| std::str::from_utf8(b).ok()) {
                        let text = raw.strip_prefix('\u{feff}').unwrap_or(raw).to_string();
                        self.search_index.upsert_doc(
                            renamed.clone(),
                            text,
                            paths::mtime_ms(&new_abs),
                        );
                    }
                }
            }
        }
        if affects_markdown {
            if let Some(h_root) = self.resolved_history_root() {
                let _ = self
                    .history
                    .rename_entry(&h_root, &active, &old_rel, &renamed);
            }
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
        let (active, v_gen) = self.active_vault.verify_with_gen(vault)?;
        let norm = paths::normalize_rel_posix(path)?;
        let target_opt = paths::resolve_vault_path(Path::new(&active), &norm).ok();
        let actual_rel = target_opt
            .as_ref()
            .filter(|p| p.exists())
            .and_then(|p| paths::to_rel_posix(Path::new(&active), p).ok())
            .unwrap_or_else(|| norm.clone());
        let was_dir = target_opt.as_ref().is_some_and(|p| p.is_dir());
        if let Some(ref target) = target_opt {
            if was_dir && paths::ensure_not_reserved_dir_name(&actual_rel).is_err() {
                return vault::delete_entry_with(&active, &norm, remover).map(|_| ());
            }
            if self.active_vault.is_gen(v_gen) {
                if was_dir {
                    self.watcher.expect_self_write_dir_prefix(target);
                } else {
                    self.watcher.expect_self_write(target, None);
                }
            }
            if let Some(h_root) = self.resolved_history_root() {
                if target.is_file() && paths::is_markdown_file(target) {
                    if let Ok(bytes) = std::fs::read(target) {
                        let _ = self.history.record_before_delete(
                            &h_root,
                            &active,
                            &actual_rel,
                            &bytes,
                            None,
                        );
                    }
                } else if was_dir {
                    let mut nested = Vec::new();
                    paths::collect_dir_markdown_files(target, &actual_rel, &mut nested);
                    let batch: Vec<(&str, &[u8])> = nested
                        .iter()
                        .map(|(rel, bytes)| (rel.as_str(), bytes.as_slice()))
                        .collect();
                    let _ = self
                        .history
                        .record_before_delete_batch(&h_root, &active, &batch, None);
                }
            }
        }
        let abs = match vault::delete_entry_with(&active, &norm, remover) {
            Ok(abs) => abs,
            Err(err) => {
                if let Some(ref target) = target_opt {
                    if self.active_vault.is_gen(v_gen) {
                        self.watcher.clear_unhashed_self_write(target);
                    }
                }
                return Err(err);
            }
        };
        if self.active_vault.is_gen(v_gen) {
            if was_dir {
                self.watcher.expect_self_write_dir_prefix(&abs);
            } else {
                self.watcher.expect_self_write(&abs, None);
            }
            self.search_index.remove_path(&actual_rel);
        }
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
        let disk_doc = vault::read_doc_with_bytes(&active, path).ok();
        let target_text = match current_content {
            Some(text) if !text.contains("\r\n") => {
                if disk_doc
                    .as_ref()
                    .is_some_and(|(_, raw_bytes)| vault::detect_crlf(raw_bytes))
                {
                    text.replace('\n', "\r\n")
                } else {
                    text.to_string()
                }
            }
            Some(text) => text.to_string(),
            None => disk_doc.map(|(d, _)| d.content).unwrap_or_default(),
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
        let (active, v_gen) = self.active_vault.verify_with_gen(vault)?;
        let h_root = self.require_history_root()?;
        let norm = paths::normalize_rel_posix(path)?;
        let target = paths::resolve_vault_path(Path::new(&active), &norm)?;
        if !paths::is_markdown_file(&target) {
            return Err(format!("not a Markdown file: {norm}"));
        }

        let current_disk_bytes = match std::fs::metadata(&target) {
            Ok(meta) if meta.is_dir() => {
                return Err(format!("cannot restore snapshot over directory '{norm}'"));
            }
            Ok(meta) if meta.permissions().readonly() => {
                return Err("target file is read-only".to_string());
            }
            Ok(_) => {
                let actual_existing = paths::to_rel_posix(Path::new(&active), &target)
                    .unwrap_or_else(|_| norm.clone());
                let existing_name = actual_existing
                    .rsplit('/')
                    .next()
                    .unwrap_or(&actual_existing);
                let requested_name = norm.rsplit('/').next().unwrap_or(&norm);
                if existing_name != requested_name {
                    return Err(format!(
                        "a file or folder with a conflicting name already exists: {norm}"
                    ));
                }
                Some(std::fs::read(&target).map_err(|err| {
                    format!("failed to read existing '{norm}' before restore: {err}")
                })?)
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                if let (Some(parent), Some(name)) =
                    (target.parent(), target.file_name().and_then(|s| s.to_str()))
                {
                    if vault::sibling_exists_case_insensitive(parent, name) {
                        return Err(format!(
                            "a file or folder with a conflicting name already exists: {norm}"
                        ));
                    }
                }
                None
            }
            Err(err) => {
                return Err(format!("failed to inspect '{norm}' before restore: {err}"));
            }
        };

        let snapshot_bytes = self.history.stage_before_restore(
            &h_root,
            &active,
            &norm,
            snapshot_id,
            current_disk_bytes.as_deref(),
            None,
        )?;
        let raw_str = std::str::from_utf8(&snapshot_bytes)
            .map_err(|_| "historical snapshot contains invalid UTF-8".to_string())?;
        let content = raw_str
            .strip_prefix('\u{feff}')
            .unwrap_or(raw_str)
            .to_string();

        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(|err| err.to_string())?;
        }
        if self.active_vault.is_gen(v_gen) {
            self.watcher.expect_self_write(&target, None);
        }
        if let Err(err) = paths::atomic_write(&target, &snapshot_bytes) {
            if self.active_vault.is_gen(v_gen) {
                self.watcher.clear_unhashed_self_write(&target);
            }
            return Err(err);
        }

        let actual_rel =
            paths::to_rel_posix(Path::new(&active), &target).unwrap_or_else(|_| norm.clone());
        if actual_rel != norm {
            let _ = self
                .history
                .rename_entry(&h_root, &active, &norm, &actual_rel);
        }
        let _ = self.history.record_restored_snapshot(
            &h_root,
            &active,
            &actual_rel,
            &snapshot_bytes,
            None,
        );

        let content_hash = paths::sha256_hex(&snapshot_bytes);
        let mtime = paths::mtime_ms(&target);
        if self.active_vault.is_gen(v_gen) {
            self.watcher
                .expect_self_write(&target, Some(content_hash.clone()));
            self.search_index
                .upsert_doc(actual_rel.clone(), content.clone(), mtime);
        }

        Ok(vault::DocPayload {
            path: actual_rel,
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

    fn register_saved_asset(&self, abs: &Path) {
        if let Some(assets_dir) = abs.parent() {
            self.watcher.expect_self_write(assets_dir, None);
        }
        self.watcher.expect_self_write(abs, None);
    }

    pub fn save_asset(
        &self,
        vault: &str,
        doc_path: &str,
        base64_data: &str,
        ext: &str,
    ) -> Result<String, String> {
        let (active, v_gen) = self.active_vault.verify_with_gen(vault)?;
        let (markdown_rel, abs) = assets::save_asset(&active, doc_path, base64_data, ext)?;
        if self.active_vault.is_gen(v_gen) {
            self.register_saved_asset(&abs);
        }
        Ok(markdown_rel)
    }

    pub fn paste_clipboard_assets(
        &self,
        vault: &str,
        doc_path: &str,
    ) -> Result<Vec<String>, String> {
        let (active, v_gen) = self.active_vault.verify_with_gen(vault)?;
        let saved = assets::paste_system_clipboard_images(&active, doc_path)?;
        let is_current = self.active_vault.is_gen(v_gen);
        let mut markdown_paths = Vec::with_capacity(saved.len());
        for (markdown_rel, abs) in saved {
            if is_current {
                self.register_saved_asset(&abs);
            }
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
        let (active, v_gen) = self.active_vault.verify_with_gen(vault)?;
        let saved = assets::save_assets_from_paths(&active, doc_path, file_paths)?;
        let is_current = self.active_vault.is_gen(v_gen);
        let mut markdown_paths = Vec::with_capacity(saved.len());
        for (markdown_rel, abs) in saved {
            if is_current {
                self.register_saved_asset(&abs);
            }
            markdown_paths.push(markdown_rel);
        }
        Ok(markdown_paths)
    }

    pub fn search_docs(&self, query: &str, limit: usize) -> Vec<index::SearchHit> {
        self.search_index.search(query, limit)
    }
}
