use super::storage::{next_seq, unix_ms_now, VaultHistoryIndex};
use crate::paths::{atomic_write, is_ignored_name, is_markdown_file, sha256_hex};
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

fn load_registry(history_root: &Path) -> Result<HistoryRegistry, String> {
    let path = registry_path(history_root);
    let bytes = match fs::read(&path) {
        Ok(b) => b,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            return Ok(HistoryRegistry::default());
        }
        Err(err) => return Err(format!("failed to read history registry: {err}")),
    };
    if bytes.iter().all(u8::is_ascii_whitespace) {
        return Ok(HistoryRegistry::default());
    }
    serde_json::from_slice(&bytes).map_err(|err| format!("failed to parse history registry: {err}"))
}

fn save_registry(history_root: &Path, registry: &HistoryRegistry) -> Result<(), String> {
    fs::create_dir_all(history_root)
        .map_err(|err| format!("failed to create history root: {err}"))?;
    let bytes = serde_json::to_vec_pretty(registry).map_err(|err| err.to_string())?;
    atomic_write(&registry_path(history_root), &bytes)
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
    vault_id: &str,
    index: &VaultHistoryIndex,
) {
    let Ok(mut registry) = load_registry(history_root) else {
        return;
    };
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
