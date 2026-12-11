use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

const TEMP_MARKER: &str = ".inkstone-tmp-";
static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

const IGNORED_DIRS: &[&str] = &["node_modules", "target", "dist", "build"];

const WINDOWS_RESERVED: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

pub fn is_ignored_name(name: &str) -> bool {
    if name.starts_with('.') || name.contains(TEMP_MARKER) {
        return true;
    }
    IGNORED_DIRS
        .iter()
        .any(|ignored| name.eq_ignore_ascii_case(ignored))
}

pub fn is_markdown_file(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown"))
        .unwrap_or(false)
}

pub fn display_name_from_rel(rel_posix: &str) -> String {
    let file_name = rel_posix.rsplit('/').next().unwrap_or(rel_posix);
    if let Some(stem) = file_name
        .strip_suffix(".md")
        .or_else(|| file_name.strip_suffix(".MD"))
        .or_else(|| file_name.strip_suffix(".markdown"))
        .or_else(|| file_name.strip_suffix(".MARKDOWN"))
    {
        stem.to_string()
    } else {
        file_name.to_string()
    }
}

pub fn validate_segment(segment: &str) -> Result<(), String> {
    if segment.is_empty() {
        return Err("name cannot be empty".to_string());
    }
    if segment == "." || segment == ".." {
        return Err(format!("invalid path segment: {segment}"));
    }
    if segment.starts_with('.') {
        return Err("hidden file or folder names starting with '.' are not allowed".to_string());
    }
    if segment.ends_with('.') || segment.ends_with(' ') {
        return Err("name cannot end with a dot or space".to_string());
    }
    if segment.contains(TEMP_MARKER) {
        return Err("name contains reserved temporary marker".to_string());
    }
    for ch in segment.chars() {
        if matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || ch.is_control() {
            return Err(format!("name contains invalid character: '{ch}'"));
        }
    }
    let stem = segment.split('.').next().unwrap_or(segment);
    if WINDOWS_RESERVED
        .iter()
        .any(|reserved| stem.eq_ignore_ascii_case(reserved))
    {
        return Err(format!("name '{segment}' is reserved on Windows"));
    }
    Ok(())
}

pub fn normalize_rel_posix(rel: &str) -> Result<String, String> {
    let normalized = rel.replace('\\', "/");
    let trimmed = normalized.trim_matches('/');
    if trimmed.is_empty() {
        return Err("relative path cannot be empty".to_string());
    }
    let mut parts = Vec::new();
    for segment in trimmed.split('/') {
        validate_segment(segment)?;
        parts.push(segment);
    }
    Ok(parts.join("/"))
}

#[cfg(windows)]
fn strip_windows_verbatim(path: PathBuf) -> PathBuf {
    if let Some(s) = path.to_str() {
        if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{rest}"));
        }
        if let Some(rest) = s.strip_prefix(r"\\?\") {
            let bytes = rest.as_bytes();
            if bytes.len() >= 3 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
                return PathBuf::from(rest);
            }
        }
    }
    path
}

#[cfg(not(windows))]
fn strip_windows_verbatim(path: PathBuf) -> PathBuf {
    path
}

pub fn canonicalize_clean(path: &Path) -> Result<PathBuf, String> {
    fs::canonicalize(path)
        .map(strip_windows_verbatim)
        .map_err(|err| err.to_string())
}

fn canonicalize_allowing_missing(path: &Path) -> Option<PathBuf> {
    if let Ok(clean) = canonicalize_clean(path) {
        return Some(clean);
    }
    let mut tail = Vec::new();
    let mut cur = path;
    while let Some(name) = cur.file_name() {
        tail.push(name.to_os_string());
        match cur.parent() {
            Some(parent) => {
                cur = parent;
                if let Ok(mut base) = canonicalize_clean(cur) {
                    for seg in tail.into_iter().rev() {
                        base.push(seg);
                    }
                    return Some(base);
                }
            }
            None => break,
        }
    }
    None
}

pub fn resolve_vault_path(vault_root: &Path, rel_posix: &str) -> Result<PathBuf, String> {
    let normalized = normalize_rel_posix(rel_posix)?;
    let canonical_root = canonicalize_clean(vault_root)
        .map_err(|err| format!("failed to resolve vault root: {err}"))?;

    let mut target = canonical_root.clone();
    for segment in normalized.split('/') {
        target.push(segment);
        // Reject both existing and dangling symlinks along the resolved path.
        if let Ok(meta) = fs::symlink_metadata(&target) {
            if meta.file_type().is_symlink() {
                return Err("symlinks are not allowed inside vault paths".to_string());
            }
        }
    }

    // Walk up to the nearest existing ancestor and verify resolution cannot escape vault_root.
    let mut probe = target.as_path();
    while !probe.exists() {
        match probe.parent() {
            Some(parent) => probe = parent,
            None => break,
        }
    }
    if probe.exists() {
        let canonical_probe =
            canonicalize_clean(probe).map_err(|err| format!("failed to resolve path: {err}"))?;
        if !canonical_probe.starts_with(&canonical_root) {
            return Err("path escapes vault directory".to_string());
        }
    }

    Ok(target)
}

pub fn to_rel_posix(vault_root: &Path, abs_path: &Path) -> Result<String, String> {
    let canonical_root = canonicalize_clean(vault_root)
        .map_err(|err| format!("failed to resolve vault root: {err}"))?;
    let stripped = if let Some(canonical_abs) = canonicalize_allowing_missing(abs_path) {
        canonical_abs
            .strip_prefix(&canonical_root)
            .map(Path::to_path_buf)
            .map_err(|_| "path is outside vault".to_string())?
    } else {
        let clean_abs = strip_windows_verbatim(abs_path.to_path_buf());
        clean_abs
            .strip_prefix(&canonical_root)
            .or_else(|_| clean_abs.strip_prefix(vault_root))
            .map(Path::to_path_buf)
            .map_err(|_| "path is outside vault".to_string())?
    };

    let mut segments = Vec::new();
    for comp in stripped.components() {
        match comp {
            Component::Normal(os_str) => {
                let s = os_str
                    .to_str()
                    .ok_or_else(|| "path contains invalid UTF-8".to_string())?;
                segments.push(s);
            }
            _ => return Err("unexpected path component".to_string()),
        }
    }
    Ok(segments.join("/"))
}

pub fn relative_markdown_path(from_doc_rel: &str, to_asset_rel: &str) -> String {
    let doc_parts: Vec<&str> = from_doc_rel.split('/').filter(|s| !s.is_empty()).collect();
    let asset_parts: Vec<&str> = to_asset_rel.split('/').filter(|s| !s.is_empty()).collect();
    let doc_dir = if doc_parts.len() > 1 {
        &doc_parts[..doc_parts.len() - 1]
    } else {
        &[]
    };

    let mut common = 0;
    while common < doc_dir.len()
        && common < asset_parts.len()
        && doc_dir[common] == asset_parts[common]
    {
        common += 1;
    }

    let mut rel = Vec::new();
    for _ in common..doc_dir.len() {
        rel.push("..");
    }
    for part in &asset_parts[common..] {
        rel.push(part);
    }
    rel.join("/")
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

pub fn mtime_ms(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|meta| meta.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn atomic_write(target: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = target
        .parent()
        .ok_or_else(|| "target path has no parent directory".to_string())?;
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let seq = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    // Fixed-length temp name avoids ENAMETOOLONG for long UTF-8/CJK filenames.
    let tmp_name = format!("{TEMP_MARKER}{pid}-{nanos}-{seq}");
    let tmp_path = parent.join(tmp_name);

    let write_result = (|| -> Result<(), String> {
        let mut file = File::create(&tmp_path).map_err(|err| err.to_string())?;
        file.write_all(bytes).map_err(|err| err.to_string())?;
        file.sync_all().map_err(|err| err.to_string())?;
        drop(file);
        fs::rename(&tmp_path, target).map_err(|err| err.to_string())?;
        Ok(())
    })();

    if write_result.is_err() {
        let _ = fs::remove_file(&tmp_path);
    }
    write_result
}

pub fn sweep_temp_files(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name_str) = name.to_str() else {
            continue;
        };
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_symlink() {
            continue;
        }
        let path = entry.path();
        if name_str.contains(TEMP_MARKER) && file_type.is_file() {
            let _ = fs::remove_file(&path);
            continue;
        }
        if is_ignored_name(name_str) {
            continue;
        }
        if file_type.is_dir() {
            sweep_temp_files(&path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_traversal_and_invalid_names() {
        assert!(normalize_rel_posix("../escape.md").is_err());
        assert!(normalize_rel_posix("a/../b.md").is_err());
        assert!(normalize_rel_posix(".hidden.md").is_err());
        assert!(normalize_rel_posix("dir/con.md").is_err());
        assert!(normalize_rel_posix("dir/bad:name.md").is_err());
        assert!(normalize_rel_posix("dir/trailing.").is_err());
        assert_eq!(
            normalize_rel_posix("projects/notes.md").unwrap(),
            "projects/notes.md"
        );
    }

    #[test]
    fn computes_relative_markdown_paths() {
        assert_eq!(
            relative_markdown_path("README.md", "assets/abc.png"),
            "assets/abc.png"
        );
        assert_eq!(
            relative_markdown_path("projects/inkstone.md", "assets/abc.png"),
            "../assets/abc.png"
        );
        assert_eq!(
            relative_markdown_path("a/b/c/note.md", "assets/abc.png"),
            "../../../assets/abc.png"
        );
    }

    #[test]
    fn sweeps_only_inkstone_temp_files() {
        let dir = tempfile::tempdir().unwrap();
        let tmp = dir.path().join("note.md.inkstone-tmp-123");
        let keep = dir.path().join("note.md");
        fs::write(&tmp, b"partial").unwrap();
        fs::write(&keep, b"# Hello").unwrap();

        sweep_temp_files(dir.path());
        assert!(!tmp.exists());
        assert!(keep.exists());
    }

    #[cfg(unix)]
    #[test]
    fn sweep_skips_symlinks_without_recursing_or_deleting_targets() {
        use std::os::unix::fs::symlink;

        let vault_dir = tempfile::tempdir().unwrap();
        let outside_dir = tempfile::tempdir().unwrap();
        let outside_tmp = outside_dir.path().join("keep.md.inkstone-tmp-999");
        fs::write(&outside_tmp, b"external").unwrap();

        let loop_link = vault_dir.path().join("loop");
        let file_link = vault_dir.path().join("linked.md.inkstone-tmp-1");
        symlink(vault_dir.path(), &loop_link).unwrap();
        symlink(&outside_tmp, &file_link).unwrap();

        sweep_temp_files(vault_dir.path());
        assert!(outside_tmp.exists());
    }

    #[cfg(unix)]
    #[test]
    fn rejects_dangling_symlinks_in_resolve_vault_path() {
        use std::os::unix::fs::symlink;

        let vault_dir = tempfile::tempdir().unwrap();
        let outside_missing = vault_dir.path().join("../outside-missing.md");
        let dangling = vault_dir.path().join("dangling.md");
        symlink(&outside_missing, &dangling).unwrap();

        assert!(resolve_vault_path(vault_dir.path(), "dangling.md").is_err());
    }
}
