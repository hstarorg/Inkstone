use inkstone_lib::vault::TreeNode;
use inkstone_lib::WorkspaceSession;
use std::fs;

#[test]
fn opens_existing_directory_with_zero_intrusion_and_sweeps_stale_temp_files() {
    let dir = tempfile::tempdir().unwrap();
    fs::write(dir.path().join("README.md"), "# Welcome\n").unwrap();
    fs::write(
        dir.path().join("README.md.inkstone-tmp-9981"),
        "interrupted atomic write",
    )
    .unwrap();
    fs::create_dir_all(dir.path().join("notes")).unwrap();
    fs::write(
        dir.path().join("notes/.inkstone-tmp-1234-5678-0"),
        "stale nested temp",
    )
    .unwrap();
    fs::write(dir.path().join("notes/idea.md"), "# Idea\n").unwrap();

    let session = WorkspaceSession::default();
    let info = session.open_vault(dir.path().to_str().unwrap()).unwrap();
    assert!(!info.path.is_empty());
    assert!(!info.name.is_empty());

    let mut root_entries: Vec<String> = fs::read_dir(dir.path())
        .unwrap()
        .flatten()
        .filter_map(|e| e.file_name().to_str().map(str::to_string))
        .collect();
    root_entries.sort();
    assert_eq!(
        root_entries,
        vec!["README.md".to_string(), "notes".to_string()]
    );

    let nested_entries: Vec<String> = fs::read_dir(dir.path().join("notes"))
        .unwrap()
        .flatten()
        .filter_map(|e| e.file_name().to_str().map(str::to_string))
        .collect();
    assert_eq!(nested_entries, vec!["idea.md".to_string()]);
}

#[test]
fn filters_ignored_entries_and_sorts_folders_before_files_case_insensitively() {
    let dir = tempfile::tempdir().unwrap();
    for ignored in [
        ".git",
        ".obsidian",
        "node_modules",
        "target",
        "dist",
        "build",
    ] {
        fs::create_dir_all(dir.path().join(ignored)).unwrap();
        fs::write(dir.path().join(ignored).join("hidden.md"), "# Ignored").unwrap();
    }
    fs::write(dir.path().join(".DS_Store"), b"binary").unwrap();
    fs::write(dir.path().join("archive.zip"), b"not-markdown-or-image").unwrap();
    fs::create_dir_all(dir.path().join("assets")).unwrap();
    fs::write(dir.path().join("assets/diagram.PNG"), b"image-bytes").unwrap();
    fs::write(dir.path().join("assets/notes.txt"), b"ignored-txt").unwrap();

    fs::create_dir_all(dir.path().join("zeta")).unwrap();
    fs::write(dir.path().join("zeta/log.markdown"), "# Markdown ext").unwrap();
    fs::create_dir_all(dir.path().join("Alpha")).unwrap();
    fs::write(dir.path().join("Alpha/first.md"), "# First").unwrap();

    fs::write(dir.path().join("zoo.md"), "# Zoo").unwrap();
    fs::write(dir.path().join("architecture.md"), "# Arch").unwrap();

    let session = WorkspaceSession::default();
    let info = session.open_vault(dir.path().to_str().unwrap()).unwrap();
    let tree = session.list_tree(&info.path).unwrap();

    assert_eq!(tree.len(), 5);
    match &tree[0] {
        TreeNode::Folder {
            name,
            path,
            children,
        } => {
            assert_eq!(name, "Alpha");
            assert_eq!(path, "Alpha");
            assert_eq!(children.len(), 1);
        }
        _ => panic!("expected Alpha folder first"),
    }
    match &tree[1] {
        TreeNode::Folder {
            name,
            path,
            children,
        } => {
            assert_eq!(name, "assets");
            assert_eq!(path, "assets");
            assert_eq!(children.len(), 1);
            match &children[0] {
                TreeNode::File {
                    display_name, path, ..
                } => {
                    assert_eq!(display_name, "diagram.PNG");
                    assert_eq!(path, "assets/diagram.PNG");
                }
                _ => panic!("expected image file inside assets"),
            }
        }
        _ => panic!("expected assets folder second"),
    }
    match &tree[2] {
        TreeNode::Folder {
            name,
            path,
            children,
        } => {
            assert_eq!(name, "zeta");
            assert_eq!(path, "zeta");
            assert_eq!(children.len(), 1);
            match &children[0] {
                TreeNode::File {
                    display_name, path, ..
                } => {
                    assert_eq!(display_name, "log");
                    assert_eq!(path, "zeta/log.markdown");
                }
                _ => panic!("expected .markdown file inside zeta"),
            }
        }
        _ => panic!("expected zeta folder third"),
    }
    match &tree[3] {
        TreeNode::File {
            display_name, path, ..
        } => {
            assert_eq!(display_name, "architecture");
            assert_eq!(path, "architecture.md");
        }
        _ => panic!("expected architecture.md fourth"),
    }
    match &tree[4] {
        TreeNode::File {
            display_name, path, ..
        } => {
            assert_eq!(display_name, "zoo");
            assert_eq!(path, "zoo.md");
        }
        _ => panic!("expected zoo.md fifth"),
    }

    // Search index only indexes Markdown notes, never image files.
    assert!(session.search_docs("diagram", 10).is_empty());
    // First-file selection skips images and returns the first Markdown note.
    assert_eq!(
        inkstone_lib::vault::find_first_file(&tree[1..]),
        Some("zeta/log.markdown".to_string())
    );
    assert!(!inkstone_lib::vault::tree_contains_file(
        &tree,
        "assets/diagram.PNG"
    ));
}

#[test]
fn full_note_and_folder_crud_workflow_through_workspace_session() {
    let dir = tempfile::tempdir().unwrap();
    let session = WorkspaceSession::default();
    let info = session.open_vault(dir.path().to_str().unwrap()).unwrap();
    let vault = &info.path;

    let folder = session.create_folder(vault, "projects/2026").unwrap();
    assert_eq!(folder, "projects/2026");
    assert!(dir.path().join("projects/2026").is_dir());

    // Duplicate folder name must fail cleanly.
    assert!(session.create_folder(vault, "projects/2026").is_err());

    // Creating a note without extension appends `.md` and normalizes CRLF to LF for new files.
    let created = session
        .create_doc(
            vault,
            "projects/2026/roadmap",
            Some("# Roadmap\r\n\r\nShip v1.\r\n"),
        )
        .unwrap();
    assert_eq!(created.path, "projects/2026/roadmap.md");
    assert_eq!(
        fs::read(dir.path().join("projects/2026/roadmap.md")).unwrap(),
        b"# Roadmap\n\nShip v1.\n"
    );

    // Case-colliding sibling creation must be rejected across platforms.
    assert!(session
        .create_doc(vault, "projects/2026/ROADMAP.md", Some("duplicate"))
        .is_err());

    // Reading strips UTF-8 BOM transparently while keeping disk hash accurate.
    fs::write(
        dir.path().join("bom-note.md"),
        b"\xEF\xBB\xBF# BOM Heading\nBody\n",
    )
    .unwrap();
    let bom_doc = session.read_doc(vault, "bom-note.md").unwrap();
    assert_eq!(bom_doc.content, "# BOM Heading\nBody\n");

    // Move note into another folder and then perform a case-only rename.
    let moved = session
        .rename_entry(vault, "projects/2026/roadmap.md", "archive/roadmap.md")
        .unwrap();
    assert_eq!(moved, "archive/roadmap.md");
    assert!(!dir.path().join("projects/2026/roadmap.md").exists());
    assert!(dir.path().join("archive/roadmap.md").exists());

    let case_renamed = session
        .rename_entry(vault, "archive/roadmap.md", "archive/Roadmap.md")
        .unwrap();
    assert_eq!(case_renamed, "archive/Roadmap.md");

    // Moving a folder inside itself must be rejected.
    assert!(session
        .rename_entry(vault, "archive", "archive/nested/sub")
        .is_err());

    // Delete file and folder using injected remover (simulating OS Trash without polluting host Trash).
    session
        .delete_entry_with(vault, "archive/Roadmap.md", |abs| {
            fs::remove_file(abs).map_err(|e| e.to_string())
        })
        .unwrap();
    assert!(!dir.path().join("archive/Roadmap.md").exists());

    // Deleting a non-existent path returns an error.
    assert!(session
        .delete_entry_with(vault, "archive/Roadmap.md", |_| Ok(()))
        .is_err());
}

#[test]
fn rejects_case_only_rename_collision_when_distinct_cased_files_exist() {
    let dir = tempfile::tempdir().unwrap();
    let session = WorkspaceSession::default();
    let info = session.open_vault(dir.path().to_str().unwrap()).unwrap();

    let lower = dir.path().join("note.md");
    let upper = dir.path().join("Note.md");
    fs::write(&lower, "lower").unwrap();
    fs::write(&upper, "upper").unwrap();

    // On case-sensitive filesystems (Linux), both files exist independently and rename must not clobber.
    let both_distinct = fs::read_to_string(&lower).unwrap() != fs::read_to_string(&upper).unwrap();
    if both_distinct {
        assert!(session
            .rename_entry(&info.path, "note.md", "Note.md")
            .is_err());
        assert_eq!(fs::read_to_string(&upper).unwrap(), "upper");
    }
}

#[test]
fn creates_new_vault_folder_safely_and_closes_active_vault_cleanly() {
    let parent = tempfile::tempdir().unwrap();
    let parent_str = parent.path().to_str().unwrap();
    let session = WorkspaceSession::default();

    for invalid_name in [
        "",
        "   ",
        ".",
        "..",
        ".hidden",
        "nested/path",
        "CON",
        "bad:name",
    ] {
        assert!(
            session.create_vault(parent_str, invalid_name).is_err(),
            "expected invalid vault name '{invalid_name}' to be rejected"
        );
    }

    let created = session
        .create_vault(parent_str, "  Personal Notes  ")
        .unwrap();
    assert_eq!(created.name, "Personal Notes");
    let created_dir = parent.path().join("Personal Notes");
    assert!(created_dir.is_dir());
    assert_eq!(fs::read_dir(&created_dir).unwrap().count(), 0);

    // Duplicate or case-colliding vault creation under the same parent must fail without clobbering.
    assert!(session.create_vault(parent_str, "Personal Notes").is_err());
    assert!(session.create_vault(parent_str, "personal notes").is_err());

    session
        .create_doc(&created.path, "inbox", Some("# Inbox\n\nneedle-token\n"))
        .unwrap();
    assert_eq!(session.search_docs("needle-token", 10).len(), 1);

    session.close_vault();
    assert!(session.list_tree(&created.path).is_err());
    assert!(session.search_docs("needle-token", 10).is_empty());
    assert!(created_dir.join("inbox.md").is_file());
}

#[test]
fn rejects_ignored_folder_names_and_preserves_unix_permissions_on_save() {
    let dir = tempfile::tempdir().unwrap();
    let session = WorkspaceSession::default();
    let info = session.open_vault(dir.path().to_str().unwrap()).unwrap();
    let vault = &info.path;

    for ignored in ["target", "node_modules", "docs/node_modules", ".git"] {
        assert!(
            session.create_folder(vault, ignored).is_err(),
            "expected ignored folder '{ignored}' creation to be rejected"
        );
    }

    session.create_folder(vault, "notes").unwrap();
    assert!(session
        .rename_entry(vault, "notes", "node_modules")
        .is_err());

    // Existing reserved project folders (`node_modules`, `target`, `dist`, `build`) cannot be renamed or trashed.
    for reserved in ["node_modules", "target", "dist", "build"] {
        let reserved_dir = dir.path().join(reserved);
        fs::create_dir_all(&reserved_dir).unwrap();
        fs::write(reserved_dir.join("pkg.md"), "# External Build Artifact\n").unwrap();
        assert!(
            session
                .rename_entry(vault, reserved, &format!("renamed-{reserved}"))
                .is_err(),
            "expected renaming reserved folder '{reserved}' to be blocked"
        );
        assert!(
            session
                .delete_entry_with(vault, reserved, |_| Ok(()))
                .is_err(),
            "expected trashing reserved folder '{reserved}' to be blocked"
        );
        assert!(reserved_dir.is_dir());
    }

    // Folder rename suppresses watcher self-write notifications for moved subfolders & images, and no-op `SearchIndex::rename_path` preserves docs during rebuild.
    session.create_folder(vault, "notes/sub").unwrap();
    fs::write(dir.path().join("notes/sub/pic.png"), b"png").unwrap();
    session
        .create_doc(vault, "notes/sub/item.md", Some("# Sub Item\n"))
        .unwrap();
    let renamed_folder = session.rename_entry(vault, "notes", "guides").unwrap();
    assert_eq!(renamed_folder, "guides");
    let spurious = session.watcher.process_paths(
        &session.search_index,
        dir.path(),
        vec![
            dir.path().join("guides"),
            dir.path().join("guides/sub"),
            dir.path().join("guides/sub/pic.png"),
            dir.path().join("guides/sub/item.md"),
        ],
    );
    assert!(
        spurious.is_none(),
        "expected self-write suppression for entire renamed folder subtree"
    );

    // Non-Markdown / non-image files cannot be renamed into .md, created via .md rename, or deleted.
    let secret_json = dir.path().join("credentials.json");
    fs::write(&secret_json, "{\"token\":\"secret\"}\n").unwrap();
    assert!(session
        .rename_entry(vault, "credentials.json", "leaked.md")
        .is_err());
    assert!(session
        .delete_entry_with(vault, "credentials.json", |_| Ok(()))
        .is_err());
    session
        .create_doc(vault, "stage.md", Some("payload\n"))
        .unwrap();
    assert!(session.rename_entry(vault, "stage.md", "Makefile").is_err());
    assert!(session
        .rename_entry(vault, "stage.md", "disguised.png")
        .is_err());

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;

        let created = session
            .create_doc(vault, "private.md", Some("top secret\n"))
            .unwrap();
        let abs = dir.path().join("private.md");
        fs::set_permissions(&abs, fs::Permissions::from_mode(0o600)).unwrap();

        session
            .write_doc(
                vault,
                "private.md",
                "still secret\n",
                Some(&created.content_hash),
            )
            .unwrap();
        let mode = fs::metadata(&abs).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
    }
}
