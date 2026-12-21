use crate::paths::{
    atomic_write, canonicalize_clean, display_name_from_rel, ensure_not_reserved_dir_name,
    is_ignored_name, is_image_file, is_markdown_file, mtime_ms, normalize_rel_posix,
    resolve_vault_path, sha256_hex, sweep_temp_files, to_rel_posix, validate_segment,
};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultInfo {
    pub path: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum TreeNode {
    Folder {
        name: String,
        path: String,
        children: Vec<TreeNode>,
    },
    File {
        name: String,
        #[serde(rename = "displayName")]
        display_name: String,
        path: String,
        #[serde(rename = "mtimeMs")]
        mtime_ms: u64,
    },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocPayload {
    pub path: String,
    pub content: String,
    pub mtime_ms: u64,
    pub content_hash: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteResult {
    pub path: String,
    pub mtime_ms: u64,
    pub content_hash: String,
}

pub fn validate_vault_root(path: &str) -> Result<(VaultInfo, PathBuf), String> {
    let root = Path::new(path);
    if !root.exists() {
        return Err(format!("folder does not exist: {path}"));
    }
    if !root.is_dir() {
        return Err(format!("path is not a directory: {path}"));
    }
    let canonical = canonicalize_clean(root)?;
    let name = canonical
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("Vault")
        .to_string();
    let canonical_str = canonical
        .to_str()
        .ok_or_else(|| "vault path contains invalid UTF-8".to_string())?
        .to_string();
    Ok((
        VaultInfo {
            path: canonical_str,
            name,
        },
        canonical,
    ))
}

pub fn open_vault(path: &str) -> Result<VaultInfo, String> {
    let (info, canonical) = validate_vault_root(path)?;
    sweep_temp_files(&canonical);
    Ok(info)
}

pub fn create_vault_dir(parent_dir: &str, name: &str) -> Result<(VaultInfo, PathBuf), String> {
    let trimmed = name.trim();
    validate_segment(trimmed)?;

    let parent = Path::new(parent_dir);
    if !parent.exists() {
        return Err(format!("parent folder does not exist: {parent_dir}"));
    }
    if !parent.is_dir() {
        return Err(format!("parent path is not a directory: {parent_dir}"));
    }
    let canonical_parent = canonicalize_clean(parent)?;
    let target = canonical_parent.join(trimmed);

    if fs::symlink_metadata(&target).is_ok() || target.exists() {
        return Err(format!("folder already exists: {trimmed}"));
    }
    if sibling_exists_case_insensitive(&canonical_parent, trimmed) {
        return Err(format!(
            "a file or folder with a conflicting name already exists: {trimmed}"
        ));
    }

    fs::create_dir(&target).map_err(|err| err.to_string())?;
    let target_str = target
        .to_str()
        .ok_or_else(|| "vault path contains invalid UTF-8".to_string())?;
    validate_vault_root(target_str)
}

pub fn tree_contains_file(nodes: &[TreeNode], target: &str) -> bool {
    if !is_markdown_file(Path::new(target)) {
        return false;
    }
    for node in nodes {
        match node {
            TreeNode::File { path, .. } if path == target => return true,
            TreeNode::Folder { children, .. } if tree_contains_file(children, target) => {
                return true
            }
            _ => {}
        }
    }
    false
}

pub fn find_first_file(nodes: &[TreeNode]) -> Option<String> {
    for node in nodes {
        match node {
            TreeNode::File { path, .. } if is_markdown_file(Path::new(path)) => {
                return Some(path.clone())
            }
            TreeNode::File { .. } => {}
            TreeNode::Folder { children, .. } => {
                if let Some(found) = find_first_file(children) {
                    return Some(found);
                }
            }
        }
    }
    None
}

pub fn list_tree(vault: &str) -> Result<Vec<TreeNode>, String> {
    let root = canonicalize_clean(Path::new(vault))?;
    scan_dir(&root, "")
}

fn scan_dir(dir: &Path, prefix: &str) -> Result<Vec<TreeNode>, String> {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        // Skip unreadable nested folders instead of aborting the whole vault tree scan.
        Err(_) if !prefix.is_empty() => return Ok(Vec::new()),
        Err(err) => return Err(err.to_string()),
    };
    let mut folders = Vec::new();
    let mut files = Vec::new();

    for entry in entries.flatten() {
        let os_name = entry.file_name();
        let Some(name) = os_name.to_str() else {
            continue;
        };
        if is_ignored_name(name) {
            continue;
        }
        let abs = entry.path();
        let rel = if prefix.is_empty() {
            name.to_string()
        } else {
            format!("{prefix}/{name}")
        };
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_symlink() {
            continue;
        }
        if file_type.is_dir() {
            let children = scan_dir(&abs, &rel)?;
            folders.push(TreeNode::Folder {
                name: name.to_string(),
                path: rel,
                children,
            });
        } else if file_type.is_file() && (is_markdown_file(&abs) || is_image_file(&abs)) {
            files.push(TreeNode::File {
                name: name.to_string(),
                display_name: display_name_from_rel(&rel),
                path: rel,
                mtime_ms: mtime_ms(&abs),
            });
        }
    }

    folders.sort_by(|a, b| match (a, b) {
        (TreeNode::Folder { name: na, .. }, TreeNode::Folder { name: nb, .. }) => {
            na.to_lowercase().cmp(&nb.to_lowercase())
        }
        _ => std::cmp::Ordering::Equal,
    });
    files.sort_by(|a, b| match (a, b) {
        (TreeNode::File { name: na, .. }, TreeNode::File { name: nb, .. }) => {
            na.to_lowercase().cmp(&nb.to_lowercase())
        }
        _ => std::cmp::Ordering::Equal,
    });

    folders.extend(files);
    Ok(folders)
}

pub fn read_doc_with_bytes(vault: &str, rel_path: &str) -> Result<(DocPayload, Vec<u8>), String> {
    let normalized = normalize_rel_posix(rel_path)?;
    let abs = resolve_vault_path(Path::new(vault), &normalized)?;
    if !is_markdown_file(&abs) {
        return Err(format!("not a Markdown file: {normalized}"));
    }
    let bytes = fs::read(&abs).map_err(|err| format!("failed to read '{normalized}': {err}"))?;
    let content_hash = sha256_hex(&bytes);
    let raw_str = std::str::from_utf8(&bytes)
        .map_err(|_| format!("file '{normalized}' is not valid UTF-8"))?;
    let content = raw_str
        .strip_prefix('\u{feff}')
        .unwrap_or(raw_str)
        .to_string();
    let actual_rel = to_rel_posix(Path::new(vault), &abs).unwrap_or(normalized);
    Ok((
        DocPayload {
            path: actual_rel,
            content,
            mtime_ms: mtime_ms(&abs),
            content_hash,
        },
        bytes,
    ))
}

pub(crate) fn detect_crlf(existing_bytes: &[u8]) -> bool {
    let mut crlf = 0usize;
    let mut lf = 0usize;
    for (idx, &byte) in existing_bytes.iter().enumerate() {
        if byte == b'\n' {
            if idx > 0 && existing_bytes[idx - 1] == b'\r' {
                crlf += 1;
            } else {
                lf += 1;
            }
        }
    }
    crlf > lf
}

fn apply_line_ending(content: &str, use_crlf: bool) -> String {
    let clean = content.strip_prefix('\u{feff}').unwrap_or(content);
    let normalized = clean.replace("\r\n", "\n");
    if use_crlf {
        normalized.replace('\n', "\r\n")
    } else {
        normalized
    }
}

pub struct WriteDocOutcome {
    pub result: WriteResult,
    pub abs_path: PathBuf,
    pub previous_bytes: Option<Vec<u8>>,
    pub outgoing_bytes: Vec<u8>,
}

pub fn write_doc_with_bytes(
    vault: &str,
    rel_path: &str,
    content: &str,
    expected_hash: Option<&str>,
) -> Result<WriteDocOutcome, String> {
    let normalized = normalize_rel_posix(rel_path)?;
    let abs = resolve_vault_path(Path::new(vault), &normalized)?;
    if !is_markdown_file(&abs) {
        return Err(format!("not a Markdown file: {normalized}"));
    }

    let (use_crlf, previous_bytes) = if abs.exists() {
        let existing_bytes =
            fs::read(&abs).map_err(|err| format!("failed to check existing file: {err}"))?;
        if let Some(expected) = expected_hash {
            let current_hash = sha256_hex(&existing_bytes);
            if current_hash != expected {
                return Err("CONFLICT: file was modified externally on disk".to_string());
            }
        }
        let crlf = detect_crlf(&existing_bytes);
        (crlf, Some(existing_bytes))
    } else if expected_hash.is_some() {
        return Err("CONFLICT: file was deleted or moved externally on disk".to_string());
    } else {
        if let (Some(parent), Some(name)) = (abs.parent(), abs.file_name().and_then(|s| s.to_str()))
        {
            if sibling_exists_case_insensitive(parent, name) {
                return Err(format!(
                    "a file or folder with a conflicting name already exists: {normalized}"
                ));
            }
        }
        (false, None)
    };

    if let Some(parent) = abs.parent() {
        fs::create_dir_all(parent).map_err(|err| err.to_string())?;
    }

    let outgoing = apply_line_ending(content, use_crlf);
    let outgoing_bytes = outgoing.into_bytes();
    atomic_write(&abs, &outgoing_bytes)?;

    let actual_rel = to_rel_posix(Path::new(vault), &abs).unwrap_or(normalized);
    let result = WriteResult {
        path: actual_rel,
        mtime_ms: mtime_ms(&abs),
        content_hash: sha256_hex(&outgoing_bytes),
    };
    Ok(WriteDocOutcome {
        result,
        abs_path: abs,
        previous_bytes,
        outgoing_bytes,
    })
}

pub(crate) fn sibling_exists_case_insensitive(parent: &Path, target_name: &str) -> bool {
    let Ok(entries) = fs::read_dir(parent) else {
        return false;
    };
    let target_lower = target_name.to_lowercase();
    entries.flatten().any(|entry| {
        entry
            .file_name()
            .to_str()
            .map(|name| name.to_lowercase() == target_lower)
            .unwrap_or(false)
    })
}

pub fn create_file(
    vault: &str,
    rel_path: &str,
    initial_content: &str,
) -> Result<(DocPayload, PathBuf), String> {
    let normalized = normalize_rel_posix(rel_path)?;
    let normalized = if is_markdown_file(Path::new(&normalized)) {
        normalized
    } else {
        format!("{normalized}.md")
    };
    let abs = resolve_vault_path(Path::new(vault), &normalized)?;
    if abs.exists() {
        return Err(format!("file already exists: {normalized}"));
    }
    if let Some(parent) = abs.parent() {
        fs::create_dir_all(parent).map_err(|err| err.to_string())?;
        if let Some(name) = abs.file_name().and_then(|s| s.to_str()) {
            if sibling_exists_case_insensitive(parent, name) {
                return Err(format!(
                    "a file or folder with a conflicting name already exists: {normalized}"
                ));
            }
        }
    }

    let outgoing = apply_line_ending(initial_content, false);
    atomic_write(&abs, outgoing.as_bytes())?;
    let actual_rel = to_rel_posix(Path::new(vault), &abs).unwrap_or(normalized);
    let payload = DocPayload {
        path: actual_rel,
        content_hash: sha256_hex(outgoing.as_bytes()),
        content: outgoing,
        mtime_ms: mtime_ms(&abs),
    };
    Ok((payload, abs))
}

pub fn create_folder(vault: &str, rel_path: &str) -> Result<(String, PathBuf), String> {
    let normalized = normalize_rel_posix(rel_path)?;
    ensure_not_reserved_dir_name(&normalized)?;
    let abs = resolve_vault_path(Path::new(vault), &normalized)?;
    if abs.exists() {
        return Err(format!("folder already exists: {normalized}"));
    }
    if let Some(parent) = abs.parent() {
        fs::create_dir_all(parent).map_err(|err| err.to_string())?;
        if let Some(name) = abs.file_name().and_then(|s| s.to_str()) {
            if sibling_exists_case_insensitive(parent, name) {
                return Err(format!(
                    "a file or folder with a conflicting name already exists: {normalized}"
                ));
            }
        }
    }
    fs::create_dir(&abs).map_err(|err| err.to_string())?;
    let actual_rel = to_rel_posix(Path::new(vault), &abs).unwrap_or(normalized);
    Ok((actual_rel, abs))
}

fn is_same_entry(a: &Path, b: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if let (Ok(ma), Ok(mb)) = (fs::metadata(a), fs::metadata(b)) {
            return ma.dev() == mb.dev() && ma.ino() == mb.ino();
        }
        false
    }
    #[cfg(not(unix))]
    {
        if let (Ok(ca), Ok(cb)) = (fs::canonicalize(a), fs::canonicalize(b)) {
            return ca == cb;
        }
        false
    }
}

pub fn rename_entry(
    vault: &str,
    old_rel: &str,
    new_rel: &str,
) -> Result<(String, PathBuf, PathBuf), String> {
    let old_norm = normalize_rel_posix(old_rel)?;
    let new_norm = normalize_rel_posix(new_rel)?;
    let old_abs = resolve_vault_path(Path::new(vault), &old_norm)?;
    if !old_abs.exists() {
        return Err(format!("source path does not exist: {old_norm}"));
    }
    if old_abs.is_dir() {
        ensure_not_reserved_dir_name(&old_norm)?;
        ensure_not_reserved_dir_name(&new_norm)?;
    } else {
        let new_check = Path::new(&new_norm);
        let valid_same_kind = (is_markdown_file(&old_abs) && is_markdown_file(new_check))
            || (is_image_file(&old_abs) && is_image_file(new_check));
        if !valid_same_kind {
            return Err(format!(
                "unsupported file type rename: '{old_norm}' -> '{new_norm}'"
            ));
        }
    }

    let old_actual = to_rel_posix(Path::new(vault), &old_abs).unwrap_or_else(|_| old_norm.clone());
    if old_actual == new_norm {
        return Ok((old_actual, old_abs.clone(), old_abs));
    }

    let new_abs = resolve_vault_path(Path::new(vault), &new_norm)?;
    let old_lower = old_norm.to_lowercase();
    let new_lower = new_norm.to_lowercase();
    let nested_prefix = format!("{old_lower}/");
    if old_abs.is_dir() && new_lower.starts_with(&nested_prefix) {
        return Err("cannot move a folder inside itself".to_string());
    }

    let is_case_only_rename = old_lower == new_lower;
    if is_case_only_rename {
        // On case-sensitive filesystems, a differently-cased sibling is a distinct file.
        if new_abs.exists() && !is_same_entry(&old_abs, &new_abs) {
            return Err(format!("destination already exists: {new_norm}"));
        }
    } else {
        if new_abs.exists() {
            return Err(format!("destination already exists: {new_norm}"));
        }
        if let (Some(parent), Some(name)) = (
            new_abs.parent(),
            new_abs.file_name().and_then(|s| s.to_str()),
        ) {
            if sibling_exists_case_insensitive(parent, name) {
                return Err(format!("destination name conflict: {new_norm}"));
            }
        }
    }

    if let Some(parent) = new_abs.parent() {
        fs::create_dir_all(parent).map_err(|err| err.to_string())?;
    }

    if is_case_only_rename {
        // Case-insensitive filesystems (macOS/Windows) require a two-step rename
        // so changing only letter casing reliably updates the directory entry.
        let intermediate = old_abs.with_file_name(crate::paths::next_case_swap_name());
        fs::rename(&old_abs, &intermediate).map_err(|err| err.to_string())?;
        if let Err(err) = fs::rename(&intermediate, &new_abs) {
            let _ = fs::rename(&intermediate, &old_abs);
            return Err(err.to_string());
        }
    } else {
        fs::rename(&old_abs, &new_abs).map_err(|err| err.to_string())?;
    }

    let actual_rel = to_rel_posix(Path::new(vault), &new_abs).unwrap_or(new_norm);
    Ok((actual_rel, old_abs, new_abs))
}

pub fn move_to_os_trash(path: &Path) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        use trash::macos::{DeleteMethod, TrashContextExtMacos};
        // Prefer native NSFileManager to avoid macOS Finder Automation permission prompts.
        let mut ctx = trash::TrashContext::new();
        ctx.set_delete_method(DeleteMethod::NsFileManager);
        if ctx.delete(path).is_ok() {
            return Ok(());
        }
        ctx.set_delete_method(DeleteMethod::Finder);
        ctx.delete(path).map_err(|err| err.to_string())
    }
    #[cfg(not(target_os = "macos"))]
    {
        trash::delete(path).map_err(|err| err.to_string())
    }
}

pub fn delete_entry_with<F>(vault: &str, rel_path: &str, remover: F) -> Result<PathBuf, String>
where
    F: FnOnce(&Path) -> Result<(), String>,
{
    let normalized = normalize_rel_posix(rel_path)?;
    let abs = resolve_vault_path(Path::new(vault), &normalized)?;
    if !abs.exists() {
        return Err(format!("path does not exist: {normalized}"));
    }
    if abs.is_dir() {
        ensure_not_reserved_dir_name(&normalized)?;
    } else if !is_markdown_file(&abs) && !is_image_file(&abs) {
        return Err(format!("unsupported file type for deletion: {normalized}"));
    }
    remover(&abs).map_err(|err| format!("failed to move '{normalized}' to Trash: {err}"))?;
    Ok(abs)
}
