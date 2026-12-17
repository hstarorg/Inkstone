pub mod assets;
pub mod backup;
pub mod config;
pub mod index;
pub mod paths;
pub mod vault;
pub mod watcher;

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;

#[derive(Default, Clone)]
pub struct ActiveVault(Arc<Mutex<Option<String>>>);

impl ActiveVault {
    pub fn set(&self, canonical_path: Option<String>) {
        if let Ok(mut guard) = self.0.lock() {
            *guard = canonical_path;
        }
    }

    pub fn verify(&self, requested: &str) -> Result<String, String> {
        verify_active_vault(self, requested)
    }
}

#[derive(Default, Clone)]
pub struct WorkspaceSession {
    pub active_vault: ActiveVault,
    pub search_index: index::SearchIndex,
    pub watcher: watcher::VaultWatcher,
}

impl WorkspaceSession {
    pub fn open_vault(&self, path: &str) -> Result<vault::VaultInfo, String> {
        let info = vault::open_vault(path)?;
        self.active_vault.set(Some(info.path.clone()));
        let _ = self.search_index.rebuild(&info.path);
        Ok(info)
    }

    /// Opens a vault without blocking on full-vault search indexing or stale temp-file sweeping.
    pub fn open_vault_fast(&self, path: &str) -> Result<(vault::VaultInfo, PathBuf, u64), String> {
        let (info, canonical) = vault::validate_vault_root(path)?;
        self.active_vault.set(Some(info.path.clone()));
        let generation = self.search_index.begin_async_rebuild();
        let search_index = self.search_index.clone();
        let canonical_for_bg = canonical.clone();
        let vault_path_for_bg = info.path.clone();

        std::thread::spawn(move || {
            if search_index.is_current_gen(generation) {
                paths::sweep_temp_files(&canonical_for_bg);
            }
            let _ = search_index.finish_async_rebuild(&vault_path_for_bg, generation);
        });

        Ok((info, canonical, generation))
    }

    pub fn list_tree(&self, vault: &str) -> Result<Vec<vault::TreeNode>, String> {
        let active = self.active_vault.verify(vault)?;
        vault::list_tree(&active)
    }

    pub fn read_doc(&self, vault: &str, path: &str) -> Result<vault::DocPayload, String> {
        let active = self.active_vault.verify(vault)?;
        vault::read_doc(&active, path)
    }

    pub fn write_doc(
        &self,
        vault: &str,
        path: &str,
        content: &str,
        expected_hash: Option<&str>,
    ) -> Result<vault::WriteResult, String> {
        let active = self.active_vault.verify(vault)?;
        if let Ok(target) = paths::resolve_vault_path(Path::new(&active), path) {
            self.watcher.expect_self_write(&target, None);
        }
        let (result, abs) = vault::write_doc(&active, path, content, expected_hash)?;
        self.watcher
            .expect_self_write(&abs, Some(result.content_hash.clone()));
        self.search_index
            .upsert_doc(result.path.clone(), content.to_string(), result.mtime_ms);
        Ok(result)
    }

    pub fn create_doc(
        &self,
        vault: &str,
        path: &str,
        initial_content: Option<&str>,
    ) -> Result<vault::DocPayload, String> {
        let active = self.active_vault.verify(vault)?;
        let content = initial_content.unwrap_or_default();
        let (payload, abs) = vault::create_file(&active, path, content)?;
        self.watcher
            .expect_self_write(&abs, Some(payload.content_hash.clone()));
        self.search_index.upsert_doc(
            payload.path.clone(),
            payload.content.clone(),
            payload.mtime_ms,
        );
        Ok(payload)
    }

    pub fn create_folder(&self, vault: &str, path: &str) -> Result<String, String> {
        let active = self.active_vault.verify(vault)?;
        if let Ok(target) = paths::resolve_vault_path(Path::new(&active), path) {
            self.watcher.expect_self_write(&target, None);
        }
        let (created, abs) = vault::create_folder(&active, path)?;
        self.watcher.expect_self_write(&abs, None);
        Ok(created)
    }

    pub fn rename_entry(
        &self,
        vault: &str,
        old_path: &str,
        new_path: &str,
    ) -> Result<String, String> {
        let active = self.active_vault.verify(vault)?;
        if let Ok(old_target) = paths::resolve_vault_path(Path::new(&active), old_path) {
            self.watcher.expect_self_write(&old_target, None);
        }
        if let Ok(new_target) = paths::resolve_vault_path(Path::new(&active), new_path) {
            self.watcher.expect_self_write(&new_target, None);
        }
        let (renamed, old_abs, new_abs) = vault::rename_entry(&active, old_path, new_path)?;
        let old_norm = paths::normalize_rel_posix(old_path)?;
        self.watcher.expect_self_write(&old_abs, None);
        self.watcher.expect_self_write(&new_abs, None);
        self.search_index.rename_path(&old_norm, &renamed);
        Ok(renamed)
    }

    pub fn delete_entry(&self, vault: &str, path: &str) -> Result<(), String> {
        self.delete_entry_with(vault, path, vault::move_to_os_trash)
    }

    pub fn delete_entry_with<F>(&self, vault: &str, path: &str, remover: F) -> Result<(), String>
    where
        F: FnOnce(&Path) -> Result<(), String>,
    {
        let active = self.active_vault.verify(vault)?;
        let norm = paths::normalize_rel_posix(path)?;
        if let Ok(target) = paths::resolve_vault_path(Path::new(&active), &norm) {
            self.watcher.expect_self_write(&target, None);
        }
        let abs = vault::delete_entry_with(&active, &norm, remover)?;
        self.watcher.expect_self_write(&abs, None);
        self.search_index.remove_path(&norm);
        Ok(())
    }

    pub fn save_asset(
        &self,
        vault: &str,
        doc_path: &str,
        base64_data: &str,
        ext: &str,
    ) -> Result<String, String> {
        let active = self.active_vault.verify(vault)?;
        let (markdown_rel, abs) = assets::save_asset(&active, doc_path, base64_data, ext)?;
        self.watcher.expect_self_write(&abs, None);
        Ok(markdown_rel)
    }

    pub fn search_docs(&self, query: &str, limit: usize) -> Vec<index::SearchHit> {
        self.search_index.search(query, limit)
    }
}

fn verify_active_vault(active: &ActiveVault, requested: &str) -> Result<String, String> {
    let guard = active
        .0
        .lock()
        .map_err(|_| "active vault state lock poisoned".to_string())?;
    let current = guard
        .as_deref()
        .ok_or_else(|| "no active vault is open".to_string())?;
    let canonical_req = paths::canonicalize_clean(Path::new(requested))
        .map_err(|err| format!("failed to resolve vault path: {err}"))?;
    let canonical_str = canonical_req
        .to_str()
        .ok_or_else(|| "vault path contains invalid UTF-8".to_string())?;
    if canonical_str != current {
        return Err("requested path does not match active vault".to_string());
    }
    Ok(current.to_string())
}

fn allow_vault_assets(app: &tauri::AppHandle, vault_path: &str) {
    let _ = app
        .asset_protocol_scope()
        .allow_directory(PathBuf::from(vault_path), true);
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapPayload {
    pub recent_vaults: Vec<String>,
    pub vault: Option<vault::VaultInfo>,
    pub tree: Vec<vault::TreeNode>,
    pub open_tabs: Vec<String>,
    pub active_doc: Option<vault::DocPayload>,
    pub rust_elapsed_ms: u64,
}

#[derive(Default)]
struct StartupPrefetch(Mutex<Option<tauri::async_runtime::JoinHandle<BootstrapPayload>>>);

#[derive(Default, Clone)]
struct BackupRunLock(Arc<Mutex<()>>);

fn spawn_vault_watcher(
    app: tauri::AppHandle,
    session: WorkspaceSession,
    canonical: PathBuf,
    generation: u64,
) {
    std::thread::spawn(move || {
        if !session.search_index.is_current_gen(generation) {
            return;
        }
        session
            .watcher
            .watch(app, session.search_index.clone(), canonical);
    });
}

fn compute_bootstrap(app: &tauri::AppHandle, session: &WorkspaceSession) -> BootstrapPayload {
    let started = Instant::now();
    let cfg = config::load(app);
    let recent_vaults: Vec<String> = cfg
        .recent_vaults
        .into_iter()
        .filter(|path| Path::new(path).is_dir())
        .collect();

    let Some(first_vault) = recent_vaults.first().cloned() else {
        return BootstrapPayload {
            recent_vaults,
            vault: None,
            tree: Vec::new(),
            open_tabs: Vec::new(),
            active_doc: None,
            rust_elapsed_ms: started.elapsed().as_millis() as u64,
        };
    };

    let Ok((info, canonical, generation)) = session.open_vault_fast(&first_vault) else {
        return BootstrapPayload {
            recent_vaults,
            vault: None,
            tree: Vec::new(),
            open_tabs: Vec::new(),
            active_doc: None,
            rust_elapsed_ms: started.elapsed().as_millis() as u64,
        };
    };

    allow_vault_assets(app, &info.path);
    spawn_vault_watcher(app.clone(), session.clone(), canonical, generation);

    let tree = vault::list_tree(&info.path).unwrap_or_default();
    let saved_tabs = cfg.open_tabs.get(&info.path).cloned().unwrap_or_default();
    let last_doc = cfg.last_docs.get(&info.path).cloned();

    let mut open_tabs: Vec<String> = Vec::new();
    for tab_path in saved_tabs {
        if vault::tree_contains_file(&tree, &tab_path) && !open_tabs.contains(&tab_path) {
            open_tabs.push(tab_path);
        }
    }
    if let Some(ref last) = last_doc {
        if vault::tree_contains_file(&tree, last) && !open_tabs.contains(last) {
            open_tabs.push(last.clone());
        }
    }

    let active_path = last_doc
        .filter(|p| open_tabs.contains(p))
        .or_else(|| open_tabs.first().cloned())
        .or_else(|| {
            let first = vault::find_first_file(&tree)?;
            open_tabs.push(first.clone());
            Some(first)
        });

    let active_doc = active_path
        .as_deref()
        .and_then(|rel| vault::read_doc(&info.path, rel).ok());

    BootstrapPayload {
        recent_vaults,
        vault: Some(info),
        tree,
        open_tabs,
        active_doc,
        rust_elapsed_ms: started.elapsed().as_millis() as u64,
    }
}

#[tauri::command]
async fn vault_bootstrap(
    app: tauri::AppHandle,
    session: tauri::State<'_, WorkspaceSession>,
    prefetch: tauri::State<'_, StartupPrefetch>,
) -> Result<BootstrapPayload, String> {
    let handle = prefetch.0.lock().ok().and_then(|mut slot| slot.take());

    if let Some(handle) = handle {
        if let Ok(payload) = handle.await {
            return Ok(payload);
        }
    }

    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || compute_bootstrap(&app, &session))
        .await
        .map_err(|err| err.to_string())
}

#[tauri::command]
async fn vault_open(
    app: tauri::AppHandle,
    session: tauri::State<'_, WorkspaceSession>,
    path: String,
) -> Result<vault::VaultInfo, String> {
    let session = session.inner().clone();

    tauri::async_runtime::spawn_blocking(move || {
        let (info, canonical, generation) = session.open_vault_fast(&path)?;
        config::record_recent_vault(&app, &info.path);
        allow_vault_assets(&app, &info.path);
        spawn_vault_watcher(app, session, canonical, generation);
        Ok(info)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn vault_recent(app: tauri::AppHandle) -> Vec<String> {
    tauri::async_runtime::spawn_blocking(move || {
        config::load(&app)
            .recent_vaults
            .into_iter()
            .filter(|path| Path::new(path).is_dir())
            .collect()
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
async fn vault_get_last_doc(
    app: tauri::AppHandle,
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
) -> Result<Option<String>, String> {
    let active_vault = session.active_vault.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let active = active_vault.verify(&vault).ok()?;
        config::get_last_doc(&app, &active)
    })
    .await
    .map_err(|err| err.to_string())
}

#[tauri::command]
async fn vault_set_last_doc(
    app: tauri::AppHandle,
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    path: Option<String>,
) -> Result<(), String> {
    let active_vault = session.active_vault.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Ok(active) = active_vault.verify(&vault) {
            config::set_last_doc(&app, &active, path);
        }
    })
    .await
    .map_err(|err| err.to_string())
}

#[tauri::command]
async fn vault_get_open_tabs(
    app: tauri::AppHandle,
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
) -> Result<Vec<String>, String> {
    let active_vault = session.active_vault.clone();
    tauri::async_runtime::spawn_blocking(move || {
        active_vault
            .verify(&vault)
            .map(|active| config::get_open_tabs(&app, &active))
            .unwrap_or_default()
    })
    .await
    .map_err(|err| err.to_string())
}

#[tauri::command]
async fn vault_set_open_tabs(
    app: tauri::AppHandle,
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    paths: Vec<String>,
) -> Result<(), String> {
    let active_vault = session.active_vault.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Ok(active) = active_vault.verify(&vault) {
            config::set_open_tabs(&app, &active, paths);
        }
    })
    .await
    .map_err(|err| err.to_string())
}

#[tauri::command]
async fn vault_list_tree(
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
) -> Result<Vec<vault::TreeNode>, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || session.list_tree(&vault))
        .await
        .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn doc_read(
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    path: String,
) -> Result<vault::DocPayload, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || session.read_doc(&vault, &path))
        .await
        .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn doc_write(
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    path: String,
    content: String,
    expected_hash: Option<String>,
) -> Result<vault::WriteResult, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        session.write_doc(&vault, &path, &content, expected_hash.as_deref())
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn doc_create(
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    path: String,
    initial_content: Option<String>,
) -> Result<vault::DocPayload, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        session.create_doc(&vault, &path, initial_content.as_deref())
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn folder_create(
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    path: String,
) -> Result<String, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || session.create_folder(&vault, &path))
        .await
        .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn entry_rename(
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    old_path: String,
    new_path: String,
) -> Result<String, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || session.rename_entry(&vault, &old_path, &new_path))
        .await
        .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn entry_delete(
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    path: String,
) -> Result<(), String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || session.delete_entry(&vault, &path))
        .await
        .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn entry_reveal(
    app: tauri::AppHandle,
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    path: Option<String>,
) -> Result<(), String> {
    let active_vault = session.active_vault.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let active = active_vault.verify(&vault)?;
        let target = match path.as_deref() {
            Some(rel) if !rel.is_empty() => paths::resolve_vault_path(Path::new(&active), rel)?,
            _ => paths::canonicalize_clean(Path::new(&active))?,
        };
        app.opener()
            .reveal_item_in_dir(&target)
            .map_err(|err| err.to_string())
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn asset_save(
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    doc_path: String,
    data: String,
    ext: String,
) -> Result<String, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || session.save_asset(&vault, &doc_path, &data, &ext))
        .await
        .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn search_docs(
    session: tauri::State<'_, WorkspaceSession>,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<index::SearchHit>, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || session.search_docs(&query, limit.unwrap_or(30)))
        .await
        .map_err(|err| err.to_string())
}

pub const RELEASES_LATEST_URL: &str = "https://github.com/hstarorg/Inkstone/releases/latest";

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCapability {
    pub current_version: String,
    pub mode: String,
    pub release_url: String,
}

/// All desktop platforms attempt verified in-place updates first and fall back
/// to opening GitHub Releases in the browser if download or installation fails.
pub fn resolve_update_mode(target_os: &str, _has_appimage_env: bool) -> &'static str {
    match target_os {
        "macos" | "windows" | "linux" => "install",
        _ => "download",
    }
}

#[cfg(target_os = "macos")]
fn configure_macos_unified_toolbar(window: &tauri::WebviewWindow) {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSToolbar, NSWindow, NSWindowToolbarStyle};
    use objc2_foundation::ns_string;

    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    let Ok(ns_win_ptr) = window.ns_window() else {
        return;
    };
    if ns_win_ptr.is_null() {
        return;
    }
    // SAFETY: `window.ns_window()` yields a valid `NSWindow*` on the AppKit main thread.
    let ns_window = unsafe { &*(ns_win_ptr as *const NSWindow) };
    let toolbar = NSToolbar::initWithIdentifier(mtm.alloc(), ns_string!("InkstoneUnifiedToolbar"));
    toolbar.setAllowsUserCustomization(false);
    toolbar.setAllowsDisplayModeCustomization(false);
    ns_window.setToolbar(Some(&toolbar));
    ns_window.setToolbarStyle(NSWindowToolbarStyle::UnifiedCompact);
}

#[tauri::command]
async fn app_set_window_theme(
    app: tauri::AppHandle,
    theme: String,
    follow_system: Option<bool>,
) -> Result<(), String> {
    let follow = follow_system.unwrap_or(false);
    if let Some(window) = app.get_webview_window("main") {
        let native_theme = config::resolve_native_window_theme(Some(&theme), follow);
        let _ = window.set_theme(native_theme);
        let system_dark = matches!(window.theme(), Ok(tauri::Theme::Dark));
        let (r, g, b) = config::theme_background_rgb(Some(&theme), system_dark);
        let _ = window.set_background_color(Some(tauri::window::Color(r, g, b, 255)));
    }
    tauri::async_runtime::spawn_blocking(move || {
        config::set_window_theme(&app, &theme, follow);
    })
    .await
    .map_err(|err| err.to_string())
}

#[tauri::command]
fn app_update_capability(app: tauri::AppHandle) -> UpdateCapability {
    let has_appimage_env = std::env::var_os("APPIMAGE").is_some();
    UpdateCapability {
        current_version: app.package_info().version.to_string(),
        mode: resolve_update_mode(std::env::consts::OS, has_appimage_env).to_string(),
        release_url: RELEASES_LATEST_URL.to_string(),
    }
}

#[tauri::command]
async fn backup_get_settings(app: tauri::AppHandle) -> Result<backup::BackupSettings, String> {
    tauri::async_runtime::spawn_blocking(move || config::get_backup_settings(&app))
        .await
        .map_err(|err| err.to_string())
}

#[tauri::command]
async fn backup_set_settings(
    app: tauri::AppHandle,
    session: tauri::State<'_, WorkspaceSession>,
    settings: backup::BackupSettings,
) -> Result<backup::BackupSettings, String> {
    let active_vault = session.active_vault.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let sanitized = settings.sanitized();
        if let Some(custom) = sanitized.custom_directory.as_deref() {
            let custom_path = Path::new(custom);
            if !custom_path.is_absolute() {
                return Err("backup directory must be an absolute path".to_string());
            }
            if let Ok(guard) = active_vault.0.lock() {
                if let Some(current_vault) = guard.as_deref() {
                    if let Ok(canonical_vault) = paths::canonicalize_clean(Path::new(current_vault))
                    {
                        backup::validate_backup_dir_outside_vault(&canonical_vault, custom_path)?;
                    }
                }
            }
        }
        Ok(config::set_backup_settings(&app, sanitized))
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
fn backup_default_excludes() -> Vec<String> {
    backup::default_exclude_patterns()
}

#[tauri::command]
async fn backup_get_vault_status(
    app: tauri::AppHandle,
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
) -> Result<backup::VaultBackupStatus, String> {
    let active_vault = session.active_vault.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let active = active_vault.verify(&vault)?;
        let default_root = config::default_backups_root(&app)?;
        let settings = config::get_backup_settings(&app);
        let last_record = config::get_vault_backup_record(&app, &active);
        backup::inspect_vault_backup_status(&active, &default_root, &settings, last_record)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn backup_run(
    app: tauri::AppHandle,
    session: tauri::State<'_, WorkspaceSession>,
    run_lock: tauri::State<'_, BackupRunLock>,
    vault: String,
    trigger: Option<String>,
) -> Result<backup::BackupRunResult, String> {
    let active_vault = session.active_vault.clone();
    let lock = run_lock.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock
            .0
            .lock()
            .map_err(|_| "backup execution lock poisoned".to_string())?;
        let active = active_vault.verify(&vault)?;
        let default_root = config::default_backups_root(&app)?;
        let settings = config::get_backup_settings(&app);
        let prev = config::get_vault_backup_record(&app, &active);
        let mode = match trigger.as_deref() {
            Some("scheduled") => backup::BackupTrigger::Scheduled,
            Some("exit") => backup::BackupTrigger::ExitOrSwitch,
            _ => backup::BackupTrigger::Manual,
        };
        let res = backup::execute_vault_backup(
            &active,
            &default_root,
            &settings,
            prev.as_ref(),
            mode,
            None,
        )?;
        if res.performed {
            if let Some(ref record) = res.record {
                config::set_vault_backup_record(&app, &active, record.clone());
            }
        }
        Ok(res)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn backup_reveal_dir(
    app: tauri::AppHandle,
    session: tauri::State<'_, WorkspaceSession>,
    vault: Option<String>,
) -> Result<(), String> {
    let active_vault = session.active_vault.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let default_root = config::default_backups_root(&app)?;
        let settings = config::get_backup_settings(&app);
        let target_dir = if let Some(req_vault) = vault {
            let active = active_vault.verify(&req_vault)?;
            let canonical_vault = paths::canonicalize_clean(Path::new(&active))?;
            let (dir, _) = backup::resolve_vault_backup_directory(
                &canonical_vault,
                &default_root,
                settings.custom_directory.as_deref(),
            )?;
            dir
        } else if let Some(custom) = settings.custom_directory.as_deref() {
            PathBuf::from(custom)
        } else {
            default_root
        };

        std::fs::create_dir_all(&target_dir)
            .map_err(|err| format!("failed to open backup directory: {err}"))?;
        let target_str = target_dir
            .to_str()
            .ok_or_else(|| "backup directory path contains invalid UTF-8".to_string())?;
        app.opener()
            .open_path(target_str, None::<&str>)
            .map_err(|err| err.to_string())
    })
    .await
    .map_err(|err| err.to_string())?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init());

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());

    #[cfg(feature = "e2e-webdriver")]
    let builder = builder.plugin(tauri_plugin_wdio_webdriver::init());

    builder
        .manage(WorkspaceSession::default())
        .manage(StartupPrefetch::default())
        .manage(BackupRunLock::default())
        .setup(|app| {
            let handle = app.handle().clone();
            // Paint the native window with the persisted theme color and show it immediately
            // so the window appears alongside the Dock icon with zero white flash.
            let cfg = config::load(&handle);
            if let Some(window) = app.get_webview_window("main") {
                #[cfg(target_os = "macos")]
                configure_macos_unified_toolbar(&window);

                let native_theme = config::resolve_native_window_theme(
                    cfg.window_theme.as_deref(),
                    cfg.window_follow_system,
                );
                let _ = window.set_theme(native_theme);
                let system_dark = matches!(window.theme(), Ok(tauri::Theme::Dark));
                let (r, g, b) =
                    config::theme_background_rgb(cfg.window_theme.as_deref(), system_dark);
                let _ = window.set_background_color(Some(tauri::window::Color(r, g, b, 255)));
                let _ = window.show();
            }

            let session = app.state::<WorkspaceSession>().inner().clone();
            let prefetch_task =
                tauri::async_runtime::spawn_blocking(move || compute_bootstrap(&handle, &session));
            if let Ok(mut slot) = app.state::<StartupPrefetch>().0.lock() {
                *slot = Some(prefetch_task);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            vault_bootstrap,
            vault_open,
            vault_recent,
            vault_get_last_doc,
            vault_set_last_doc,
            vault_get_open_tabs,
            vault_set_open_tabs,
            vault_list_tree,
            doc_read,
            doc_write,
            doc_create,
            folder_create,
            entry_rename,
            entry_delete,
            entry_reveal,
            asset_save,
            search_docs,
            app_set_window_theme,
            app_update_capability,
            backup_get_settings,
            backup_set_settings,
            backup_default_excludes,
            backup_get_vault_status,
            backup_run,
            backup_reveal_dir,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
