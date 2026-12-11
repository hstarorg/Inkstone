use crate::paths::atomic_write;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::Manager;

const MAX_RECENT_VAULTS: usize = 10;
static CONFIG_LOCK: Mutex<()> = Mutex::new(());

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

fn load_unlocked(app: &tauri::AppHandle) -> AppConfig {
    let Ok(path) = config_file(app) else {
        return AppConfig::default();
    };
    let Ok(bytes) = fs::read(path) else {
        return AppConfig::default();
    };
    serde_json::from_slice(&bytes).unwrap_or_default()
}

fn save_unlocked(app: &tauri::AppHandle, config: &AppConfig) {
    let Ok(path) = config_file(app) else {
        return;
    };
    if let Ok(bytes) = serde_json::to_vec_pretty(config) {
        let _ = atomic_write(&path, &bytes);
    }
}

pub fn load(app: &tauri::AppHandle) -> AppConfig {
    let _guard = CONFIG_LOCK.lock();
    load_unlocked(app)
}

pub fn record_recent_vault(app: &tauri::AppHandle, vault_path: &str) {
    let _guard = CONFIG_LOCK.lock();
    let mut config = load_unlocked(app);
    config.recent_vaults.retain(|p| p != vault_path);
    config.recent_vaults.insert(0, vault_path.to_string());
    config.recent_vaults.truncate(MAX_RECENT_VAULTS);
    save_unlocked(app, &config);
}

pub fn get_last_doc(app: &tauri::AppHandle, vault_path: &str) -> Option<String> {
    load(app).last_docs.get(vault_path).cloned()
}

pub fn set_last_doc(app: &tauri::AppHandle, vault_path: &str, rel_path: Option<String>) {
    let _guard = CONFIG_LOCK.lock();
    let mut config = load_unlocked(app);
    match rel_path {
        Some(doc) => {
            config.last_docs.insert(vault_path.to_string(), doc);
        }
        None => {
            config.last_docs.remove(vault_path);
        }
    }
    save_unlocked(app, &config);
}

pub fn get_open_tabs(app: &tauri::AppHandle, vault_path: &str) -> Vec<String> {
    load(app)
        .open_tabs
        .get(vault_path)
        .cloned()
        .unwrap_or_default()
}

pub fn set_open_tabs(app: &tauri::AppHandle, vault_path: &str, paths: Vec<String>) {
    let _guard = CONFIG_LOCK.lock();
    let mut config = load_unlocked(app);
    if paths.is_empty() {
        config.open_tabs.remove(vault_path);
    } else {
        config.open_tabs.insert(vault_path.to_string(), paths);
    }
    save_unlocked(app, &config);
}
