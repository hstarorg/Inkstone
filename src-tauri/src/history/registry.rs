use super::storage::{next_seq, VaultHistoryIndex};
use crate::paths::{
    exact_rel_exists, is_ignored_name, is_markdown_file, read_json_or_default, sha256_hex,
    strip_utf8_bom_bytes, unix_ms_now, write_json_atomic,
};
use file_id::{get_file_id, FileId};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

const MAX_VAULT_FINGERPRINT_HASHES: usize = 32;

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

fn format_dir_fs_id(path: &Path) -> Option<String> {
    let base = match get_file_id(path).ok()? {
        FileId::Inode {
            device_id,
            inode_number,
        } => format!("inode:{device_id:x}:{inode_number:x}"),
        FileId::LowRes {
            volume_serial_number,
            file_index,
        } => format!("lowres:{volume_serial_number:x}:{file_index:x}"),
        FileId::HighRes {
            volume_serial_number,
            file_id,
        } => format!("highres:{volume_serial_number:x}:{file_id:x}"),
    };
    let btime_ns = fs::metadata(path)
        .ok()
        .and_then(|m| m.created().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_nanos());
    match btime_ns {
        Some(ns) => Some(format!("{base}:{ns:x}")),
        None => Some(base),
    }
}

fn fs_id_matches(stored: Option<&str>, current: &str) -> bool {
    let Some(stored) = stored else {
        return false;
    };
    if stored == current {
        return true;
    }
    stored.split(':').count() == 3
        && current
            .strip_prefix(stored)
            .is_some_and(|rest| rest.starts_with(':'))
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
                if strip_utf8_bom_bytes(&bytes).is_empty() {
                    continue;
                }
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

fn load_registry(history_root: &Path) -> Result<HistoryRegistry, String> {
    read_json_or_default(&registry_path(history_root), "history registry")
}

fn save_registry(history_root: &Path, registry: &HistoryRegistry) -> Result<(), String> {
    write_json_atomic(&registry_path(history_root), registry, "history root")
}

pub(crate) fn resolve_or_register_vault_id(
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
    let mut registry = load_registry(history_root)?;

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
            if !fs_id_matches(e.fs_id.as_deref(), fs_id) {
                return false;
            }
            let old_path = Path::new(&e.canonical_path);
            !old_path.exists()
                || format_dir_fs_id(old_path)
                    .as_deref()
                    .is_some_and(|old_id| fs_id_matches(Some(old_id), fs_id))
        }) {
            entry.canonical_path = canonical_str;
            entry.fs_id = Some(fs_id.clone());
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
            let max_denom = sampled_hashes
                .len()
                .max(entry.fingerprint_hashes.len())
                .max(1);
            let min_overlap = if max_denom == 1 { 1 } else { 2 };
            if overlap >= min_overlap
                && overlap * 2 >= max_denom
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
    let seq = next_seq();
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

pub(crate) fn refresh_registry_fingerprints(
    history_root: &Path,
    canonical_vault: &Path,
    vault_id: &str,
    index: &VaultHistoryIndex,
) {
    let Ok(mut registry) = load_registry(history_root) else {
        return;
    };
    let Some(entry) = registry.entries.iter_mut().find(|e| e.vault_id == vault_id) else {
        return;
    };

    let empty_hash = sha256_hex(b"");
    let bom_empty_hash = sha256_hex(b"\xEF\xBB\xBF");
    let mut stale_hashes: HashSet<&str> = HashSet::new();
    let mut hashes = Vec::new();

    for (rel, stream) in &index.streams {
        let is_live = exact_rel_exists(canonical_vault, rel);
        let len = stream.snapshots.len();
        for (idx, snap) in stream.snapshots.iter().enumerate() {
            let h = snap.content_hash.as_str();
            if !is_live || idx + 1 < len {
                stale_hashes.insert(h);
            } else if snap.byte_size > 0
                && h != empty_hash
                && h != bom_empty_hash
                && hashes.len() < MAX_VAULT_FINGERPRINT_HASHES
                && !hashes.iter().any(|existing: &String| existing == h)
            {
                hashes.push(h.to_string());
            }
        }
    }

    for existing in &entry.fingerprint_hashes {
        if hashes.len() >= MAX_VAULT_FINGERPRINT_HASHES {
            break;
        }
        if existing != &empty_hash
            && existing != &bom_empty_hash
            && !stale_hashes.contains(existing.as_str())
            && !hashes.contains(existing)
        {
            hashes.push(existing.clone());
        }
    }

    if !hashes.is_empty() && entry.fingerprint_hashes != hashes {
        entry.fingerprint_hashes = hashes;
        entry.updated_at_ms = unix_ms_now();
        let _ = save_registry(history_root, &registry);
    }
}
