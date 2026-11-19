//! The WebP encoder: libwebp through the `webp` crate. Native only; libwebp is C and does not build for
//! `wasm32-unknown-unknown`.

use webp::{Encoder, WebPConfig};

/// Quality of the lossy WebP made from a JPEG source.
pub const LOSSY_QUALITY: f32 = 90.0;
/// Higher qualities tried, in order, for a JPEG whose [`LOSSY_QUALITY`] output falls below the PSNR bar
/// (`check::MIN_LOSSY_PSNR_DB`): `deadcolony`'s `warzone5.jpg` is 37.7 dB at 90 (T-224). Images that pass at 90 never
/// reach these, so their outputs do not change.
pub const LOSSY_QUALITY_LADDER: [f32; 3] = [95.0, 98.0, 100.0];

/// Encodes an image file's bytes as WebP: lossless (exact, so a fully transparent pixel keeps its colour) for
/// lossless sources, [`LOSSY_QUALITY`] for JPEG. An image without an alpha channel is encoded as RGB.
///
/// # Errors
///
/// If the bytes do not decode or libwebp refuses the image.
pub fn encode_webp(source: &[u8], lossless: bool) -> Result<Vec<u8>, String> {
    encode_webp_at(source, lossless, LOSSY_QUALITY)
}

/// Like [`encode_webp`], with the lossy quality given.
///
/// # Errors
///
/// If the bytes do not decode or libwebp refuses the image.
pub fn encode_webp_at(source: &[u8], lossless: bool, quality: f32) -> Result<Vec<u8>, String> {
    let decoded = image::load_from_memory(source).map_err(|e| e.to_string())?;
    let (width, height) = (decoded.width(), decoded.height());
    let alpha = decoded.color().has_alpha();
    let pixels = if alpha {
        decoded.to_rgba8().into_raw()
    } else {
        decoded.to_rgb8().into_raw()
    };
    let encoder = if alpha {
        Encoder::from_rgba(&pixels, width, height)
    } else {
        Encoder::from_rgb(&pixels, width, height)
    };
    if lossless {
        let mut config = WebPConfig::new().map_err(|()| "libwebp config".to_owned())?;
        config.lossless = 1;
        config.quality = 100.0;
        config.method = 6;
        config.exact = 1;
        let memory = encoder
            .encode_advanced(&config)
            .map_err(|e| format!("libwebp: {e:?}"))?;
        Ok(memory.to_vec())
    } else {
        Ok(encoder.encode(quality).to_vec())
    }
}

/// Encodes raw RGBA pixels as lossless WebP with `exact` set, so every pixel, a transparent one's colour included,
/// decodes back unchanged. The same settings as the lossless branch of [`encode_webp_at`].
///
/// # Errors
///
/// If `pixels` is not `width * height * 4` bytes or libwebp refuses the image.
// spec: docs/specs/ui/design-system.md#icon-atlases
pub fn encode_rgba_lossless(pixels: &[u8], width: u32, height: u32) -> Result<Vec<u8>, String> {
    if pixels.len() as u64 != u64::from(width) * u64::from(height) * 4 {
        return Err(format!(
            "{} bytes is not {width}x{height} RGBA",
            pixels.len()
        ));
    }
    let mut config = WebPConfig::new().map_err(|()| "libwebp config".to_owned())?;
    config.lossless = 1;
    config.quality = 100.0;
    config.method = 6;
    config.exact = 1;
    let memory = Encoder::from_rgba(pixels, width, height)
        .encode_advanced(&config)
        .map_err(|e| format!("libwebp: {e:?}"))?;
    Ok(memory.to_vec())
}
