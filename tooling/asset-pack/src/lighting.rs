//! Decode the terrain chunk of a version 16 mission-lighting cache.
//!
//! The original's `bin:0x5d83f0` reads the cache version and chunk tags. This deliberately accepts only the layout
//! checked against the running original: version 16, one mission chunk (tag 0, a CRC word), then one terrain chunk
//! (tag 2, a CRC word, a PNG that ends at the last byte of the file). `world_1` (`world_1_343fd861.ml`, T-093) and
//! `iceland` (`iceland_95f9a6e5.ml`, T-195) both have it; neither map has interiors. It does not guess interior chunk
//! sizes, and a cache with bytes after the PNG's `IEND` chunk (another chunk) is refused.
//!
//! Channel order (T-093 attempt 3): the cache PNG stores the lumel bits 15-11 in its red channel, but the
//! original's terrain blender multiplies those bits into the **blue** texel and bits 5-1 into the **red** one
//! (`bin:0x603e02`: `PAND [0x904c0c]` = `0xF800` shifts to 16-bit lane 2, `0x07C0` to lane 1 and `0x003E` to lane 0;
//! the packed result puts lane 0 at output bits 15-11 and lane 2 at bits 5-1, an RGBA5551 word; stock
//! `sceneLighting.cc:36-39` `convertColor` packs blue in bits 15-11 the same way). The decoded image is therefore
//! returned in display order: red = bits 5-1, green = bits 10-6, blue = bits 15-11.

use std::io::Cursor;

/// The expected PNG width and height in the terrain cache.
const SIDE: u32 = 512;

/// Reads one little-endian word without trusting an input offset.
fn word(bytes: &[u8], offset: usize) -> Option<u32> {
    let data: [u8; 4] = bytes.get(offset..offset.checked_add(4)?)?.try_into().ok()?;
    Some(u32::from_le_bytes(data))
}

/// The byte length of the PNG at the start of `png` (signature through the `IEND` chunk), or `None` if its chunk
/// list is cut short.
fn png_length(png: &[u8]) -> Option<usize> {
    const SIGNATURE: &[u8] = b"\x89PNG\r\n\x1a\n";
    if png.get(..SIGNATURE.len())? != SIGNATURE {
        return None;
    }
    let mut at = SIGNATURE.len();
    loop {
        let length: [u8; 4] = png.get(at..at.checked_add(4)?)?.try_into().ok()?;
        let kind = png.get(at.checked_add(4)?..at.checked_add(8)?)?;
        let end = at
            .checked_add(12)?
            .checked_add(usize::try_from(u32::from_be_bytes(length)).ok()?)?;
        if end > png.len() {
            return None;
        }
        if kind == b"IEND" {
            return Some(end);
        }
        at = end;
    }
}

/// Decodes the stored 5-bit RGB lumels from the supported cache layout.
///
/// # Errors
///
/// Returns a description if the cache is not the supported layout or its PNG is invalid.
pub fn terrain_lumels(bytes: &[u8]) -> Result<image::RgbImage, String> {
    if word(bytes, 0) != Some(16)
        || word(bytes, 4) != Some(2)
        || word(bytes, 8) != Some(0)
        || word(bytes, 16) != Some(2)
    {
        return Err("expected version 16 with a mission chunk and one terrain chunk".into());
    }
    let png = bytes.get(24..).ok_or("missing terrain PNG")?;
    if png_length(png) != Some(png.len()) {
        return Err("expected the terrain PNG to end the cache (no further chunk)".into());
    }
    let image = image::ImageReader::with_format(Cursor::new(png), image::ImageFormat::Png)
        .decode()
        .map_err(|error| format!("invalid terrain PNG: {error}"))?;
    if image.width() != SIDE || image.height() != SIDE || image.color() != image::ColorType::Rgb8 {
        return Err("expected a 512×512 RGB8 terrain PNG".into());
    }
    let mut rgb = image.into_rgb8();
    if rgb.as_raw().iter().any(|value| *value > 31) {
        return Err("terrain PNG has channels outside the five-bit range".into());
    }
    for pixel in rgb.pixels_mut() {
        pixel.0.swap(0, 2);
    }
    Ok(rgb)
}

/// Reconstructs the engine's little-endian RGB5551 terrain bitmap from display-order five-bit channels
/// (blue in bits 15-11, red in bits 5-1).
#[must_use]
pub fn terrain_rgb5551(image: &image::RgbImage) -> Vec<u8> {
    image
        .pixels()
        .flat_map(|pixel| {
            let [red, green, blue] = pixel.0;
            ((u16::from(blue) << 11) | (u16::from(green) << 6) | (u16::from(red) << 1) | 1)
                .to_le_bytes()
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::{terrain_lumels, terrain_rgb5551};
    use std::io::Cursor;

    /// A mission chunk and a terrain PNG recover the engine's packed 5551 values; trailing or missing bytes are refused.
    #[test]
    #[expect(
        clippy::panic_in_result_fn,
        reason = "the test asserts the decoded pixels"
    )]
    fn decodes_checked_layout_and_rejects_other_layouts() -> Result<(), Box<dyn std::error::Error>>
    {
        let image = image::RgbImage::from_pixel(512, 512, image::Rgb([16, 18, 9]));
        let mut png = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgb8(image).write_to(&mut png, image::ImageFormat::Png)?;
        let mut cache = Vec::new();
        for word in [16_u32, 2, 0, 123, 2, 456] {
            cache.extend(word.to_le_bytes());
        }
        cache.extend(png.into_inner());
        let decoded = terrain_lumels(&cache)?;
        assert_eq!(decoded.get_pixel(0, 0).0, [9, 18, 16]);
        let packed = terrain_rgb5551(&decoded);
        assert_eq!(packed.len(), 512 * 512 * 2);
        assert_eq!(packed.get(..2), Some(&[0x93, 0x84][..]));
        let mut trailing = cache.clone();
        trailing.extend(1_u32.to_le_bytes());
        assert!(terrain_lumels(&trailing).is_err());
        let mut cut = cache.clone();
        cut.truncate(cut.len() - 4);
        assert!(terrain_lumels(&cut).is_err());
        cache[16] = 1;
        assert!(terrain_lumels(&cache).is_err());
        Ok(())
    }
}
