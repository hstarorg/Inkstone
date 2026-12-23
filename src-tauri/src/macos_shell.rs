pub(crate) fn build_macos_menu(
    app: &tauri::AppHandle,
) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{
        AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu, WINDOW_SUBMENU_ID,
    };

    let pkg_info = app.package_info();
    let config = app.config();
    let about_metadata = AboutMetadata {
        name: Some(pkg_info.name.clone()),
        version: Some(pkg_info.version.to_string()),
        copyright: config.bundle.copyright.clone(),
        authors: config.bundle.publisher.clone().map(|p| vec![p]),
        website: config.bundle.homepage.clone(),
        ..Default::default()
    };

    let app_submenu = Submenu::with_items(
        app,
        pkg_info.name.clone(),
        true,
        &[
            &PredefinedMenuItem::about(app, None, Some(about_metadata))?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(
                app,
                "preferences",
                "Preferences…",
                true,
                Some("CmdOrCtrl+,"),
            )?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, None)?,
        ],
    )?;

    let file_submenu = Submenu::with_items(
        app,
        "File",
        true,
        &[
            &MenuItem::with_id(app, "new_note", "New Note", true, Some("CmdOrCtrl+N"))?,
            &MenuItem::with_id(app, "new_tab", "New Tab", true, Some("CmdOrCtrl+T"))?,
            &MenuItem::with_id(app, "open_folder", "Open Folder…", true, None::<&str>)?,
            &MenuItem::with_id(app, "manage_vaults", "Manage Vaults…", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "save", "Save", true, Some("CmdOrCtrl+S"))?,
            &MenuItem::with_id(
                app,
                "version_history",
                "Version History…",
                true,
                None::<&str>,
            )?,
            &PredefinedMenuItem::separator(app)?,
            // Replace Tauri's stock `PredefinedMenuItem::close_window` so `Cmd+W` closes the active
            // document tab first and only hides the window to the Dock when no tabs are open.
            &MenuItem::with_id(
                app,
                "close_tab_or_window",
                "Close Tab",
                true,
                Some("CmdOrCtrl+W"),
            )?,
        ],
    )?;

    let edit_submenu = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            // Route `Cmd+A` to the frontend so code blocks run two-stage Select All instead of
            // AppKit invoking WebKit's root `selectAll:` across the entire ProseMirror document.
            &MenuItem::with_id(app, "select_all", "Select All", true, Some("CmdOrCtrl+A"))?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(
                app,
                "search_notes",
                "Search Notes…",
                true,
                Some("CmdOrCtrl+K"),
            )?,
            &MenuItem::with_id(
                app,
                "find_in_note",
                "Find in Note…",
                true,
                Some("CmdOrCtrl+F"),
            )?,
        ],
    )?;

    let view_submenu = Submenu::with_items(
        app,
        "View",
        true,
        &[
            &MenuItem::with_id(app, "toggle_sidebar", "Toggle Sidebar", true, None::<&str>)?,
            &MenuItem::with_id(app, "toggle_outline", "Toggle Outline", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(
                app,
                "toggle_view_mode",
                "Toggle Edit / Source View",
                true,
                None::<&str>,
            )?,
            &MenuItem::with_id(app, "toggle_lock", "Lock / Unlock Note", true, None::<&str>)?,
            &MenuItem::with_id(app, "toggle_zen", "Expanded Editor", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::fullscreen(app, None)?,
        ],
    )?;

    // Omit `PredefinedMenuItem::close_window` here as well so AppKit never binds `Cmd+W` to native window close.
    let window_submenu = Submenu::with_id_and_items(
        app,
        WINDOW_SUBMENU_ID,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::bring_all_to_front(app, None)?,
        ],
    )?;

    Menu::with_items(
        app,
        &[
            &app_submenu,
            &file_submenu,
            &edit_submenu,
            &view_submenu,
            &window_submenu,
        ],
    )
}

pub(crate) fn configure_macos_unified_toolbar(window: &tauri::WebviewWindow) {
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
