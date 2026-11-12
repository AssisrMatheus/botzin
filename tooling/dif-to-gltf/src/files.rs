//! File access for the CLI: finding DIFs, resolving material names to image files, reading and writing outputs.

use std::{
    fs, io,
    path::{Path, PathBuf},
};

use crate::convert::Texture;

/// Every `.dif` below `root` (case-insensitive extension), sorted.
///
/// # Errors
/// Any I/O error from reading a directory.
pub fn find_difs(root: &Path) -> io::Result<Vec<PathBuf>> {
    let mut out = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for entry in fs::read_dir(&dir)? {
            let path = entry?.path();
            if path.is_dir() {
                stack.push(path);
            } else if path
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("dif"))
            {
                out.push(path);
            }
        }
    }
    out.sort();
    Ok(out)
}

/// The image extensions the engine's bitmap loaders try, in order (`GBitmap` registered extensions).
const EXTENSIONS: [&str; 6] = ["png", "jpg", "jpeg", "bmp", "gif", "tga"];

/// Finds the image for `material` in `dir`, matching names case-insensitively like the Windows original.
fn find_in(dir: &Path, material: &str) -> Option<PathBuf> {
    let wanted = material.to_ascii_lowercase();
    let names: Vec<(String, PathBuf)> = fs::read_dir(dir)
        .ok()?
        .filter_map(Result::ok)
        .filter(|e| e.path().is_file())
        .map(|e| {
            (
                e.file_name().to_string_lossy().to_ascii_lowercase(),
                e.path(),
            )
        })
        .collect();
    let has_ext = EXTENSIONS
        .iter()
        .any(|e| wanted.ends_with(&format!(".{e}")));
    if has_ext && let Some((_, p)) = names.iter().find(|(n, _)| *n == wanted) {
        return Some(p.clone());
    }
    EXTENSIONS.iter().find_map(|ext| {
        let candidate = format!("{wanted}.{ext}");
        names
            .iter()
            .find(|(n, _)| *n == candidate)
            .map(|(_, p)| p.clone())
    })
}

/// Resolves a material to a PNG or JPEG next to the DIF, then in each parent directory up to `stop`.
///
/// Other bitmap formats (BMP, GIF, TGA) are not embedded; none of the shipped interiors use them.
#[must_use]
pub fn load_texture(dif_dir: &Path, stop: &Path, material: &str) -> Option<Texture> {
    let mut dir = Some(dif_dir);
    while let Some(current) = dir {
        if let Some(path) = find_in(current, material) {
            let ext = path.extension()?.to_string_lossy().to_ascii_lowercase();
            let mime = match ext.as_str() {
                "png" => "image/png",
                "jpg" | "jpeg" => "image/jpeg",
                _ => return None,
            };
            return fs::read(path).ok().map(|bytes| Texture { mime, bytes });
        }
        if current == stop {
            break;
        }
        dir = current.parent();
    }
    None
}
