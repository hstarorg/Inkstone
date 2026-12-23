use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use image::codecs::tiff::TiffEncoder;
use image::{ExtendedColorType, ImageEncoder};
use inkstone_lib::{assets, WorkspaceSession};
use std::fs;
use std::io::Cursor;

#[test]
fn deduplicates_pasted_images_and_computes_document_relative_paths() {
    let dir = tempfile::tempdir().unwrap();
    let session = WorkspaceSession::default();
    let info = session.open_vault(dir.path().to_str().unwrap()).unwrap();
    let vault = &info.path;

    let png_payload = BASE64.encode(b"\x89PNG\r\n\x1a\nfake-diagram-bytes");

    let rel_from_root = session
        .save_asset(vault, "README.md", &png_payload, ".PNG")
        .unwrap();
    assert!(rel_from_root.starts_with("assets/"));
    assert!(rel_from_root.ends_with(".png"));
    assert!(dir.path().join(&rel_from_root).is_file());

    // Saving identical bytes from a deeply nested note reuses the exact same asset file
    // and produces a relative Markdown path (`../../assets/<hash>.png`).
    let rel_from_nested = session
        .save_asset(vault, "projects/2026/design.md", &png_payload, "png")
        .unwrap();
    assert_eq!(rel_from_nested, format!("../../{rel_from_root}"));

    let asset_files: Vec<_> = fs::read_dir(dir.path().join("assets"))
        .unwrap()
        .flatten()
        .collect();
    assert_eq!(asset_files.len(), 1);

    // Unsafe or unknown extensions fall back to `.png`; invalid base64 is rejected.
    let diff_payload = BASE64.encode(b"another-image-payload");
    let sanitized = session
        .save_asset(vault, "README.md", &diff_payload, "html")
        .unwrap();
    assert!(sanitized.ends_with(".png"));

    assert!(session
        .save_asset(vault, "README.md", "%%%not-valid-base64%%%", "png")
        .is_err());
}

#[test]
fn enforces_active_vault_boundary_and_cross_platform_path_security() {
    let vault_a = tempfile::tempdir().unwrap();
    let vault_b = tempfile::tempdir().unwrap();
    fs::write(vault_a.path().join("a.md"), "# Vault A\n").unwrap();
    fs::write(vault_b.path().join("b.md"), "# Vault B\n").unwrap();

    let path_a = vault_a.path().to_str().unwrap();
    let path_b = vault_b.path().to_str().unwrap();

    let session = WorkspaceSession::default();

    // Before opening any vault, every vault-scoped operation must fail.
    assert!(session.list_tree(path_a).is_err());
    assert!(session.read_doc(path_a, "a.md").is_err());

    let info_a = session.open_vault(path_a).unwrap();
    assert!(session.read_doc(&info_a.path, "a.md").is_ok());

    // Cross-vault requests targeting `vault_b` while `vault_a` is active must be blocked.
    assert!(session.list_tree(path_b).is_err());
    assert!(session.read_doc(path_b, "b.md").is_err());
    assert!(session.write_doc(path_b, "b.md", "hijack", None).is_err());
    assert!(session
        .create_doc(path_b, "injected.md", Some("hijack"))
        .is_err());
    assert!(session
        .active_vault
        .verify_active_or_previous(path_b)
        .is_err());

    // After switching to `vault_b`, normal vault operations reject `vault_a`, while
    // `verify_active_or_previous` authorizes only `vault_b` and the just-left `vault_a`.
    let vault_c = tempfile::tempdir().unwrap();
    let path_c = vault_c.path().to_str().unwrap();
    let info_b = session.open_vault(path_b).unwrap();
    assert!(session.active_vault.verify(&info_a.path).is_err());
    assert!(session.active_vault.verify(&info_b.path).is_ok());
    assert_eq!(
        session
            .active_vault
            .verify_active_or_previous(&info_a.path)
            .unwrap(),
        info_a.path
    );
    assert!(session
        .active_vault
        .verify_active_or_previous(path_c)
        .is_err());

    let info_a = session.open_vault(path_a).unwrap();

    // Path traversal, hidden dotfiles, Windows reserved names, trailing dots/spaces,
    // invalid filename characters, and non-Markdown reads/writes must all be rejected.
    let invalid_paths = [
        "../outside.md",
        "notes/../../outside.md",
        ".env.md",
        "notes/.secret.md",
        "CON.md",
        "notes/aux.md",
        "notes/lpt1.md",
        "notes/bad:colon.md",
        "notes/bad?question.md",
        "notes/bad*star.md",
        "notes/trailing.",
        "notes/trailing ",
        "notes/fake.inkstone-tmp-1.md",
    ];
    for bad in invalid_paths {
        assert!(
            session
                .create_doc(&info_a.path, bad, Some("blocked"))
                .is_err(),
            "expected path '{bad}' to be rejected"
        );
    }

    fs::write(vault_a.path().join("credentials.json"), "{}").unwrap();
    assert!(session.read_doc(&info_a.path, "credentials.json").is_err());
    assert!(session
        .write_doc(&info_a.path, "credentials.json", "{}", None)
        .is_err());
}

#[cfg(unix)]
#[test]
fn blocks_symlink_escapes_dangling_symlinks_and_temp_sweep_symlink_traversal() {
    use std::os::unix::fs::symlink;

    let vault_dir = tempfile::tempdir().unwrap();
    let outside_dir = tempfile::tempdir().unwrap();
    let outside_secret = outside_dir.path().join("secret.md");
    let outside_tmp = outside_dir.path().join("keep.md.inkstone-tmp-999");
    fs::write(&outside_secret, "# Secret outside vault\n").unwrap();
    fs::write(&outside_tmp, "must not be deleted by vault open").unwrap();

    // Plant a symlink loop, a symlinked temp file, an escaping file symlink, and a dangling symlink.
    symlink(vault_dir.path(), vault_dir.path().join("loop")).unwrap();
    symlink(
        &outside_tmp,
        vault_dir.path().join("linked.md.inkstone-tmp-1"),
    )
    .unwrap();
    symlink(&outside_secret, vault_dir.path().join("escaped.md")).unwrap();
    symlink(
        outside_dir.path().join("nonexistent.md"),
        vault_dir.path().join("dangling.md"),
    )
    .unwrap();

    let session = WorkspaceSession::default();
    let info = session
        .open_vault(vault_dir.path().to_str().unwrap())
        .unwrap();

    // Opening vault must not follow symlinks to delete external files or hang on loops.
    assert!(outside_tmp.exists());

    // Symlinked files are excluded from tree listing, search index, reads, and writes.
    assert!(session.list_tree(&info.path).unwrap().is_empty());
    assert!(session.search_docs("Secret", 10).is_empty());
    assert!(session.read_doc(&info.path, "escaped.md").is_err());
    assert!(session
        .write_doc(&info.path, "escaped.md", "overwrite", None)
        .is_err());
    assert!(session
        .write_doc(&info.path, "dangling.md", "overwrite", None)
        .is_err());
}

#[test]
fn transcodes_tiff_to_cross_platform_png_and_imports_copied_image_files() {
    let vault_dir = tempfile::tempdir().unwrap();
    let external_dir = tempfile::tempdir().unwrap();
    let session = WorkspaceSession::default();
    let info = session
        .open_vault(vault_dir.path().to_str().unwrap())
        .unwrap();
    let vault = &info.path;

    let rgba: [u8; 16] = [
        255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255,
    ];
    let mut tiff_bytes = Vec::new();
    TiffEncoder::new(Cursor::new(&mut tiff_bytes))
        .write_image(&rgba, 2, 2, ExtendedColorType::Rgba8)
        .unwrap();

    let tiff_b64 = BASE64.encode(&tiff_bytes);
    let rel_path = session
        .save_asset(vault, "notes/daily.md", &tiff_b64, "tiff")
        .unwrap();
    assert!(rel_path.starts_with("../assets/"));
    assert!(rel_path.ends_with(".png"));

    let saved_file_name = rel_path.trim_start_matches("../");
    let saved_bytes = fs::read(vault_dir.path().join(saved_file_name)).unwrap();
    assert!(saved_bytes.starts_with(b"\x89PNG\r\n\x1a\n"));

    let ext_png = external_dir.path().join("screenshot.png");
    let ext_tiff = external_dir.path().join("capture.tif");
    let ext_txt = external_dir.path().join("notes.txt");
    let raw_png = assets::encode_rgba_to_png(2, 2, &rgba).unwrap();
    fs::write(&ext_png, &raw_png).unwrap();
    fs::write(&ext_tiff, &tiff_bytes).unwrap();
    fs::write(&ext_txt, "not an image").unwrap();

    let imported = session
        .import_asset_files(
            vault,
            "notes/daily.md",
            &[ext_txt, ext_png.clone(), ext_tiff],
        )
        .unwrap();
    assert_eq!(imported.len(), 2);
    assert!(imported[0].starts_with("../assets/"));
    assert!(imported[0].ends_with(".png"));
    assert!(imported[1].ends_with(".png"));

    let other_vault = tempfile::tempdir().unwrap();
    assert!(session
        .import_asset_files(
            other_vault.path().to_str().unwrap(),
            "notes/daily.md",
            &[ext_png],
        )
        .is_err());

    #[cfg(unix)]
    {
        let disguised = external_dir.path().join("disguised.png");
        std::os::unix::fs::symlink(external_dir.path().join("notes.txt"), &disguised).unwrap();
        let skipped = session
            .import_asset_files(vault, "notes/daily.md", &[disguised])
            .unwrap();
        assert!(
            skipped.is_empty(),
            "symlink disguised with .png extension pointing to .txt must be skipped"
        );
    }
}

#[test]
fn resolves_canonical_entry_full_paths_within_active_vault_only() {
    let vault_dir = tempfile::tempdir().unwrap();
    let other_dir = tempfile::tempdir().unwrap();
    fs::create_dir_all(vault_dir.path().join("docs")).unwrap();
    fs::write(vault_dir.path().join("docs/guide.md"), "# Guide\n").unwrap();

    let session = WorkspaceSession::default();
    let info = session
        .open_vault(vault_dir.path().to_str().unwrap())
        .unwrap();

    let resolved_root = session.resolve_entry_path(&info.path, None).unwrap();
    assert_eq!(resolved_root.to_str().unwrap(), info.path);
    assert_eq!(
        session.resolve_entry_path(&info.path, Some("")).unwrap(),
        resolved_root
    );

    let resolved_doc = session
        .resolve_entry_path(&info.path, Some("docs/guide.md"))
        .unwrap();
    assert_eq!(resolved_doc, resolved_root.join("docs").join("guide.md"));

    assert!(session
        .resolve_entry_path(&info.path, Some("../outside.md"))
        .is_err());
    assert!(session
        .resolve_entry_path(other_dir.path().to_str().unwrap(), Some("docs/guide.md"))
        .is_err());
}
