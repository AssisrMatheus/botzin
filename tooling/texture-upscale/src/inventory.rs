//! Enumerates standalone artwork and extracts the original PNG streams from Torque interiors.

use std::fs;
use std::io::Cursor;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result, ensure};
use botzin_dif::InteriorResource;
use image::ImageReader;
use sha2::{Digest, Sha256};
use walkdir::WalkDir;

/// One physical raster source and the identity retained in the exported catalog.
pub(crate) struct Asset {
    /// On-disk file available to the chaiNNer loader.
    pub(crate) path: PathBuf,
    /// Original relative path, or container-relative page name for an embedded image.
    pub(crate) relative: PathBuf,
    /// Whether opposite edges join on the surface.
    pub(crate) tiles: bool,
    /// SHA-256 of the exact encoded source bytes.
    pub(crate) digest: String,
    /// Width and height of the original image in pixels.
    pub(crate) size: (u32, u32),
}

/// Measures and fingerprints the same bytes, retaining the original logical path.
fn asset(bytes: &[u8], path: PathBuf, relative: PathBuf, tiles: bool) -> Result<Asset> {
    let size = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()?
        .into_dimensions()
        .with_context(|| {
            format!(
                "read dimensions of {} (check Git LFS content)",
                path.display()
            )
        })?;
    Ok(Asset {
        path,
        relative,
        tiles,
        digest: format!("{:x}", Sha256::digest(bytes)),
        size,
    })
}

/// Extracts an embedded page without re-encoding its pixels or colour metadata.
fn embedded(bytes: &[u8], relative: PathBuf, scratch: &Path) -> Result<Asset> {
    let path = scratch.join("embedded").join(&relative);
    fs::create_dir_all(path.parent().context("missing embedded page directory")?)?;
    fs::write(&path, bytes)?;
    asset(bytes, path, relative, false)
}

/// Adds each lightmap page and optional preview from the validated DIF reader.
fn interior_pages(
    bytes: &[u8],
    relative: &Path,
    scratch: &Path,
    assets: &mut Vec<Asset>,
) -> Result<()> {
    let resource = InteriorResource::parse(bytes)
        .with_context(|| format!("read Torque interior {}", relative.display()))?;
    if let Some(preview) = resource.preview_png {
        assets.push(embedded(&preview, relative.join("preview.png"), scratch)?);
    }
    for (kind, interiors) in [
        ("detail", resource.detail_levels),
        ("subobject", resource.sub_objects),
    ] {
        for (level, interior) in interiors.iter().enumerate() {
            for (page, png) in interior.lightmaps.iter().enumerate() {
                let name = format!("{kind}-{level:02}-lightmap-{page:03}.png");
                assets.push(embedded(png, relative.join(name), scratch)?);
            }
        }
    }
    Ok(())
}

/// Enumerates original PNG/JPEG assets (including IFL frames) and embedded DIF pages.
/// Terrain and interior surface textures wrap. Lightmap atlases, sprites, and GUI images do not.
// spec: docs/upscaling/upscaling.md#tiling-and-padding
pub(crate) fn collect(source: &Path, scratch: &Path) -> Result<Vec<Asset>> {
    ensure!(
        source.is_dir(),
        "source directory does not exist: {}",
        source.display()
    );
    let mut assets = Vec::new();
    for entry in WalkDir::new(source) {
        let entry = entry?;
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        let Some(extension) = path.extension().and_then(|value| value.to_str()) else {
            continue;
        };
        let relative = path.strip_prefix(source)?;
        match extension.to_ascii_lowercase().as_str() {
            "png" | "jpg" | "jpeg" => {
                let bytes = fs::read(path).with_context(|| format!("read {}", path.display()))?;
                let tiles = relative.ancestors().filter_map(Path::file_name).any(|dir| {
                    dir.eq_ignore_ascii_case("terrains") || dir.eq_ignore_ascii_case("interiors")
                });
                assets.push(asset(&bytes, path.to_owned(), relative.to_owned(), tiles)?);
            }
            "dif" => {
                let bytes = fs::read(path).with_context(|| format!("read {}", path.display()))?;
                interior_pages(&bytes, relative, scratch, &mut assets)?;
            }
            _ => {}
        }
    }
    assets.sort_by(|left, right| left.relative.cmp(&right.relative));
    ensure!(
        !assets.is_empty(),
        "no source images under {}",
        source.display()
    );
    Ok(assets)
}
