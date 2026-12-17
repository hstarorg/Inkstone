use inkstone_lib::history::{
    compute_text_diff, DiffLineKind, SnapshotSource, AUTOSAVE_COALESCE_WINDOW_MS,
    MAX_SNAPSHOTS_PER_DOC,
};
use inkstone_lib::WorkspaceSession;
use std::fs;
use tempfile::TempDir;

#[test]
fn samples_baseline_coalesces_autosaves_promotes_manual_and_preserves_crlf_zero_intrusion() {
    let tmp = TempDir::new().unwrap();
    let vault_dir = tmp.path().join("PlainVault");
    let history_root = tmp.path().join("app-data/history");
    fs::create_dir_all(&vault_dir).unwrap();

    let initial_crlf = "---\r\ntitle: Spec\r\n---\r\n\r\n# Version 0\r\n\r\nInitial paragraph.\r\n";
    fs::write(vault_dir.join("spec.md"), initial_crlf).unwrap();

    let session = WorkspaceSession::with_history_root(history_root.clone());
    let info = session.open_vault(vault_dir.to_str().unwrap()).unwrap();
    let vault = &info.path;

    // 1. Reading document captures Baseline snapshot while preserving exact CRLF bytes.
    let doc = session.read_doc(vault, "spec.md").unwrap();
    let snaps_after_read = session.list_snapshots(vault, "spec.md").unwrap();
    assert_eq!(snaps_after_read.len(), 1);
    assert_eq!(snaps_after_read[0].source, SnapshotSource::Baseline);

    // Reading again without edits must strictly deduplicate by SHA-256.
    let _ = session.read_doc(vault, "spec.md").unwrap();
    assert_eq!(session.list_snapshots(vault, "spec.md").unwrap().len(), 1);

    // 2. Rapid debounced writes coalesce into a single tip AutoSave without clobbering Baseline[0].
    let w1 = session
        .write_doc(
            vault,
            "spec.md",
            "---\nTitle: Spec\n---\n\n# Version 1\n\nDraft typing 1.\n",
            Some(&doc.content_hash),
        )
        .unwrap();
    let _w2 = session
        .write_doc(
            vault,
            "spec.md",
            "---\nTitle: Spec\n---\n\n# Version 1\n\nDraft typing 2 (coalesced).\n",
            Some(&w1.content_hash),
        )
        .unwrap();

    let snaps_after_coalesce = session.list_snapshots(vault, "spec.md").unwrap();
    assert_eq!(snaps_after_coalesce.len(), 2);
    // Newest-first ordering: [AutoSave, Baseline]
    assert_eq!(snaps_after_coalesce[0].source, SnapshotSource::AutoSave);
    assert_eq!(snaps_after_coalesce[1].source, SnapshotSource::Baseline);
    let tip_content = session
        .read_snapshot(vault, "spec.md", &snaps_after_coalesce[0].id)
        .unwrap();
    assert!(tip_content.contains("Draft typing 2 (coalesced)."));

    // 3. Promoting current state via Manual snapshot locks it so future edits push a new AutoSave.
    let manual = session
        .create_manual_snapshot(vault, "spec.md", Some("Before AI review".to_string()))
        .unwrap();
    assert_eq!(manual.source, SnapshotSource::Manual);
    assert_eq!(manual.label.as_deref(), Some("Before AI review"));
    assert_eq!(session.list_snapshots(vault, "spec.md").unwrap().len(), 2);

    let _w3 = session
        .write_doc(
            vault,
            "spec.md",
            "---\nTitle: Spec\n---\n\n# Version 2\n\nPost-manual edit.\n",
            None,
        )
        .unwrap();
    let snaps_after_manual = session.list_snapshots(vault, "spec.md").unwrap();
    assert_eq!(snaps_after_manual.len(), 3);
    assert_eq!(snaps_after_manual[0].source, SnapshotSource::AutoSave);
    assert_eq!(snaps_after_manual[1].source, SnapshotSource::Manual);
    assert_eq!(snaps_after_manual[2].source, SnapshotSource::Baseline);

    // 4. Restoring Baseline[0] first backs up current version as BeforeRestore and restores exact CRLF bytes.
    let baseline_id = snaps_after_manual[2].id.clone();
    let restored = session
        .restore_snapshot(vault, "spec.md", &baseline_id)
        .unwrap();
    assert_eq!(restored.content, initial_crlf);
    let disk_raw = fs::read_to_string(vault_dir.join("spec.md")).unwrap();
    assert_eq!(disk_raw, initial_crlf);

    let snaps_after_restore = session.list_snapshots(vault, "spec.md").unwrap();
    assert_eq!(snaps_after_restore.len(), 4);
    assert_eq!(snaps_after_restore[0].source, SnapshotSource::Restored);
    assert_eq!(snaps_after_restore[1].source, SnapshotSource::BeforeRestore);

    // Subsequent read_doc sees tip hash == disk hash and creates zero duplicate/External snapshots.
    let _ = session.read_doc(vault, "spec.md").unwrap();
    assert_eq!(session.list_snapshots(vault, "spec.md").unwrap().len(), 4);

    // 5. Verify Vault directory remains 100% free of hidden history files.
    let vault_entries: Vec<String> = fs::read_dir(&vault_dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
        .collect();
    assert_eq!(vault_entries, vec!["spec.md"]);
}

#[test]
fn captures_unopened_note_before_external_ai_edit_computes_inline_diff_and_prunes_at_cap() {
    let tmp = TempDir::new().unwrap();
    let vault_dir = tmp.path().join("AiWorkspace");
    let history_root = tmp.path().join("app-data/history");
    fs::create_dir_all(vault_dir.join("agents")).unwrap();

    let note_abs = vault_dir.join("agents/prompt.md");
    fs::write(
        &note_abs,
        "# Agent Prompt\n\nUse strict local-first storage.\nKeep zero intrusion.\n",
    )
    .unwrap();

    let session = WorkspaceSession::with_history_root(history_root.clone());
    let info = session.open_vault(vault_dir.to_str().unwrap()).unwrap();
    let vault = &info.path;

    // Note was NEVER opened via `read_doc`; an external AI agent directly rewrites it on disk.
    fs::write(
        &note_abs,
        "# Agent Prompt\n\nUse cloud-synced database storage.\nKeep zero intrusion.\nAdded summary line.\n",
    )
    .unwrap();

    let hook = session.history_hook();
    let ev = session
        .watcher
        .process_paths_with_history(
            &session.search_index,
            &vault_dir,
            hook.as_ref(),
            vec![note_abs.clone()],
        )
        .expect("fs change event");
    assert_eq!(ev.changed_paths, vec!["agents/prompt.md"]);

    // Both the pre-AI version (`BeforeExternal`) and post-AI version (`External`) must be captured!
    let snaps = session.list_snapshots(vault, "agents/prompt.md").unwrap();
    assert_eq!(snaps.len(), 2);
    assert_eq!(snaps[0].source, SnapshotSource::External);
    assert_eq!(snaps[1].source, SnapshotSource::BeforeExternal);

    // Compute unified diff between pre-AI snapshot and current disk version.
    let diff = session
        .diff_snapshot(vault, "agents/prompt.md", &snaps[1].id, None)
        .unwrap();
    assert!(!diff.identical);
    assert_eq!(diff.removed_lines, 1);
    assert_eq!(diff.added_lines, 2);
    assert_eq!(diff.hunks.len(), 1);

    // Verify intra-line word emphasis highlights the replaced words ("strict local-first" -> "cloud-synced database").
    let has_emphasized_delete = diff.hunks[0].lines.iter().any(|line| {
        line.kind == DiffLineKind::Delete && line.segments.iter().any(|seg| seg.emphasized)
    });
    let has_emphasized_insert = diff.hunks[0].lines.iter().any(|line| {
        line.kind == DiffLineKind::Insert && line.segments.iter().any(|seg| seg.emphasized)
    });
    assert!(has_emphasized_delete);
    assert!(has_emphasized_insert);

    // Also verify CJK inline diff segmentation works cleanly.
    let cjk_diff = compute_text_diff("今天天气真不错\n", "今天心情真不错\n", 3);
    assert_eq!(cjk_diff.added_lines, 1);
    assert_eq!(cjk_diff.removed_lines, 1);

    // Verify per-document snapshot cap (`MAX_SNAPSHOTS_PER_DOC` = 50) prunes oldest snapshots & blobs.
    let mut t = 1_800_000_000_000u64;
    for rev in 0..(MAX_SNAPSHOTS_PER_DOC + 8) {
        t += AUTOSAVE_COALESCE_WINDOW_MS + 1_000;
        let body = format!("# Revision {rev}\n");
        session
            .history
            .record_autosave(
                &history_root,
                vault,
                "agents/prompt.md",
                None,
                body.as_bytes(),
                Some(t),
            )
            .unwrap();
    }
    let capped = session.list_snapshots(vault, "agents/prompt.md").unwrap();
    assert_eq!(capped.len(), MAX_SNAPSHOTS_PER_DOC);
    let newest_body = session
        .read_snapshot(vault, "agents/prompt.md", &capped[0].id)
        .unwrap();
    assert_eq!(
        newest_body,
        format!("# Revision {}\n", MAX_SNAPSHOTS_PER_DOC + 7)
    );
}

#[test]
fn survives_in_app_rename_external_rename_vault_root_move_and_recovers_deleted_notes() {
    let tmp = TempDir::new().unwrap();
    let vault_dir = tmp.path().join("KnowledgeBase");
    let history_root = tmp.path().join("app-data/history");
    fs::create_dir_all(vault_dir.join("projects")).unwrap();

    fs::write(vault_dir.join("projects/roadmap.md"), "# Roadmap v1\n").unwrap();
    fs::write(
        vault_dir.join("ephemeral.md"),
        "# Ephemeral Secret\nKeep me safe.\n",
    )
    .unwrap();

    let session = WorkspaceSession::with_history_root(history_root.clone());
    let info = session.open_vault(vault_dir.to_str().unwrap()).unwrap();
    let vault = info.path.clone();

    // Build 2 snapshots on `projects/roadmap.md` and 1 on `ephemeral.md`.
    let _ = session.read_doc(&vault, "projects/roadmap.md").unwrap();
    let _ = session
        .write_doc(&vault, "projects/roadmap.md", "# Roadmap v2\n", None)
        .unwrap();
    let _ = session.read_doc(&vault, "ephemeral.md").unwrap();

    // 1. In-app folder rename (`projects` -> `archive`) migrates nested document history streams.
    session.rename_entry(&vault, "projects", "archive").unwrap();
    assert_eq!(
        session
            .list_snapshots(&vault, "archive/roadmap.md")
            .unwrap()
            .len(),
        2
    );

    // 2. External file rename in Finder/shell (`archive/roadmap.md` -> `archive/plan-2027.md`)
    // reconciles automatically by content SHA-256 when read or observed by watcher.
    fs::rename(
        vault_dir.join("archive/roadmap.md"),
        vault_dir.join("archive/plan-2027.md"),
    )
    .unwrap();
    let _ = session.read_doc(&vault, "archive/plan-2027.md").unwrap();
    let migrated_snaps = session
        .list_snapshots(&vault, "archive/plan-2027.md")
        .unwrap();
    assert_eq!(migrated_snaps.len(), 2);

    // 3. External deletion of `ephemeral.md` surfaces it in `list_deleted_docs` and supports 1-click restore.
    let ephemeral_abs = vault_dir.join("ephemeral.md");
    fs::remove_file(&ephemeral_abs).unwrap();
    let hook = session.history_hook();
    let _ = session.watcher.process_paths_with_history(
        &session.search_index,
        &vault_dir,
        hook.as_ref(),
        vec![ephemeral_abs.clone()],
    );

    let deleted = session
        .list_deleted_docs(&vault, Some("Ephemeral"))
        .unwrap();
    assert_eq!(deleted.len(), 1);
    assert_eq!(deleted[0].path, "ephemeral.md");

    let restored_ephemeral = session
        .restore_snapshot(&vault, "ephemeral.md", &deleted[0].latest_snapshot_id)
        .unwrap();
    assert!(restored_ephemeral.content.contains("Keep me safe."));
    assert!(ephemeral_abs.is_file());
    assert!(session.list_deleted_docs(&vault, None).unwrap().is_empty());

    // 4. External rename/move of the ENTIRE Vault root folder (`KnowledgeBase` -> `RenamedKnowledgeBase`)
    // rebinds the original `vault_id` via directory inode/FileID (and cross-volume fingerprint fallback).
    let renamed_vault_dir = tmp.path().join("RenamedKnowledgeBase");
    fs::rename(&vault_dir, &renamed_vault_dir).unwrap();

    let reopened = session
        .open_vault(renamed_vault_dir.to_str().unwrap())
        .unwrap();
    let preserved_snaps = session
        .list_snapshots(&reopened.path, "archive/plan-2027.md")
        .unwrap();
    assert_eq!(preserved_snaps.len(), 2);

    // Simulate cross-volume copy+delete (new directory inode, old path deleted) -> content fingerprint fallback rebinds!
    let cross_volume_dir = tmp.path().join("CrossVolumeVault");
    fs::create_dir_all(cross_volume_dir.join("archive")).unwrap();
    fs::write(
        cross_volume_dir.join("archive/plan-2027.md"),
        fs::read(renamed_vault_dir.join("archive/plan-2027.md")).unwrap(),
    )
    .unwrap();
    fs::write(
        cross_volume_dir.join("ephemeral.md"),
        fs::read(renamed_vault_dir.join("ephemeral.md")).unwrap(),
    )
    .unwrap();
    fs::remove_dir_all(&renamed_vault_dir).unwrap();

    let cross_reopened = session
        .open_vault(cross_volume_dir.to_str().unwrap())
        .unwrap();
    let cross_snaps = session
        .list_snapshots(&cross_reopened.path, "archive/plan-2027.md")
        .unwrap();
    assert_eq!(cross_snaps.len(), 2);

    // 5. Storage stats and one-click vault history cleanup.
    let stats = session
        .history_storage_stats(Some(&cross_reopened.path))
        .unwrap();
    assert!(stats.vault_snapshot_count >= 3);
    assert!(stats.vault_size_bytes > 0);

    let cleared = session.clear_vault_history(&cross_reopened.path).unwrap();
    assert_eq!(cleared.vault_snapshot_count, 0);
    assert_eq!(cleared.vault_size_bytes, 0);
}
