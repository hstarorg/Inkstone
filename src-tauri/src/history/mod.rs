mod diff;
mod registry;
mod storage;

pub use diff::{
    compute_text_diff, DiffHunk, DiffInlineSegment, DiffLine, DiffLineKind, TextDiffResult,
};
pub use storage::{
    DocHistoryStream, SnapshotEntry, SnapshotSource, AUTOSAVE_COALESCE_WINDOW_MS,
    MAX_SNAPSHOTS_PER_DOC,
};

use crate::paths::{
    canonicalize_clean, display_name_from_rel, normalize_rel_posix, sha256_hex, strip_utf8_bom_str,
    unix_ms_now,
};
use diff::DEFAULT_DIFF_CONTEXT_LINES;
use registry::{refresh_registry_fingerprints, resolve_or_register_vault_id};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use storage::{
    append_snapshot_unlocked, dir_size_bytes, gc_evicted_blobs, load_vault_index, merge_streams,
    next_snapshot_id, read_blob, rel_exists_in_vault, save_vault_index,
    stream_tip_matches_bytes_or_bom_stripped, summarize_preview, trim_stream_snapshots,
    try_reconcile_external_rename, write_blob, VaultHistoryIndex,
};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeletedDocHistoryEntry {
    pub path: String,
    pub display_name: String,
    pub last_updated_at_ms: u64,
    pub snapshot_count: usize,
    pub latest_snapshot_id: String,
    pub preview: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryStorageStats {
    pub vault_snapshot_count: usize,
    pub vault_stream_count: usize,
    pub vault_size_bytes: u64,
    pub total_size_bytes: u64,
}

#[derive(Clone, Default)]
pub struct HistoryManager {
    root_override: Option<PathBuf>,
    lock: Arc<Mutex<()>>,
}

impl HistoryManager {
    pub fn with_root(root: PathBuf) -> Self {
        Self {
            root_override: Some(root),
            lock: Arc::new(Mutex::new(())),
        }
    }

    pub fn resolve_root(&self, fallback: Option<&Path>) -> Option<PathBuf> {
        if let Some(ref custom) = self.root_override {
            return Some(custom.clone());
        }
        if let Ok(env_dir) = std::env::var("INKSTONE_DATA_DIR") {
            let trimmed = env_dir.trim();
            if !trimmed.is_empty() {
                return Some(PathBuf::from(trimmed).join("history"));
            }
        }
        fallback.map(Path::to_path_buf)
    }

    pub fn bind_vault(&self, history_root: &Path, vault_path: &str) -> Result<String, String> {
        let _guard = self.lock_guard()?;
        let canonical = canonicalize_clean(Path::new(vault_path))?;
        resolve_or_register_vault_id(history_root, &canonical, true)
    }

    pub fn record_baseline(
        &self,
        history_root: &Path,
        vault_path: &str,
        rel_path: &str,
        raw_bytes: &[u8],
        now_override_ms: Option<u64>,
    ) -> Result<Option<SnapshotEntry>, String> {
        let _guard = self.lock_guard()?;
        let canonical = canonicalize_clean(Path::new(vault_path))?;
        let norm_rel = normalize_rel_posix(rel_path)?;
        let vault_id = resolve_or_register_vault_id(history_root, &canonical, false)?;
        let vault_dir = history_root.join(&vault_id);
        let mut index = load_vault_index(&vault_dir)?;
        let now_ms = now_override_ms.unwrap_or_else(unix_ms_now);

        let (created, index_mutated, evicted) = Self::record_baseline_in_index(
            &canonical, &vault_dir, &mut index, &norm_rel, raw_bytes, now_ms,
        )?;
        if index_mutated {
            save_vault_index(&vault_dir, &index)?;
            gc_evicted_blobs(&vault_dir, &index, &evicted);
            if created.is_some() {
                refresh_registry_fingerprints(history_root, &canonical, &vault_id, &index);
            }
        }
        Ok(created)
    }

    pub fn record_baselines_batch(
        &self,
        history_root: &Path,
        vault_path: &str,
        docs: &[(String, Vec<u8>)],
        now_override_ms: Option<u64>,
    ) -> Result<usize, String> {
        if docs.is_empty() {
            return Ok(0);
        }
        let _guard = self.lock_guard()?;
        let canonical = canonicalize_clean(Path::new(vault_path))?;
        let vault_id = resolve_or_register_vault_id(history_root, &canonical, false)?;
        let vault_dir = history_root.join(&vault_id);
        let mut index = load_vault_index(&vault_dir)?;
        let now_ms = now_override_ms.unwrap_or_else(unix_ms_now);

        let mut created_count = 0usize;
        let mut any_mutated = false;
        let mut evicted_all = Vec::new();
        for (rel_path, raw_bytes) in docs {
            let Ok(norm_rel) = normalize_rel_posix(rel_path) else {
                continue;
            };
            let (created, mutated, evicted) = Self::record_baseline_in_index(
                &canonical, &vault_dir, &mut index, &norm_rel, raw_bytes, now_ms,
            )?;
            if created.is_some() {
                created_count += 1;
            }
            any_mutated |= mutated;
            evicted_all.extend(evicted);
        }

        if any_mutated {
            save_vault_index(&vault_dir, &index)?;
            gc_evicted_blobs(&vault_dir, &index, &evicted_all);
            if created_count > 0 {
                refresh_registry_fingerprints(history_root, &canonical, &vault_id, &index);
            }
        }
        Ok(created_count)
    }

    fn record_baseline_in_index(
        canonical: &Path,
        vault_dir: &Path,
        index: &mut VaultHistoryIndex,
        norm_rel: &str,
        raw_bytes: &[u8],
        now_ms: u64,
    ) -> Result<(Option<SnapshotEntry>, bool, Vec<String>), String> {
        let hash = sha256_hex(raw_bytes);
        let mut index_mutated = false;
        let mut evicted = Vec::new();
        let tip_matches = index.streams.get(norm_rel).is_some_and(|stream| {
            stream_tip_matches_bytes_or_bom_stripped(vault_dir, stream, raw_bytes, &hash)
        });
        if !tip_matches {
            if let Some(reconcile_evicted) = try_reconcile_external_rename(
                canonical, vault_dir, index, norm_rel, raw_bytes, &hash,
            ) {
                evicted.extend(reconcile_evicted);
                index_mutated = true;
            }
        }

        let source = match index.streams.get(norm_rel) {
            None => Some(SnapshotSource::Baseline),
            Some(stream) if stream.snapshots.is_empty() => Some(SnapshotSource::Baseline),
            Some(stream)
                if !stream_tip_matches_bytes_or_bom_stripped(
                    vault_dir, stream, raw_bytes, &hash,
                ) =>
            {
                Some(SnapshotSource::External)
            }
            _ => None,
        };

        let Some(src) = source else {
            return Ok((None, index_mutated, evicted));
        };

        let (created, ev) = append_snapshot_unlocked(
            vault_dir, index, norm_rel, raw_bytes, &hash, src, None, now_ms,
        )?;
        evicted.extend(ev);
        Ok((created.clone(), index_mutated || created.is_some(), evicted))
    }

    pub fn record_autosave(
        &self,
        history_root: &Path,
        vault_path: &str,
        rel_path: &str,
        previous_disk_bytes: Option<&[u8]>,
        new_bytes: &[u8],
        now_override_ms: Option<u64>,
    ) -> Result<Option<SnapshotEntry>, String> {
        let _guard = self.lock_guard()?;
        let canonical = canonicalize_clean(Path::new(vault_path))?;
        let norm_rel = normalize_rel_posix(rel_path)?;
        let vault_id = resolve_or_register_vault_id(history_root, &canonical, false)?;
        let vault_dir = history_root.join(&vault_id);
        let mut index = load_vault_index(&vault_dir)?;
        let now_ms = now_override_ms.unwrap_or_else(unix_ms_now);
        let new_hash = sha256_hex(new_bytes);

        let mut mutated = false;
        let mut evicted = Vec::new();
        if let Some(prev_bytes) = previous_disk_bytes {
            let prev_hash = sha256_hex(prev_bytes);
            if prev_hash != new_hash {
                let (stream_empty, matches_tip) = match index.streams.get(&norm_rel) {
                    None => (true, false),
                    Some(stream) if stream.snapshots.is_empty() => (true, false),
                    Some(stream) => (
                        false,
                        stream_tip_matches_bytes_or_bom_stripped(
                            &vault_dir, stream, prev_bytes, &prev_hash,
                        ),
                    ),
                };
                if stream_empty {
                    let (snap, ev) = append_snapshot_unlocked(
                        &vault_dir,
                        &mut index,
                        &norm_rel,
                        prev_bytes,
                        &prev_hash,
                        SnapshotSource::Baseline,
                        None,
                        now_ms.saturating_sub(1),
                    )?;
                    evicted.extend(ev);
                    if snap.is_some() {
                        mutated = true;
                    }
                } else if !matches_tip {
                    let (snap, ev) = append_snapshot_unlocked(
                        &vault_dir,
                        &mut index,
                        &norm_rel,
                        prev_bytes,
                        &prev_hash,
                        SnapshotSource::External,
                        None,
                        now_ms.saturating_sub(1),
                    )?;
                    evicted.extend(ev);
                    if snap.is_some() {
                        mutated = true;
                    }
                }
            }
        }

        let (created, ev) = append_snapshot_unlocked(
            &vault_dir,
            &mut index,
            &norm_rel,
            new_bytes,
            &new_hash,
            SnapshotSource::AutoSave,
            None,
            now_ms,
        )?;
        evicted.extend(ev);
        if mutated || created.is_some() {
            save_vault_index(&vault_dir, &index)?;
            gc_evicted_blobs(&vault_dir, &index, &evicted);
            refresh_registry_fingerprints(history_root, &canonical, &vault_id, &index);
        }
        Ok(created)
    }

    pub fn record_manual_snapshot(
        &self,
        history_root: &Path,
        vault_path: &str,
        rel_path: &str,
        raw_bytes: &[u8],
        label: Option<String>,
        now_override_ms: Option<u64>,
    ) -> Result<SnapshotEntry, String> {
        let _guard = self.lock_guard()?;
        let canonical = canonicalize_clean(Path::new(vault_path))?;
        let norm_rel = normalize_rel_posix(rel_path)?;
        let vault_id = resolve_or_register_vault_id(history_root, &canonical, false)?;
        let vault_dir = history_root.join(&vault_id);
        let mut index = load_vault_index(&vault_dir)?;
        let now_ms = now_override_ms.unwrap_or_else(unix_ms_now);
        let hash = sha256_hex(raw_bytes);
        let clean_label = label
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        write_blob(&vault_dir, &hash, raw_bytes)?;
        let stream = index.streams.entry(norm_rel).or_default();

        if let Some(last) = stream.snapshots.last_mut() {
            if last.content_hash == hash {
                // Promote existing identical tip (e.g. from AutoSave) to Manual so future autosaves cannot coalesce over it.
                last.source = SnapshotSource::Manual;
                last.window_started_at_ms = None;
                last.created_at_ms = now_ms;
                if clean_label.is_some() {
                    last.label = clean_label;
                }
                let promoted = last.clone();
                save_vault_index(&vault_dir, &index)?;
                return Ok(promoted);
            }
        }

        let entry = SnapshotEntry {
            id: next_snapshot_id(now_ms),
            content_hash: hash,
            created_at_ms: now_ms,
            byte_size: raw_bytes.len() as u64,
            source: SnapshotSource::Manual,
            label: clean_label,
            window_started_at_ms: None,
        };
        stream.snapshots.push(entry.clone());
        let evicted = trim_stream_snapshots(stream);
        save_vault_index(&vault_dir, &index)?;
        gc_evicted_blobs(&vault_dir, &index, &evicted);
        refresh_registry_fingerprints(history_root, &canonical, &vault_id, &index);
        Ok(entry)
    }

    pub fn record_external_change(
        &self,
        history_root: &Path,
        vault_path: &str,
        rel_path: &str,
        previous_known_bytes: Option<&[u8]>,
        new_disk_bytes: &[u8],
        now_override_ms: Option<u64>,
    ) -> Result<(), String> {
        let _guard = self.lock_guard()?;
        let canonical = canonicalize_clean(Path::new(vault_path))?;
        let norm_rel = normalize_rel_posix(rel_path)?;
        let vault_id = resolve_or_register_vault_id(history_root, &canonical, false)?;
        let vault_dir = history_root.join(&vault_id);
        let mut index = load_vault_index(&vault_dir)?;
        let now_ms = now_override_ms.unwrap_or_else(unix_ms_now);
        let new_hash = sha256_hex(new_disk_bytes);

        let mut mutated = false;
        let mut evicted = Vec::new();

        if let Some(prev_bytes) = previous_known_bytes {
            let prev_hash = sha256_hex(prev_bytes);
            if prev_hash != new_hash {
                let already_at_tip = index.streams.get(&norm_rel).is_some_and(|stream| {
                    stream_tip_matches_bytes_or_bom_stripped(
                        &vault_dir, stream, prev_bytes, &prev_hash,
                    )
                });
                if !already_at_tip {
                    let (snap, ev) = append_snapshot_unlocked(
                        &vault_dir,
                        &mut index,
                        &norm_rel,
                        prev_bytes,
                        &prev_hash,
                        SnapshotSource::BeforeExternal,
                        None,
                        now_ms.saturating_sub(1),
                    )?;
                    evicted.extend(ev);
                    if snap.is_some() {
                        mutated = true;
                    }
                }
            }
        } else if !index.streams.get(&norm_rel).is_some_and(|stream| {
            stream_tip_matches_bytes_or_bom_stripped(&vault_dir, stream, new_disk_bytes, &new_hash)
        }) {
            if let Some(reconcile_evicted) = try_reconcile_external_rename(
                &canonical,
                &vault_dir,
                &mut index,
                &norm_rel,
                new_disk_bytes,
                &new_hash,
            ) {
                evicted.extend(reconcile_evicted);
                mutated = true;
            }
        }

        let (ext_snap, ev) = append_snapshot_unlocked(
            &vault_dir,
            &mut index,
            &norm_rel,
            new_disk_bytes,
            &new_hash,
            SnapshotSource::External,
            None,
            now_ms,
        )?;
        evicted.extend(ev);
        if ext_snap.is_some() {
            mutated = true;
        }

        if mutated {
            save_vault_index(&vault_dir, &index)?;
            gc_evicted_blobs(&vault_dir, &index, &evicted);
            refresh_registry_fingerprints(history_root, &canonical, &vault_id, &index);
        }
        Ok(())
    }

    pub fn record_before_delete(
        &self,
        history_root: &Path,
        vault_path: &str,
        rel_path: &str,
        last_known_bytes: &[u8],
        now_override_ms: Option<u64>,
    ) -> Result<(), String> {
        self.record_before_delete_batch(
            history_root,
            vault_path,
            &[(rel_path, last_known_bytes)],
            now_override_ms,
        )
    }

    pub fn record_before_delete_batch(
        &self,
        history_root: &Path,
        vault_path: &str,
        docs: &[(&str, &[u8])],
        now_override_ms: Option<u64>,
    ) -> Result<(), String> {
        if docs.is_empty() {
            return Ok(());
        }
        let _guard = self.lock_guard()?;
        let canonical = canonicalize_clean(Path::new(vault_path))?;
        let vault_id = resolve_or_register_vault_id(history_root, &canonical, false)?;
        let vault_dir = history_root.join(&vault_id);
        let mut index = load_vault_index(&vault_dir)?;
        let now_ms = now_override_ms.unwrap_or_else(unix_ms_now);

        let mut mutated = false;
        let mut evicted_all = Vec::new();
        for (rel_path, last_known_bytes) in docs {
            let norm_rel = normalize_rel_posix(rel_path)?;
            let hash = sha256_hex(last_known_bytes);
            let already_at_tip = index.streams.get(&norm_rel).is_some_and(|stream| {
                stream_tip_matches_bytes_or_bom_stripped(
                    &vault_dir,
                    stream,
                    last_known_bytes,
                    &hash,
                )
            });
            if !already_at_tip {
                let (snap, evicted) = append_snapshot_unlocked(
                    &vault_dir,
                    &mut index,
                    &norm_rel,
                    last_known_bytes,
                    &hash,
                    SnapshotSource::BeforeExternal,
                    None,
                    now_ms,
                )?;
                evicted_all.extend(evicted);
                if snap.is_some() {
                    mutated = true;
                }
            }
        }

        if mutated {
            save_vault_index(&vault_dir, &index)?;
            gc_evicted_blobs(&vault_dir, &index, &evicted_all);
            refresh_registry_fingerprints(history_root, &canonical, &vault_id, &index);
        }
        Ok(())
    }

    pub fn rename_entry(
        &self,
        history_root: &Path,
        vault_path: &str,
        old_rel: &str,
        new_rel: &str,
    ) -> Result<(), String> {
        let _guard = self.lock_guard()?;
        let canonical = canonicalize_clean(Path::new(vault_path))?;
        let old_norm = normalize_rel_posix(old_rel)?;
        let new_norm = normalize_rel_posix(new_rel)?;
        if old_norm == new_norm {
            return Ok(());
        }

        let vault_id = resolve_or_register_vault_id(history_root, &canonical, false)?;
        let vault_dir = history_root.join(&vault_id);
        let mut index = load_vault_index(&vault_dir)?;

        let folder_prefix = format!("{old_norm}/");
        let affected_keys: Vec<String> = index
            .streams
            .keys()
            .filter(|k| *k == &old_norm || k.starts_with(&folder_prefix))
            .cloned()
            .collect();

        if affected_keys.is_empty() {
            return Ok(());
        }

        let mut evicted = Vec::new();
        for old_key in affected_keys {
            let Some(moved_stream) = index.streams.remove(&old_key) else {
                continue;
            };
            let target_key = if old_key == old_norm {
                new_norm.clone()
            } else {
                format!("{new_norm}{}", &old_key[old_norm.len()..])
            };

            match index.streams.get_mut(&target_key) {
                Some(existing_dest) => {
                    evicted.extend(merge_streams(existing_dest, moved_stream));
                }
                None => {
                    index.streams.insert(target_key, moved_stream);
                }
            }
        }

        save_vault_index(&vault_dir, &index)?;
        gc_evicted_blobs(&vault_dir, &index, &evicted);
        Ok(())
    }

    pub fn list_snapshots(
        &self,
        history_root: &Path,
        vault_path: &str,
        rel_path: &str,
    ) -> Result<Vec<SnapshotEntry>, String> {
        let _guard = self.lock_guard()?;
        let canonical = canonicalize_clean(Path::new(vault_path))?;
        let norm_rel = normalize_rel_posix(rel_path)?;
        let vault_id = resolve_or_register_vault_id(history_root, &canonical, false)?;
        let vault_dir = history_root.join(&vault_id);
        let index = load_vault_index(&vault_dir)?;

        let mut list = index
            .streams
            .get(&norm_rel)
            .map(|s| s.snapshots.clone())
            .unwrap_or_default();
        // Return newest-first for timeline UI.
        list.reverse();
        Ok(list)
    }

    pub fn read_snapshot_content(
        &self,
        history_root: &Path,
        vault_path: &str,
        rel_path: &str,
        snapshot_id: &str,
    ) -> Result<String, String> {
        let bytes = self.read_snapshot_bytes(history_root, vault_path, rel_path, snapshot_id)?;
        let raw = String::from_utf8(bytes)
            .map_err(|_| "historical snapshot contains invalid UTF-8".to_string())?;
        Ok(strip_utf8_bom_str(&raw).to_string())
    }

    pub fn read_snapshot_bytes(
        &self,
        history_root: &Path,
        vault_path: &str,
        rel_path: &str,
        snapshot_id: &str,
    ) -> Result<Vec<u8>, String> {
        let _guard = self.lock_guard()?;
        let canonical = canonicalize_clean(Path::new(vault_path))?;
        let norm_rel = normalize_rel_posix(rel_path)?;
        let vault_id = resolve_or_register_vault_id(history_root, &canonical, false)?;
        let vault_dir = history_root.join(&vault_id);
        let index = load_vault_index(&vault_dir)?;

        let stream = index
            .streams
            .get(&norm_rel)
            .ok_or_else(|| format!("no version history found for '{norm_rel}'"))?;
        let snap = stream
            .snapshots
            .iter()
            .find(|s| s.id == snapshot_id)
            .ok_or_else(|| format!("snapshot '{snapshot_id}' not found"))?;
        read_blob(&vault_dir, &snap.content_hash)
    }

    pub fn diff_snapshot_against_text(
        &self,
        history_root: &Path,
        vault_path: &str,
        rel_path: &str,
        snapshot_id: &str,
        current_text: &str,
    ) -> Result<TextDiffResult, String> {
        let snapshot_text =
            self.read_snapshot_content(history_root, vault_path, rel_path, snapshot_id)?;
        Ok(compute_text_diff(
            &snapshot_text,
            current_text,
            DEFAULT_DIFF_CONTEXT_LINES,
        ))
    }

    pub fn stage_before_restore(
        &self,
        history_root: &Path,
        vault_path: &str,
        rel_path: &str,
        snapshot_id: &str,
        current_disk_bytes: Option<&[u8]>,
        now_override_ms: Option<u64>,
    ) -> Result<Vec<u8>, String> {
        let _guard = self.lock_guard()?;
        let canonical = canonicalize_clean(Path::new(vault_path))?;
        let norm_rel = normalize_rel_posix(rel_path)?;
        let vault_id = resolve_or_register_vault_id(history_root, &canonical, false)?;
        let vault_dir = history_root.join(&vault_id);
        let mut index = load_vault_index(&vault_dir)?;

        let target_hash = {
            let stream = index
                .streams
                .get(&norm_rel)
                .ok_or_else(|| format!("no version history found for '{norm_rel}'"))?;
            let snap = stream
                .snapshots
                .iter()
                .find(|s| s.id == snapshot_id)
                .ok_or_else(|| format!("snapshot '{snapshot_id}' not found"))?;
            snap.content_hash.clone()
        };
        let target_bytes = read_blob(&vault_dir, &target_hash)?;
        let _ = std::str::from_utf8(&target_bytes)
            .map_err(|_| "historical snapshot contains invalid UTF-8".to_string())?;
        let now_ms = now_override_ms.unwrap_or_else(unix_ms_now);

        let mut mutated = false;
        let mut evicted = Vec::new();
        if let Some(curr_bytes) = current_disk_bytes {
            let curr_hash = sha256_hex(curr_bytes);
            if curr_hash != target_hash {
                let promoted_tip = index
                    .streams
                    .get_mut(&norm_rel)
                    .and_then(|s| s.snapshots.last_mut())
                    .filter(|tip| tip.content_hash == curr_hash);

                if let Some(tip) = promoted_tip {
                    if tip.source == SnapshotSource::AutoSave {
                        tip.source = SnapshotSource::BeforeRestore;
                        tip.window_started_at_ms = None;
                        mutated = true;
                    }
                } else {
                    let (snap, ev) = append_snapshot_unlocked(
                        &vault_dir,
                        &mut index,
                        &norm_rel,
                        curr_bytes,
                        &curr_hash,
                        SnapshotSource::BeforeRestore,
                        None,
                        now_ms.saturating_sub(1),
                    )?;
                    evicted.extend(ev);
                    if snap.is_some() {
                        mutated = true;
                    }
                }
            }
        }

        if mutated {
            save_vault_index(&vault_dir, &index)?;
            gc_evicted_blobs(&vault_dir, &index, &evicted);
            refresh_registry_fingerprints(history_root, &canonical, &vault_id, &index);
        }

        Ok(target_bytes)
    }

    pub fn record_restored_snapshot(
        &self,
        history_root: &Path,
        vault_path: &str,
        rel_path: &str,
        restored_bytes: &[u8],
        now_override_ms: Option<u64>,
    ) -> Result<(), String> {
        let _guard = self.lock_guard()?;
        let canonical = canonicalize_clean(Path::new(vault_path))?;
        let norm_rel = normalize_rel_posix(rel_path)?;
        let vault_id = resolve_or_register_vault_id(history_root, &canonical, false)?;
        let vault_dir = history_root.join(&vault_id);
        let mut index = load_vault_index(&vault_dir)?;
        let now_ms = now_override_ms.unwrap_or_else(unix_ms_now);
        let target_hash = sha256_hex(restored_bytes);

        let (restored_snap, evicted) = append_snapshot_unlocked(
            &vault_dir,
            &mut index,
            &norm_rel,
            restored_bytes,
            &target_hash,
            SnapshotSource::Restored,
            None,
            now_ms,
        )?;
        if restored_snap.is_some() {
            save_vault_index(&vault_dir, &index)?;
            gc_evicted_blobs(&vault_dir, &index, &evicted);
            refresh_registry_fingerprints(history_root, &canonical, &vault_id, &index);
        }
        Ok(())
    }

    pub fn list_deleted_docs(
        &self,
        history_root: &Path,
        vault_path: &str,
        query: Option<&str>,
    ) -> Result<Vec<DeletedDocHistoryEntry>, String> {
        let _guard = self.lock_guard()?;
        let canonical = canonicalize_clean(Path::new(vault_path))?;
        let vault_id = resolve_or_register_vault_id(history_root, &canonical, false)?;
        let vault_dir = history_root.join(&vault_id);
        let index = load_vault_index(&vault_dir)?;

        let needle = query.map(str::trim).filter(|q| !q.is_empty());
        let needle_lower = needle.map(str::to_lowercase);

        let mut results = Vec::new();
        for (rel_path, stream) in &index.streams {
            let Some(latest) = stream.snapshots.last() else {
                continue;
            };
            if rel_exists_in_vault(&canonical, rel_path) {
                continue;
            }
            let display_name = display_name_from_rel(rel_path);
            let body_text = read_blob(&vault_dir, &latest.content_hash)
                .ok()
                .and_then(|b| String::from_utf8(b).ok())
                .unwrap_or_default();
            let preview = summarize_preview(&body_text);

            if let Some(ref q) = needle_lower {
                let matches = rel_path.to_lowercase().contains(q)
                    || display_name.to_lowercase().contains(q)
                    || body_text.to_lowercase().contains(q);
                if !matches {
                    continue;
                }
            }

            results.push(DeletedDocHistoryEntry {
                path: rel_path.clone(),
                display_name,
                last_updated_at_ms: latest.created_at_ms,
                snapshot_count: stream.snapshots.len(),
                latest_snapshot_id: latest.id.clone(),
                preview,
            });
        }

        results.sort_by(|a, b| {
            b.last_updated_at_ms
                .cmp(&a.last_updated_at_ms)
                .then_with(|| a.path.cmp(&b.path))
        });
        Ok(results)
    }

    pub fn storage_stats(
        &self,
        history_root: &Path,
        vault_path: Option<&str>,
    ) -> Result<HistoryStorageStats, String> {
        let _guard = self.lock_guard()?;
        let total_size_bytes = dir_size_bytes(history_root);
        let Some(v_path) = vault_path else {
            return Ok(HistoryStorageStats {
                vault_snapshot_count: 0,
                vault_stream_count: 0,
                vault_size_bytes: 0,
                total_size_bytes,
            });
        };

        let canonical = canonicalize_clean(Path::new(v_path))?;
        let vault_id = resolve_or_register_vault_id(history_root, &canonical, false)?;
        let vault_dir = history_root.join(&vault_id);
        let index = load_vault_index(&vault_dir)?;
        let vault_stream_count = index
            .streams
            .values()
            .filter(|s| !s.snapshots.is_empty())
            .count();
        let vault_snapshot_count: usize = index.streams.values().map(|s| s.snapshots.len()).sum();
        let vault_size_bytes = dir_size_bytes(&vault_dir);

        Ok(HistoryStorageStats {
            vault_snapshot_count,
            vault_stream_count,
            vault_size_bytes,
            total_size_bytes,
        })
    }

    pub fn clear_vault_history(
        &self,
        history_root: &Path,
        vault_path: &str,
    ) -> Result<HistoryStorageStats, String> {
        let _guard = self.lock_guard()?;
        let canonical = canonicalize_clean(Path::new(vault_path))?;
        let vault_id = resolve_or_register_vault_id(history_root, &canonical, false)?;
        let vault_dir = history_root.join(&vault_id);
        if vault_dir.exists() {
            fs::remove_dir_all(&vault_dir)
                .map_err(|err| format!("failed to clear vault history: {err}"))?;
        }
        let total_size_bytes = dir_size_bytes(history_root);
        Ok(HistoryStorageStats {
            vault_snapshot_count: 0,
            vault_stream_count: 0,
            vault_size_bytes: 0,
            total_size_bytes,
        })
    }

    fn lock_guard(&self) -> Result<std::sync::MutexGuard<'_, ()>, String> {
        self.lock
            .lock()
            .map_err(|_| "version history lock poisoned".to_string())
    }
}
