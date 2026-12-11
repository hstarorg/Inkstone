use crate::paths::{atomic_write, normalize_rel_posix, relative_markdown_path, sha256_hex};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use std::fs;
use std::path::{Path, PathBuf};

fn sanitize_ext(ext: &str) -> String {
    let cleaned: String = ext
        .trim_start_matches('.')
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric())
        .map(|ch| ch.to_ascii_lowercase())
        .take(10)
        .collect();
    if cleaned.is_empty() {
        "png".to_string()
    } else {
        cleaned
    }
}

pub fn save_asset(
    vault: &str,
    doc_rel_path: &str,
    base64_data: &str,
    ext: &str,
) -> Result<(String, PathBuf), String> {
    let doc_norm = normalize_rel_posix(doc_rel_path)?;
    let bytes = BASE64
        .decode(base64_data)
        .map_err(|err| format!("invalid base64 image data: {err}"))?;
    let hash_prefix = &sha256_hex(&bytes)[..16];
    let safe_ext = sanitize_ext(ext);
    let asset_rel = format!("assets/{hash_prefix}.{safe_ext}");

    let canonical_root = fs::canonicalize(Path::new(vault)).map_err(|err| err.to_string())?;
    let assets_dir = canonical_root.join("assets");
    fs::create_dir_all(&assets_dir).map_err(|err| err.to_string())?;
    let abs = assets_dir.join(format!("{hash_prefix}.{safe_ext}"));

    if !abs.exists() {
        atomic_write(&abs, &bytes)?;
    }

    let markdown_rel = relative_markdown_path(&doc_norm, &asset_rel);
    Ok((markdown_rel, abs))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_deduped_asset_and_returns_relative_markdown_path() {
        let dir = tempfile::tempdir().unwrap();
        let vault = dir.path().to_str().unwrap();
        let payload = BASE64.encode(b"fake-png-bytes");

        let (rel_root, abs1) = save_asset(vault, "README.md", &payload, "PNG").unwrap();
        assert!(rel_root.starts_with("assets/"));
        assert!(rel_root.ends_with(".png"));
        assert!(abs1.exists());

        let (rel_nested, abs2) =
            save_asset(vault, "projects/deep/note.md", &payload, "png").unwrap();
        assert_eq!(abs1, abs2);
        assert!(rel_nested.starts_with("../../assets/"));
    }
}
