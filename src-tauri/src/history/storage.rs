use crate::paths::atomic_write;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

pub const MAX_SNAPSHOTS_PER_DOC: usize = 50;
pub const AUTOSAVE_COALESCE_WINDOW_MS: u64 = 5 * 60 * 1_000;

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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) window_started_at_ms: Option<u64>,
}

#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocHistoryStream {
    pub snapshots: Vec<SnapshotEntry>,
}

impl DocHistoryStream {
    pub(crate) fn latest_hash(&self) -> Option<&str> {
        self.snapshots.last().map(|s| s.content_hash.as_str())
    }

    pub(crate) fn latest_timestamp(&self) -> u64 {
        self.snapshots.last().map(|s| s.created_at_ms).unwrap_or(0)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct VaultHistoryIndex {
    pub(crate) version: u32,
    pub(crate) streams: BTreeMap<String, DocHistoryStream>,
}

impl Default for VaultHistoryIndex {
    fn default() -> Self {
        Self {
            version: 1,
            streams: BTreeMap::new(),
        }
    }
}

pub(crate) fn next_seq() -> u64 {
    SNAPSHOT_SEQ.fetch_add(1, Ordering::Relaxed)
}

pub(crate) fn next_snapshot_id(now_ms: u64) -> String {
    let seq = next_seq();
    format!("s-{now_ms:x}-{seq:x}")
}

fn index_file_path(vault_history_dir: &Path) -> PathBuf {
    vault_history_dir.join("index.json")
}

fn blobs_dir_path(vault_history_dir: &Path) -> PathBuf {
    vault_history_dir.join("blobs")
}

pub(crate) fn load_vault_index(vault_history_dir: &Path) -> Result<VaultHistoryIndex, String> {
    let path = index_file_path(vault_history_dir);
    let bytes = match fs::read(&path) {
        Ok(b) => b,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            return Ok(VaultHistoryIndex::default());
        }
        Err(err) => return Err(format!("failed to read history index: {err}")),
    };
    if bytes.iter().all(u8::is_ascii_whitespace) {
        return Ok(VaultHistoryIndex::default());
    }
    serde_json::from_slice(&bytes).map_err(|err| format!("failed to parse history index: {err}"))
}

pub(crate) fn save_vault_index(
    vault_history_dir: &Path,
    index: &VaultHistoryIndex,
) -> Result<(), String> {
    fs::create_dir_all(vault_history_dir)
        .map_err(|err| format!("failed to create vault history dir: {err}"))?;
    let bytes = serde_json::to_vec_pretty(index).map_err(|err| err.to_string())?;
    atomic_write(&index_file_path(vault_history_dir), &bytes)
}

pub(crate) fn write_blob(vault_history_dir: &Path, hash: &str, bytes: &[u8]) -> Result<(), String> {
    let blobs_dir = blobs_dir_path(vault_history_dir);
    fs::create_dir_all(&blobs_dir)
        .map_err(|err| format!("failed to create history blobs dir: {err}"))?;
    let target = blobs_dir.join(hash);
    if target.is_file() {
        return Ok(());
    }
    atomic_write(&target, bytes)
}

pub(crate) fn read_blob(vault_history_dir: &Path, hash: &str) -> Result<Vec<u8>, String> {
    let target = blobs_dir_path(vault_history_dir).join(hash);
    fs::read(&target).map_err(|err| format!("failed to read snapshot blob '{hash}': {err}"))
}

pub(crate) fn gc_evicted_blobs(
    vault_history_dir: &Path,
    index: &VaultHistoryIndex,
    candidates: &[String],
) {
    if candidates.is_empty() {
        return;
    }
    let blobs_dir = blobs_dir_path(vault_history_dir);
    for hash in candidates {
        let still_referenced = index.streams.values().any(|stream| {
            stream
                .snapshots
                .iter()
                .any(|snap| snap.content_hash == *hash)
        });
        if !still_referenced {
            let _ = fs::remove_file(blobs_dir.join(hash));
        }
    }
}

pub(crate) fn trim_stream_snapshots(stream: &mut DocHistoryStream) -> Vec<String> {
    if stream.snapshots.len() <= MAX_SNAPSHOTS_PER_DOC {
        return Vec::new();
    }
    let excess = stream.snapshots.len() - MAX_SNAPSHOTS_PER_DOC;
    stream
        .snapshots
        .drain(0..excess)
        .map(|snap| snap.content_hash)
        .collect()
}

pub(crate) fn merge_streams(
    dest: &mut DocHistoryStream,
    incoming: DocHistoryStream,
) -> Vec<String> {
    let incoming_tip = incoming.snapshots.last().cloned();
    let mut combined = Vec::with_capacity(dest.snapshots.len() + incoming.snapshots.len());
    combined.append(&mut dest.snapshots);
    combined.extend(incoming.snapshots);
    combined.sort_by_key(|a| a.created_at_ms);
    if let Some(tip) = incoming_tip {
        if let Some(pos) = combined.iter().rposition(|s| s.id == tip.id) {
            if pos + 1 < combined.len() {
                let live_tip = combined.remove(pos);
                combined.push(live_tip);
            }
        }
    }

    let mut deduped: Vec<SnapshotEntry> = Vec::with_capacity(combined.len());
    for snap in combined {
        if let Some(prev) = deduped.last_mut() {
            if prev.content_hash == snap.content_hash {
                if snap.source == SnapshotSource::Manual {
                    prev.source = SnapshotSource::Manual;
                    prev.window_started_at_ms = None;
                }
                if snap.label.is_some() {
                    prev.label = snap.label;
                }
                continue;
            }
        }
        deduped.push(snap);
    }
    dest.snapshots = deduped;
    trim_stream_snapshots(dest)
}

pub(crate) fn rel_exists_in_vault(canonical_vault: &Path, rel_posix: &str) -> bool {
    crate::paths::exact_rel_exists(canonical_vault, rel_posix)
}

fn strip_utf8_bom(bytes: &[u8]) -> &[u8] {
    bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes)
}

// SearchIndex stores UTF-8 BOM-stripped text while disk blobs hash exact raw bytes;
// treat BOM-only differences as matching the current tip so watcher hooks neither
// append spurious BOM-less snapshots nor miss external rename reconciliation.
pub(crate) fn stream_tip_matches_bytes_or_bom_stripped(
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

pub(crate) fn try_reconcile_external_rename(
    canonical_vault: &Path,
    vault_history_dir: &Path,
    index: &mut VaultHistoryIndex,
    new_rel: &str,
    content_bytes: &[u8],
    content_hash: &str,
) -> bool {
    if strip_utf8_bom(content_bytes).is_empty() {
        return false;
    }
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
            match index.streams.get_mut(new_rel) {
                Some(existing_dest) => {
                    let evicted = merge_streams(existing_dest, moved_stream);
                    gc_evicted_blobs(vault_history_dir, index, &evicted);
                }
                None => {
                    index.streams.insert(new_rel.to_string(), moved_stream);
                }
            }
            return true;
        }
    }
    false
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn append_snapshot_unlocked(
    vault_history_dir: &Path,
    index: &mut VaultHistoryIndex,
    norm_rel: &str,
    raw_bytes: &[u8],
    hash: &str,
    source: SnapshotSource,
    label: Option<String>,
    now_ms: u64,
) -> Result<(Option<SnapshotEntry>, Vec<String>), String> {
    let stream = index.streams.entry(norm_rel.to_string()).or_default();
    if stream.latest_hash() == Some(hash) {
        return Ok((None, Vec::new()));
    }

    write_blob(vault_history_dir, hash, raw_bytes)?;

    // Coalesce rapid debounced AutoSave edits within the same fixed 5-minute window, while always keeping snapshot[0] intact.
    if source == SnapshotSource::AutoSave && stream.snapshots.len() >= 2 {
        if let Some(tip) = stream.snapshots.last_mut() {
            let window_anchor = tip.window_started_at_ms.unwrap_or(tip.created_at_ms);
            if tip.source == SnapshotSource::AutoSave
                && now_ms.saturating_sub(window_anchor) < AUTOSAVE_COALESCE_WINDOW_MS
            {
                let evicted_hash = std::mem::replace(&mut tip.content_hash, hash.to_string());
                tip.id = next_snapshot_id(now_ms);
                tip.created_at_ms = now_ms;
                tip.window_started_at_ms = Some(window_anchor);
                tip.byte_size = raw_bytes.len() as u64;
                let evicted = if evicted_hash != hash {
                    vec![evicted_hash]
                } else {
                    Vec::new()
                };
                return Ok((Some(tip.clone()), evicted));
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
        window_started_at_ms: (source == SnapshotSource::AutoSave).then_some(now_ms),
    };
    stream.snapshots.push(entry.clone());
    let evicted = trim_stream_snapshots(stream);
    Ok((Some(entry), evicted))
}

pub(crate) fn summarize_preview(content: &str) -> String {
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

pub(crate) fn dir_size_bytes(dir: &Path) -> u64 {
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
