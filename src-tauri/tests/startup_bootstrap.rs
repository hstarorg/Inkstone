use inkstone_lib::WorkspaceSession;
use std::fs;
use std::time::{Duration, Instant};

#[test]
fn open_vault_fast_returns_before_indexing_and_guards_against_rapid_vault_switches() {
    let vault_a = tempfile::tempdir().unwrap();
    for i in 0..120 {
        fs::write(
            vault_a.path().join(format!("a-{i:03}.md")),
            format!("# Vault A {i}\n\nalpha-only-token-{i}\n"),
        )
        .unwrap();
    }
    let stale_tmp = vault_a.path().join("a-000.md.inkstone-tmp-99999999");
    fs::write(&stale_tmp, "stale").unwrap();
    let live_pid_tmp = vault_a
        .path()
        .join(format!(".inkstone-tmp-{}-1-0", std::process::id()));
    fs::write(&live_pid_tmp, "in-flight").unwrap();
    let case_swap_file = vault_a.path().join(".inkstone-case-swap-1-0");
    fs::write(&case_swap_file, "live-rename").unwrap();

    let vault_b = tempfile::tempdir().unwrap();
    fs::write(
        vault_b.path().join("b-note.md"),
        "# Vault B\n\nbeta-unique-needle\n",
    )
    .unwrap();

    let session = WorkspaceSession::default();

    // Opening vault_a fast returns promptly while background indexing & temp sweep complete asynchronously.
    let (info_a, _, _) = session
        .open_vault_fast(vault_a.path().to_str().unwrap())
        .unwrap();
    assert!(!info_a.path.is_empty());

    // Search waits for background rebuild to finish and returns accurate hits.
    let hits_a = session.search_docs("alpha-only-token-99", 10);
    assert_eq!(hits_a.len(), 1);
    assert_eq!(hits_a[0].path, "a-099.md");

    // Stale temp file should be swept by the background task.
    let deadline = Instant::now() + Duration::from_secs(3);
    while stale_tmp.exists() && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(10));
    }
    assert!(
        !stale_tmp.exists(),
        "background sweep must remove stale temp file"
    );
    assert!(
        live_pid_tmp.exists() && case_swap_file.exists(),
        "background sweep must never delete active-PID atomic writes or case-swap files"
    );
    let _ = fs::remove_file(&live_pid_tmp);
    let _ = fs::remove_file(&case_swap_file);

    // Mutations during an in-flight async index rebuild must survive `finish_async_rebuild`.
    let idx = inkstone_lib::index::SearchIndex::default();
    let gen = idx.begin_async_rebuild();
    idx.upsert_doc(
        "b-note.md".to_string(),
        "# Vault B\n\nfresh-live-mutation\n".to_string(),
        999_999_999_999,
    );
    fs::write(vault_b.path().join("deleted-during-scan.md"), "ephemeral\n").unwrap();
    idx.remove_path("deleted-during-scan.md");
    idx.finish_async_rebuild(vault_b.path().to_str().unwrap(), gen)
        .unwrap();
    let _ = fs::remove_file(vault_b.path().join("deleted-during-scan.md"));
    assert_eq!(idx.search("fresh-live-mutation", 10).len(), 1);
    assert!(idx.search("ephemeral", 10).is_empty());

    // Rapid switch from vault_a -> vault_b must never leave vault_a docs in search results.
    session
        .open_vault_fast(vault_a.path().to_str().unwrap())
        .unwrap();
    session
        .open_vault_fast(vault_b.path().to_str().unwrap())
        .unwrap();

    let hits_b = session.search_docs("beta-unique-needle", 10);
    assert_eq!(hits_b.len(), 1);
    assert_eq!(hits_b[0].path, "b-note.md");
    assert!(session.search_docs("alpha-only-token-1", 10).is_empty());

    // Stale-generation `finish_async_rebuild` short-circuits before touching the filesystem.
    let stale_gen = idx.begin_async_rebuild();
    let current_gen = idx.begin_async_rebuild();
    assert!(stale_gen < current_gen);
    assert!(idx
        .finish_async_rebuild("/nonexistent/stale-vault-path", stale_gen)
        .is_ok());
    idx.finish_async_rebuild(vault_b.path().to_str().unwrap(), current_gen)
        .unwrap();
    assert_eq!(idx.search("beta-unique-needle", 10).len(), 1);
}
