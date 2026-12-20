use crate::paths::atomic_write;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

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

pub(crate) fn unix_ms_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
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

pub(crate) fn gc_unreferenced_blobs(vault_history_dir: &Path, index: &VaultHistoryIndex) {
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

pub(crate) fn trim_stream_snapshots(stream: &mut DocHistoryStream) -> bool {
    if stream.snapshots.len() <= MAX_SNAPSHOTS_PER_DOC {
        return false;
    }
    let excess = stream.snapshots.len() - MAX_SNAPSHOTS_PER_DOC;
    stream.snapshots.drain(0..excess);
    true
}

pub(crate) fn merge_streams(dest: &mut DocHistoryStream, incoming: DocHistoryStream) -> bool {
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

pub(crate) fn rel_exists_in_vault(canonical_vault: &Path, rel_posix: &str) -> bool {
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
pub(crate) fn append_snapshot_unlocked(
    vault_history_dir: &Path,
    index: &mut VaultHistoryIndex,
    norm_rel: &str,
    raw_bytes: &[u8],
    hash: &str,
    source: SnapshotSource,
    label: Option<String>,
    now_ms: u64,
) -> Result<(Option<SnapshotEntry>, bool), String> {
    let stream = index.streams.entry(norm_rel.to_string()).or_default();
    if stream.latest_hash() == Some(hash) {
        return Ok((None, false));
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
                return Ok((Some(tip.clone()), true));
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
    Ok((Some(entry), pruned))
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
