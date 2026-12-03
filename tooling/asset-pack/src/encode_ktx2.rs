//! Native KTX-Software encoder and fidelity gate (ADR 0016).

use std::fs;
use std::path::Path;
use std::process::Command;

use image::{DynamicImage, ImageFormat};

pub use crate::reviewed_ktx::Codec;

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
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Settings {
    /// Preserve raw values and unspecified primaries, as for the water textures ([`is_raw_texture`]).
    pub raw: bool,
    /// Repeat rather than clamp at mip boundaries.
    pub repeat: bool,
}

/// Options for encoding an RGBA8 image into a validated KTX2 tier file.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TierEncode {
    /// Colour interpretation and mipmap wrap mode.
    pub settings: Settings,
    /// Basis Universal codec and parameters.
    pub codec: Codec,
    /// Minimum visible-pixel PSNR (dB) before retrying UASTC without RDO (`None` skips PSNR extraction).
    pub min_psnr: Option<f64>,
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

/// Builds the `ktx create` argument vector for one RGBA8 image and codec choice.
#[must_use]
pub fn create_args(opaque: bool, settings: Settings, codec: Codec) -> Vec<String> {
    let format = if settings.raw {
        "R8G8B8A8_UNORM"
    } else if opaque {
        "R8G8B8_SRGB"
    } else {
        "R8G8B8A8_SRGB"
    };
    let mut args = vec![
        "create".to_owned(),
        "--format".to_owned(),
        format.to_owned(),
        "--assign-tf".to_owned(),
        if settings.raw { "linear" } else { "srgb" }.to_owned(),
        "--assign-primaries".to_owned(),
        if settings.raw { "none" } else { "bt709" }.to_owned(),
        "--threads".to_owned(),
        "1".to_owned(),
        "--generate-mipmap".to_owned(),
        "--mipmap-filter".to_owned(),
        "box".to_owned(),
        "--mipmap-wrap".to_owned(),
        if settings.repeat { "wrap" } else { "clamp" }.to_owned(),
    ];
    match codec {
        Codec::Uastc {
            quality,
            rdo_tenths,
            zstd,
        } => {
            args.extend([
                "--encode".to_owned(),
                "uastc".to_owned(),
                "--uastc-quality".to_owned(),
                quality.to_string(),
                "--zstd".to_owned(),
                zstd.to_string(),
            ]);
            if let Some(tenths) = rdo_tenths {
                let whole = tenths / 10;
                let frac = tenths % 10;
                args.extend(["--uastc-rdo".to_owned(), "--uastc-rdo-l".to_owned()]);
                args.push(format!("{whole}.{frac}"));
            }
        }
        Codec::BasisLz { clevel, qlevel } => {
            args.extend([
                "--encode".to_owned(),
                "basis-lz".to_owned(),
                "--clevel".to_owned(),
                clevel.to_string(),
                "--qlevel".to_owned(),
                qlevel.to_string(),
            ]);
        }
    }
    args
}

/// Runs `ktx create`, validates the output with `ktx validate`, and optionally measures visible PSNR.
fn run_create_once(
    ktx: &Path,
    png: &Path,
    output: &Path,
    decoded: &Path,
    image: &image::RgbaImage,
    args: &[String],
    measure_psnr: bool,
) -> Result<(Vec<u8>, Option<f64>), String> {
    let _ = fs::remove_file(output);
    let result = Command::new(ktx)
        .args(args)
        .arg(png)
        .arg(output)
        .output()
        .map_err(|e| e.to_string())?;
    if !result.status.success() {
        return Err(String::from_utf8_lossy(&result.stderr).into_owned());
    }
    let result = Command::new(ktx)
        .arg("validate")
        .arg(output)
        .output()
        .map_err(|e| e.to_string())?;
    if !result.status.success() {
        return Err(String::from_utf8_lossy(&result.stderr).into_owned());
    }
    let psnr = if measure_psnr {
        let _ = fs::remove_file(decoded);
        let result = Command::new(ktx)
            .args(["extract", "--transcode", "rgba8"])
            .arg(output)
            .arg(decoded)
            .output()
            .map_err(|e| e.to_string())?;
        if !result.status.success() {
            return Err(String::from_utf8_lossy(&result.stderr).into_owned());
        }
        let restored = image::open(decoded).map_err(|e| e.to_string())?.to_rgba8();
        if restored.dimensions() != image.dimensions() {
            return Err("decoded pixel dimensions differ".to_owned());
        }
        Some(visible_psnr(image.as_raw(), restored.as_raw())?)
    } else {
        None
    };
    let bytes = fs::read(output).map_err(|e| e.to_string())?;
    Ok((bytes, psnr))
}

/// Encodes an RGBA8 image into a validated KTX2 buffer for a reviewed texture tier.
///
/// For [`Codec::Uastc`] with RDO and `min_psnr`, retries once without RDO if visible PSNR falls below the
/// threshold, always returning a validated KTX2 buffer for multiple-of-4 images. `scratch` must be a private
/// directory owned by the caller (one per worker thread).
///
/// # Errors
///
/// If the dimensions are not multiples of 4, or if I/O or KTX-Software fails.
pub fn encode_rgba8(
    ktx: &Path,
    image: &image::RgbaImage,
    options: TierEncode,
    scratch: &Path,
) -> Result<(Vec<u8>, Option<f64>), String> {
    if image.width() == 0
        || image.height() == 0
        || !image.width().is_multiple_of(4)
        || !image.height().is_multiple_of(4)
    {
        return Err(format!(
            "KTX2 requires non-zero multiple-of-4 dimensions, got {}x{}",
            image.width(),
            image.height()
        ));
    }
    fs::create_dir_all(scratch).map_err(|e| e.to_string())?;
    let png = scratch.join("input.png");
    let output = scratch.join("output.ktx2");
    let decoded = scratch.join("decoded.png");
    DynamicImage::ImageRgba8(image.clone())
        .save_with_format(&png, ImageFormat::Png)
        .map_err(|e| e.to_string())?;
    let opaque = image.pixels().all(|pixel| pixel.0[3] == 255);
    let primary_args = create_args(opaque, options.settings, options.codec);
    let (bytes, psnr, effective_codec, effective_min_psnr) = match run_create_once(
        ktx,
        &png,
        &output,
        &decoded,
        image,
        &primary_args,
        options.min_psnr.is_some(),
    ) {
        Ok((bytes, psnr)) => (bytes, psnr, options.codec, options.min_psnr),
        Err(_) if matches!(options.codec, Codec::BasisLz { .. }) => {
            // KTX-Software 4.4.2's `basis-lz` SSE4.1 encoder can abort on rare textures
            // (`basisu_kernels_imp.h:28: Assertion early_out_err >= 0 failed`); fall back cleanly to UASTC LDR 4x4.
            let uastc = Codec::Uastc {
                quality: 2,
                rdo_tenths: Some(5),
                zstd: 18,
            };
            let uastc_args = create_args(opaque, options.settings, uastc);
            let (bytes, psnr) =
                run_create_once(ktx, &png, &output, &decoded, image, &uastc_args, true)?;
            (bytes, psnr, uastc, Some(38.0))
        }
        Err(error) => return Err(error),
    };
    if let (
        Some(threshold),
        Some(measured),
        Codec::Uastc {
            quality,
            rdo_tenths: Some(_),
            zstd,
        },
    ) = (effective_min_psnr, psnr, effective_codec)
        && measured < threshold
    {
        let fallback_codec = Codec::Uastc {
            quality,
            rdo_tenths: None,
            zstd,
        };
        let fallback_args = create_args(opaque, options.settings, fallback_codec);
        return run_create_once(ktx, &png, &output, &decoded, image, &fallback_args, true);
    }
    Ok((bytes, psnr))
}

#[cfg(test)]
mod tests {
    use super::{Codec, Settings, create_args, visible_psnr};

    /// Transparent pixels do not penalize visible PSNR.
    #[test]
    fn psnr_ignores_transparent_source_pixels() {
        let original = [0, 0, 0, 0, 100, 100, 100, 255];
        let decoded = [255, 255, 255, 255, 100, 100, 100, 255];
        assert!(visible_psnr(&original, &decoded).is_ok_and(f64::is_infinite));
        assert!(visible_psnr(&original, &[0; 8]).is_ok_and(|value| value < 38.0));
    }

    /// `create_args` sets explicit DFD colour spaces, single-threaded determinism, and valid codec flags.
    #[test]
    fn create_args_matches_codec_and_color_space_rules() {
        let uastc = create_args(
            true,
            Settings {
                raw: false,
                repeat: true,
            },
            Codec::Uastc {
                quality: 2,
                rdo_tenths: Some(5),
                zstd: 18,
            },
        );
        assert!(uastc.windows(2).any(|w| w == ["--format", "R8G8B8_SRGB"]));
        assert!(uastc.windows(2).any(|w| w == ["--assign-tf", "srgb"]));
        assert!(
            uastc
                .windows(2)
                .any(|w| w == ["--assign-primaries", "bt709"])
        );
        assert!(uastc.windows(2).any(|w| w == ["--uastc-rdo-l", "0.5"]));
        assert!(uastc.windows(2).any(|w| w == ["--zstd", "18"]));

        let etc1s = create_args(
            false,
            Settings {
                raw: false,
                repeat: false,
            },
            Codec::BasisLz {
                clevel: 2,
                qlevel: 192,
            },
        );
        assert!(etc1s.windows(2).any(|w| w == ["--format", "R8G8B8A8_SRGB"]));
        assert!(etc1s.windows(2).any(|w| w == ["--encode", "basis-lz"]));
        assert!(etc1s.windows(2).any(|w| w == ["--mipmap-wrap", "clamp"]));
        assert!(!etc1s.iter().any(|arg| arg == "--zstd"));

        let raw = create_args(
            true,
            Settings {
                raw: true,
                repeat: true,
            },
            Codec::Uastc {
                quality: 2,
                rdo_tenths: None,
                zstd: 18,
            },
        );
        assert!(raw.windows(2).any(|w| w == ["--format", "R8G8B8A8_UNORM"]));
        assert!(raw.windows(2).any(|w| w == ["--assign-tf", "linear"]));
        assert!(raw.windows(2).any(|w| w == ["--assign-primaries", "none"]));
    }
}
