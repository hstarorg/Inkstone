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
    let stale_tmp = vault_a.path().join("a-000.md.inkstone-tmp-12345");
    fs::write(&stale_tmp, "stale").unwrap();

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
}
