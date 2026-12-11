use crate::paths::{
    atomic_write, canonicalize_clean, display_name_from_rel, is_ignored_name, is_markdown_file,
    mtime_ms, normalize_rel_posix, resolve_vault_path, sha256_hex, sweep_temp_files,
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

pub fn open_vault(path: &str) -> Result<VaultInfo, String> {
    let root = Path::new(path);
    if !root.exists() {
        return Err(format!("folder does not exist: {path}"));
    }
    if !root.is_dir() {
        return Err(format!("path is not a directory: {path}"));
    }
    let canonical = canonicalize_clean(root)?;
    sweep_temp_files(&canonical);
    let name = canonical
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("Vault")
        .to_string();
    let canonical_str = canonical
        .to_str()
        .ok_or_else(|| "vault path contains invalid UTF-8".to_string())?
        .to_string();
    Ok(VaultInfo {
        path: canonical_str,
        name,
    })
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
        } else if file_type.is_file() && is_markdown_file(&abs) {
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

pub fn read_doc(vault: &str, rel_path: &str) -> Result<DocPayload, String> {
    let normalized = normalize_rel_posix(rel_path)?;
    let abs = resolve_vault_path(Path::new(vault), &normalized)?;
    if !is_markdown_file(&abs) {
        return Err(format!("not a Markdown file: {normalized}"));
    }
    let bytes = fs::read(&abs).map_err(|err| format!("failed to read '{normalized}': {err}"))?;
    let content_hash = sha256_hex(&bytes);
    let raw_str =
        String::from_utf8(bytes).map_err(|_| format!("file '{normalized}' is not valid UTF-8"))?;
    let content = raw_str
        .strip_prefix('\u{feff}')
        .unwrap_or(&raw_str)
        .to_string();
    Ok(DocPayload {
        path: normalized,
        content,
        mtime_ms: mtime_ms(&abs),
        content_hash,
    })
}

fn detect_crlf(existing_bytes: &[u8]) -> bool {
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
    let normalized = content.replace("\r\n", "\n");
    if use_crlf {
        normalized.replace('\n', "\r\n")
    } else {
        normalized
    }
}

pub fn write_doc(
    vault: &str,
    rel_path: &str,
    content: &str,
    expected_hash: Option<&str>,
) -> Result<(WriteResult, PathBuf), String> {
    let normalized = normalize_rel_posix(rel_path)?;
    let abs = resolve_vault_path(Path::new(vault), &normalized)?;
    if !is_markdown_file(&abs) {
        return Err(format!("not a Markdown file: {normalized}"));
    }

    let use_crlf = if abs.exists() {
        let existing_bytes =
            fs::read(&abs).map_err(|err| format!("failed to check existing file: {err}"))?;
        if let Some(expected) = expected_hash {
            let current_hash = sha256_hex(&existing_bytes);
            if current_hash != expected {
                return Err("CONFLICT: file was modified externally on disk".to_string());
            }
        }
        detect_crlf(&existing_bytes)
    } else if expected_hash.is_some() {
        return Err("CONFLICT: file was deleted or moved externally on disk".to_string());
    } else {
        false
    };

    if let Some(parent) = abs.parent() {
        fs::create_dir_all(parent).map_err(|err| err.to_string())?;
    }

    let outgoing = apply_line_ending(content, use_crlf);
    let outgoing_bytes = outgoing.as_bytes();
    atomic_write(&abs, outgoing_bytes)?;

    let result = WriteResult {
        path: normalized,
        mtime_ms: mtime_ms(&abs),
        content_hash: sha256_hex(outgoing_bytes),
    };
    Ok((result, abs))
}

fn sibling_exists_case_insensitive(parent: &Path, target_name: &str) -> bool {
    let Ok(entries) = fs::read_dir(parent) else {
        return false;
    };
    entries.flatten().any(|entry| {
        entry
            .file_name()
            .to_str()
            .map(|name| name.eq_ignore_ascii_case(target_name))
            .unwrap_or(false)
    })
}

pub fn create_file(
    vault: &str,
    rel_path: &str,
    initial_content: &str,
) -> Result<(DocPayload, PathBuf), String> {
    let normalized = normalize_rel_posix(rel_path)?;
    let normalized = if normalized.ends_with(".md")
        || normalized.ends_with(".MD")
        || normalized.ends_with(".markdown")
    {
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
    let payload = DocPayload {
        path: normalized,
        content_hash: sha256_hex(outgoing.as_bytes()),
        content: outgoing,
        mtime_ms: mtime_ms(&abs),
    };
    Ok((payload, abs))
}

pub fn create_folder(vault: &str, rel_path: &str) -> Result<(String, PathBuf), String> {
    let normalized = normalize_rel_posix(rel_path)?;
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
    Ok((normalized, abs))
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
    if old_norm == new_norm {
        let abs = resolve_vault_path(Path::new(vault), &old_norm)?;
        return Ok((new_norm, abs.clone(), abs));
    }

    let old_abs = resolve_vault_path(Path::new(vault), &old_norm)?;
    let new_abs = resolve_vault_path(Path::new(vault), &new_norm)?;
    if !old_abs.exists() {
        return Err(format!("source path does not exist: {old_norm}"));
    }

    let old_lower = old_norm.to_ascii_lowercase();
    let new_lower = new_norm.to_ascii_lowercase();
    let nested_prefix = format!("{old_lower}/");
    if old_abs.is_dir() && new_lower.starts_with(&nested_prefix) {
        return Err("cannot move a folder inside itself".to_string());
    }

    let is_case_only_rename = old_norm.eq_ignore_ascii_case(&new_norm);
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
        let pid = std::process::id();
        let intermediate = old_abs.with_file_name(format!(".inkstone-tmp-rename-{pid}"));
        fs::rename(&old_abs, &intermediate).map_err(|err| err.to_string())?;
        if let Err(err) = fs::rename(&intermediate, &new_abs) {
            let _ = fs::rename(&intermediate, &old_abs);
            return Err(err.to_string());
        }
    } else {
        fs::rename(&old_abs, &new_abs).map_err(|err| err.to_string())?;
    }

    Ok((new_norm, old_abs, new_abs))
}

pub fn delete_entry(vault: &str, rel_path: &str) -> Result<PathBuf, String> {
    let normalized = normalize_rel_posix(rel_path)?;
    let abs = resolve_vault_path(Path::new(vault), &normalized)?;
    if !abs.exists() {
        return Err(format!("path does not exist: {normalized}"));
    }
    trash::delete(&abs).map_err(|err| format!("failed to move '{normalized}' to Trash: {err}"))?;
    Ok(abs)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_arbitrary_directory_without_creating_hidden_files() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("README.md"), "# Welcome\n").unwrap();
        let info = open_vault(dir.path().to_str().unwrap()).unwrap();
        assert!(!info.path.is_empty());

        let entries: Vec<String> = fs::read_dir(dir.path())
            .unwrap()
            .flatten()
            .filter_map(|e| e.file_name().to_str().map(str::to_string))
            .collect();
        assert_eq!(entries, vec!["README.md".to_string()]);
    }

    #[test]
    fn lists_tree_skipping_ignored_directories() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join(".git")).unwrap();
        fs::write(dir.path().join(".git/config.md"), "ignored").unwrap();
        fs::create_dir_all(dir.path().join("node_modules")).unwrap();
        fs::write(dir.path().join("node_modules/pkg.md"), "ignored").unwrap();
        fs::create_dir_all(dir.path().join("notes")).unwrap();
        fs::write(dir.path().join("notes/alpha.md"), "# Alpha").unwrap();
        fs::write(dir.path().join("README.md"), "# Root").unwrap();
        fs::write(dir.path().join("image.png"), b"png").unwrap();

        let tree = list_tree(dir.path().to_str().unwrap()).unwrap();
        assert_eq!(tree.len(), 2);
        match &tree[0] {
            TreeNode::Folder {
                name,
                path,
                children,
            } => {
                assert_eq!(name, "notes");
                assert_eq!(path, "notes");
                assert_eq!(children.len(), 1);
            }
            _ => panic!("expected folder first"),
        }
        match &tree[1] {
            TreeNode::File {
                display_name, path, ..
            } => {
                assert_eq!(display_name, "README");
                assert_eq!(path, "README.md");
            }
            _ => panic!("expected file second"),
        }
    }

    #[test]
    fn preserves_crlf_and_detects_external_conflict() {
        let dir = tempfile::tempdir().unwrap();
        let vault = dir.path().to_str().unwrap();
        fs::write(dir.path().join("crlf.md"), "line 1\r\nline 2\r\n").unwrap();

        let doc = read_doc(vault, "crlf.md").unwrap();
        let (written, _) = write_doc(
            vault,
            "crlf.md",
            "line 1\nline 2\nline 3\n",
            Some(&doc.content_hash),
        )
        .unwrap();

        let raw_bytes = fs::read(dir.path().join("crlf.md")).unwrap();
        assert_eq!(raw_bytes, b"line 1\r\nline 2\r\nline 3\r\n");

        // Simulate external edit changing disk contents.
        fs::write(dir.path().join("crlf.md"), "external edit\r\n").unwrap();
        let err = write_doc(
            vault,
            "crlf.md",
            "stale edit\n",
            Some(&written.content_hash),
        )
        .unwrap_err();
        assert!(err.starts_with("CONFLICT:"));
    }

    #[test]
    fn detects_external_deletion_as_conflict_and_rejects_non_markdown() {
        let dir = tempfile::tempdir().unwrap();
        let vault = dir.path().to_str().unwrap();
        let md_path = dir.path().join("note.md");
        fs::write(&md_path, "initial\n").unwrap();

        let doc = read_doc(vault, "note.md").unwrap();
        fs::remove_file(&md_path).unwrap();

        let err = write_doc(vault, "note.md", "edited\n", Some(&doc.content_hash)).unwrap_err();
        assert!(err.starts_with("CONFLICT:"));
        assert!(!md_path.exists());

        fs::write(dir.path().join("secret.txt"), "not markdown").unwrap();
        assert!(read_doc(vault, "secret.txt").is_err());
        assert!(write_doc(vault, "secret.txt", "overwrite", None).is_err());
    }

    #[test]
    fn rejects_case_only_rename_collision_on_case_sensitive_fs() {
        let dir = tempfile::tempdir().unwrap();
        let vault = dir.path().to_str().unwrap();
        let lower = dir.path().join("note.md");
        let upper = dir.path().join("Note.md");
        fs::write(&lower, "lower").unwrap();
        fs::write(&upper, "upper").unwrap();

        if !is_same_entry(&lower, &upper) {
            assert!(rename_entry(vault, "note.md", "Note.md").is_err());
            assert_eq!(fs::read_to_string(&upper).unwrap(), "upper");
        }
    }

    #[test]
    fn creates_and_renames_files_and_folders() {
        let dir = tempfile::tempdir().unwrap();
        let vault = dir.path().to_str().unwrap();

        let (created, _) = create_file(vault, "notes/hello", "# Hello\n").unwrap();
        assert_eq!(created.path, "notes/hello.md");

        let (renamed, _, _) = rename_entry(vault, "notes/hello.md", "notes/world.md").unwrap();
        assert_eq!(renamed, "notes/world.md");
        assert!(!dir.path().join("notes/hello.md").exists());
        assert!(dir.path().join("notes/world.md").exists());

        // Case-only rename must succeed even on case-insensitive filesystems.
        let (cased, _, _) = rename_entry(vault, "notes/world.md", "notes/World.md").unwrap();
        assert_eq!(cased, "notes/World.md");
    }

    #[test]
    fn detect_crlf_uses_majority_vote() {
        assert!(!detect_crlf(b"a\nb\nc\r\nd\n"));
        assert!(detect_crlf(b"a\r\nb\r\nc\nd\r\n"));
    }
}
