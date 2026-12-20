use crate::paths::{canonicalize_clean, mtime_ms, sha256_hex};
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, DateTime, ZipWriter};

const TEMP_MARKER: &str = ".inkstone-tmp";
const ZIP_TEMP_SUFFIX: &str = ".zip.inkstone-tmp";

pub const DEFAULT_RETENTION_COUNT: usize = 10;
pub const ALLOWED_RETENTION_COUNTS: &[usize] = &[5, 10, 20, 50];

const WINDOWS_RESERVED_NAMES: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

pub const DEFAULT_EXCLUDE_PATTERNS: &[&str] = &[
    ".git",
    ".DS_Store",
    "Thumbs.db",
    "desktop.ini",
    ".Spotlight-V100",
    ".Trashes",
    ".idea",
    ".vscode",
    ".obsidian",
    "node_modules",
    "target",
    "dist",
    "build",
    ".next",
    "__pycache__",
    ".venv",
    "venv",
    "*.log",
];

pub fn default_exclude_patterns() -> Vec<String> {
    DEFAULT_EXCLUDE_PATTERNS
        .iter()
        .map(|pattern| (*pattern).to_string())
        .collect()
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BackupInterval {
    Off,
    Hourly,
    #[serde(rename = "every_6_hours")]
    Every6Hours,
    #[default]
    Daily,
}

impl BackupInterval {
    pub fn duration_ms(self) -> Option<u64> {
        match self {
            Self::Off => None,
            Self::Hourly => Some(60 * 60 * 1000),
            Self::Every6Hours => Some(6 * 60 * 60 * 1000),
            Self::Daily => Some(24 * 60 * 60 * 1000),
        }
    }
}

fn default_retention_count() -> usize {
    DEFAULT_RETENTION_COUNT
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupSettings {
    #[serde(default)]
    pub interval: BackupInterval,
    #[serde(default = "default_retention_count")]
    pub retention_count: usize,
    #[serde(default)]
    pub custom_directory: Option<String>,
    #[serde(default = "default_exclude_patterns")]
    pub exclude_patterns: Vec<String>,
}

impl Default for BackupSettings {
    fn default() -> Self {
        Self {
            interval: BackupInterval::Daily,
            retention_count: DEFAULT_RETENTION_COUNT,
            custom_directory: None,
            exclude_patterns: default_exclude_patterns(),
        }
    }
}

impl BackupSettings {
    pub fn sanitized(mut self) -> Self {
        if !ALLOWED_RETENTION_COUNTS.contains(&self.retention_count) {
            self.retention_count = DEFAULT_RETENTION_COUNT;
        }
        self.custom_directory = self
            .custom_directory
            .map(|dir| dir.trim().to_string())
            .filter(|dir| !dir.is_empty());
        self.exclude_patterns = normalize_exclude_patterns(&self.exclude_patterns);
        self
    }
}

#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultBackupRecord {
    pub last_backup_at_ms: u64,
    pub last_manifest_hash: String,
    pub last_archive_path: String,
    pub last_size_bytes: u64,
    pub last_file_count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultBackupStatus {
    pub resolved_directory: String,
    pub is_custom_directory: bool,
    pub archive_count: usize,
    pub last_record: Option<VaultBackupRecord>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupRunResult {
    pub performed: bool,
    pub skipped_reason: Option<String>,
    pub record: Option<VaultBackupRecord>,
    pub pruned_count: usize,
    pub resolved_directory: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BackupTrigger {
    Manual,
    Scheduled,
    ExitOrSwitch,
}

pub fn normalize_exclude_patterns(raw: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    for item in raw {
        for line in item.lines() {
            let trimmed = line.trim().replace('\\', "/");
            let cleaned = trimmed.trim_matches('/').to_string();
            if cleaned.is_empty() || cleaned.starts_with('#') {
                continue;
            }
            if !out.contains(&cleaned) {
                out.push(cleaned);
            }
        }
    }
    out
}

pub fn safe_vault_archive_name(vault_root: &Path) -> String {
    let raw_name = vault_root
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("vault");
    let mut sanitized = String::with_capacity(raw_name.len());
    for ch in raw_name.chars() {
        if matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || ch.is_control() {
            sanitized.push('_');
        } else {
            sanitized.push(ch);
        }
    }
    let trimmed = sanitized.trim_matches(|c: char| c.is_whitespace() || c == '.');
    if trimmed.is_empty() {
        return "vault".to_string();
    }
    let stem = trimmed.split('.').next().unwrap_or(trimmed);
    if WINDOWS_RESERVED_NAMES
        .iter()
        .any(|reserved| stem.eq_ignore_ascii_case(reserved))
    {
        format!("_{trimmed}")
    } else {
        trimmed.to_string()
    }
}

pub fn vault_path_short_hash(canonical_vault_str: &str) -> String {
    let full = sha256_hex(canonical_vault_str.as_bytes());
    full[..8].to_string()
}

fn canonicalize_existing_or_ancestors(path: &Path) -> Result<PathBuf, String> {
    if path.exists() {
        return canonicalize_clean(path);
    }
    let mut tail = Vec::new();
    let mut cur = path;
    while let Some(name) = cur.file_name() {
        tail.push(name.to_os_string());
        match cur.parent() {
            Some(parent) => {
                cur = parent;
                if cur.exists() {
                    let mut resolved = canonicalize_clean(cur)?;
                    for seg in tail.into_iter().rev() {
                        resolved.push(seg);
                    }
                    return Ok(resolved);
                }
            }
            None => break,
        }
    }
    Err(format!(
        "backup directory parent does not exist: {}",
        path.display()
    ))
}

pub fn validate_backup_dir_outside_vault(
    canonical_vault: &Path,
    target_dir: &Path,
) -> Result<PathBuf, String> {
    if !target_dir.is_absolute() {
        return Err("backup directory must be an absolute path".to_string());
    }
    for comp in target_dir.components() {
        if matches!(comp, Component::ParentDir) {
            return Err("backup directory cannot contain '..' segments".to_string());
        }
    }
    let resolved = canonicalize_existing_or_ancestors(target_dir)?;
    if resolved == canonical_vault || resolved.starts_with(canonical_vault) {
        return Err("backup directory cannot be inside the active vault folder".to_string());
    }
    Ok(resolved)
}

pub fn resolve_vault_backup_directory(
    canonical_vault: &Path,
    default_backups_root: &Path,
    custom_directory: Option<&str>,
) -> Result<(PathBuf, bool), String> {
    let safe_name = safe_vault_archive_name(canonical_vault);
    let canonical_str = canonical_vault
        .to_str()
        .ok_or_else(|| "vault path contains invalid UTF-8".to_string())?;

    if let Some(custom) = custom_directory.map(str::trim).filter(|s| !s.is_empty()) {
        let custom_root = PathBuf::from(custom);
        let validated_root = validate_backup_dir_outside_vault(canonical_vault, &custom_root)?;
        let per_vault = validated_root.join(&safe_name);
        let validated_target = validate_backup_dir_outside_vault(canonical_vault, &per_vault)?;
        if canonical_vault.starts_with(&validated_target) {
            return Err("backup directory cannot be inside the active vault folder".to_string());
        }
        Ok((validated_target, true))
    } else {
        let hash8 = vault_path_short_hash(canonical_str);
        let folder_name = format!("{safe_name}-{hash8}");
        let target = default_backups_root.join(folder_name);
        if default_backups_root.exists() {
            let validated = validate_backup_dir_outside_vault(canonical_vault, &target)?;
            Ok((validated, false))
        } else {
            Ok((target, false))
        }
    }
}

#[derive(Debug, Clone)]
enum CompiledRule {
    ExactSegment(String),
    Suffix(String),
    PrefixSegment { prefix: String, suffix: String },
    RelPathPrefix(String),
}

impl CompiledRule {
    fn parse(pattern: &str) -> Option<Self> {
        let p = pattern.trim().trim_matches('/');
        if p.is_empty() {
            return None;
        }
        if p.contains('/') {
            return Some(Self::RelPathPrefix(p.to_ascii_lowercase()));
        }
        if let Some(rest) = p.strip_prefix('*') {
            if !rest.is_empty() && !rest.contains('*') {
                return Some(Self::Suffix(rest.to_ascii_lowercase()));
            }
        }
        if let Some((pre, suf)) = p.split_once('*') {
            if !suf.contains('*') {
                return Some(Self::PrefixSegment {
                    prefix: pre.to_ascii_lowercase(),
                    suffix: suf.to_ascii_lowercase(),
                });
            }
        }
        Some(Self::ExactSegment(p.to_ascii_lowercase()))
    }

    fn matches(&self, segment_lower: &str, rel_posix_lower: &str) -> bool {
        match self {
            Self::ExactSegment(target) => segment_lower == target,
            Self::Suffix(suffix) => segment_lower.ends_with(suffix),
            Self::PrefixSegment { prefix, suffix } => {
                segment_lower.len() >= prefix.len() + suffix.len()
                    && segment_lower.starts_with(prefix)
                    && segment_lower.ends_with(suffix)
            }
            Self::RelPathPrefix(prefix) => {
                rel_posix_lower == prefix
                    || rel_posix_lower
                        .strip_prefix(prefix)
                        .is_some_and(|rest| rest.starts_with('/'))
            }
        }
    }
}

fn compile_rules(patterns: &[String]) -> Vec<CompiledRule> {
    normalize_exclude_patterns(patterns)
        .into_iter()
        .filter_map(|p| CompiledRule::parse(&p))
        .collect()
}

pub fn is_excluded_entry(name: &str, rel_posix: &str, patterns: &[String]) -> bool {
    if name.contains(TEMP_MARKER) {
        return true;
    }
    let rules = compile_rules(patterns);
    is_excluded_with_compiled(name, rel_posix, &rules)
}

fn is_excluded_with_compiled(name: &str, rel_posix: &str, rules: &[CompiledRule]) -> bool {
    if name.contains(TEMP_MARKER) {
        return true;
    }
    let name_lower = name.to_ascii_lowercase();
    let rel_lower = rel_posix.to_ascii_lowercase();
    rules
        .iter()
        .any(|rule| rule.matches(&name_lower, &rel_lower))
}

#[derive(Debug, Clone)]
struct CandidateFile {
    abs_path: PathBuf,
    rel_posix: String,
    size_bytes: u64,
    mtime_ms: u64,
}

fn collect_backup_candidates(
    canonical_vault: &Path,
    exclude_patterns: &[String],
) -> Result<Vec<CandidateFile>, String> {
    let rules = compile_rules(exclude_patterns);
    let mut files = Vec::new();
    walk_candidates(canonical_vault, canonical_vault, "", &rules, &mut files)?;
    files.sort_by(|a, b| a.rel_posix.cmp(&b.rel_posix));
    Ok(files)
}

fn walk_candidates(
    canonical_vault: &Path,
    current_dir: &Path,
    rel_prefix: &str,
    rules: &[CompiledRule],
    out: &mut Vec<CandidateFile>,
) -> Result<(), String> {
    let entries = match fs::read_dir(current_dir) {
        Ok(entries) => entries,
        Err(err) if err.kind() == io::ErrorKind::NotFound && !rel_prefix.is_empty() => {
            return Ok(());
        }
        Err(err) => {
            return Err(format!(
                "failed to read directory {}: {err}",
                current_dir.display()
            ));
        }
    };

    for entry in entries {
        let entry = entry.map_err(|err| err.to_string())?;
        let file_name = entry.file_name();
        let Some(name_str) = file_name.to_str() else {
            continue;
        };
        let rel_posix = if rel_prefix.is_empty() {
            name_str.to_string()
        } else {
            format!("{rel_prefix}/{name_str}")
        };

        if is_excluded_with_compiled(name_str, &rel_posix, rules) {
            continue;
        }

        let path = entry.path();
        let Ok(symlink_meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if symlink_meta.file_type().is_symlink() {
            // Never traverse directory symlinks (avoids cycles) or symlinks escaping the vault boundary.
            let Ok(resolved_target) = canonicalize_clean(&path) else {
                continue;
            };
            if !resolved_target.starts_with(canonical_vault) || !resolved_target.is_file() {
                continue;
            }
            if let Ok(target_rel) = crate::paths::to_rel_posix(canonical_vault, &resolved_target) {
                let target_name = target_rel.rsplit('/').next().unwrap_or(&target_rel);
                if is_excluded_with_compiled(target_name, &target_rel, rules) {
                    continue;
                }
            }
            let size_bytes = fs::metadata(&resolved_target).map(|m| m.len()).unwrap_or(0);
            let mtime = mtime_ms(&resolved_target);
            out.push(CandidateFile {
                abs_path: resolved_target,
                rel_posix,
                size_bytes,
                mtime_ms: mtime,
            });
            continue;
        }

        if symlink_meta.is_dir() {
            walk_candidates(canonical_vault, &path, &rel_posix, rules, out)?;
        } else if symlink_meta.is_file() {
            out.push(CandidateFile {
                abs_path: path.clone(),
                rel_posix,
                size_bytes: symlink_meta.len(),
                mtime_ms: mtime_ms(&path),
            });
        }
    }
    Ok(())
}

fn compute_manifest_hash(candidates: &[CandidateFile]) -> String {
    let mut buf = String::with_capacity(candidates.len() * 64);
    for file in candidates {
        buf.push_str(&file.rel_posix);
        buf.push('\t');
        buf.push_str(&file.size_bytes.to_string());
        buf.push('\t');
        buf.push_str(&file.mtime_ms.to_string());
        buf.push('\n');
    }
    sha256_hex(buf.as_bytes())
}

fn unix_ms_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn civil_from_days(days_since_epoch: i64) -> (i32, u8, u8) {
    // Howard Hinnant's civil-from-days algorithm (UTC).
    let z = days_since_epoch + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    (year as i32, m as u8, d as u8)
}

fn utc_components_from_ms(epoch_ms: u64) -> (i32, u8, u8, u8, u8, u8) {
    let total_secs = (epoch_ms / 1000) as i64;
    let days = total_secs.div_euclid(86_400);
    let secs_of_day = total_secs.rem_euclid(86_400) as u64;
    let (year, month, day) = civil_from_days(days);
    let hour = (secs_of_day / 3600) as u8;
    let minute = ((secs_of_day % 3600) / 60) as u8;
    let second = (secs_of_day % 60) as u8;
    (year, month, day, hour, minute, second)
}

fn format_timestamp_for_filename(epoch_ms: u64) -> String {
    let (year, month, day, hour, minute, second) = utc_components_from_ms(epoch_ms);
    format!("{year:04}{month:02}{day:02}-{hour:02}{minute:02}{second:02}")
}

fn zip_datetime_from_ms(epoch_ms: u64) -> DateTime {
    let (year, month, day, hour, minute, second) = utc_components_from_ms(epoch_ms);
    let clamped_year = year.clamp(1980, 2107) as u16;
    DateTime::from_date_and_time(clamped_year, month, day, hour, minute, second).unwrap_or_default()
}

fn archive_prefix(safe_vault_name: &str) -> String {
    format!("{safe_vault_name}-")
}

fn parse_vault_archive_sort_key<'a>(
    file_name: &'a str,
    safe_vault_name: &str,
) -> Option<(&'a str, u32)> {
    let prefix = archive_prefix(safe_vault_name);
    let rest = file_name.strip_prefix(&prefix)?;
    let stamp = rest.strip_suffix(".zip")?;
    let bytes = stamp.as_bytes();
    if bytes.len() < 15 {
        return None;
    }
    let date_ok = bytes[0..8].iter().all(u8::is_ascii_digit)
        && bytes[8] == b'-'
        && bytes[9..15].iter().all(u8::is_ascii_digit);
    if !date_ok {
        return None;
    }
    if bytes.len() == 15 {
        return Some((stamp, 1));
    }
    if bytes[15] == b'-' {
        let suffix = stamp[16..].parse::<u32>().ok()?;
        return Some((&stamp[..15], suffix));
    }
    None
}

pub fn sweep_stale_zip_temps(backup_dir: &Path) {
    let Ok(entries) = fs::read_dir(backup_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name_str) = name.to_str() else {
            continue;
        };
        if name_str.ends_with(ZIP_TEMP_SUFFIX) {
            if let Ok(ft) = entry.file_type() {
                if ft.is_file() {
                    let _ = fs::remove_file(entry.path());
                }
            }
        }
    }
}

pub fn list_vault_archives(backup_dir: &Path, safe_vault_name: &str) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(backup_dir) else {
        return Vec::new();
    };
    let mut matched: Vec<((String, u32), PathBuf)> = Vec::new();
    for entry in entries.flatten() {
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if !ft.is_file() {
            continue;
        }
        let name = entry.file_name();
        let Some(name_str) = name.to_str() else {
            continue;
        };
        if let Some((stamp, suffix)) = parse_vault_archive_sort_key(name_str, safe_vault_name) {
            matched.push(((stamp.to_string(), suffix), entry.path()));
        }
    }
    matched.sort_by(|a, b| b.0.cmp(&a.0));
    matched.into_iter().map(|(_, path)| path).collect()
}

fn prune_excess_archives(
    backup_dir: &Path,
    safe_vault_name: &str,
    retention_count: usize,
) -> usize {
    let keep = retention_count.max(1);
    let archives = list_vault_archives(backup_dir, safe_vault_name);
    if archives.len() <= keep {
        return 0;
    }
    let mut removed = 0;
    for stale in &archives[keep..] {
        if fs::remove_file(stale).is_ok() {
            removed += 1;
        }
    }
    removed
}

fn allocate_archive_path(backup_dir: &Path, safe_vault_name: &str, now_ms: u64) -> PathBuf {
    let stamp = format_timestamp_for_filename(now_ms);
    let primary = backup_dir.join(format!("{safe_vault_name}-{stamp}.zip"));
    if !primary.exists() {
        return primary;
    }
    let mut suffix = 2u32;
    loop {
        let candidate = backup_dir.join(format!("{safe_vault_name}-{stamp}-{suffix}.zip"));
        if !candidate.exists() {
            return candidate;
        }
        suffix += 1;
    }
}

fn write_zip_archive_atomic(
    target_zip: &Path,
    top_folder: &str,
    candidates: &[CandidateFile],
) -> Result<u64, String> {
    let tmp_name = format!(
        "{}{ZIP_TEMP_SUFFIX}",
        target_zip
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("backup")
    );
    let parent = target_zip
        .parent()
        .ok_or_else(|| "target archive has no parent directory".to_string())?;
    let tmp_path = parent.join(tmp_name);

    let write_res = (|| -> Result<u64, String> {
        let out_file = File::create(&tmp_path)
            .map_err(|err| format!("failed to create backup archive temp file: {err}"))?;
        let mut zip = ZipWriter::new(out_file);

        let dir_options =
            SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
        zip.add_directory(format!("{top_folder}/"), dir_options)
            .map_err(|err| format!("failed to write zip root folder: {err}"))?;

        for item in candidates {
            let mut src = match File::open(&item.abs_path) {
                Ok(file) => file,
                // Skip ephemeral files deleted concurrently by external tools mid-backup.
                Err(err) if err.kind() == io::ErrorKind::NotFound => continue,
                Err(err) => {
                    return Err(format!("failed to read {}: {err}", item.rel_posix));
                }
            };
            let options = SimpleFileOptions::default()
                .compression_method(CompressionMethod::Deflated)
                .last_modified_time(zip_datetime_from_ms(item.mtime_ms))
                .large_file(item.size_bytes >= u32::MAX as u64);
            let entry_name = format!("{top_folder}/{}", item.rel_posix);
            zip.start_file(entry_name, options)
                .map_err(|err| format!("failed to start zip entry {}: {err}", item.rel_posix))?;
            io::copy(&mut src, &mut zip)
                .map_err(|err| format!("failed to compress {}: {err}", item.rel_posix))?;
        }

        let mut finished_file = zip
            .finish()
            .map_err(|err| format!("failed to finalize zip archive: {err}"))?;
        finished_file
            .flush()
            .map_err(|err| format!("failed to flush zip archive: {err}"))?;
        finished_file
            .sync_all()
            .map_err(|err| format!("failed to sync zip archive: {err}"))?;
        let size_bytes = finished_file.metadata().map(|m| m.len()).unwrap_or(0);
        drop(finished_file);

        fs::rename(&tmp_path, target_zip)
            .map_err(|err| format!("failed to commit zip archive: {err}"))?;
        Ok(size_bytes)
    })();

    if write_res.is_err() {
        let _ = fs::remove_file(&tmp_path);
    }
    write_res
}

fn record_lives_in_backup_dir(record: &VaultBackupRecord, backup_dir: &Path) -> bool {
    let archive_path = Path::new(&record.last_archive_path);
    if !archive_path.is_file() {
        return false;
    }
    let Some(parent) = archive_path.parent() else {
        return false;
    };
    if parent == backup_dir {
        return true;
    }
    match (canonicalize_clean(parent), canonicalize_clean(backup_dir)) {
        (Ok(canon_parent), Ok(canon_dir)) => canon_parent == canon_dir,
        _ => false,
    }
}

pub fn inspect_vault_backup_status(
    vault_path: &str,
    default_backups_root: &Path,
    settings: &BackupSettings,
    last_record: Option<VaultBackupRecord>,
) -> Result<VaultBackupStatus, String> {
    let canonical_vault = canonicalize_clean(Path::new(vault_path))
        .map_err(|err| format!("failed to resolve vault root: {err}"))?;
    let (resolved_dir, is_custom) = resolve_vault_backup_directory(
        &canonical_vault,
        default_backups_root,
        settings.custom_directory.as_deref(),
    )?;
    let safe_name = safe_vault_archive_name(&canonical_vault);
    let archives = if resolved_dir.is_dir() {
        list_vault_archives(&resolved_dir, &safe_name)
    } else {
        Vec::new()
    };
    let archive_count = archives.len();
    let effective_record = last_record
        .filter(|rec| record_lives_in_backup_dir(rec, &resolved_dir))
        .or_else(|| {
            let newest = archives.first()?;
            let meta = fs::metadata(newest).ok()?;
            Some(VaultBackupRecord {
                last_backup_at_ms: mtime_ms(newest),
                last_manifest_hash: String::new(),
                last_archive_path: newest.to_string_lossy().to_string(),
                last_size_bytes: meta.len(),
                last_file_count: 0,
            })
        });
    let resolved_directory = resolved_dir.to_string_lossy().to_string();
    Ok(VaultBackupStatus {
        resolved_directory,
        is_custom_directory: is_custom,
        archive_count,
        last_record: effective_record,
    })
}

pub fn execute_vault_backup(
    vault_path: &str,
    default_backups_root: &Path,
    settings: &BackupSettings,
    previous_record: Option<&VaultBackupRecord>,
    trigger: BackupTrigger,
    now_override_ms: Option<u64>,
) -> Result<BackupRunResult, String> {
    let sanitized = settings.clone().sanitized();
    let canonical_vault = canonicalize_clean(Path::new(vault_path))
        .map_err(|err| format!("failed to resolve vault root: {err}"))?;
    let (backup_dir, _) = resolve_vault_backup_directory(
        &canonical_vault,
        default_backups_root,
        sanitized.custom_directory.as_deref(),
    )?;
    let resolved_directory = backup_dir.to_string_lossy().to_string();
    let now_ms = now_override_ms.unwrap_or_else(unix_ms_now);

    let active_previous_record =
        previous_record.filter(|rec| record_lives_in_backup_dir(rec, &backup_dir));

    match trigger {
        BackupTrigger::Manual => {}
        BackupTrigger::Scheduled => {
            let Some(interval_ms) = sanitized.interval.duration_ms() else {
                return Ok(BackupRunResult {
                    performed: false,
                    skipped_reason: Some("disabled".to_string()),
                    record: active_previous_record.cloned(),
                    pruned_count: 0,
                    resolved_directory,
                });
            };
            if let Some(prev) = active_previous_record {
                let elapsed = now_ms.saturating_sub(prev.last_backup_at_ms);
                if elapsed < interval_ms {
                    return Ok(BackupRunResult {
                        performed: false,
                        skipped_reason: Some("not_due".to_string()),
                        record: Some(prev.clone()),
                        pruned_count: 0,
                        resolved_directory,
                    });
                }
            }
        }
        BackupTrigger::ExitOrSwitch => {
            if sanitized.interval == BackupInterval::Off {
                return Ok(BackupRunResult {
                    performed: false,
                    skipped_reason: Some("disabled".to_string()),
                    record: active_previous_record.cloned(),
                    pruned_count: 0,
                    resolved_directory,
                });
            }
        }
    }

    let candidates = collect_backup_candidates(&canonical_vault, &sanitized.exclude_patterns)?;
    let manifest_hash = compute_manifest_hash(&candidates);

    if trigger != BackupTrigger::Manual {
        if let Some(prev) = active_previous_record {
            if prev.last_manifest_hash == manifest_hash {
                return Ok(BackupRunResult {
                    performed: false,
                    skipped_reason: Some("unchanged".to_string()),
                    record: Some(prev.clone()),
                    pruned_count: 0,
                    resolved_directory,
                });
            }
        }
    }

    fs::create_dir_all(&backup_dir)
        .map_err(|err| format!("failed to create backup directory: {err}"))?;
    // Re-verify canonicalized directory after creation to block symlink tricks on intermediate folders.
    let verified_backup_dir = validate_backup_dir_outside_vault(&canonical_vault, &backup_dir)?;
    sweep_stale_zip_temps(&verified_backup_dir);

    let safe_name = safe_vault_archive_name(&canonical_vault);
    let archive_path = allocate_archive_path(&verified_backup_dir, &safe_name, now_ms);
    let size_bytes = write_zip_archive_atomic(&archive_path, &safe_name, &candidates)?;
    let pruned_count =
        prune_excess_archives(&verified_backup_dir, &safe_name, sanitized.retention_count);

    let record = VaultBackupRecord {
        last_backup_at_ms: now_ms,
        last_manifest_hash: manifest_hash,
        last_archive_path: archive_path.to_string_lossy().to_string(),
        last_size_bytes: size_bytes,
        last_file_count: candidates.len(),
    };

    Ok(BackupRunResult {
        performed: true,
        skipped_reason: None,
        record: Some(record),
        pruned_count,
        resolved_directory: verified_backup_dir.to_string_lossy().to_string(),
    })
}
