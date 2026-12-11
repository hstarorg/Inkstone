use inkstone_lib::WorkspaceSession;
use std::fs;

#[test]
fn preserves_lf_crlf_and_majority_mixed_line_endings_on_save() {
    let dir = tempfile::tempdir().unwrap();
    fs::write(dir.path().join("lf.md"), "line 1\nline 2\n").unwrap();
    fs::write(dir.path().join("crlf.md"), "line 1\r\nline 2\r\n").unwrap();
    // 3 CRLF lines vs 1 LF line -> majority vote preserves CRLF
    fs::write(dir.path().join("mixed_crlf.md"), "a\r\nb\r\nc\nd\r\n").unwrap();
    // 3 LF lines vs 1 CRLF line -> majority vote normalizes to LF
    fs::write(dir.path().join("mixed_lf.md"), "a\nb\nc\r\nd\n").unwrap();

    let session = WorkspaceSession::default();
    let info = session.open_vault(dir.path().to_str().unwrap()).unwrap();
    let vault = &info.path;

    let lf_doc = session.read_doc(vault, "lf.md").unwrap();
    session
        .write_doc(
            vault,
            "lf.md",
            "line 1\nline 2\nline 3\n",
            Some(&lf_doc.content_hash),
        )
        .unwrap();
    assert_eq!(
        fs::read(dir.path().join("lf.md")).unwrap(),
        b"line 1\nline 2\nline 3\n"
    );

    let crlf_doc = session.read_doc(vault, "crlf.md").unwrap();
    session
        .write_doc(
            vault,
            "crlf.md",
            "line 1\nline 2\nline 3\n",
            Some(&crlf_doc.content_hash),
        )
        .unwrap();
    assert_eq!(
        fs::read(dir.path().join("crlf.md")).unwrap(),
        b"line 1\r\nline 2\r\nline 3\r\n"
    );

    let mixed_crlf_doc = session.read_doc(vault, "mixed_crlf.md").unwrap();
    session
        .write_doc(
            vault,
            "mixed_crlf.md",
            "x\ny\n",
            Some(&mixed_crlf_doc.content_hash),
        )
        .unwrap();
    assert_eq!(
        fs::read(dir.path().join("mixed_crlf.md")).unwrap(),
        b"x\r\ny\r\n"
    );

    let mixed_lf_doc = session.read_doc(vault, "mixed_lf.md").unwrap();
    session
        .write_doc(
            vault,
            "mixed_lf.md",
            "x\r\ny\r\n",
            Some(&mixed_lf_doc.content_hash),
        )
        .unwrap();
    assert_eq!(fs::read(dir.path().join("mixed_lf.md")).unwrap(), b"x\ny\n");
}

#[test]
fn detects_external_edit_and_external_deletion_conflicts_without_clobbering_disk() {
    let dir = tempfile::tempdir().unwrap();
    let note_path = dir.path().join("shared.md");
    fs::write(&note_path, "# V1\nInitial content\n").unwrap();

    let session = WorkspaceSession::default();
    let info = session.open_vault(dir.path().to_str().unwrap()).unwrap();
    let vault = &info.path;

    let read_v1 = session.read_doc(vault, "shared.md").unwrap();

    // Sequential in-app save succeeds and advances content_hash.
    let write_v2 = session
        .write_doc(
            vault,
            "shared.md",
            "# V2\nIn-app save\n",
            Some(&read_v1.content_hash),
        )
        .unwrap();

    // External tool (e.g. Git pull or AI CLI) modifies the file behind Inkstone's back.
    fs::write(&note_path, "# External V3\nEdited by AI agent\n").unwrap();

    let conflict_err = session
        .write_doc(
            vault,
            "shared.md",
            "# Stale in-app buffer\n",
            Some(&write_v2.content_hash),
        )
        .unwrap_err();
    assert!(conflict_err.starts_with("CONFLICT:"));
    assert_eq!(
        fs::read_to_string(&note_path).unwrap(),
        "# External V3\nEdited by AI agent\n"
    );

    // Explicit user override (`expected_hash = None`) writes the chosen buffer cleanly.
    let forced = session
        .write_doc(vault, "shared.md", "# Resolved V4\n", None)
        .unwrap();

    // External deletion while tab is open must also raise CONFLICT and never recreate a ghost file.
    fs::remove_file(&note_path).unwrap();
    let deleted_err = session
        .write_doc(
            vault,
            "shared.md",
            "# Unsaved draft\n",
            Some(&forced.content_hash),
        )
        .unwrap_err();
    assert!(deleted_err.starts_with("CONFLICT:"));
    assert!(!note_path.exists());
}
