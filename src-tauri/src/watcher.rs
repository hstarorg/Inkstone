use crate::history::HistoryManager;
use crate::index::SearchIndex;
use crate::paths::{
    canonicalize_allowing_missing, canonicalize_clean, is_ignored_name, is_image_file,
    is_markdown_file, mtime_ms, sha256_hex, to_rel_posix,
};
use notify_debouncer_mini::notify::RecursiveMode;
use notify_debouncer_mini::{new_debouncer, DebouncedEvent, Debouncer};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::Emitter;

const SELF_WRITE_TTL: Duration = Duration::from_millis(2000);

#[derive(Debug, Clone)]
struct SelfWriteRecord {
    expected_hash: Option<String>,
    is_dir_prefix: bool,
    at: Instant,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FsChangedEvent {
    pub changed_paths: Vec<String>,
    pub structural: bool,
}

#[derive(Clone)]
pub struct HistoryHook {
    pub manager: HistoryManager,
    pub root: PathBuf,
}

struct WatcherSlot {
    generation: u64,
    debouncer: Option<Debouncer<notify_debouncer_mini::notify::RecommendedWatcher>>,
}

#[derive(Clone)]
pub struct VaultWatcher {
    slot: Arc<Mutex<WatcherSlot>>,
    generation: Arc<AtomicU64>,
    self_writes: Arc<Mutex<HashMap<PathBuf, SelfWriteRecord>>>,
}

impl Default for VaultWatcher {
    fn default() -> Self {
        Self {
            slot: Arc::new(Mutex::new(WatcherSlot {
                generation: 0,
                debouncer: None,
            })),
            generation: Arc::new(AtomicU64::new(0)),
            self_writes: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

impl VaultWatcher {
    /// Invalidates any active or in-flight watcher registration and returns a new monotonic generation token.
    pub fn begin_watch(&self) -> u64 {
        let (next_gen, prev_debouncer) = if let Ok(mut slot) = self.slot.lock() {
            let next = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
            slot.generation = next;
            (next, slot.debouncer.take())
        } else {
            (self.generation.fetch_add(1, Ordering::SeqCst) + 1, None)
        };
        // Drop the previous debouncer outside the slot mutex so joining its worker thread can never deadlock.
        drop(prev_debouncer);
        if let Ok(mut map) = self.self_writes.lock() {
            map.clear();
        }
        next_gen
    }

    pub fn is_current_gen(&self, watch_gen: u64) -> bool {
        watch_gen != 0 && self.generation.load(Ordering::SeqCst) == watch_gen
    }

    pub fn stop(&self) {
        let _ = self.begin_watch();
    }

    pub fn expect_self_write(&self, abs_path: &Path, expected_hash: Option<String>) {
        self.insert_self_write(abs_path, expected_hash, false);
    }

    pub fn expect_self_write_dir_prefix(&self, abs_dir: &Path) {
        self.insert_self_write(abs_dir, None, true);
    }

    pub fn clear_unhashed_self_write(&self, abs_path: &Path) {
        let key = canonicalize_allowing_missing(abs_path).unwrap_or_else(|| abs_path.to_path_buf());
        if let Ok(mut map) = self.self_writes.lock() {
            if map
                .get(&key)
                .is_some_and(|rec| rec.expected_hash.is_none() && !rec.is_dir_prefix)
            {
                map.remove(&key);
            }
        }
    }

    fn insert_self_write(
        &self,
        abs_path: &Path,
        expected_hash: Option<String>,
        is_dir_prefix: bool,
    ) {
        let key = canonicalize_allowing_missing(abs_path).unwrap_or_else(|| abs_path.to_path_buf());
        if let Ok(mut map) = self.self_writes.lock() {
            let now = Instant::now();
            map.retain(|_, rec| now.duration_since(rec.at) < SELF_WRITE_TTL);
            map.insert(
                key,
                SelfWriteRecord {
                    expected_hash,
                    is_dir_prefix,
                    at: now,
                },
            );
        }
    }

    pub fn process_paths(
        &self,
        index: &SearchIndex,
        vault_root: &Path,
        paths: impl IntoIterator<Item = PathBuf>,
    ) -> Option<FsChangedEvent> {
        self.process_paths_with_history(index, vault_root, None, paths)
    }

    pub fn process_paths_with_history(
        &self,
        index: &SearchIndex,
        vault_root: &Path,
        history: Option<&HistoryHook>,
        paths: impl IntoIterator<Item = PathBuf>,
    ) -> Option<FsChangedEvent> {
        let root = canonicalize_clean(vault_root).unwrap_or_else(|_| vault_root.to_path_buf());
        collect_fs_changes(index, &root, &self.self_writes, history, paths)
    }

    pub fn watch(
        &self,
        app: tauri::AppHandle,
        index: SearchIndex,
        history: Option<HistoryHook>,
        vault_root: PathBuf,
    ) {
        let watch_gen = self.begin_watch();
        self.watch_for_generation(watch_gen, app, index, history, vault_root);
    }

    pub fn watch_for_generation(
        &self,
        watch_gen: u64,
        app: tauri::AppHandle,
        index: SearchIndex,
        history: Option<HistoryHook>,
        vault_root: PathBuf,
    ) {
        self.watch_with_history_for_generation(
            watch_gen,
            index,
            history,
            vault_root,
            move |payload| {
                let _ = app.emit("vault:fs-changed", payload);
            },
        );
    }

    pub fn watch_with<F>(&self, index: SearchIndex, vault_root: PathBuf, on_change: F)
    where
        F: Fn(FsChangedEvent) + Send + 'static,
    {
        self.watch_with_history(index, None, vault_root, on_change);
    }

    pub fn watch_with_history<F>(
        &self,
        index: SearchIndex,
        history: Option<HistoryHook>,
        vault_root: PathBuf,
        on_change: F,
    ) where
        F: Fn(FsChangedEvent) + Send + 'static,
    {
        let watch_gen = self.begin_watch();
        self.watch_with_history_for_generation(watch_gen, index, history, vault_root, on_change);
    }

    pub fn watch_with_history_for_generation<F>(
        &self,
        watch_gen: u64,
        index: SearchIndex,
        history: Option<HistoryHook>,
        vault_root: PathBuf,
        on_change: F,
    ) where
        F: Fn(FsChangedEvent) + Send + 'static,
    {
        if !self.is_current_gen(watch_gen) {
            return;
        }

        let self_writes = Arc::clone(&self.self_writes);
        let generation_ref = Arc::clone(&self.generation);
        let root_for_cb = canonicalize_clean(&vault_root).unwrap_or_else(|_| vault_root.clone());

        let debouncer_result = new_debouncer(
            Duration::from_millis(250),
            move |events: Result<Vec<DebouncedEvent>, _>| {
                if generation_ref.load(Ordering::SeqCst) != watch_gen {
                    return;
                }
                let Ok(events) = events else {
                    return;
                };
                if let Some(payload) = collect_fs_changes(
                    &index,
                    &root_for_cb,
                    &self_writes,
                    history.as_ref(),
                    events.into_iter().map(|ev| ev.path),
                ) {
                    if generation_ref.load(Ordering::SeqCst) == watch_gen {
                        on_change(payload);
                    }
                }
            },
        );

        let Ok(mut debouncer) = debouncer_result else {
            return;
        };

        if !self.is_current_gen(watch_gen)
            || debouncer
                .watcher()
                .watch(&vault_root, RecursiveMode::Recursive)
                .is_err()
        {
            return;
        }

        let to_drop = if let Ok(mut slot) = self.slot.lock() {
            if slot.generation == watch_gen {
                slot.debouncer.replace(debouncer)
            } else {
                Some(debouncer)
            }
        } else {
            Some(debouncer)
        };
        drop(to_drop);
    }
}

fn is_ignored_rel(rel: &str) -> bool {
    rel.split('/').any(is_ignored_name)
}

fn is_recent_self_write(
    self_writes: &Arc<Mutex<HashMap<PathBuf, SelfWriteRecord>>>,
    path: &Path,
) -> bool {
    let key = canonicalize_allowing_missing(path).unwrap_or_else(|| path.to_path_buf());
    let record = {
        let Ok(mut map) = self_writes.lock() else {
            return false;
        };
        let now = Instant::now();
        map.retain(|_, rec| now.duration_since(rec.at) < SELF_WRITE_TTL);
        if let Some(exact) = map.get(&key) {
            Some(exact.clone())
        } else {
            map.iter()
                .find(|(registered, rec)| rec.is_dir_prefix && key.starts_with(registered))
                .map(|(_, rec)| rec.clone())
        }
    };
    let Some(record) = record else {
        return false;
    };
    if let Some(expected_hash) = record.expected_hash {
        if let Ok(bytes) = fs::read(path) {
            return sha256_hex(&bytes) == expected_hash;
        }
        return false;
    }
    true
}

fn collect_dir_markdown_files(dir: &Path, rel_prefix: &str, out: &mut Vec<(String, Vec<u8>)>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let os_name = entry.file_name();
        let Some(name) = os_name.to_str() else {
            continue;
        };
        if is_ignored_name(name) {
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
            collect_dir_markdown_files(&abs, &rel, out);
        } else if ft.is_file() && is_markdown_file(&abs) {
            if let Ok(bytes) = fs::read(&abs) {
                out.push((rel, bytes));
            }
        }
    }
}

fn collect_fs_changes(
    index: &SearchIndex,
    vault_root: &Path,
    self_writes: &Arc<Mutex<HashMap<PathBuf, SelfWriteRecord>>>,
    history: Option<&HistoryHook>,
    paths: impl IntoIterator<Item = PathBuf>,
) -> Option<FsChangedEvent> {
    let mut changed_paths = HashSet::new();
    let mut structural = false;
    let vault_root_str = vault_root.to_str();

    let mut missing_items: Vec<(PathBuf, String)> = Vec::new();
    let mut existing_items: Vec<(PathBuf, String)> = Vec::new();

    for path in paths {
        if path == vault_root {
            continue;
        }
        let Ok(rel) = to_rel_posix(vault_root, &path) else {
            continue;
        };
        if rel.is_empty() || is_ignored_rel(&rel) {
            continue;
        }
        if is_recent_self_write(self_writes, &path) {
            continue;
        }
        if path.exists() {
            existing_items.push((path, rel));
        } else {
            missing_items.push((path, rel));
        }
    }

    // Process deletions before creations/edits so external renames preserve pre-move history first.
    if !missing_items.is_empty() {
        if let (Some(hook), Some(v_str)) = (history, vault_root_str) {
            let mut deleted_docs: Vec<(String, String)> = Vec::new();
            for (_path, rel) in &missing_items {
                deleted_docs.extend(index.collect_docs_under_path(rel));
            }
            if !deleted_docs.is_empty() {
                let refs: Vec<(&str, &[u8])> = deleted_docs
                    .iter()
                    .map(|(doc_rel, content)| (doc_rel.as_str(), content.as_bytes()))
                    .collect();
                let _ = hook
                    .manager
                    .record_before_delete_batch(&hook.root, v_str, &refs, None);
            }
        }
        for (_path, rel) in missing_items {
            index.remove_path(&rel);
            changed_paths.insert(rel);
            structural = true;
        }
    }

    for (path, rel) in existing_items {
        if path.is_dir() {
            if let (Some(hook), Some(v_str)) = (history, vault_root_str) {
                let mut dir_docs = Vec::new();
                collect_dir_markdown_files(&path, &rel, &mut dir_docs);
                let _ = hook
                    .manager
                    .record_baselines_batch(&hook.root, v_str, &dir_docs, None);
            }
            index.index_dir(&path, &rel);
            structural = true;
        } else if path.is_file() && is_markdown_file(&path) {
            let mut was_new = true;
            if let Ok(raw_bytes) = fs::read(&path) {
                if let (Some(hook), Some(v_str)) = (history, vault_root_str) {
                    let prev_known = index.get_doc_content(&rel);
                    let _ = hook.manager.record_external_change(
                        &hook.root,
                        v_str,
                        &rel,
                        prev_known.as_deref().map(str::as_bytes),
                        &raw_bytes,
                        None,
                    );
                }
                if let Ok(raw_str) = std::str::from_utf8(&raw_bytes) {
                    let clean = raw_str.strip_prefix('\u{feff}').unwrap_or(raw_str);
                    was_new = index.upsert_doc(rel.clone(), clean.to_string(), mtime_ms(&path));
                }
            }
            changed_paths.insert(rel);
            if was_new {
                structural = true;
            }
        } else if path.is_file() && is_image_file(&path) {
            structural = true;
        }
    }

    if !changed_paths.is_empty() || structural {
        let mut sorted: Vec<String> = changed_paths.into_iter().collect();
        sorted.sort();
        Some(FsChangedEvent {
            changed_paths: sorted,
            structural,
        })
    } else {
        None
    }
}
