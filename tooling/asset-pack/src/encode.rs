//! The WebP encoder: libwebp through the `webp` crate. Native only; libwebp is C and does not build for
//! `wasm32-unknown-unknown`.

use webp::{Encoder, WebPConfig};

/// Quality of the lossy WebP made from a JPEG source.
pub const LOSSY_QUALITY: f32 = 90.0;

/// Encodes an image file's bytes as WebP: lossless (exact, so a fully transparent pixel keeps its colour) for
/// lossless sources, [`LOSSY_QUALITY`] for JPEG. An image without an alpha channel is encoded as RGB.
///
/// # Errors
///
/// If the bytes do not decode or libwebp refuses the image.
pub fn encode_webp(source: &[u8], lossless: bool) -> Result<Vec<u8>, String> {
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
        Ok(encoder.encode(LOSSY_QUALITY).to_vec())
    }
}
