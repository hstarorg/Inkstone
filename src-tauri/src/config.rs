use crate::backup::{BackupSettings, VaultBackupRecord};
use crate::paths::{canonicalize_clean, read_json_or_default, write_json_atomic};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::Manager;

const MAX_RECENT_VAULTS: usize = 10;

struct ConfigCache {
    config: Option<AppConfig>,
    unreadable: bool,
}

#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    #[serde(default)]
    pub recent_vaults: Vec<String>,
    #[serde(default)]
    pub active_vault_closed: bool,
    #[serde(default)]
    pub last_docs: HashMap<String, String>,
    #[serde(default)]
    pub open_tabs: HashMap<String, Vec<String>>,
    #[serde(default)]
    pub window_theme: Option<String>,
    #[serde(default)]
    pub window_follow_system: bool,
    #[serde(default)]
    pub backup: BackupSettings,
    #[serde(default)]
    pub vault_backups: HashMap<String, VaultBackupRecord>,
}

pub fn resolve_native_window_theme(
    theme_id: Option<&str>,
    follow_system: bool,
) -> Option<tauri::Theme> {
    if follow_system {
        return None;
    }
    match theme_id {
        Some("xuan") | Some("porcelain") => Some(tauri::Theme::Light),
        Some("slate") | Some("sumi") => Some(tauri::Theme::Dark),
        _ => None,
    }
}

pub fn theme_background_rgb(theme_id: Option<&str>, system_dark: bool) -> (u8, u8, u8) {
    match theme_id {
        Some("xuan") => (247, 244, 236),
        Some("porcelain") => (252, 252, 250),
        Some("slate") => (24, 26, 29),
        Some("sumi") => (27, 25, 23),
        _ if system_dark => (24, 26, 29),
        _ => (247, 244, 236),
    }
}

pub(crate) fn matches_vault_entry(
    entry: &str,
    target: &str,
    target_canonical: Option<&Path>,
) -> bool {
    if entry == target
        || entry.trim_end_matches(['/', '\\']) == target.trim_end_matches(['/', '\\'])
    {
        return true;
    }
    if let Some(canon_target) = target_canonical {
        if let Ok(canon_entry) = canonicalize_clean(Path::new(entry)) {
            return canon_entry == canon_target;
        }
    }
    false
}

fn rekey_vault_map<V>(
    map: &mut HashMap<String, V>,
    vault_path: &str,
    target_canonical: Option<&Path>,
) {
    let stale_keys: Vec<String> = map
        .keys()
        .filter(|k| {
            k.as_str() != vault_path && matches_vault_entry(k, vault_path, target_canonical)
        })
        .cloned()
        .collect();
    for old_key in stale_keys {
        if let Some(val) = map.remove(&old_key) {
            map.entry(vault_path.to_string()).or_insert(val);
        }
    }
}

fn record_vault_in_config(config: &mut AppConfig, vault_path: &str) {
    let target_canonical = canonicalize_clean(Path::new(vault_path)).ok();
    let canon_ref = target_canonical.as_deref();
    config
        .recent_vaults
        .retain(|p| !matches_vault_entry(p, vault_path, canon_ref));
    config.recent_vaults.insert(0, vault_path.to_string());
    config.recent_vaults.truncate(MAX_RECENT_VAULTS);
    rekey_vault_map(&mut config.last_docs, vault_path, canon_ref);
    rekey_vault_map(&mut config.open_tabs, vault_path, canon_ref);
    rekey_vault_map(&mut config.vault_backups, vault_path, canon_ref);
    config.active_vault_closed = false;
}

fn remove_vault_from_config(config: &mut AppConfig, vault_path: &str) -> bool {
    let target_canonical = canonicalize_clean(Path::new(vault_path)).ok();
    let matches = |entry: &str| matches_vault_entry(entry, vault_path, target_canonical.as_deref());
    let prev_recent_len = config.recent_vaults.len();
    let prev_docs_len = config.last_docs.len();
    let prev_tabs_len = config.open_tabs.len();
    let prev_backups_len = config.vault_backups.len();

    config.recent_vaults.retain(|p| !matches(p));
    config.last_docs.retain(|k, _| !matches(k));
    config.open_tabs.retain(|k, _| !matches(k));
    config.vault_backups.retain(|k, _| !matches(k));

    config.recent_vaults.len() != prev_recent_len
        || config.last_docs.len() != prev_docs_len
        || config.open_tabs.len() != prev_tabs_len
        || config.vault_backups.len() != prev_backups_len
}

struct ConfigStoreInner {
    path: Option<PathBuf>,
    cache: Mutex<ConfigCache>,
}

#[derive(Clone)]
pub struct ConfigStore(Arc<ConfigStoreInner>);

impl ConfigStore {
    pub fn new(path: PathBuf) -> Self {
        Self(Arc::new(ConfigStoreInner {
            path: Some(path),
            cache: Mutex::new(ConfigCache {
                config: None,
                unreadable: false,
            }),
        }))
    }

    pub fn for_app(app: &tauri::AppHandle) -> Self {
        match resolve_config_file(app) {
            Ok(path) => Self::new(path),
            Err(_) => Self(Arc::new(ConfigStoreInner {
                path: None,
                cache: Mutex::new(ConfigCache {
                    config: Some(AppConfig::default()),
                    unreadable: true,
                }),
            })),
        }
    }

    pub fn load(&self) -> AppConfig {
        let Ok(mut cache) = self.0.cache.lock() else {
            return AppConfig::default();
        };
        self.ensure_loaded(&mut cache).clone()
    }

    pub fn record_recent_vault(&self, vault_path: &str) {
        let Ok(mut cache) = self.0.cache.lock() else {
            return;
        };
        let _ = self.ensure_loaded(&mut cache);
        let unreadable = cache.unreadable;
        if let Some(config) = cache.config.as_mut() {
            record_vault_in_config(config, vault_path);
            self.save_unlocked(config, unreadable);
        }
    }

    pub fn remove_recent_vault(&self, vault_path: &str) -> Vec<String> {
        let Ok(mut cache) = self.0.cache.lock() else {
            return Vec::new();
        };
        let _ = self.ensure_loaded(&mut cache);
        let unreadable = cache.unreadable;
        let Some(config) = cache.config.as_mut() else {
            return Vec::new();
        };
        if remove_vault_from_config(config, vault_path) {
            self.save_unlocked(config, unreadable);
        }
        config
            .recent_vaults
            .iter()
            .filter(|path| Path::new(path).is_dir())
            .cloned()
            .collect()
    }

    pub fn set_active_vault_closed(&self, closed: bool) {
        let Ok(mut cache) = self.0.cache.lock() else {
            return;
        };
        let _ = self.ensure_loaded(&mut cache);
        let unreadable = cache.unreadable;
        if let Some(config) = cache.config.as_mut() {
            if config.active_vault_closed == closed {
                return;
            }
            config.active_vault_closed = closed;
            self.save_unlocked(config, unreadable);
        }
    }

    pub fn recent_existing_vaults(&self) -> Vec<String> {
        self.load()
            .recent_vaults
            .into_iter()
            .filter(|path| Path::new(path).is_dir())
            .collect()
    }

    pub fn get_last_doc(&self, vault_path: &str) -> Option<String> {
        self.load().last_docs.get(vault_path).cloned()
    }

    pub fn set_last_doc(&self, vault_path: &str, rel_path: Option<String>) {
        let Ok(mut cache) = self.0.cache.lock() else {
            return;
        };
        let _ = self.ensure_loaded(&mut cache);
        let unreadable = cache.unreadable;
        if let Some(config) = cache.config.as_mut() {
            if config.last_docs.get(vault_path) == rel_path.as_ref() {
                return;
            }
            match rel_path {
                Some(doc) => {
                    config.last_docs.insert(vault_path.to_string(), doc);
                }
                None => {
                    config.last_docs.remove(vault_path);
                }
            }
            self.save_unlocked(config, unreadable);
        }
    }

    pub fn get_open_tabs(&self, vault_path: &str) -> Vec<String> {
        self.load()
            .open_tabs
            .get(vault_path)
            .cloned()
            .unwrap_or_default()
    }

    pub fn set_open_tabs(&self, vault_path: &str, paths: Vec<String>) {
        let Ok(mut cache) = self.0.cache.lock() else {
            return;
        };
        let _ = self.ensure_loaded(&mut cache);
        let unreadable = cache.unreadable;
        if let Some(config) = cache.config.as_mut() {
            let unchanged = if paths.is_empty() {
                !config.open_tabs.contains_key(vault_path)
            } else {
                config.open_tabs.get(vault_path) == Some(&paths)
            };
            if unchanged {
                return;
            }
            if paths.is_empty() {
                config.open_tabs.remove(vault_path);
            } else {
                config.open_tabs.insert(vault_path.to_string(), paths);
            }
            self.save_unlocked(config, unreadable);
        }
    }

    pub fn set_window_theme(&self, theme: &str, follow_system: bool) {
        let Ok(mut cache) = self.0.cache.lock() else {
            return;
        };
        let _ = self.ensure_loaded(&mut cache);
        let unreadable = cache.unreadable;
        if let Some(config) = cache.config.as_mut() {
            if config.window_theme.as_deref() == Some(theme)
                && config.window_follow_system == follow_system
            {
                return;
            }
            config.window_theme = Some(theme.to_string());
            config.window_follow_system = follow_system;
            self.save_unlocked(config, unreadable);
        }
    }

    pub fn get_backup_settings(&self) -> BackupSettings {
        self.load().backup.sanitized()
    }

    pub fn set_backup_settings(&self, next: BackupSettings) -> BackupSettings {
        let sanitized = next.sanitized();
        let Ok(mut cache) = self.0.cache.lock() else {
            return sanitized;
        };
        let _ = self.ensure_loaded(&mut cache);
        let unreadable = cache.unreadable;
        if let Some(config) = cache.config.as_mut() {
            if config.backup == sanitized {
                return sanitized;
            }
            config.backup = sanitized.clone();
            self.save_unlocked(config, unreadable);
        }
        sanitized
    }

    pub fn get_vault_backup_record(&self, vault_path: &str) -> Option<VaultBackupRecord> {
        self.load().vault_backups.get(vault_path).cloned()
    }

    pub fn set_vault_backup_record(&self, vault_path: &str, record: VaultBackupRecord) {
        let Ok(mut cache) = self.0.cache.lock() else {
            return;
        };
        let _ = self.ensure_loaded(&mut cache);
        let unreadable = cache.unreadable;
        if let Some(config) = cache.config.as_mut() {
            if config.vault_backups.get(vault_path) == Some(&record) {
                return;
            }
            config.vault_backups.insert(vault_path.to_string(), record);
            self.save_unlocked(config, unreadable);
        }
    }

    fn read_from_disk(&self) -> Result<AppConfig, String> {
        let Some(ref path) = self.0.path else {
            return Err("config file path unavailable".to_string());
        };
        read_json_or_default(path, "config")
    }

    fn ensure_loaded<'a>(&self, cache: &'a mut ConfigCache) -> &'a mut AppConfig {
        if cache.config.is_none() {
            match self.read_from_disk() {
                Ok(cfg) => {
                    cache.config = Some(cfg);
                    cache.unreadable = false;
                }
                Err(_) => {
                    // Keep an in-memory default without overwriting the unreadable config file.
                    cache.config = Some(AppConfig::default());
                    cache.unreadable = true;
                }
            }
        }
        cache.config.as_mut().expect("config cache initialized")
    }

    fn save_unlocked(&self, config: &AppConfig, unreadable: bool) {
        if unreadable {
            return;
        }
        if let Some(ref path) = self.0.path {
            let _ = write_json_atomic(path, config, "config dir");
        }
    }
}

fn resolve_config_file(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Ok(override_dir) = std::env::var("INKSTONE_CONFIG_DIR") {
        let trimmed = override_dir.trim();
        if !trimmed.is_empty() {
            let dir = PathBuf::from(trimmed);
            fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
            return Ok(dir.join("config.json"));
        }
    }
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|err| format!("failed to resolve app config dir: {err}"))?;
    fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
    Ok(dir.join("config.json"))
}

pub fn default_backups_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Ok(override_dir) = std::env::var("INKSTONE_DATA_DIR") {
        let trimmed = override_dir.trim();
        if !trimmed.is_empty() {
            return Ok(PathBuf::from(trimmed).join("backups"));
        }
    }
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|err| format!("failed to resolve app data dir: {err}"))?;
    Ok(dir.join("backups"))
}

pub fn default_history_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Ok(override_dir) = std::env::var("INKSTONE_DATA_DIR") {
        let trimmed = override_dir.trim();
        if !trimmed.is_empty() {
            return Ok(PathBuf::from(trimmed).join("history"));
        }
    }
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|err| format!("failed to resolve app data dir: {err}"))?;
    Ok(dir.join("history"))
}
