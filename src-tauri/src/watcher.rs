use crate::index::SearchIndex;
use crate::paths::{is_ignored_name, is_markdown_file, mtime_ms, to_rel_posix};
use notify_debouncer_mini::notify::RecursiveMode;
use notify_debouncer_mini::{new_debouncer, DebouncedEvent, Debouncer};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::Emitter;

const SELF_WRITE_TTL: Duration = Duration::from_millis(1500);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FsChangedEvent {
    pub changed_paths: Vec<String>,
    pub structural: bool,
}

pub struct VaultWatcher {
    _debouncer: Mutex<Option<Debouncer<notify_debouncer_mini::notify::RecommendedWatcher>>>,
    self_writes: Arc<Mutex<HashMap<PathBuf, Instant>>>,
}

impl Default for VaultWatcher {
    fn default() -> Self {
        Self {
            _debouncer: Mutex::new(None),
            self_writes: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

impl VaultWatcher {
    pub fn mark_self_write(&self, abs_path: &Path) {
        let key = fs::canonicalize(abs_path).unwrap_or_else(|_| abs_path.to_path_buf());
        if let Ok(mut map) = self.self_writes.lock() {
            let now = Instant::now();
            map.retain(|_, ts| now.duration_since(*ts) < SELF_WRITE_TTL);
            map.insert(key, now);
        }
    }

    pub fn watch(&self, app: tauri::AppHandle, index: SearchIndex, vault_root: PathBuf) {
        let self_writes = Arc::clone(&self.self_writes);
        let root_for_cb = vault_root.clone();

        let debouncer_result = new_debouncer(
            Duration::from_millis(250),
            move |events: Result<Vec<DebouncedEvent>, _>| {
                let Ok(events) = events else {
                    return;
                };
                handle_events(&app, &index, &root_for_cb, &self_writes, events);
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

        if let Ok(mut slot) = self._debouncer.lock() {
            *slot = Some(debouncer);
        }
    }
}

fn is_ignored_path(vault_root: &Path, path: &Path) -> bool {
    let rel = path.strip_prefix(vault_root).unwrap_or(path);
    for comp in rel.components() {
        if let Some(name) = comp.as_os_str().to_str() {
            if is_ignored_name(name) {
                return true;
            }
        }
    }
    false
}

fn is_recent_self_write(
    self_writes: &Arc<Mutex<HashMap<PathBuf, Instant>>>,
    path: &Path,
) -> bool {
    let key = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let Ok(mut map) = self_writes.lock() else {
        return false;
    };
    let now = Instant::now();
    map.retain(|_, ts| now.duration_since(*ts) < SELF_WRITE_TTL);
    map.contains_key(&key)
}

fn handle_events(
    app: &tauri::AppHandle,
    index: &SearchIndex,
    vault_root: &Path,
    self_writes: &Arc<Mutex<HashMap<PathBuf, Instant>>>,
    events: Vec<DebouncedEvent>,
) {
    let mut changed_paths = HashSet::new();
    let mut structural = false;

    for event in events {
        let path = event.path;
        if path == vault_root || is_ignored_path(vault_root, &path) {
            continue;
        }
        if is_recent_self_write(self_writes, &path) {
            continue;
        }

        let Ok(rel) = to_rel_posix(vault_root, &path) else {
            continue;
        };
        if rel.is_empty() {
            continue;
        }

        if path.exists() {
            if path.is_dir() {
                structural = true;
            } else if path.is_file() && is_markdown_file(&path) {
                if let Ok(content) = fs::read_to_string(&path) {
                    let clean = content.strip_prefix('\u{feff}').unwrap_or(&content);
                    index.upsert_doc(rel.clone(), clean.to_string(), mtime_ms(&path));
                }
                changed_paths.insert(rel);
                structural = true;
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
        let _ = app.emit(
            "vault:fs-changed",
            FsChangedEvent {
                changed_paths: sorted,
                structural,
            },
        );
    }
}
