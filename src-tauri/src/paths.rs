use serde::de::DeserializeOwned;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

const TEMP_MARKER: &str = ".inkstone-tmp-";
static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

const IGNORED_DIRS: &[&str] = &["node_modules", "target", "dist", "build"];

pub const ALLOWED_IMAGE_EXTS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp", "ico",
];

pub(crate) const WINDOWS_RESERVED: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

pub fn is_ignored_dir_segment(segment: &str) -> bool {
    IGNORED_DIRS
        .iter()
        .any(|ignored| segment.eq_ignore_ascii_case(ignored))
}

pub fn ensure_not_reserved_dir_name(rel_posix: &str) -> Result<(), String> {
    let leaf = rel_posix.rsplit('/').next().unwrap_or(rel_posix);
    if is_ignored_dir_segment(leaf) {
        return Err(format!("folder name '{leaf}' is reserved in vaults"));
    }
    Ok(())
}

pub fn is_ignored_name(name: &str) -> bool {
    if name.starts_with('.') || name.contains(TEMP_MARKER) {
        return true;
    }
    is_ignored_dir_segment(name)
}

pub fn is_markdown_file(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown"))
        .unwrap_or(false)
}

pub fn is_image_file(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| {
            ALLOWED_IMAGE_EXTS
                .iter()
                .any(|allowed| ext.eq_ignore_ascii_case(allowed))
        })
        .unwrap_or(false)
}

pub fn display_name_from_rel(rel_posix: &str) -> String {
    let file_name = rel_posix.rsplit('/').next().unwrap_or(rel_posix);
    let path = Path::new(file_name);
    if is_markdown_file(path) {
        path.file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(file_name)
            .to_string()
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
    let segments: Vec<&str> = trimmed.split('/').collect();
    let mut parts = Vec::with_capacity(segments.len());
    for (idx, segment) in segments.iter().copied().enumerate() {
        validate_segment(segment)?;
        if idx + 1 < segments.len() {
            ensure_not_reserved_dir_name(segment)?;
        }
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

pub fn canonicalize_allowing_missing(path: &Path) -> Option<PathBuf> {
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

    let mut rel = vec![".."; doc_dir.len() - common];
    for part in &asset_parts[common..] {
        rel.push(part);
    }
    rel.join("/")
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

pub fn strip_utf8_bom_str(s: &str) -> &str {
    s.strip_prefix('\u{feff}').unwrap_or(s)
}

pub fn strip_utf8_bom_bytes(bytes: &[u8]) -> &[u8] {
    bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes)
}

pub fn read_json_or_default<T: DeserializeOwned + Default>(
    path: &Path,
    label: &str,
) -> Result<T, String> {
    let bytes = match fs::read(path) {
        Ok(b) => b,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(T::default()),
        Err(err) => return Err(format!("failed to read {label}: {err}")),
    };
    if bytes.iter().all(u8::is_ascii_whitespace) {
        return Ok(T::default());
    }
    serde_json::from_slice(&bytes).map_err(|err| format!("failed to parse {label}: {err}"))
}

pub fn write_json_atomic<T: Serialize>(
    path: &Path,
    value: &T,
    dir_label: &str,
) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|err| format!("failed to create {dir_label}: {err}"))?;
    }
    let bytes = serde_json::to_vec_pretty(value).map_err(|err| err.to_string())?;
    atomic_write(path, &bytes)
}

pub fn unix_ms_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn mtime_ms(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|meta| meta.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn next_case_swap_name() -> String {
    let seq = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    format!(".inkstone-case-swap-{}-{seq}", std::process::id())
}

pub fn exact_rel_exists(canonical_vault: &Path, rel_posix: &str) -> bool {
    resolve_vault_path(canonical_vault, rel_posix)
        .ok()
        .filter(|p| p.exists())
        .and_then(|p| to_rel_posix(canonical_vault, &p).ok())
        .is_some_and(|actual| actual == rel_posix)
}

pub fn walk_markdown_files(dir: &Path, rel_prefix: &str, visit: &mut impl FnMut(String, &Path)) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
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
        let abs = entry.path();
        let rel = if rel_prefix.is_empty() {
            name.to_string()
        } else {
            format!("{rel_prefix}/{name}")
        };
        if ft.is_dir() {
            walk_markdown_files(&abs, &rel, visit);
        } else if ft.is_file() && is_markdown_file(&abs) {
            visit(rel, &abs);
        }
    }
}

pub fn collect_dir_markdown_files(dir: &Path, rel_prefix: &str, out: &mut Vec<(String, Vec<u8>)>) {
    walk_markdown_files(dir, rel_prefix, &mut |rel, abs| {
        if let Ok(bytes) = fs::read(abs) {
            out.push((rel, bytes));
        }
    });
}

pub fn atomic_write(target: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = target
        .parent()
        .ok_or_else(|| "target path has no parent directory".to_string())?;
    let existing_perms = fs::metadata(target).ok().map(|m| m.permissions());
    if existing_perms.as_ref().is_some_and(|p| p.readonly()) {
        return Err("target file is read-only".to_string());
    }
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
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_path)
            .map_err(|err| err.to_string())?;
        if let Some(perms) = existing_perms {
            let _ = fs::set_permissions(&tmp_path, perms);
        }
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
    let own_marker = format!("{TEMP_MARKER}{}-", std::process::id());
    sweep_temp_files_excluding(dir, &own_marker);
}

fn sweep_temp_files_excluding(dir: &Path, own_marker: &str) {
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
        if name_str.contains(TEMP_MARKER) && !name_str.contains(own_marker) && file_type.is_file() {
            let _ = fs::remove_file(&path);
            continue;
        }
        if is_ignored_name(name_str) {
            continue;
        }
        if file_type.is_dir() {
            sweep_temp_files_excluding(&path, own_marker);
        }
    }
}
