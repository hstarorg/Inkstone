use crate::config;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::Manager;

pub const RELEASES_LATEST_URL: &str = "https://github.com/hstarorg/Inkstone/releases/latest";

#[derive(Default)]
pub(crate) struct QuitGuardState {
    pub(crate) listener_ready: AtomicBool,
    pub(crate) approved: AtomicBool,
    pub(crate) in_flight: AtomicBool,
}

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

#[tauri::command]
pub(crate) async fn app_set_window_theme(
    app: tauri::AppHandle,
    config_store: tauri::State<'_, config::ConfigStore>,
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
    let store = config_store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        store.set_window_theme(&theme, follow);
    })
    .await
    .map_err(|err| err.to_string())
}

#[tauri::command]
pub(crate) fn app_update_capability(app: tauri::AppHandle) -> UpdateCapability {
    let has_appimage_env = std::env::var_os("APPIMAGE").is_some();
    UpdateCapability {
        current_version: app.package_info().version.to_string(),
        mode: resolve_update_mode(std::env::consts::OS, has_appimage_env).to_string(),
        release_url: RELEASES_LATEST_URL.to_string(),
    }
}

#[tauri::command]
pub(crate) fn app_mark_quit_guard_ready(quit_guard: tauri::State<'_, QuitGuardState>) {
    quit_guard.in_flight.store(false, Ordering::SeqCst);
    quit_guard.listener_ready.store(true, Ordering::SeqCst);
}

#[tauri::command]
pub(crate) fn app_unmark_quit_guard_ready(quit_guard: tauri::State<'_, QuitGuardState>) {
    quit_guard.listener_ready.store(false, Ordering::SeqCst);
    quit_guard.in_flight.store(false, Ordering::SeqCst);
}

#[tauri::command]
pub(crate) fn app_confirm_exit(
    app: tauri::AppHandle,
    quit_guard: tauri::State<'_, QuitGuardState>,
) {
    quit_guard.approved.store(true, Ordering::SeqCst);
    quit_guard.in_flight.store(false, Ordering::SeqCst);
    app.exit(0);
}

#[tauri::command]
pub(crate) fn app_cancel_exit(quit_guard: tauri::State<'_, QuitGuardState>) {
    quit_guard.in_flight.store(false, Ordering::SeqCst);
}
