use crate::paths::atomic_write;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::Manager;

const MAX_RECENT_VAULTS: usize = 10;

struct ConfigCache {
    config: Option<AppConfig>,
    unreadable: bool,
}

static CONFIG_CACHE: Mutex<ConfigCache> = Mutex::new(ConfigCache {
    config: None,
    unreadable: false,
});

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    #[serde(default)]
    pub recent_vaults: Vec<String>,
    #[serde(default)]
    pub last_docs: HashMap<String, String>,
    #[serde(default)]
    pub open_tabs: HashMap<String, Vec<String>>,
}

fn config_file(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|err| format!("failed to resolve app config dir: {err}"))?;
    fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
    Ok(dir.join("config.json"))
}

fn read_from_disk(app: &tauri::AppHandle) -> Result<AppConfig, String> {
    let path = config_file(app)?;
    if !path.exists() {
        return Ok(AppConfig::default());
    }
    let bytes = fs::read(&path).map_err(|err| err.to_string())?;
    serde_json::from_slice(&bytes).map_err(|err| err.to_string())
}

fn ensure_loaded<'a>(cache: &'a mut ConfigCache, app: &tauri::AppHandle) -> &'a mut AppConfig {
    if cache.config.is_none() {
        match read_from_disk(app) {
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

fn save_unlocked(app: &tauri::AppHandle, config: &AppConfig, unreadable: bool) {
    if unreadable {
        return;
    }
    let Ok(path) = config_file(app) else {
        return;
    };
    if let Ok(bytes) = serde_json::to_vec_pretty(config) {
        let _ = atomic_write(&path, &bytes);
    }
}

pub fn load(app: &tauri::AppHandle) -> AppConfig {
    let Ok(mut cache) = CONFIG_CACHE.lock() else {
        return AppConfig::default();
    };
    ensure_loaded(&mut cache, app).clone()
}

pub fn record_recent_vault(app: &tauri::AppHandle, vault_path: &str) {
    let Ok(mut cache) = CONFIG_CACHE.lock() else {
        return;
    };
    let _ = ensure_loaded(&mut cache, app);
    let unreadable = cache.unreadable;
    if let Some(config) = cache.config.as_mut() {
        config.recent_vaults.retain(|p| p != vault_path);
        config.recent_vaults.insert(0, vault_path.to_string());
        config.recent_vaults.truncate(MAX_RECENT_VAULTS);
        save_unlocked(app, config, unreadable);
    }
}

pub fn get_last_doc(app: &tauri::AppHandle, vault_path: &str) -> Option<String> {
    load(app).last_docs.get(vault_path).cloned()
}

pub fn set_last_doc(app: &tauri::AppHandle, vault_path: &str, rel_path: Option<String>) {
    let Ok(mut cache) = CONFIG_CACHE.lock() else {
        return;
    };
    let _ = ensure_loaded(&mut cache, app);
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
        save_unlocked(app, config, unreadable);
    }
}

pub fn get_open_tabs(app: &tauri::AppHandle, vault_path: &str) -> Vec<String> {
    load(app)
        .open_tabs
        .get(vault_path)
        .cloned()
        .unwrap_or_default()
}

pub fn set_open_tabs(app: &tauri::AppHandle, vault_path: &str, paths: Vec<String>) {
    let Ok(mut cache) = CONFIG_CACHE.lock() else {
        return;
    };
    let _ = ensure_loaded(&mut cache, app);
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
        save_unlocked(app, config, unreadable);
    }
}
