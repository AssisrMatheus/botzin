//! Native KTX-Software encoder and fidelity gate (ADR 0016).

use std::fs;
use std::path::Path;
use std::process::Command;

use image::{DynamicImage, ImageFormat};

/// The textures a `WaterBlock` names as its surface, shore or specular mask (`water2`, `water_green`, `water_brown`,
/// `lavapool`). The water composes its passes in the framebuffer's encoded domain and samples these raw
/// (`apps/game/src/render-kit/world/environment.ts`), so they keep their values and unspecified primaries (T-226).
const RAW_WATER_TEXTURES: [&str; 4] = ["water2", "water_green", "water_brown", "lavapool"];

/// Whether an image is sampled raw (a water texture), by its file stem.
#[must_use]
pub fn is_raw_texture(source: &str) -> bool {
    Path::new(source).file_stem().is_some_and(|name| {
        RAW_WATER_TEXTURES
            .iter()
            .any(|raw| name.eq_ignore_ascii_case(raw))
    })
}

/// The colour interpretation and sampler boundary of an image.
#[derive(Clone, Copy, Debug)]
pub struct Settings {
    /// Preserve raw values and unspecified primaries, as for the water textures ([`is_raw_texture`]).
    pub raw: bool,
    /// Repeat rather than clamp at mip boundaries.
    pub repeat: bool,
}

/// Checks the external encoder version before building.
///
/// # Errors
///
/// If the binary cannot run or is not version 4.4.2.
pub fn check_version(ktx: &Path) -> Result<(), String> {
    let result = Command::new(ktx)
        .arg("--version")
        .output()
        .map_err(|e| e.to_string())?;
    if result.status.success()
        && String::from_utf8_lossy(&result.stdout).trim() == "ktx version: v4.4.2"
    {
        Ok(())
    } else {
        Err("KTX-Software 4.4.2 required; install the official release or pass --ktx".to_owned())
    }
}

/// PSNR over RGBA channels of source pixels with nonzero alpha.
fn visible_psnr(source: &[u8], decoded: &[u8]) -> Result<f64, String> {
    if source.len() != decoded.len() || !source.len().is_multiple_of(4) {
        return Err("decoded pixel dimensions differ".to_owned());
    }
    let mut error = 0.0;
    let mut samples = 0_u32;
    for (a, b) in source
        .as_chunks::<4>()
        .0
        .iter()
        .zip(decoded.as_chunks::<4>().0.iter())
    {
        if a[3] == 0 {
            continue;
        }
        for (x, y) in a.iter().zip(b) {
            let d = f64::from(*x) - f64::from(*y);
            error += d * d;
            samples += 1;
        }
    }
    if error == 0.0 {
        return Ok(f64::INFINITY);
    }
    Ok(10.0 * (255.0_f64.powi(2) * f64::from(samples) / error).log10())
}

/// Describes why an encode returned no KTX2: dimensions or the two quality attempts.
///
/// # Errors
///
/// If the source image cannot be decoded.
pub fn fallback_reason(source: &[u8]) -> Result<&'static str, String> {
    let image = image::load_from_memory(source).map_err(|e| e.to_string())?;
    if image.width() % 4 != 0 || image.height() % 4 != 0 {
        Ok("base dimensions are not multiples of 4")
    } else {
        Ok("PSNR below 38 dB after retry without RDO")
    }
}

/// Encodes exact decoded source pixels, validates and checks fidelity. Returns `None` for an ineligible or low-quality image.
/// `scratch` must be a private directory owned by the caller; its files are overwritten.
///
/// # Errors
///
/// If decoding, I/O, or KTX-Software fails.
pub fn encode(
    ktx: &Path,
    source: &[u8],
    settings: Settings,
    scratch: &Path,
) -> Result<Option<(Vec<u8>, f64)>, String> {
    let image = image::load_from_memory(source)
        .map_err(|e| e.to_string())?
        .to_rgba8();
    if image.width() % 4 != 0 || image.height() % 4 != 0 {
        return Ok(None);
    }
    fs::create_dir_all(scratch).map_err(|e| e.to_string())?;
    let png = scratch.join("input.png");
    let output = scratch.join("output.ktx2");
    let decoded = scratch.join("decoded.png");
    DynamicImage::ImageRgba8(image.clone())
        .save_with_format(&png, ImageFormat::Png)
        .map_err(|e| e.to_string())?;
    let opaque = image.pixels().all(|pixel| pixel.0[3] == 255);
    let format = if settings.raw {
        "R8G8B8A8_UNORM"
    } else if opaque {
        "R8G8B8_SRGB"
    } else {
        "R8G8B8A8_SRGB"
    };
    for rdo in [true, false] {
        let mut command = Command::new(ktx);
        let _ = command.args([
            "create",
            "--format",
            format,
            "--assign-tf",
            if settings.raw { "linear" } else { "srgb" },
            "--assign-primaries",
            if settings.raw { "none" } else { "bt709" },
            "--encode",
            "uastc",
            "--uastc-quality",
            "2",
            "--zstd",
            "18",
            "--threads",
            "1",
            "--generate-mipmap",
            "--mipmap-filter",
            "box",
            "--mipmap-wrap",
            if settings.repeat { "wrap" } else { "clamp" },
        ]);
        if rdo {
            let _ = command.args(["--uastc-rdo", "--uastc-rdo-l", "0.5"]);
        }
        let _ = fs::remove_file(&output);
        let result = command
            .arg(&png)
            .arg(&output)
            .output()
            .map_err(|e| e.to_string())?;
        if !result.status.success() {
            return Err(String::from_utf8_lossy(&result.stderr).into_owned());
        }
        let result = Command::new(ktx)
            .arg("validate")
            .arg(&output)
            .output()
            .map_err(|e| e.to_string())?;
        if !result.status.success() {
            return Err(String::from_utf8_lossy(&result.stderr).into_owned());
        }
        let _ = fs::remove_file(&decoded);
        let result = Command::new(ktx)
            .args(["extract", "--transcode", "rgba8"])
            .arg(&output)
            .arg(&decoded)
            .output()
            .map_err(|e| e.to_string())?;
        if !result.status.success() {
            return Err(String::from_utf8_lossy(&result.stderr).into_owned());
        }
        let restored = image::open(&decoded).map_err(|e| e.to_string())?.to_rgba8();
        if restored.dimensions() != image.dimensions() {
            return Err("decoded pixel dimensions differ".to_owned());
        }
        let psnr = visible_psnr(image.as_raw(), restored.as_raw())?;
        if psnr >= 38.0 {
            return Ok(Some((fs::read(&output).map_err(|e| e.to_string())?, psnr)));
        }
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::visible_psnr;

    #[test]
    fn psnr_ignores_transparent_source_pixels() {
        let original = [0, 0, 0, 0, 100, 100, 100, 255];
        let decoded = [255, 255, 255, 255, 100, 100, 100, 255];
        assert!(visible_psnr(&original, &decoded).is_ok_and(f64::is_infinite));
        assert!(visible_psnr(&original, &[0; 8]).is_ok_and(|value| value < 38.0));
    }
}
