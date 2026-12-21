use crate::paths::{
    atomic_write, canonicalize_clean, normalize_rel_posix, relative_markdown_path,
    resolve_vault_path, sha256_hex, to_rel_posix, ALLOWED_IMAGE_EXTS,
};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use image::codecs::png::PngEncoder;
use image::{ColorType, ImageEncoder, ImageFormat};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};

const MAX_ASSET_BYTES: usize = 25 * 1024 * 1024;
const CLIPBOARD_IMAGE_FILE_EXTS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp", "ico", "tif", "tiff",
];

fn clean_ext(ext: &str) -> String {
    ext.trim_start_matches('.')
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric())
        .map(|ch| ch.to_ascii_lowercase())
        .take(10)
        .collect()
}

fn sanitize_ext(ext: &str) -> String {
    let cleaned = clean_ext(ext);
    if ALLOWED_IMAGE_EXTS.contains(&cleaned.as_str()) {
        cleaned
    } else {
        "png".to_string()
    }
}

fn is_tiff_magic(bytes: &[u8]) -> bool {
    matches!(
        bytes,
        [0x49, 0x49, 0x2A, 0x00, ..] | [0x4D, 0x4D, 0x00, 0x2A, ..]
    )
}

pub fn encode_rgba_to_png(width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, String> {
    if width == 0 || height == 0 {
        return Err("clipboard image has zero dimensions".to_string());
    }
    let expected_len = (width as usize)
        .checked_mul(height as usize)
        .and_then(|px| px.checked_mul(4))
        .ok_or_else(|| "clipboard image dimensions overflow".to_string())?;
    if rgba.len() != expected_len {
        return Err("clipboard RGBA buffer length mismatch".to_string());
    }
    let mut png_bytes = Vec::new();
    let encoder = PngEncoder::new(&mut png_bytes);
    encoder
        .write_image(rgba, width, height, ColorType::Rgba8.into())
        .map_err(|err| format!("failed to encode clipboard image as PNG: {err}"))?;
    Ok(png_bytes)
}

fn normalize_image_payload(bytes: Vec<u8>, ext: &str) -> Result<(Vec<u8>, String), String> {
    if bytes.len() > MAX_ASSET_BYTES {
        return Err("image exceeds 25 MB size limit".to_string());
    }
    let cleaned = clean_ext(ext);
    if cleaned == "tif" || cleaned == "tiff" || is_tiff_magic(&bytes) {
        let decoded = image::load_from_memory_with_format(&bytes, ImageFormat::Tiff)
            .map_err(|err| format!("failed to decode TIFF image: {err}"))?;
        let rgba = decoded.into_rgba8();
        let (width, height) = rgba.dimensions();
        let png_bytes = encode_rgba_to_png(width, height, rgba.as_raw())?;
        if png_bytes.len() > MAX_ASSET_BYTES {
            return Err("image exceeds 25 MB size limit".to_string());
        }
        return Ok((png_bytes, "png".to_string()));
    }
    Ok((bytes, sanitize_ext(&cleaned)))
}

pub fn save_asset_bytes(
    vault: &str,
    doc_rel_path: &str,
    raw_bytes: Vec<u8>,
    ext: &str,
) -> Result<(String, PathBuf), String> {
    let doc_norm = normalize_rel_posix(doc_rel_path)?;
    let (bytes, safe_ext) = normalize_image_payload(raw_bytes, ext)?;

    let hash_prefix = &sha256_hex(&bytes)[..16];
    let asset_rel = format!("assets/{hash_prefix}.{safe_ext}");

    let abs = resolve_vault_path(Path::new(vault), &asset_rel)?;
    if let Some(assets_dir) = abs.parent() {
        fs::create_dir_all(assets_dir).map_err(|err| err.to_string())?;
    }

    if !abs.exists() {
        atomic_write(&abs, &bytes)?;
    }

    let actual_rel = to_rel_posix(Path::new(vault), &abs).unwrap_or(asset_rel);
    let markdown_rel = relative_markdown_path(&doc_norm, &actual_rel);
    Ok((markdown_rel, abs))
}

pub fn save_asset(
    vault: &str,
    doc_rel_path: &str,
    base64_data: &str,
    ext: &str,
) -> Result<(String, PathBuf), String> {
    if base64_data.len() > (MAX_ASSET_BYTES / 3 + 1) * 4 + 64 {
        return Err("image exceeds 25 MB size limit".to_string());
    }
    let bytes = BASE64
        .decode(base64_data)
        .map_err(|err| format!("invalid base64 image data: {err}"))?;
    save_asset_bytes(vault, doc_rel_path, bytes, ext)
}

pub fn save_assets_from_paths(
    vault: &str,
    doc_rel_path: &str,
    paths: &[PathBuf],
) -> Result<Vec<(String, PathBuf)>, String> {
    let mut saved = Vec::new();
    for path in paths {
        let Some(link_ext) = path.extension().and_then(|e| e.to_str()) else {
            continue;
        };
        if !CLIPBOARD_IMAGE_FILE_EXTS.contains(&clean_ext(link_ext).as_str()) {
            continue;
        }
        let Ok(resolved) = canonicalize_clean(path) else {
            continue;
        };
        let Some(raw_ext) = resolved.extension().and_then(|e| e.to_str()) else {
            continue;
        };
        let cleaned = clean_ext(raw_ext);
        if !CLIPBOARD_IMAGE_FILE_EXTS.contains(&cleaned.as_str()) {
            continue;
        }
        let Ok(file) = File::open(&resolved) else {
            continue;
        };
        let Ok(meta) = file.metadata() else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        if meta.len() > MAX_ASSET_BYTES as u64 {
            return Err("image exceeds 25 MB size limit".to_string());
        }
        let mut bytes = Vec::with_capacity(meta.len() as usize);
        file.take(MAX_ASSET_BYTES as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|err| format!("failed to read copied image: {err}"))?;
        if bytes.len() > MAX_ASSET_BYTES {
            return Err("image exceeds 25 MB size limit".to_string());
        }
        saved.push(save_asset_bytes(vault, doc_rel_path, bytes, &cleaned)?);
    }
    Ok(saved)
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub fn paste_system_clipboard_images(
    vault: &str,
    doc_rel_path: &str,
) -> Result<Vec<(String, PathBuf)>, String> {
    let mut clipboard = match arboard::Clipboard::new() {
        Ok(cb) => cb,
        Err(_) => return Ok(Vec::new()),
    };

    if let Ok(file_list) = clipboard.get().file_list() {
        let saved_from_files = save_assets_from_paths(vault, doc_rel_path, &file_list)?;
        if !saved_from_files.is_empty() {
            return Ok(saved_from_files);
        }
    }

    if let Ok(img) = clipboard.get_image() {
        let width = u32::try_from(img.width)
            .map_err(|_| "clipboard image width exceeds u32".to_string())?;
        let height = u32::try_from(img.height)
            .map_err(|_| "clipboard image height exceeds u32".to_string())?;
        let png_bytes = encode_rgba_to_png(width, height, img.bytes.as_ref())?;
        let saved = save_asset_bytes(vault, doc_rel_path, png_bytes, "png")?;
        return Ok(vec![saved]);
    }

    Ok(Vec::new())
}

#[cfg(any(target_os = "android", target_os = "ios"))]
pub fn paste_system_clipboard_images(
    _vault: &str,
    _doc_rel_path: &str,
) -> Result<Vec<(String, PathBuf)>, String> {
    Ok(Vec::new())
}
