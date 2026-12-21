use crate::{config, paths, session::WorkspaceSession, vault};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultSessionSnapshot {
    pub recent_vaults: Vec<String>,
    pub vault: Option<vault::VaultInfo>,
    pub tree: Vec<vault::TreeNode>,
    pub open_tabs: Vec<String>,
    pub active_doc: Option<vault::DocPayload>,
    pub rust_elapsed_ms: u64,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoveRecentVaultResult {
    pub session_changed: bool,
    pub recent_vaults: Vec<String>,
    pub snapshot: Option<VaultSessionSnapshot>,
}

type PrefetchJoinHandle = tauri::async_runtime::JoinHandle<Option<VaultSessionSnapshot>>;

struct PrefetchTask {
    handle: Option<PrefetchJoinHandle>,
    cancelled: Arc<AtomicBool>,
}

impl Default for PrefetchTask {
    fn default() -> Self {
        Self {
            handle: None,
            cancelled: Arc::new(AtomicBool::new(false)),
        }
    }
}

#[derive(Default)]
pub(crate) struct StartupPrefetch {
    task: Mutex<PrefetchTask>,
    initial_load_seen: AtomicBool,
}

impl StartupPrefetch {
    pub(crate) fn begin(&self) -> Arc<AtomicBool> {
        let token = Arc::new(AtomicBool::new(false));
        if let Ok(mut guard) = self.task.lock() {
            guard.cancelled.store(true, Ordering::SeqCst);
            guard.handle = None;
            guard.cancelled = token.clone();
        }
        token
    }

    pub(crate) fn attach_handle(&self, token: &Arc<AtomicBool>, handle: PrefetchJoinHandle) {
        if let Ok(mut guard) = self.task.lock() {
            if Arc::ptr_eq(&guard.cancelled, token) {
                guard.handle = Some(handle);
            }
        }
    }

    fn take_handle(&self) -> Option<(PrefetchJoinHandle, Arc<AtomicBool>)> {
        self.initial_load_seen.store(true, Ordering::SeqCst);
        let mut guard = self.task.lock().ok()?;
        let handle = guard.handle.take()?;
        Some((handle, guard.cancelled.clone()))
    }

    pub(crate) fn cancel(&self) {
        if let Ok(guard) = self.task.lock() {
            guard.cancelled.store(true, Ordering::SeqCst);
        }
    }

    pub(crate) fn on_page_load_started(&self) {
        if self.initial_load_seen.swap(true, Ordering::SeqCst) {
            if let Ok(mut guard) = self.task.lock() {
                guard.cancelled.store(true, Ordering::SeqCst);
                guard.handle = None;
            }
        }
    }
}

fn allow_vault_assets(app: &tauri::AppHandle, vault_path: &str) {
    let _ = app
        .asset_protocol_scope()
        .allow_directory(PathBuf::from(vault_path), true);
}

fn spawn_vault_watcher(
    app: tauri::AppHandle,
    session: WorkspaceSession,
    canonical: PathBuf,
    generation: u64,
) {
    if !session.search_index.is_current_gen(generation) {
        return;
    }
    let watch_gen = session.watcher.begin_watch();
    std::thread::spawn(move || {
        if !session.search_index.is_current_gen(generation)
            || !session.watcher.is_current_gen(watch_gen)
        {
            return;
        }
        let hook = session.history_hook();
        session.watcher.watch_for_generation(
            watch_gen,
            app,
            session.search_index.clone(),
            hook,
            canonical,
        );
    });
}

fn load_existing_recent_vaults(config_store: &config::ConfigStore) -> Vec<String> {
    let mut out = Vec::new();
    for raw in config_store.load().recent_vaults {
        let Ok(canonical) = paths::canonicalize_clean(Path::new(&raw)) else {
            continue;
        };
        if !canonical.is_dir() {
            continue;
        }
        let Some(canon_str) = canonical.to_str() else {
            continue;
        };
        if !out.iter().any(|existing| existing == canon_str) {
            out.push(canon_str.to_string());
        }
    }
    out
}

fn empty_vault_snapshot(recent_vaults: Vec<String>, started: Instant) -> VaultSessionSnapshot {
    VaultSessionSnapshot {
        recent_vaults,
        vault: None,
        tree: Vec::new(),
        open_tabs: Vec::new(),
        active_doc: None,
        rust_elapsed_ms: started.elapsed().as_millis() as u64,
    }
}

fn finalize_activated_vault(
    app: &tauri::AppHandle,
    session: &WorkspaceSession,
    config_store: &config::ConfigStore,
    info: vault::VaultInfo,
    canonical: PathBuf,
    generation: u64,
    started: Instant,
) -> VaultSessionSnapshot {
    config_store.record_recent_vault(&info.path);
    let recent_vaults = load_existing_recent_vaults(config_store);

    allow_vault_assets(app, &info.path);
    spawn_vault_watcher(app.clone(), session.clone(), canonical, generation);

    let cfg = config_store.load();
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

    let active_doc = active_path.as_deref().and_then(|rel| {
        let (payload, raw_bytes) = vault::read_doc_with_bytes(&info.path, rel).ok()?;
        if let Some(h_root) = session.resolved_history_root() {
            let history = session.history.clone();
            let vault_for_bg = info.path.clone();
            let rel_for_bg = payload.path.clone();
            std::thread::spawn(move || {
                let _ =
                    history.record_baseline(&h_root, &vault_for_bg, &rel_for_bg, &raw_bytes, None);
            });
        }
        Some(payload)
    });

    let resolved_active_path = active_doc.as_ref().map(|doc| doc.path.clone());
    if resolved_active_path.is_none() && active_path.is_some() {
        open_tabs.retain(|p| Some(p.as_str()) != active_path.as_deref());
    }
    config_store.set_open_tabs(&info.path, open_tabs.clone());
    config_store.set_last_doc(&info.path, resolved_active_path);

    VaultSessionSnapshot {
        recent_vaults,
        vault: Some(info),
        tree,
        open_tabs,
        active_doc,
        rust_elapsed_ms: started.elapsed().as_millis() as u64,
    }
}

pub(crate) fn compute_bootstrap_cancellable(
    app: &tauri::AppHandle,
    session: &WorkspaceSession,
    config_store: &config::ConfigStore,
    cancelled: Option<&AtomicBool>,
) -> Option<VaultSessionSnapshot> {
    let is_cancelled = || cancelled.is_some_and(|flag| flag.load(Ordering::SeqCst));
    let _lifecycle = session.lock_lifecycle().ok();
    if is_cancelled() {
        return None;
    }
    let started = Instant::now();
    let cfg = config_store.load();
    let recent_vaults = load_existing_recent_vaults(config_store);

    if cfg.active_vault_closed {
        return (!is_cancelled()).then(|| empty_vault_snapshot(recent_vaults, started));
    }

    for candidate in &recent_vaults {
        if is_cancelled() {
            return None;
        }
        if let Ok((info, canonical, generation)) = session.open_vault_fast(candidate) {
            if is_cancelled() {
                return None;
            }
            return Some(finalize_activated_vault(
                app,
                session,
                config_store,
                info,
                canonical,
                generation,
                started,
            ));
        }
    }

    (!is_cancelled()).then(|| empty_vault_snapshot(recent_vaults, started))
}

#[tauri::command]
pub(crate) async fn vault_bootstrap(
    app: tauri::AppHandle,
    config_store: tauri::State<'_, config::ConfigStore>,
    session: tauri::State<'_, WorkspaceSession>,
    prefetch: tauri::State<'_, StartupPrefetch>,
) -> Result<VaultSessionSnapshot, String> {
    if let Some((handle, cancelled)) = prefetch.take_handle() {
        return match handle.await {
            Ok(Some(payload)) if !cancelled.load(Ordering::SeqCst) => Ok(payload),
            Ok(_) => Err("bootstrap cancelled".to_string()),
            Err(err) => Err(err.to_string()),
        };
    }

    let cancelled = prefetch.begin();
    let store = config_store.inner().clone();
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let token = cancelled;
        compute_bootstrap_cancellable(&app, &session, &store, Some(&token))
            .filter(|_| !token.load(Ordering::SeqCst))
            .ok_or_else(|| "bootstrap cancelled".to_string())
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) async fn vault_open(
    app: tauri::AppHandle,
    config_store: tauri::State<'_, config::ConfigStore>,
    session: tauri::State<'_, WorkspaceSession>,
    prefetch: tauri::State<'_, StartupPrefetch>,
    path: String,
) -> Result<VaultSessionSnapshot, String> {
    prefetch.cancel();
    let store = config_store.inner().clone();
    let session = session.inner().clone();

    tauri::async_runtime::spawn_blocking(move || {
        let _lifecycle = session.lock_lifecycle()?;
        let started = Instant::now();
        let (info, canonical, generation) = session.open_vault_fast(&path)?;
        Ok(finalize_activated_vault(
            &app, &session, &store, info, canonical, generation, started,
        ))
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) async fn vault_create(
    app: tauri::AppHandle,
    config_store: tauri::State<'_, config::ConfigStore>,
    session: tauri::State<'_, WorkspaceSession>,
    prefetch: tauri::State<'_, StartupPrefetch>,
    parent_dir: String,
    name: String,
) -> Result<VaultSessionSnapshot, String> {
    prefetch.cancel();
    let store = config_store.inner().clone();
    let session = session.inner().clone();

    tauri::async_runtime::spawn_blocking(move || {
        let _lifecycle = session.lock_lifecycle()?;
        let started = Instant::now();
        let (info, canonical, generation) = session.create_vault_fast(&parent_dir, &name)?;
        Ok(finalize_activated_vault(
            &app, &session, &store, info, canonical, generation, started,
        ))
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) async fn vault_close(
    config_store: tauri::State<'_, config::ConfigStore>,
    session: tauri::State<'_, WorkspaceSession>,
    prefetch: tauri::State<'_, StartupPrefetch>,
) -> Result<VaultSessionSnapshot, String> {
    prefetch.cancel();
    let store = config_store.inner().clone();
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _lifecycle = session.lock_lifecycle()?;
        let started = Instant::now();
        session.close_vault();
        store.set_active_vault_closed(true);
        let recent_vaults = load_existing_recent_vaults(&store);
        Ok(empty_vault_snapshot(recent_vaults, started))
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) async fn vault_remove_recent(
    app: tauri::AppHandle,
    config_store: tauri::State<'_, config::ConfigStore>,
    session: tauri::State<'_, WorkspaceSession>,
    prefetch: tauri::State<'_, StartupPrefetch>,
    path: String,
) -> Result<RemoveRecentVaultResult, String> {
    prefetch.cancel();
    let store = config_store.inner().clone();
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _lifecycle = session.lock_lifecycle()?;
        let started = Instant::now();
        let target_canonical = paths::canonicalize_clean(Path::new(&path)).ok();
        let clear_removed_previous = |sess: &WorkspaceSession| {
            if let Some(s) = target_canonical.as_ref().and_then(|c| c.to_str()) {
                sess.active_vault.clear_previous_matching(s);
            }
            sess.active_vault.clear_previous_matching(&path);
        };
        clear_removed_previous(&session);
        let was_active = session.active_vault.get().is_some_and(|cur| {
            config::matches_vault_entry(&cur, &path, target_canonical.as_deref())
        });

        let _ = store.remove_recent_vault(&path);
        let recent_vaults = load_existing_recent_vaults(&store);

        if !was_active {
            return Ok(RemoveRecentVaultResult {
                session_changed: false,
                recent_vaults,
                snapshot: None,
            });
        }

        for candidate in &recent_vaults {
            if let Ok((info, canonical, generation)) = session.open_vault_fast(candidate) {
                clear_removed_previous(&session);
                let snap = finalize_activated_vault(
                    &app, &session, &store, info, canonical, generation, started,
                );
                return Ok(RemoveRecentVaultResult {
                    session_changed: true,
                    recent_vaults: snap.recent_vaults.clone(),
                    snapshot: Some(snap),
                });
            }
        }

        session.close_vault();
        clear_removed_previous(&session);
        store.set_active_vault_closed(true);
        let snap = empty_vault_snapshot(recent_vaults.clone(), started);
        Ok(RemoveRecentVaultResult {
            session_changed: true,
            recent_vaults,
            snapshot: Some(snap),
        })
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) async fn vault_reveal(
    app: tauri::AppHandle,
    config_store: tauri::State<'_, config::ConfigStore>,
    session: tauri::State<'_, WorkspaceSession>,
    path: String,
) -> Result<(), String> {
    let store = config_store.inner().clone();
    let active_vault = session.active_vault.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let canonical = paths::canonicalize_clean(Path::new(&path))?;
        if !canonical.is_dir() {
            return Err(format!("path is not a directory: {path}"));
        }
        let is_active = active_vault
            .get()
            .and_then(|cur| paths::canonicalize_clean(Path::new(&cur)).ok())
            .is_some_and(|cur| cur == canonical);
        let is_known_recent = store
            .load()
            .recent_vaults
            .iter()
            .any(|entry| config::matches_vault_entry(entry, &path, Some(&canonical)));
        if !is_active && !is_known_recent {
            return Err("requested path is not a registered vault".to_string());
        }
        app.opener()
            .reveal_item_in_dir(&canonical)
            .map_err(|err| err.to_string())
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) async fn vault_recent(
    config_store: tauri::State<'_, config::ConfigStore>,
) -> Result<Vec<String>, String> {
    let store = config_store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || load_existing_recent_vaults(&store))
        .await
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub(crate) async fn vault_get_last_doc(
    config_store: tauri::State<'_, config::ConfigStore>,
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
) -> Result<Option<String>, String> {
    let store = config_store.inner().clone();
    let active_vault = session.active_vault.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let active = active_vault.verify(&vault).ok()?;
        store.get_last_doc(&active)
    })
    .await
    .map_err(|err| err.to_string())
}

#[tauri::command]
pub(crate) async fn vault_set_last_doc(
    config_store: tauri::State<'_, config::ConfigStore>,
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    path: Option<String>,
) -> Result<(), String> {
    let store = config_store.inner().clone();
    let active_vault = session.active_vault.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Ok(active) = active_vault.verify(&vault) {
            store.set_last_doc(&active, path);
        }
    })
    .await
    .map_err(|err| err.to_string())
}

#[tauri::command]
pub(crate) async fn vault_get_open_tabs(
    config_store: tauri::State<'_, config::ConfigStore>,
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
) -> Result<Vec<String>, String> {
    let store = config_store.inner().clone();
    let active_vault = session.active_vault.clone();
    tauri::async_runtime::spawn_blocking(move || {
        active_vault
            .verify(&vault)
            .map(|active| store.get_open_tabs(&active))
            .unwrap_or_default()
    })
    .await
    .map_err(|err| err.to_string())
}

#[tauri::command]
pub(crate) async fn vault_set_open_tabs(
    config_store: tauri::State<'_, config::ConfigStore>,
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
    paths: Vec<String>,
) -> Result<(), String> {
    let store = config_store.inner().clone();
    let active_vault = session.active_vault.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Ok(active) = active_vault.verify(&vault) {
            store.set_open_tabs(&active, paths);
        }
    })
    .await
    .map_err(|err| err.to_string())
}

#[tauri::command]
pub(crate) async fn vault_list_tree(
    session: tauri::State<'_, WorkspaceSession>,
    vault: String,
) -> Result<Vec<vault::TreeNode>, String> {
    let session = session.inner().clone();
    tauri::async_runtime::spawn_blocking(move || session.list_tree(&vault))
        .await
        .map_err(|err| err.to_string())?
}
