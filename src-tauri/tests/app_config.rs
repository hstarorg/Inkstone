use inkstone_lib::config::{resolve_native_window_theme, ConfigStore};
use std::fs;

#[test]
fn persists_recent_vaults_last_doc_and_open_tabs_outside_vaults() {
    let config_dir = tempfile::tempdir().unwrap();
    let config_path = config_dir.path().join("inkstone/config.json");

    let vault_1 = tempfile::tempdir().unwrap();
    let vault_2 = tempfile::tempdir().unwrap();
    let v1 = vault_1.path().to_str().unwrap().to_string();
    let v2 = vault_2.path().to_str().unwrap().to_string();

    {
        let store = ConfigStore::new(config_path.clone());
        store.record_recent_vault(&v1);
        store.record_recent_vault(&v2);
        // Re-opening v1 moves it to the front without duplicating.
        store.record_recent_vault(&v1);

        store.set_last_doc(&v1, Some("notes/today.md".to_string()));
        store.set_open_tabs(
            &v1,
            vec!["README.md".to_string(), "notes/today.md".to_string()],
        );
    }

    // Reload from disk in a fresh ConfigStore instance to verify persistence.
    let reloaded = ConfigStore::new(config_path.clone());
    assert_eq!(
        reloaded.recent_existing_vaults(),
        vec![v1.clone(), v2.clone()]
    );
    assert_eq!(
        reloaded.get_last_doc(&v1),
        Some("notes/today.md".to_string())
    );
    assert_eq!(
        reloaded.get_open_tabs(&v1),
        vec!["README.md".to_string(), "notes/today.md".to_string()]
    );

    // Clearing tabs and last doc removes stale entries cleanly.
    reloaded.set_open_tabs(&v1, Vec::new());
    reloaded.set_last_doc(&v1, None);
    assert!(reloaded.get_open_tabs(&v1).is_empty());
    assert_eq!(reloaded.get_last_doc(&v1), None);

    // Deleted vault directories are filtered out of `recent_existing_vaults`.
    drop(vault_2);
    assert_eq!(reloaded.recent_existing_vaults(), vec![v1]);

    // Zero-intrusion check: vault directory itself remains completely empty.
    assert_eq!(fs::read_dir(vault_1.path()).unwrap().count(), 0);
}

#[test]
fn removes_recent_vault_non_destructively_and_tracks_closed_vault_state() {
    let config_dir = tempfile::tempdir().unwrap();
    let config_path = config_dir.path().join("inkstone/config.json");

    let vault_1 = tempfile::tempdir().unwrap();
    let vault_2 = tempfile::tempdir().unwrap();
    let note_in_v1 = vault_1.path().join("keep-me.md");
    fs::write(&note_in_v1, "# Untouched\n").unwrap();

    let v1 = inkstone_lib::paths::canonicalize_clean(vault_1.path())
        .unwrap()
        .to_str()
        .unwrap()
        .to_string();
    let v2 = inkstone_lib::paths::canonicalize_clean(vault_2.path())
        .unwrap()
        .to_str()
        .unwrap()
        .to_string();

    let store = ConfigStore::new(config_path.clone());
    store.record_recent_vault(&v1);
    store.record_recent_vault(&v2);
    store.set_last_doc(&v1, Some("keep-me.md".to_string()));
    store.set_open_tabs(&v1, vec!["keep-me.md".to_string()]);

    let remaining = store.remove_recent_vault(&v1);
    assert_eq!(remaining, vec![v2.clone()]);
    assert_eq!(store.get_last_doc(&v1), None);
    assert!(store.get_open_tabs(&v1).is_empty());
    assert_eq!(fs::read_to_string(&note_in_v1).unwrap(), "# Untouched\n");

    store.set_active_vault_closed(true);
    let reloaded = ConfigStore::new(config_path);
    assert!(reloaded.load().active_vault_closed);
    assert_eq!(reloaded.recent_existing_vaults(), vec![v2.clone()]);

    reloaded.record_recent_vault(&v2);
    assert!(!reloaded.load().active_vault_closed);
}

#[test]
fn rekeys_last_doc_open_tabs_and_backup_records_across_equivalent_vault_paths() {
    let config_dir = tempfile::tempdir().unwrap();
    let config_path = config_dir.path().join("config.json");
    let vault_dir = tempfile::tempdir().unwrap();
    let canonical = inkstone_lib::paths::canonicalize_clean(vault_dir.path())
        .unwrap()
        .to_str()
        .unwrap()
        .to_string();
    let with_trailing_slash = format!("{canonical}/");

    let store = ConfigStore::new(config_path);
    store.record_recent_vault(&with_trailing_slash);
    store.set_last_doc(&with_trailing_slash, Some("notes/a.md".to_string()));
    store.set_open_tabs(&with_trailing_slash, vec!["notes/a.md".to_string()]);
    let sample_record = inkstone_lib::backup::VaultBackupRecord {
        last_backup_at_ms: 1_765_900_000_000,
        last_manifest_hash: "abc123".to_string(),
        last_archive_path: "/tmp/archive.zip".to_string(),
        last_file_count: 1,
        last_size_bytes: 128,
    };
    store.set_vault_backup_record(&with_trailing_slash, sample_record.clone());

    store.record_recent_vault(&canonical);
    assert_eq!(store.load().recent_vaults, vec![canonical.clone()]);
    assert_eq!(
        store.get_last_doc(&canonical),
        Some("notes/a.md".to_string())
    );
    assert_eq!(
        store.get_open_tabs(&canonical),
        vec!["notes/a.md".to_string()]
    );
    assert_eq!(
        store.get_vault_backup_record(&canonical),
        Some(sample_record)
    );
}

#[test]
fn caps_recent_vaults_at_ten_and_never_overwrites_corrupted_config_file() {
    let config_dir = tempfile::tempdir().unwrap();
    let config_path = config_dir.path().join("config.json");

    let store = ConfigStore::new(config_path.clone());
    for i in 0..15 {
        store.record_recent_vault(&format!("/tmp/vault-{i}"));
    }
    let loaded = store.load();
    assert_eq!(loaded.recent_vaults.len(), 10);
    assert_eq!(loaded.recent_vaults[0], "/tmp/vault-14");
    assert_eq!(loaded.recent_vaults[9], "/tmp/vault-5");

    // Simulate user-corrupted JSON on disk: ConfigStore must fall back in memory without clobbering disk.
    let corrupted_path = config_dir.path().join("corrupted.json");
    let raw_corrupted = b"{ invalid json // user hand-edit ";
    fs::write(&corrupted_path, raw_corrupted).unwrap();

    let safe_store = ConfigStore::new(corrupted_path.clone());
    assert!(safe_store.load().recent_vaults.is_empty());
    safe_store.record_recent_vault("/tmp/new-vault");
    assert_eq!(fs::read(&corrupted_path).unwrap(), raw_corrupted);
}

#[test]
fn resolves_native_window_theme_appearance_for_pinned_and_follow_system_modes() {
    assert_eq!(
        resolve_native_window_theme(Some("xuan"), false),
        Some(tauri::Theme::Light)
    );
    assert_eq!(
        resolve_native_window_theme(Some("porcelain"), false),
        Some(tauri::Theme::Light)
    );
    assert_eq!(
        resolve_native_window_theme(Some("slate"), false),
        Some(tauri::Theme::Dark)
    );
    assert_eq!(
        resolve_native_window_theme(Some("sumi"), false),
        Some(tauri::Theme::Dark)
    );
    assert_eq!(resolve_native_window_theme(Some("xuan"), true), None);
    assert_eq!(resolve_native_window_theme(Some("sumi"), true), None);
}
