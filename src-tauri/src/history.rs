use crate::paths::{
    atomic_write, canonicalize_clean, display_name_from_rel, is_ignored_name, is_markdown_file,
    normalize_rel_posix, sha256_hex,
};
use file_id::{get_file_id, FileId};
use serde::{Deserialize, Serialize};
use similar::{ChangeTag, InlineChangeOptions, TextDiff};
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

pub const MAX_SNAPSHOTS_PER_DOC: usize = 50;
pub const AUTOSAVE_COALESCE_WINDOW_MS: u64 = 5 * 60 * 1_000;
const MAX_VAULT_FINGERPRINT_HASHES: usize = 32;
const DEFAULT_DIFF_CONTEXT_LINES: usize = 3;

static SNAPSHOT_SEQ: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SnapshotSource {
    Baseline,
    AutoSave,
    Manual,
    BeforeExternal,
    External,
    BeforeRestore,
    Restored,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotEntry {
    pub id: String,
    pub content_hash: String,
    pub created_at_ms: u64,
    pub byte_size: u64,
    pub source: SnapshotSource,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
}

#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocHistoryStream {
    pub snapshots: Vec<SnapshotEntry>,
}

impl DocHistoryStream {
    fn latest_hash(&self) -> Option<&str> {
        self.snapshots.last().map(|s| s.content_hash.as_str())
    }

    fn latest_timestamp(&self) -> u64 {
        self.snapshots.last().map(|s| s.created_at_ms).unwrap_or(0)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct VaultHistoryIndex {
    version: u32,
    streams: BTreeMap<String, DocHistoryStream>,
}

impl Default for VaultHistoryIndex {
    fn default() -> Self {
        Self {
            version: 1,
            streams: BTreeMap::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct VaultIdentityEntry {
    vault_id: String,
    canonical_path: String,
    fs_id: Option<String>,
    fingerprint_hashes: Vec<String>,
    updated_at_ms: u64,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HistoryRegistry {
    entries: Vec<VaultIdentityEntry>,
}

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

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DiffLineKind {
    Context,
    Delete,
    Insert,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffInlineSegment {
    pub text: String,
    pub emphasized: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffLine {
    pub kind: DiffLineKind,
    pub old_line_no: Option<usize>,
    pub new_line_no: Option<usize>,
    pub segments: Vec<DiffInlineSegment>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffHunk {
    pub old_start: usize,
    pub old_lines: usize,
    pub new_start: usize,
    pub new_lines: usize,
    pub lines: Vec<DiffLine>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextDiffResult {
    pub added_lines: usize,
    pub removed_lines: usize,
    pub identical: bool,
    pub line_ending_changed: bool,
    pub hunks: Vec<DiffHunk>,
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
        let mut index = load_vault_index(&vault_dir);
        let now_ms = now_override_ms.unwrap_or_else(unix_ms_now);
        let hash = sha256_hex(raw_bytes);

        let mut index_mutated = false;
        if !index.streams.contains_key(&norm_rel)
            && try_reconcile_external_rename(
                &canonical, &vault_dir, &mut index, &norm_rel, raw_bytes, &hash,
            )
        {
            index_mutated = true;
        }

        let source = match index.streams.get(&norm_rel) {
            None => Some(SnapshotSource::Baseline),
            Some(stream) if stream.snapshots.is_empty() => Some(SnapshotSource::Baseline),
            Some(stream)
                if !stream_tip_matches_bytes_or_bom_stripped(
                    &vault_dir, stream, raw_bytes, &hash,
                ) =>
            {
                Some(SnapshotSource::External)
            }
            _ => None,
        };

        let Some(src) = source else {
            if index_mutated {
                save_vault_index(&vault_dir, &index)?;
            }
            return Ok(None);
        };

        let created = append_snapshot_unlocked(
            &vault_dir, &mut index, &norm_rel, raw_bytes, &hash, src, None, now_ms,
        )?;
        save_vault_index(&vault_dir, &index)?;
        refresh_registry_fingerprints(history_root, &vault_id, &index);
        Ok(created)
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
        let mut index = load_vault_index(&vault_dir);
        let now_ms = now_override_ms.unwrap_or_else(unix_ms_now);
        let new_hash = sha256_hex(new_bytes);

        let mut mutated = false;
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
                    if append_snapshot_unlocked(
                        &vault_dir,
                        &mut index,
                        &norm_rel,
                        prev_bytes,
                        &prev_hash,
                        SnapshotSource::Baseline,
                        None,
                        now_ms.saturating_sub(1),
                    )?
                    .is_some()
                    {
                        mutated = true;
                    }
                } else if !matches_tip
                    && append_snapshot_unlocked(
                        &vault_dir,
                        &mut index,
                        &norm_rel,
                        prev_bytes,
                        &prev_hash,
                        SnapshotSource::External,
                        None,
                        now_ms.saturating_sub(1),
                    )?
                    .is_some()
                {
                    mutated = true;
                }
            }
        }

        let created = append_snapshot_unlocked(
            &vault_dir,
            &mut index,
            &norm_rel,
            new_bytes,
            &new_hash,
            SnapshotSource::AutoSave,
            None,
            now_ms,
        )?;
        if mutated || created.is_some() {
            save_vault_index(&vault_dir, &index)?;
            refresh_registry_fingerprints(history_root, &vault_id, &index);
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
        let mut index = load_vault_index(&vault_dir);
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
        };
        stream.snapshots.push(entry.clone());
        let pruned = trim_stream_snapshots(stream);
        save_vault_index(&vault_dir, &index)?;
        if pruned {
            gc_unreferenced_blobs(&vault_dir, &index);
        }
        refresh_registry_fingerprints(history_root, &vault_id, &index);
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
        let mut index = load_vault_index(&vault_dir);
        let now_ms = now_override_ms.unwrap_or_else(unix_ms_now);
        let new_hash = sha256_hex(new_disk_bytes);

        let mut mutated = false;

        if let Some(prev_bytes) = previous_known_bytes {
            let prev_hash = sha256_hex(prev_bytes);
            if prev_hash != new_hash {
                let already_at_tip = index.streams.get(&norm_rel).is_some_and(|stream| {
                    stream_tip_matches_bytes_or_bom_stripped(
                        &vault_dir, stream, prev_bytes, &prev_hash,
                    )
                });
                if !already_at_tip
                    && append_snapshot_unlocked(
                        &vault_dir,
                        &mut index,
                        &norm_rel,
                        prev_bytes,
                        &prev_hash,
                        SnapshotSource::BeforeExternal,
                        None,
                        now_ms.saturating_sub(1),
                    )?
                    .is_some()
                {
                    mutated = true;
                }
            }
        } else if !index.streams.contains_key(&norm_rel)
            && try_reconcile_external_rename(
                &canonical,
                &vault_dir,
                &mut index,
                &norm_rel,
                new_disk_bytes,
                &new_hash,
            )
        {
            mutated = true;
        }

        if append_snapshot_unlocked(
            &vault_dir,
            &mut index,
            &norm_rel,
            new_disk_bytes,
            &new_hash,
            SnapshotSource::External,
            None,
            now_ms,
        )?
        .is_some()
        {
            mutated = true;
        }

        if mutated {
            save_vault_index(&vault_dir, &index)?;
            refresh_registry_fingerprints(history_root, &vault_id, &index);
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
        let _guard = self.lock_guard()?;
        let canonical = canonicalize_clean(Path::new(vault_path))?;
        let norm_rel = normalize_rel_posix(rel_path)?;
        let vault_id = resolve_or_register_vault_id(history_root, &canonical, false)?;
        let vault_dir = history_root.join(&vault_id);
        let mut index = load_vault_index(&vault_dir);
        let now_ms = now_override_ms.unwrap_or_else(unix_ms_now);
        let hash = sha256_hex(last_known_bytes);
        let already_at_tip = index.streams.get(&norm_rel).is_some_and(|stream| {
            stream_tip_matches_bytes_or_bom_stripped(&vault_dir, stream, last_known_bytes, &hash)
        });

        if !already_at_tip
            && append_snapshot_unlocked(
                &vault_dir,
                &mut index,
                &norm_rel,
                last_known_bytes,
                &hash,
                SnapshotSource::BeforeExternal,
                None,
                now_ms,
            )?
            .is_some()
        {
            save_vault_index(&vault_dir, &index)?;
            refresh_registry_fingerprints(history_root, &vault_id, &index);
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
        let mut index = load_vault_index(&vault_dir);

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

        let mut pruned_any = false;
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
                    pruned_any |= merge_streams(existing_dest, moved_stream);
                }
                None => {
                    index.streams.insert(target_key, moved_stream);
                }
            }
        }

        save_vault_index(&vault_dir, &index)?;
        if pruned_any {
            gc_unreferenced_blobs(&vault_dir, &index);
        }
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
        let index = load_vault_index(&vault_dir);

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
        Ok(raw.strip_prefix('\u{feff}').unwrap_or(&raw).to_string())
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
        let index = load_vault_index(&vault_dir);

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

    pub fn prepare_restore_bytes(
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
        let mut index = load_vault_index(&vault_dir);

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
        let now_ms = now_override_ms.unwrap_or_else(unix_ms_now);

        let mut mutated = false;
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
                        mutated = true;
                    }
                } else if append_snapshot_unlocked(
                    &vault_dir,
                    &mut index,
                    &norm_rel,
                    curr_bytes,
                    &curr_hash,
                    SnapshotSource::BeforeRestore,
                    None,
                    now_ms.saturating_sub(1),
                )?
                .is_some()
                {
                    mutated = true;
                }
            }
        }

        if append_snapshot_unlocked(
            &vault_dir,
            &mut index,
            &norm_rel,
            &target_bytes,
            &target_hash,
            SnapshotSource::Restored,
            None,
            now_ms,
        )?
        .is_some()
        {
            mutated = true;
        }

        if mutated {
            save_vault_index(&vault_dir, &index)?;
            refresh_registry_fingerprints(history_root, &vault_id, &index);
        }

        Ok(target_bytes)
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
        let index = load_vault_index(&vault_dir);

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
        let index = load_vault_index(&vault_dir);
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

pub fn compute_text_diff(old_text: &str, new_text: &str, context_lines: usize) -> TextDiffResult {
    let old_has_crlf = old_text.contains("\r\n");
    let new_has_crlf = new_text.contains("\r\n");
    let line_ending_changed = old_has_crlf != new_has_crlf;

    let norm_old = if old_has_crlf {
        old_text.replace("\r\n", "\n")
    } else {
        old_text.to_string()
    };
    let norm_new = if new_has_crlf {
        new_text.replace("\r\n", "\n")
    } else {
        new_text.to_string()
    };

    if norm_old == norm_new {
        return TextDiffResult {
            added_lines: 0,
            removed_lines: 0,
            identical: !line_ending_changed,
            line_ending_changed,
            hunks: Vec::new(),
        };
    }

    let diff = TextDiff::from_lines(norm_old.as_str(), norm_new.as_str());
    let mut inline_opts = InlineChangeOptions::new();
    inline_opts.semantic_cleanup(true);

    let mut added_lines = 0usize;
    let mut removed_lines = 0usize;
    let mut hunks = Vec::new();

    for group in diff.grouped_ops(context_lines) {
        let Some(first_op) = group.first() else {
            continue;
        };
        let Some(last_op) = group.last() else {
            continue;
        };

        let old_start = first_op.old_range().start + 1;
        let old_end = last_op.old_range().end;
        let new_start = first_op.new_range().start + 1;
        let new_end = last_op.new_range().end;

        let mut lines = Vec::new();
        for op in &group {
            for change in diff.iter_inline_changes_with_options(op, inline_opts) {
                let kind = match change.tag() {
                    ChangeTag::Equal => DiffLineKind::Context,
                    ChangeTag::Delete => {
                        removed_lines += 1;
                        DiffLineKind::Delete
                    }
                    ChangeTag::Insert => {
                        added_lines += 1;
                        DiffLineKind::Insert
                    }
                };

                let mut segments: Vec<DiffInlineSegment> = Vec::new();
                for (emphasized, value) in change.iter_strings_lossy() {
                    let clean = value.strip_suffix('\n').unwrap_or(&value);
                    if clean.is_empty() {
                        continue;
                    }
                    if let Some(prev) = segments.last_mut() {
                        if prev.emphasized == emphasized {
                            prev.text.push_str(clean);
                            continue;
                        }
                    }
                    segments.push(DiffInlineSegment {
                        text: clean.to_string(),
                        emphasized,
                    });
                }

                lines.push(DiffLine {
                    kind,
                    old_line_no: change.old_index().map(|i| i + 1),
                    new_line_no: change.new_index().map(|i| i + 1),
                    segments,
                });
            }
        }

        hunks.push(DiffHunk {
            old_start,
            old_lines: old_end.saturating_sub(first_op.old_range().start),
            new_start,
            new_lines: new_end.saturating_sub(first_op.new_range().start),
            lines,
        });
    }

    TextDiffResult {
        added_lines,
        removed_lines,
        identical: false,
        line_ending_changed,
        hunks,
    }
}

fn format_dir_fs_id(path: &Path) -> Option<String> {
    match get_file_id(path).ok()? {
        FileId::Inode {
            device_id,
            inode_number,
        } => Some(format!("inode:{device_id:x}:{inode_number:x}")),
        FileId::LowRes {
            volume_serial_number,
            file_index,
        } => Some(format!("lowres:{volume_serial_number:x}:{file_index:x}")),
        FileId::HighRes {
            volume_serial_number,
            file_id,
        } => Some(format!("highres:{volume_serial_number:x}:{file_id:x}")),
    }
}

fn sample_vault_markdown_hashes(vault_root: &Path) -> Vec<String> {
    let mut hashes = Vec::new();
    collect_sample_hashes(vault_root, &mut hashes);
    hashes
}

fn collect_sample_hashes(dir: &Path, out: &mut Vec<String>) {
    if out.len() >= MAX_VAULT_FINGERPRINT_HASHES {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut sorted: Vec<_> = entries.flatten().collect();
    sorted.sort_by_key(|e| e.file_name());

    for entry in sorted {
        if out.len() >= MAX_VAULT_FINGERPRINT_HASHES {
            return;
        }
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
        let path = entry.path();
        if ft.is_dir() {
            collect_sample_hashes(&path, out);
        } else if ft.is_file() && is_markdown_file(&path) {
            if let Ok(bytes) = fs::read(&path) {
                let h = sha256_hex(&bytes);
                if !out.contains(&h) {
                    out.push(h);
                }
            }
        }
    }
}

fn registry_path(history_root: &Path) -> PathBuf {
    history_root.join("registry.json")
}

fn load_registry(history_root: &Path) -> HistoryRegistry {
    let path = registry_path(history_root);
    let Ok(bytes) = fs::read(&path) else {
        return HistoryRegistry::default();
    };
    serde_json::from_slice(&bytes).unwrap_or_default()
}

fn save_registry(history_root: &Path, registry: &HistoryRegistry) -> Result<(), String> {
    fs::create_dir_all(history_root)
        .map_err(|err| format!("failed to create history root: {err}"))?;
    let bytes = serde_json::to_vec_pretty(registry).map_err(|err| err.to_string())?;
    atomic_write(&registry_path(history_root), &bytes)
}

fn resolve_or_register_vault_id(
    history_root: &Path,
    canonical_vault: &Path,
    refresh_disk_fingerprints: bool,
) -> Result<String, String> {
    let canonical_str = canonical_vault
        .to_str()
        .ok_or_else(|| "vault path contains invalid UTF-8".to_string())?
        .to_string();
    let current_fs_id = format_dir_fs_id(canonical_vault);
    let now_ms = unix_ms_now();
    let mut registry = load_registry(history_root);

    // 1. Exact canonical path match.
    if let Some(entry) = registry
        .entries
        .iter_mut()
        .find(|e| e.canonical_path == canonical_str)
    {
        let mut changed = false;
        if current_fs_id.is_some() && entry.fs_id != current_fs_id {
            entry.fs_id = current_fs_id;
            changed = true;
        }
        if refresh_disk_fingerprints || entry.fingerprint_hashes.is_empty() {
            let sampled = sample_vault_markdown_hashes(canonical_vault);
            if !sampled.is_empty() && entry.fingerprint_hashes != sampled {
                entry.fingerprint_hashes = sampled;
                changed = true;
            }
        }
        let id = entry.vault_id.clone();
        if changed {
            entry.updated_at_ms = now_ms;
            save_registry(history_root, &registry)?;
        }
        return Ok(id);
    }

    // 2. Filesystem directory unique ID match (`dev + ino` on Unix, `VolumeSerial + FileId` on Windows)
    // when the vault folder was renamed or moved on the same volume.
    if let Some(ref fs_id) = current_fs_id {
        if let Some(entry) = registry.entries.iter_mut().find(|e| {
            if e.fs_id.as_deref() != Some(fs_id.as_str()) {
                return false;
            }
            let old_path = Path::new(&e.canonical_path);
            !old_path.exists() || format_dir_fs_id(old_path).as_deref() == Some(fs_id.as_str())
        }) {
            entry.canonical_path = canonical_str;
            entry.updated_at_ms = now_ms;
            if refresh_disk_fingerprints {
                let sampled = sample_vault_markdown_hashes(canonical_vault);
                if !sampled.is_empty() {
                    entry.fingerprint_hashes = sampled;
                }
            }
            let id = entry.vault_id.clone();
            save_registry(history_root, &registry)?;
            return Ok(id);
        }
    }

    // 3. Cross-volume fallback: match against missing old vault paths by Markdown content-hash overlap.
    let sampled_hashes = sample_vault_markdown_hashes(canonical_vault);
    if !sampled_hashes.is_empty() {
        let sampled_set: HashSet<&str> = sampled_hashes.iter().map(String::as_str).collect();
        let mut best_idx: Option<(usize, usize)> = None;

        for (idx, entry) in registry.entries.iter().enumerate() {
            if entry.fingerprint_hashes.is_empty() || Path::new(&entry.canonical_path).exists() {
                continue;
            }
            let overlap = entry
                .fingerprint_hashes
                .iter()
                .filter(|h| sampled_set.contains(h.as_str()))
                .count();
            let min_denom = sampled_hashes
                .len()
                .min(entry.fingerprint_hashes.len())
                .max(1);
            if overlap >= 1
                && overlap * 2 >= min_denom
                && best_idx.is_none_or(|(_, best_overlap)| overlap > best_overlap)
            {
                best_idx = Some((idx, overlap));
            }
        }

        if let Some((idx, _)) = best_idx {
            let entry = &mut registry.entries[idx];
            entry.canonical_path = canonical_str;
            entry.fs_id = current_fs_id;
            entry.fingerprint_hashes = sampled_hashes;
            entry.updated_at_ms = now_ms;
            let id = entry.vault_id.clone();
            save_registry(history_root, &registry)?;
            return Ok(id);
        }
    }

    // 4. Register new vault identity.
    let seq = SNAPSHOT_SEQ.fetch_add(1, Ordering::Relaxed);
    let path_hash = &sha256_hex(canonical_str.as_bytes())[..12];
    let vault_id = format!("v-{path_hash}-{now_ms:x}-{seq:x}");
    registry.entries.push(VaultIdentityEntry {
        vault_id: vault_id.clone(),
        canonical_path: canonical_str,
        fs_id: current_fs_id,
        fingerprint_hashes: sampled_hashes,
        updated_at_ms: now_ms,
    });
    save_registry(history_root, &registry)?;
    Ok(vault_id)
}

fn refresh_registry_fingerprints(history_root: &Path, vault_id: &str, index: &VaultHistoryIndex) {
    let mut registry = load_registry(history_root);
    let Some(entry) = registry.entries.iter_mut().find(|e| e.vault_id == vault_id) else {
        return;
    };
    let mut hashes = Vec::new();
    for stream in index.streams.values() {
        if let Some(h) = stream.latest_hash() {
            if !hashes.iter().any(|existing: &String| existing == h) {
                hashes.push(h.to_string());
            }
        }
        if hashes.len() >= MAX_VAULT_FINGERPRINT_HASHES {
            break;
        }
    }
    if !hashes.is_empty() && entry.fingerprint_hashes != hashes {
        entry.fingerprint_hashes = hashes;
        entry.updated_at_ms = unix_ms_now();
        let _ = save_registry(history_root, &registry);
    }
}

fn index_file_path(vault_history_dir: &Path) -> PathBuf {
    vault_history_dir.join("index.json")
}

fn blobs_dir_path(vault_history_dir: &Path) -> PathBuf {
    vault_history_dir.join("blobs")
}

fn load_vault_index(vault_history_dir: &Path) -> VaultHistoryIndex {
    let path = index_file_path(vault_history_dir);
    let Ok(bytes) = fs::read(&path) else {
        return VaultHistoryIndex::default();
    };
    serde_json::from_slice(&bytes).unwrap_or_default()
}

fn save_vault_index(vault_history_dir: &Path, index: &VaultHistoryIndex) -> Result<(), String> {
    fs::create_dir_all(vault_history_dir)
        .map_err(|err| format!("failed to create vault history dir: {err}"))?;
    let bytes = serde_json::to_vec_pretty(index).map_err(|err| err.to_string())?;
    atomic_write(&index_file_path(vault_history_dir), &bytes)
}

fn write_blob(vault_history_dir: &Path, hash: &str, bytes: &[u8]) -> Result<(), String> {
    let blobs_dir = blobs_dir_path(vault_history_dir);
    fs::create_dir_all(&blobs_dir)
        .map_err(|err| format!("failed to create history blobs dir: {err}"))?;
    let target = blobs_dir.join(hash);
    if target.is_file() {
        return Ok(());
    }
    atomic_write(&target, bytes)
}

fn read_blob(vault_history_dir: &Path, hash: &str) -> Result<Vec<u8>, String> {
    let target = blobs_dir_path(vault_history_dir).join(hash);
    fs::read(&target).map_err(|err| format!("failed to read snapshot blob '{hash}': {err}"))
}

fn gc_unreferenced_blobs(vault_history_dir: &Path, index: &VaultHistoryIndex) {
    let mut referenced = HashSet::new();
    for stream in index.streams.values() {
        for snap in &stream.snapshots {
            referenced.insert(snap.content_hash.as_str());
        }
    }
    let Ok(entries) = fs::read_dir(blobs_dir_path(vault_history_dir)) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name_str) = name.to_str() else {
            continue;
        };
        if name_str.contains(".inkstone-tmp-") {
            continue;
        }
        if !referenced.contains(name_str) {
            let _ = fs::remove_file(entry.path());
        }
    }
}

fn trim_stream_snapshots(stream: &mut DocHistoryStream) -> bool {
    if stream.snapshots.len() <= MAX_SNAPSHOTS_PER_DOC {
        return false;
    }
    let excess = stream.snapshots.len() - MAX_SNAPSHOTS_PER_DOC;
    stream.snapshots.drain(0..excess);
    true
}

fn merge_streams(dest: &mut DocHistoryStream, incoming: DocHistoryStream) -> bool {
    let mut combined = Vec::with_capacity(dest.snapshots.len() + incoming.snapshots.len());
    combined.append(&mut dest.snapshots);
    combined.extend(incoming.snapshots);
    combined.sort_by_key(|a| a.created_at_ms);

    let mut deduped: Vec<SnapshotEntry> = Vec::with_capacity(combined.len());
    for snap in combined {
        if deduped
            .last()
            .is_some_and(|prev| prev.content_hash == snap.content_hash)
        {
            continue;
        }
        deduped.push(snap);
    }
    dest.snapshots = deduped;
    trim_stream_snapshots(dest)
}

fn rel_exists_in_vault(canonical_vault: &Path, rel_posix: &str) -> bool {
    let mut path = canonical_vault.to_path_buf();
    for seg in rel_posix.split('/') {
        path.push(seg);
    }
    path.exists()
}

fn strip_utf8_bom(bytes: &[u8]) -> &[u8] {
    bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes)
}

// SearchIndex stores UTF-8 BOM-stripped text while disk blobs hash exact raw bytes;
// treat BOM-only differences as matching the current tip so watcher hooks neither
// append spurious BOM-less snapshots nor miss external rename reconciliation.
fn stream_tip_matches_bytes_or_bom_stripped(
    vault_history_dir: &Path,
    stream: &DocHistoryStream,
    candidate_bytes: &[u8],
    candidate_hash: &str,
) -> bool {
    let Some(tip_hash) = stream.latest_hash() else {
        return false;
    };
    if tip_hash == candidate_hash {
        return true;
    }
    read_blob(vault_history_dir, tip_hash)
        .is_ok_and(|tip_bytes| strip_utf8_bom(&tip_bytes) == strip_utf8_bom(candidate_bytes))
}

fn try_reconcile_external_rename(
    canonical_vault: &Path,
    vault_history_dir: &Path,
    index: &mut VaultHistoryIndex,
    new_rel: &str,
    content_bytes: &[u8],
    content_hash: &str,
) -> bool {
    let new_filename = new_rel.rsplit('/').next().unwrap_or(new_rel);
    let mut candidate_key: Option<(String, bool, u64)> = None;

    for (old_rel, stream) in &index.streams {
        if old_rel == new_rel {
            continue;
        }
        if !stream_tip_matches_bytes_or_bom_stripped(
            vault_history_dir,
            stream,
            content_bytes,
            content_hash,
        ) {
            continue;
        }
        if rel_exists_in_vault(canonical_vault, old_rel) {
            continue;
        }
        let old_filename = old_rel.rsplit('/').next().unwrap_or(old_rel);
        let same_name = old_filename.eq_ignore_ascii_case(new_filename);
        let ts = stream.latest_timestamp();

        let better = match &candidate_key {
            None => true,
            Some((_, best_same_name, best_ts)) => {
                (same_name && !*best_same_name) || (same_name == *best_same_name && ts > *best_ts)
            }
        };
        if better {
            candidate_key = Some((old_rel.clone(), same_name, ts));
        }
    }

    if let Some((old_key, _, _)) = candidate_key {
        if let Some(moved_stream) = index.streams.remove(&old_key) {
            index.streams.insert(new_rel.to_string(), moved_stream);
            return true;
        }
    }
    false
}

#[allow(clippy::too_many_arguments)]
fn append_snapshot_unlocked(
    vault_history_dir: &Path,
    index: &mut VaultHistoryIndex,
    norm_rel: &str,
    raw_bytes: &[u8],
    hash: &str,
    source: SnapshotSource,
    label: Option<String>,
    now_ms: u64,
) -> Result<Option<SnapshotEntry>, String> {
    let stream = index.streams.entry(norm_rel.to_string()).or_default();
    if stream.latest_hash() == Some(hash) {
        return Ok(None);
    }

    write_blob(vault_history_dir, hash, raw_bytes)?;

    // Coalesce rapid debounced AutoSave edits within the same window, while always keeping snapshot[0] intact.
    if source == SnapshotSource::AutoSave && stream.snapshots.len() >= 2 {
        if let Some(tip) = stream.snapshots.last_mut() {
            if tip.source == SnapshotSource::AutoSave
                && now_ms.saturating_sub(tip.created_at_ms) < AUTOSAVE_COALESCE_WINDOW_MS
            {
                tip.id = next_snapshot_id(now_ms);
                tip.content_hash = hash.to_string();
                tip.created_at_ms = now_ms;
                tip.byte_size = raw_bytes.len() as u64;
                let updated = tip.clone();
                gc_unreferenced_blobs(vault_history_dir, index);
                return Ok(Some(updated));
            }
        }
    }

    let entry = SnapshotEntry {
        id: next_snapshot_id(now_ms),
        content_hash: hash.to_string(),
        created_at_ms: now_ms,
        byte_size: raw_bytes.len() as u64,
        source,
        label,
    };
    stream.snapshots.push(entry.clone());
    let pruned = trim_stream_snapshots(stream);
    if pruned {
        gc_unreferenced_blobs(vault_history_dir, index);
    }
    Ok(Some(entry))
}

fn next_snapshot_id(now_ms: u64) -> String {
    let seq = SNAPSHOT_SEQ.fetch_add(1, Ordering::Relaxed);
    format!("s-{now_ms:x}-{seq:x}")
}

fn summarize_preview(content: &str) -> String {
    let joined: String = content
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && *line != "---")
        .take(2)
        .collect::<Vec<_>>()
        .join(" ");
    let mut out = String::new();
    for (idx, ch) in joined.chars().enumerate() {
        if idx >= 110 {
            out.push('…');
            break;
        }
        out.push(ch);
    }
    out
}

fn dir_size_bytes(dir: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };
    let mut total = 0u64;
    for entry in entries.flatten() {
        let Ok(meta) = fs::symlink_metadata(entry.path()) else {
            continue;
        };
        if meta.file_type().is_symlink() {
            continue;
        }
        if meta.is_dir() {
            total = total.saturating_add(dir_size_bytes(&entry.path()));
        } else if meta.is_file() {
            total = total.saturating_add(meta.len());
        }
    }
    total
}

fn unix_ms_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}
