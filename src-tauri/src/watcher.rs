use crate::index::SearchIndex;
use crate::paths::{
    canonicalize_clean, is_ignored_name, is_markdown_file, mtime_ms, sha256_hex, to_rel_posix,
};
use notify_debouncer_mini::notify::RecursiveMode;
use notify_debouncer_mini::{new_debouncer, DebouncedEvent, Debouncer};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::Emitter;

const SELF_WRITE_TTL: Duration = Duration::from_millis(2000);

#[derive(Debug, Clone)]
struct SelfWriteRecord {
    expected_hash: Option<String>,
    at: Instant,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FsChangedEvent {
    pub changed_paths: Vec<String>,
    pub structural: bool,
}

#[derive(Clone)]
pub struct VaultWatcher {
    debouncer: Arc<Mutex<Option<Debouncer<notify_debouncer_mini::notify::RecommendedWatcher>>>>,
    self_writes: Arc<Mutex<HashMap<PathBuf, SelfWriteRecord>>>,
}

impl Default for VaultWatcher {
    fn default() -> Self {
        Self {
            debouncer: Arc::new(Mutex::new(None)),
            self_writes: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

impl VaultWatcher {
    pub fn expect_self_write(&self, abs_path: &Path, expected_hash: Option<String>) {
        let key = canonicalize_clean(abs_path).unwrap_or_else(|_| abs_path.to_path_buf());
        if let Ok(mut map) = self.self_writes.lock() {
            let now = Instant::now();
            map.retain(|_, rec| now.duration_since(rec.at) < SELF_WRITE_TTL);
            map.insert(
                key,
                SelfWriteRecord {
                    expected_hash,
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
        let root = canonicalize_clean(vault_root).unwrap_or_else(|_| vault_root.to_path_buf());
        collect_fs_changes(index, &root, &self.self_writes, paths)
    }

    pub fn watch(&self, app: tauri::AppHandle, index: SearchIndex, vault_root: PathBuf) {
        self.watch_with(index, vault_root, move |payload| {
            let _ = app.emit("vault:fs-changed", payload);
        });
    }

    pub fn watch_with<F>(&self, index: SearchIndex, vault_root: PathBuf, on_change: F)
    where
        F: Fn(FsChangedEvent) + Send + 'static,
    {
        // Always stop the previous watcher first so a failed watch never leaks old events.
        if let Ok(mut slot) = self.debouncer.lock() {
            *slot = None;
        }
        if let Ok(mut map) = self.self_writes.lock() {
            map.clear();
        }

        let self_writes = Arc::clone(&self.self_writes);
        let root_for_cb = canonicalize_clean(&vault_root).unwrap_or_else(|_| vault_root.clone());

        let debouncer_result = new_debouncer(
            Duration::from_millis(250),
            move |events: Result<Vec<DebouncedEvent>, _>| {
                let Ok(events) = events else {
                    return;
                };
                if let Some(payload) = collect_fs_changes(
                    &index,
                    &root_for_cb,
                    &self_writes,
                    events.into_iter().map(|ev| ev.path),
                ) {
                    on_change(payload);
                }
            },
        );

        let Ok(mut debouncer) = debouncer_result else {
            return;
        };

        if debouncer
            .watcher()
            .watch(&vault_root, RecursiveMode::Recursive)
            .is_err()
        {
            return;
        }

        if let Ok(mut slot) = self.debouncer.lock() {
            *slot = Some(debouncer);
        }
    }
}

fn is_ignored_rel(rel: &str) -> bool {
    rel.split('/').any(is_ignored_name)
}

fn is_recent_self_write(
    self_writes: &Arc<Mutex<HashMap<PathBuf, SelfWriteRecord>>>,
    path: &Path,
) -> bool {
    let key = canonicalize_clean(path).unwrap_or_else(|_| path.to_path_buf());
    let record = {
        let Ok(mut map) = self_writes.lock() else {
            return false;
        };
        let now = Instant::now();
        map.retain(|_, rec| now.duration_since(rec.at) < SELF_WRITE_TTL);
        map.get(&key).cloned()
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

fn collect_fs_changes(
    index: &SearchIndex,
    vault_root: &Path,
    self_writes: &Arc<Mutex<HashMap<PathBuf, SelfWriteRecord>>>,
    paths: impl IntoIterator<Item = PathBuf>,
) -> Option<FsChangedEvent> {
    let mut changed_paths = HashSet::new();
    let mut structural = false;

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
            if path.is_dir() {
                index.index_dir(&path, &rel);
                structural = true;
            } else if path.is_file() && is_markdown_file(&path) {
                let mut was_new = true;
                if let Ok(content) = fs::read_to_string(&path) {
                    let clean = content.strip_prefix('\u{feff}').unwrap_or(&content);
                    was_new = index.upsert_doc(rel.clone(), clean.to_string(), mtime_ms(&path));
                }
                changed_paths.insert(rel);
                if was_new {
                    structural = true;
                }
            }
        } else {
            index.remove_path(&rel);
            changed_paths.insert(rel);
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
