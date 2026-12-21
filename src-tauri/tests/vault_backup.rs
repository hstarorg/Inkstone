use inkstone_lib::backup::{
    default_exclude_patterns, execute_vault_backup, inspect_vault_backup_status,
    list_vault_archives, safe_vault_archive_name, validate_backup_target_path, BackupInterval,
    BackupSettings, BackupTrigger,
};
use inkstone_lib::config::ConfigStore;
use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::Read;
use std::path::Path;
use tempfile::TempDir;
use zip::ZipArchive;

fn read_zip_entries(zip_path: &Path) -> BTreeMap<String, Vec<u8>> {
    let file = File::open(zip_path).expect("open zip file");
    let mut archive = ZipArchive::new(file).expect("parse zip archive");
    let mut entries = BTreeMap::new();
    for idx in 0..archive.len() {
        let mut entry = archive.by_index(idx).expect("zip entry");
        if entry.is_dir() {
            continue;
        }
        let name = entry.name().expect("valid utf8 zip entry name").to_string();
        let mut buf = Vec::new();
        entry.read_to_end(&mut buf).expect("read zip entry");
        entries.insert(name, buf);
    }
    entries
}

#[test]
fn creates_standard_zip_with_default_exclusions_and_zero_vault_intrusion() {
    let tmp = TempDir::new().expect("tempdir");
    let vault_dir = tmp.path().join("MyNotes");
    let backups_root = tmp.path().join("app-data").join("backups");

    fs::create_dir_all(vault_dir.join("projects")).unwrap();
    fs::create_dir_all(vault_dir.join("assets")).unwrap();
    fs::create_dir_all(vault_dir.join("attachments")).unwrap();
    fs::create_dir_all(vault_dir.join(".git/objects")).unwrap();
    fs::create_dir_all(vault_dir.join("node_modules/pkg")).unwrap();
    fs::create_dir_all(vault_dir.join(".venv/lib")).unwrap();

    fs::write(vault_dir.join("README.md"), "# Inkstone\n").unwrap();
    fs::write(vault_dir.join("projects/plan.md"), "## Plan\r\nItem 1\r\n").unwrap();
    fs::write(vault_dir.join("assets/pic.png"), [0x89, b'P', b'N', b'G']).unwrap();
    fs::write(vault_dir.join("attachments/paper.pdf"), b"%PDF-1.7").unwrap();

    // Excluded by default or hardcoded safety floor:
    fs::write(vault_dir.join(".DS_Store"), b"mac-junk").unwrap();
    fs::write(vault_dir.join(".git/objects/aa"), b"git-blob").unwrap();
    fs::write(vault_dir.join("node_modules/pkg/index.js"), b"module").unwrap();
    fs::write(vault_dir.join(".venv/lib/site.py"), b"python").unwrap();
    fs::write(vault_dir.join("debug.log"), b"log-output").unwrap();
    fs::write(
        vault_dir.join("README.md.inkstone-tmp-123"),
        b"partial-atomic-write",
    )
    .unwrap();

    #[cfg(unix)]
    {
        let outside_secret = tmp.path().join("outside-secret.txt");
        fs::write(&outside_secret, b"top-secret").unwrap();
        std::os::unix::fs::symlink(&outside_secret, vault_dir.join("escaped-link.md")).unwrap();
    }

    let vault_entries_before: Vec<_> = fs::read_dir(&vault_dir)
        .unwrap()
        .map(|e| e.unwrap().file_name())
        .collect();

    let settings = BackupSettings::default();
    let res = execute_vault_backup(
        vault_dir.to_str().unwrap(),
        &backups_root,
        &settings,
        None,
        BackupTrigger::Manual,
        Some(1_765_980_000_000),
    )
    .expect("backup succeeds");

    assert!(res.performed);
    let record = res.record.expect("backup record");
    assert_eq!(record.last_file_count, 4);
    assert!(record.last_size_bytes > 0);
    let archive_path = Path::new(&record.last_archive_path);
    assert!(archive_path.is_file());
    assert!(archive_path
        .file_name()
        .unwrap()
        .to_str()
        .unwrap()
        .starts_with("MyNotes-"));

    // Verify zero intrusion inside the user's vault folder.
    let vault_entries_after: Vec<_> = fs::read_dir(&vault_dir)
        .unwrap()
        .map(|e| e.unwrap().file_name())
        .collect();
    assert_eq!(vault_entries_before.len(), vault_entries_after.len());

    // Verify zip structure wraps everything under `<SafeVaultName>/` and preserves exact bytes.
    let zipped = read_zip_entries(archive_path);
    let keys: Vec<String> = zipped.keys().cloned().collect();
    assert_eq!(
        keys,
        vec![
            "MyNotes/README.md",
            "MyNotes/assets/pic.png",
            "MyNotes/attachments/paper.pdf",
            "MyNotes/projects/plan.md",
        ]
    );
    assert_eq!(zipped["MyNotes/projects/plan.md"], b"## Plan\r\nItem 1\r\n");
}

#[test]
fn supports_custom_exclude_patterns_and_blocks_backup_inside_active_vault() {
    let tmp = TempDir::new().expect("tempdir");
    let vault_dir = tmp.path().join("WorkspaceVault");
    let backups_root = tmp.path().join("default-backups");
    let external_custom = tmp.path().join("ExternalDriveBackups");

    fs::create_dir_all(vault_dir.join(".obsidian")).unwrap();
    fs::create_dir_all(vault_dir.join("drafts/private")).unwrap();
    fs::write(vault_dir.join("note.md"), "hello").unwrap();
    fs::write(vault_dir.join(".obsidian/app.json"), "{}").unwrap();
    fs::write(vault_dir.join("drafts/private/secret.md"), "skip me").unwrap();
    fs::write(vault_dir.join("video.mp4"), "heavy media").unwrap();

    // 1. Reject custom backup directory inside the vault itself (self-inclusion bomb guard).
    let inside_settings = BackupSettings {
        custom_directory: Some(vault_dir.join("my-backups").to_string_lossy().to_string()),
        ..BackupSettings::default()
    };
    let err = execute_vault_backup(
        vault_dir.to_str().unwrap(),
        &backups_root,
        &inside_settings,
        None,
        BackupTrigger::Manual,
        Some(1_765_980_010_000),
    )
    .expect_err("must reject backup dir inside active vault");
    assert!(err.contains("cannot be inside the active vault"));

    // 2. Customize exclusions: allow `.obsidian`, exclude `*.mp4` and `drafts/private`.
    let mut custom_excludes: Vec<String> = default_exclude_patterns()
        .into_iter()
        .filter(|p| p != ".obsidian")
        .collect();
    custom_excludes.push("*.mp4".to_string());
    custom_excludes.push("drafts/private".to_string());

    let valid_settings = BackupSettings {
        custom_directory: Some(external_custom.to_string_lossy().to_string()),
        exclude_patterns: custom_excludes,
        ..BackupSettings::default()
    };

    let res = execute_vault_backup(
        vault_dir.to_str().unwrap(),
        &backups_root,
        &valid_settings,
        None,
        BackupTrigger::Manual,
        Some(1_765_980_020_000),
    )
    .expect("custom backup succeeds");

    assert!(res.performed);
    let record = res.record.unwrap();
    let archive_path = Path::new(&record.last_archive_path);
    let canonical_expected_dir =
        inkstone_lib::paths::canonicalize_clean(&external_custom.join("WorkspaceVault"))
            .expect("canonical custom dir");
    assert!(archive_path.starts_with(&canonical_expected_dir));

    let zipped = read_zip_entries(archive_path);
    let keys: Vec<String> = zipped.keys().cloned().collect();
    assert_eq!(
        keys,
        vec![
            "WorkspaceVault/.obsidian/app.json",
            "WorkspaceVault/note.md",
        ]
    );
}

#[test]
fn skips_scheduled_backups_when_not_due_or_unchanged_and_prunes_by_retention() {
    let tmp = TempDir::new().expect("tempdir");
    let vault_dir = tmp.path().join("Journal");
    let backups_root = tmp.path().join("backups");
    let config_store = ConfigStore::new(tmp.path().join("config/config.json"));

    fs::create_dir_all(&vault_dir).unwrap();
    fs::write(vault_dir.join("day1.md"), "entry 1").unwrap();

    let settings = config_store.set_backup_settings(BackupSettings {
        interval: BackupInterval::Hourly,
        retention_count: 5,
        custom_directory: None,
        exclude_patterns: default_exclude_patterns(),
    });

    let t0 = 1_765_900_000_000u64;
    // First scheduled run has no previous record -> performs immediately.
    let first = execute_vault_backup(
        vault_dir.to_str().unwrap(),
        &backups_root,
        &settings,
        None,
        BackupTrigger::Scheduled,
        Some(t0),
    )
    .unwrap();
    assert!(first.performed);
    let rec1 = first.record.unwrap();
    config_store.set_vault_backup_record(vault_dir.to_str().unwrap(), rec1.clone());

    // Scheduled check 10 minutes later -> skipped (`not_due`).
    let not_due = execute_vault_backup(
        vault_dir.to_str().unwrap(),
        &backups_root,
        &settings,
        Some(&rec1),
        BackupTrigger::Scheduled,
        Some(t0 + 10 * 60 * 1000),
    )
    .unwrap();
    assert!(!not_due.performed);
    assert_eq!(not_due.skipped_reason.as_deref(), Some("not_due"));

    // Scheduled check 2 hours later with zero file edits -> skipped (`unchanged`).
    let unchanged = execute_vault_backup(
        vault_dir.to_str().unwrap(),
        &backups_root,
        &settings,
        Some(&rec1),
        BackupTrigger::Scheduled,
        Some(t0 + 2 * 60 * 60 * 1000),
    )
    .unwrap();
    assert!(!unchanged.performed);
    assert_eq!(unchanged.skipped_reason.as_deref(), Some("unchanged"));

    // Exit check with zero file edits -> also skipped (`unchanged`).
    let exit_unchanged = execute_vault_backup(
        vault_dir.to_str().unwrap(),
        &backups_root,
        &settings,
        Some(&rec1),
        BackupTrigger::ExitOrSwitch,
        Some(t0 + 2 * 60 * 60 * 1000),
    )
    .unwrap();
    assert!(!exit_unchanged.performed);
    assert_eq!(exit_unchanged.skipped_reason.as_deref(), Some("unchanged"));

    // Place an unrelated user file in the backup folder to ensure pruning never deletes non-matching files.
    let resolved_dir = Path::new(&first.resolved_directory);
    let unrelated_file = resolved_dir.join("keep-my-notes.txt");
    fs::write(&unrelated_file, "do not touch").unwrap();

    // Run 6 more manual backups at distinct timestamps; retention=5 must keep only the newest 5 archives.
    let mut latest_rec = rec1;
    for step in 1..=6u64 {
        fs::write(vault_dir.join("day1.md"), format!("entry revision {step}")).unwrap();
        let run = execute_vault_backup(
            vault_dir.to_str().unwrap(),
            &backups_root,
            &settings,
            Some(&latest_rec),
            BackupTrigger::Manual,
            Some(t0 + step * 5_000),
        )
        .unwrap();
        assert!(run.performed);
        latest_rec = run.record.unwrap();
    }

    let safe_name = safe_vault_archive_name(&vault_dir);
    let remaining = list_vault_archives(resolved_dir, &safe_name);
    assert_eq!(remaining.len(), 5);
    assert!(unrelated_file.is_file());

    let status = inspect_vault_backup_status(
        vault_dir.to_str().unwrap(),
        &backups_root,
        &settings,
        Some(latest_rec.clone()),
    )
    .unwrap();
    assert_eq!(status.archive_count, 5);
    assert_eq!(status.last_record, Some(latest_rec));
}

#[test]
fn switching_to_new_custom_directory_ignores_old_dir_baseline_and_sanitizes_windows_names() {
    let tmp = TempDir::new().expect("tempdir");
    let vault_dir = tmp.path().join("Research");
    let default_root = tmp.path().join("default-backups");
    let new_usb_root = tmp.path().join("usb-backups");

    fs::create_dir_all(&vault_dir).unwrap();
    fs::write(vault_dir.join("paper.md"), "immutable body").unwrap();

    let t0 = 1_765_950_000_000u64;
    let default_settings = BackupSettings {
        interval: BackupInterval::Daily,
        ..BackupSettings::default()
    };

    // 1. Create initial backup in default directory.
    let initial = execute_vault_backup(
        vault_dir.to_str().unwrap(),
        &default_root,
        &default_settings,
        None,
        BackupTrigger::Scheduled,
        Some(t0),
    )
    .unwrap();
    assert!(initial.performed);
    let old_record = initial.record.unwrap();

    // 2. User switches custom_directory to a brand-new empty USB drive folder.
    let usb_settings = BackupSettings {
        custom_directory: Some(new_usb_root.to_string_lossy().to_string()),
        ..default_settings
    };

    // Status in the new empty folder must report 0 archives and None for last_record.
    let status_before = inspect_vault_backup_status(
        vault_dir.to_str().unwrap(),
        &default_root,
        &usb_settings,
        Some(old_record.clone()),
    )
    .unwrap();
    assert_eq!(status_before.archive_count, 0);
    assert_eq!(status_before.last_record, None);

    // Scheduled backup 5 minutes later must NOT treat the old directory's archive as current;
    // it must create a fresh baseline archive in the new USB folder even with zero file edits.
    let usb_run = execute_vault_backup(
        vault_dir.to_str().unwrap(),
        &default_root,
        &usb_settings,
        Some(&old_record),
        BackupTrigger::Scheduled,
        Some(t0 + 5 * 60 * 1000),
    )
    .unwrap();
    assert!(usb_run.performed);
    let usb_rec = usb_run.record.unwrap();
    assert!(Path::new(&usb_rec.last_archive_path).is_file());

    // Verify Windows reserved device names and trailing dots/spaces are sanitized safely.
    assert_eq!(safe_vault_archive_name(Path::new("/tmp/CON")), "_CON");
    assert_eq!(
        safe_vault_archive_name(Path::new("/tmp/aux.notes")),
        "_aux.notes"
    );
    assert_eq!(safe_vault_archive_name(Path::new("/tmp/..   ..")), "vault");

    // Same-second `-2.zip` / `-10.zip` archives must sort newer than `.zip`, and parent-folder overlap must be rejected.
    let sort_dir = tmp.path().join("same-sec-sort");
    fs::create_dir_all(&sort_dir).unwrap();
    for name in [
        "Research-20261220-100000.zip",
        "Research-20261220-100000-2.zip",
        "Research-20261220-100000-10.zip",
    ] {
        fs::write(sort_dir.join(name), b"PK").unwrap();
    }
    let ordered: Vec<String> = list_vault_archives(&sort_dir, "Research")
        .into_iter()
        .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
        .collect();
    assert_eq!(
        ordered,
        vec![
            "Research-20261220-100000-10.zip",
            "Research-20261220-100000-2.zip",
            "Research-20261220-100000.zip",
        ]
    );

    let canon_vault = inkstone_lib::paths::canonicalize_clean(&vault_dir).unwrap();
    let parent_as_custom = vault_dir.parent().unwrap().to_str().unwrap();
    assert!(
        inkstone_lib::backup::resolve_vault_backup_directory(
            &canon_vault,
            &default_root,
            Some(parent_as_custom),
        )
        .is_err(),
        "custom root whose <SafeVaultName> child equals the vault must be rejected"
    );

    // Non-ASCII uppercase Unicode exclusion rules must match case-insensitively.
    let unicode_dir = vault_dir.join("Ébauches");
    fs::create_dir_all(&unicode_dir).unwrap();
    fs::write(unicode_dir.join("draft.md"), "# Excluded French Draft\n").unwrap();
    let mut unicode_settings = BackupSettings::default();
    unicode_settings
        .exclude_patterns
        .push("Ébauches".to_string());
    let unicode_run = execute_vault_backup(
        vault_dir.to_str().unwrap(),
        &default_root,
        &unicode_settings,
        None,
        BackupTrigger::Manual,
        Some(t0 + 10 * 60 * 1000),
    )
    .unwrap();
    let unicode_zip = fs::File::open(unicode_run.record.unwrap().last_archive_path).unwrap();
    let mut archive = zip::ZipArchive::new(unicode_zip).unwrap();
    for idx in 0..archive.len() {
        let name = archive.by_index(idx).unwrap().name().unwrap().into_owned();
        assert!(
            !name.contains("Ébauches"),
            "expected non-ASCII folder 'Ébauches' to be excluded, found {name}"
        );
    }

    assert!(
        validate_backup_target_path(Path::new("relative/backups"), None).is_err(),
        "relative backup directories must be rejected even without an active vault"
    );
    assert!(
        validate_backup_target_path(&tmp.path().join("usb-backups/../escaped"), None).is_err(),
        "backup directories containing '..' segments must be rejected even without an active vault"
    );
}
