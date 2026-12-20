use inkstone_lib::WorkspaceSession;
use std::fs;
use std::sync::mpsc;
use std::time::{Duration, Instant};

#[test]
fn indexes_vault_and_ranks_title_path_content_cjk_and_unicode_queries() {
    let dir = tempfile::tempdir().unwrap();
    fs::create_dir_all(dir.path().join("architecture")).unwrap();
    fs::create_dir_all(dir.path().join("daily")).unwrap();

    // Exact title match
    fs::write(dir.path().join("inkstone.md"), "General overview note.\n").unwrap();
    // Prefix title match
    fs::write(
        dir.path().join("inkstone-roadmap.md"),
        "Milestones and architecture.\n",
    )
    .unwrap();
    // Folder path match + CJK content
    fs::write(
        dir.path().join("architecture/storage.md"),
        "# 砚台存储设计\n\n采用纯 Markdown 与零侵入目录架构，无 SQLite。\n",
    )
    .unwrap();
    // Body-only match + Unicode case-folding expansion (`İ` lowercases to multi-byte `i\u{307}`)
    fs::write(
        dir.path().join("daily/2026-12-12.md"),
        format!(
            "{} inkstone fast in-memory search engine.\n",
            "İ".repeat(60)
        ),
    )
    .unwrap();

    let session = WorkspaceSession::default();
    session.open_vault(dir.path().to_str().unwrap()).unwrap();

    // Ranking order: exact title -> prefix title -> content match
    let ranked = session.search_docs("inkstone", 10);
    assert_eq!(ranked.len(), 3);
    assert_eq!(ranked[0].path, "inkstone.md");
    assert_eq!(ranked[0].match_kind, "title");
    assert_eq!(ranked[1].path, "inkstone-roadmap.md");
    assert_eq!(ranked[1].match_kind, "title");
    assert_eq!(ranked[2].path, "daily/2026-12-12.md");
    assert_eq!(ranked[2].match_kind, "content");
    assert_eq!(ranked[2].snippet_match.to_lowercase(), "inkstone");

    // 1-char and 2-char CJK search
    let two_char_cjk = session.search_docs("砚台", 10);
    assert_eq!(two_char_cjk.len(), 1);
    assert_eq!(two_char_cjk[0].path, "architecture/storage.md");
    assert_eq!(two_char_cjk[0].folder, "architecture");
    assert_eq!(two_char_cjk[0].snippet_match, "砚台");

    let one_char_cjk = session.search_docs("零", 10);
    assert_eq!(one_char_cjk.len(), 1);
    assert_eq!(one_char_cjk[0].path, "architecture/storage.md");

    // Multi-term path + content query
    let path_and_body = session.search_docs("architecture sqlite", 10);
    assert_eq!(path_and_body.len(), 1);
    assert_eq!(path_and_body[0].path, "architecture/storage.md");

    // Empty query returns recent docs list
    let recent = session.search_docs("   ", 10);
    assert_eq!(recent.len(), 4);
    assert!(recent.iter().all(|h| h.match_kind == "recent"));
}

#[test]
fn synchronizes_search_index_across_in_app_crud_and_external_watcher_changes() {
    let dir = tempfile::tempdir().unwrap();
    let session = WorkspaceSession::default();
    let info = session.open_vault(dir.path().to_str().unwrap()).unwrap();
    let vault = &info.path;
    let vault_root = dir.path();

    // 1. In-app creation updates search index immediately AND suppresses watcher self-write notification.
    let created = session
        .create_doc(
            vault,
            "guides/getting-started",
            Some("# Getting Started\n\nAlpha token.\n"),
        )
        .unwrap();
    assert_eq!(session.search_docs("alpha", 10).len(), 1);

    let created_abs = vault_root.join(&created.path);
    assert_eq!(
        session
            .watcher
            .process_paths(&session.search_index, vault_root, vec![created_abs.clone()]),
        None
    );

    // 2. In-app edit updates search index and suppresses matching-hash self-write event.
    let updated = session
        .write_doc(
            vault,
            &created.path,
            "# Getting Started\n\nBeta token updated body.\n",
            Some(&created.content_hash),
        )
        .unwrap();
    assert!(session.search_docs("alpha", 10).is_empty());
    assert_eq!(session.search_docs("beta", 10).len(), 1);
    assert_eq!(
        session
            .watcher
            .process_paths(&session.search_index, vault_root, vec![created_abs.clone()]),
        None
    );

    // 3. External edit to the SAME file right after self-write has a different hash -> MUST NOT be suppressed!
    fs::write(
        &created_abs,
        "# Getting Started\n\nGamma external AI edit.\n",
    )
    .unwrap();
    let ext_edit_event = session
        .watcher
        .process_paths(&session.search_index, vault_root, vec![created_abs])
        .expect("external edit with different content hash must emit FsChangedEvent");
    assert_eq!(
        ext_edit_event.changed_paths,
        vec!["guides/getting-started.md".to_string()]
    );
    assert!(!ext_edit_event.structural);
    assert_eq!(session.search_docs("gamma", 10).len(), 1);
    assert_eq!(updated.path, "guides/getting-started.md");

    // 4. External new file & ignored directory events: only Markdown files outside ignored dirs trigger sync.
    fs::create_dir_all(vault_root.join(".git")).unwrap();
    let git_file = vault_root.join(".git/COMMIT_EDITMSG.md");
    fs::write(&git_file, "should never be indexed").unwrap();

    let ext_new = vault_root.join("guides/cli-workflow.md");
    fs::write(&ext_new, "\u{feff}# CLI Workflow\n\nDelta keyword.\n").unwrap();

    let ext_create_event = session
        .watcher
        .process_paths(
            &session.search_index,
            vault_root,
            vec![git_file, ext_new.clone()],
        )
        .expect("external creation must emit structural FsChangedEvent");
    assert!(ext_create_event.structural);
    assert_eq!(
        ext_create_event.changed_paths,
        vec!["guides/cli-workflow.md".to_string()]
    );
    assert!(session.search_docs("COMMIT_EDITMSG", 10).is_empty());
    assert_eq!(session.search_docs("delta", 10).len(), 1);

    // 5. Folder rename updates all nested indexed paths atomically AND suppresses delayed watcher events on the old child paths.
    session.rename_entry(vault, "guides", "handbook").unwrap();
    let delta_hits = session.search_docs("delta", 10);
    assert_eq!(delta_hits.len(), 1);
    assert_eq!(delta_hits[0].path, "handbook/cli-workflow.md");
    assert_eq!(
        session.watcher.process_paths(
            &session.search_index,
            vault_root,
            vec![
                vault_root.join("guides/cli-workflow.md"),
                vault_root.join("handbook/cli-workflow.md"),
            ],
        ),
        None
    );

    // 6. External file deletion cleans up the index and emits structural event.
    let moved_cli = vault_root.join("handbook/cli-workflow.md");
    fs::remove_file(&moved_cli).unwrap();
    let ext_del_event = session
        .watcher
        .process_paths(&session.search_index, vault_root, vec![moved_cli])
        .expect("external deletion must emit structural event");
    assert!(ext_del_event.structural);
    assert!(session.search_docs("delta", 10).is_empty());

    // 7. External image addition emits a structural tree-refresh event without polluting the Markdown search index.
    fs::create_dir_all(vault_root.join("assets")).unwrap();
    let ext_img = vault_root.join("assets/external-shot.webp");
    fs::write(&ext_img, b"RIFF....WEBP").unwrap();
    let ext_img_event = session
        .watcher
        .process_paths(&session.search_index, vault_root, vec![ext_img])
        .expect("external image creation must emit structural event");
    assert!(ext_img_event.structural);
    assert!(ext_img_event.changed_paths.is_empty());
    assert!(session.search_docs("external-shot", 10).is_empty());

    // 8. In-app folder deletion removes remaining indexed notes under that folder.
    session
        .delete_entry_with(vault, "handbook", |abs| {
            fs::remove_dir_all(abs).map_err(|e| e.to_string())
        })
        .unwrap();
    assert!(session.search_docs("gamma", 10).is_empty());
}

#[test]
fn searches_1000_markdown_documents_under_roadmap_budget() {
    let dir = tempfile::tempdir().unwrap();
    for i in 0..1000 {
        let folder = dir.path().join(format!("topic-{:02}", i % 20));
        fs::create_dir_all(&folder).unwrap();
        let body = if i == 742 {
            "# Quantum Inkstone Benchmark\n\nUnique needle砚台检索性能基准 document.\n".to_string()
        } else {
            format!(
                "# Note {i:04}\n\nLocal-first Markdown paragraph number {i} with common words.\n"
            )
        };
        fs::write(folder.join(format!("note-{i:04}.md")), body).unwrap();
    }

    let session = WorkspaceSession::default();
    session.open_vault(dir.path().to_str().unwrap()).unwrap();

    let start = Instant::now();
    let hits = session.search_docs("砚台检索性能基准", 30);
    let elapsed = start.elapsed();

    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].path, "topic-02/note-0742.md");
    // Generous CI ceiling (100ms) for debug builds on shared CI runners while verifying sub-millisecond/fast execution.
    assert!(
        elapsed.as_millis() < 100,
        "1000-doc search took too long: {elapsed:?}"
    );
}

#[test]
fn rejects_stale_watcher_generations_on_out_of_order_switch_and_vault_close() {
    let vault_a = tempfile::tempdir().unwrap();
    let vault_b = tempfile::tempdir().unwrap();
    let session = WorkspaceSession::default();

    // Begin opening Vault A and claim its watcher generation before spawning its OS watcher.
    session
        .open_vault(vault_a.path().to_str().unwrap())
        .unwrap();
    let gen_a = session.watcher.begin_watch();
    assert!(session.watcher.is_current_gen(gen_a));

    // Rapidly switch to Vault B before Vault A's background watcher registration runs.
    session
        .open_vault(vault_b.path().to_str().unwrap())
        .unwrap();
    let gen_b = session.watcher.begin_watch();
    assert!(!session.watcher.is_current_gen(gen_a));
    assert!(session.watcher.is_current_gen(gen_b));

    let (tx_b, rx_b) = mpsc::channel();
    session.watcher.watch_with_history_for_generation(
        gen_b,
        session.search_index.clone(),
        None,
        vault_b.path().to_path_buf(),
        move |ev| {
            let _ = tx_b.send(ev);
        },
    );

    // Late completion of Vault A's background thread must be discarded without overwriting Vault B's live watcher.
    let (tx_a, rx_a) = mpsc::channel();
    session.watcher.watch_with_history_for_generation(
        gen_a,
        session.search_index.clone(),
        None,
        vault_a.path().to_path_buf(),
        move |ev| {
            let _ = tx_a.send(ev);
        },
    );

    fs::write(vault_a.path().join("stale-a.md"), "# Stale A\n").unwrap();
    fs::write(vault_b.path().join("live-b.md"), "# Live B\n").unwrap();

    let live_event = rx_b
        .recv_timeout(Duration::from_secs(4))
        .expect("Vault B watcher must remain active after stale Vault A registration is rejected");
    assert_eq!(live_event.changed_paths, vec!["live-b.md".to_string()]);
    assert!(
        rx_a.try_recv().is_err(),
        "stale Vault A watcher must never emit events"
    );

    // Closing the vault before an in-flight watcher thread registers must also prevent stale installation.
    let gen_after_close = session.watcher.begin_watch();
    session.close_vault();
    assert!(!session.watcher.is_current_gen(gen_after_close));

    let (tx_closed, rx_closed) = mpsc::channel();
    session.watcher.watch_with_history_for_generation(
        gen_after_close,
        session.search_index.clone(),
        None,
        vault_b.path().to_path_buf(),
        move |ev| {
            let _ = tx_closed.send(ev);
        },
    );
    fs::write(vault_b.path().join("after-close.md"), "# Closed\n").unwrap();
    assert!(
        rx_closed.recv_timeout(Duration::from_millis(450)).is_err(),
        "watcher registered after vault_close must be dropped"
    );
}
