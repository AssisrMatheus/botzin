//! Decode the terrain chunk of a version 16 mission-lighting cache.
//!
//! The original's `bin:0x5d83f0` reads the cache version and chunk tags. This accepts only the layouts walked to
//! the last byte against the original's own caches (`work/t-229/mlwalk.py`; stock `sceneLighting.cc:263-336`
//! `PersistInfo`, `:339-352` `PersistChunk` and `:380-470` `InteriorChunk` give the shape, for reference only):
//!
//! - `u32` version 16, `u32` chunk count `n >= 2`, then the chunks in order, each `u32` type and `u32` CRC.
//! - Chunk 0 is the mission chunk (type 0): the CRC word and nothing else.
//! - Chunk 1 is the terrain chunk (type 2): the CRC word, then a PNG with no length field, ended by its `IEND`.
//! - Chunks 2 to `n - 1` are interior chunks (type 1), one per `InteriorInstance`: the CRC word, a `u32` mini-chunk
//!   size, `u32` count `c` and `c` detail-lightmap counts (`u32`), `u32` count `i` and `i` indices (`u32`), `u32`
//!   lightmap count `l`, `l` PNGs (each ended by its `IEND`), then `u32` size `z` and `z` bytes (the zipped
//!   vertex-light block). The walk reaches the last byte of the file exactly with these rules on every cache
//!   checked: `world_1`, `iceland`, `Islands`, `world_5`, `world_4`, `swamp`, `world_3` (two chunks; T-093, T-195,
//!   T-229), `metalworld_2` (7 chunks, 5 interiors) and `deadcolony` (10 chunks, 8 interiors; T-229 attempt 4).
//!
//! The file must end exactly where the last chunk ends; unknown chunk types, a cut chunk, a count that does not match
//! and trailing bytes are refused. **Interior lighting is not decoded here:** interior chunks are skipped by their
//! sizes only, and decoding their lightmaps and vertex colours belongs to the DIF/interior work (T-012). The terrain
//! decode is the one T-093 checked against the live bitmap and is unchanged.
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
pub(crate) fn word(bytes: &[u8], offset: usize) -> Option<u32> {
    let data: [u8; 4] = bytes.get(offset..offset.checked_add(4)?)?.try_into().ok()?;
    Some(u32::from_le_bytes(data))
}

/// The byte length of the PNG at the start of `png` (signature through the `IEND` chunk), or `None` if its chunk
/// list is cut short.
pub(crate) fn png_length(png: &[u8]) -> Option<usize> {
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

/// Reads `count` little-endian words starting at `at`; returns the offset after them, or `None` if cut short.
fn skip_words(bytes: &[u8], at: usize, count: u32) -> Option<usize> {
    let size = usize::try_from(count).ok()?.checked_mul(4)?;
    let end = at.checked_add(size)?;
    (end <= bytes.len()).then_some(end)
}

/// The offset just after the interior chunk body that starts at `at` (after its type and CRC words), or `None` if
/// it is cut short.
fn interior_end(bytes: &[u8], at: usize) -> Option<usize> {
    // Mini-chunk size (not needed to find the end: the lightmaps and the zip block carry their own lengths).
    let mut at = at.checked_add(4)?;
    for _ in 0..2 {
        // Detail-lightmap counts, then light-map indices: a count word and that many words.
        let count = word(bytes, at)?;
        at = skip_words(bytes, at.checked_add(4)?, count)?;
    }
    let lightmaps = word(bytes, at)?;
    at = at.checked_add(4)?;
    for _ in 0..lightmaps {
        at = at.checked_add(png_length(bytes.get(at..)?)?)?;
    }
    let zip = usize::try_from(word(bytes, at)?).ok()?;
    let end = at.checked_add(4)?.checked_add(zip)?;
    (end <= bytes.len()).then_some(end)
}

/// Decodes the stored 5-bit RGB lumels from the supported cache layout.
///
/// # Errors
///
/// Returns a description if the cache is not the supported layout or its PNG is invalid.
pub fn terrain_lumels(bytes: &[u8]) -> Result<image::RgbImage, String> {
    if word(bytes, 0) != Some(16) || word(bytes, 8) != Some(0) || word(bytes, 16) != Some(2) {
        return Err("expected version 16 with a mission chunk then a terrain chunk".into());
    }
    let chunks = word(bytes, 4).ok_or("missing chunk count")?;
    if chunks < 2 {
        return Err("expected a mission chunk and a terrain chunk".into());
    }
    let png = bytes.get(24..).ok_or("missing terrain PNG")?;
    let png_len = png_length(png).ok_or("the terrain PNG is cut short")?;
    let png_end = 24 + png_len;
    let mut at = png_end;
    for chunk in 2..chunks {
        if word(bytes, at) != Some(1) {
            return Err(format!(
                "chunk {chunk} is not an interior chunk (type 1) at byte {at}"
            ));
        }
        at = at.checked_add(8).ok_or("offset overflow")?;
        at = interior_end(bytes, at)
            .ok_or_else(|| format!("interior chunk {chunk} is cut short"))?;
    }
    if at != bytes.len() {
        return Err(format!(
            "{} bytes follow the last chunk (expected the file to end at byte {at})",
            bytes.len() - at
        ));
    }
    let png = bytes.get(24..png_end).ok_or("missing terrain PNG")?;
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
    use std::path::Path;

    /// A 512x512 RGB8 PNG of one colour.
    fn png_bytes(colour: [u8; 3], side: u32) -> Result<Vec<u8>, image::ImageError> {
        let image = image::RgbImage::from_pixel(side, side, image::Rgb(colour));
        let mut png = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgb8(image).write_to(&mut png, image::ImageFormat::Png)?;
        Ok(png.into_inner())
    }

    /// Appends little-endian words.
    fn words(out: &mut Vec<u8>, values: &[u32]) {
        for value in values {
            out.extend(value.to_le_bytes());
        }
    }

    /// A two-chunk cache (mission, terrain) with the given chunk-count word.
    fn cache(count: u32) -> Result<Vec<u8>, image::ImageError> {
        let mut cache = Vec::new();
        words(&mut cache, &[16, count, 0, 123, 2, 456]);
        cache.extend(png_bytes([16, 18, 9], 512)?);
        Ok(cache)
    }

    /// Appends an interior chunk: two detail counts, three indices, `lightmaps` tiny PNGs and a 5-byte zip block.
    fn interior(out: &mut Vec<u8>, lightmaps: u32) -> Result<(), image::ImageError> {
        words(out, &[1, 77, 999, 2, 7, 8, 3, 1, 2, 3, lightmaps]);
        for _ in 0..lightmaps {
            out.extend(png_bytes([1, 2, 3], 4)?);
        }
        words(out, &[5]);
        out.extend([9, 9, 9, 9, 9]);
        Ok(())
    }

    /// A mission chunk and a terrain PNG recover the engine's packed 5551 values; trailing or missing bytes are refused.
    #[test]
    #[expect(
        clippy::panic_in_result_fn,
        reason = "the test asserts the decoded pixels"
    )]
    fn decodes_checked_layout_and_rejects_other_layouts() -> Result<(), Box<dyn std::error::Error>>
    {
        let mut cache = cache(2)?;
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

    /// Interior chunks are skipped by their sizes; the terrain output equals the two-chunk output.
    #[test]
    #[expect(
        clippy::panic_in_result_fn,
        reason = "the test asserts the decoded pixels"
    )]
    fn skips_interior_chunks() -> Result<(), Box<dyn std::error::Error>> {
        let plain = terrain_lumels(&cache(2)?)?;
        let mut two = cache(4)?;
        interior(&mut two, 2)?;
        interior(&mut two, 0)?;
        assert_eq!(terrain_lumels(&two)?, plain);
        let mut one = cache(3)?;
        interior(&mut one, 1)?;
        assert_eq!(terrain_lumels(&one)?, plain);
        Ok(())
    }

    /// Bad interior layouts are refused with an error: wrong chunk type, cut chunk, trailing byte, count mismatch.
    #[test]
    #[expect(clippy::panic_in_result_fn, reason = "the test asserts the refusals")]
    fn refuses_bad_interior_layouts() -> Result<(), Box<dyn std::error::Error>> {
        let mut good = cache(3)?;
        interior(&mut good, 1)?;
        assert!(terrain_lumels(&good).is_ok());
        let png_end = cache(2)?.len();
        let mut bad_type = good.clone();
        bad_type[png_end] = 3;
        assert!(terrain_lumels(&bad_type).is_err());
        let mut cut = good.clone();
        cut.truncate(cut.len() - 1);
        assert!(terrain_lumels(&cut).is_err());
        let mut trailing = good.clone();
        trailing.push(0);
        assert!(terrain_lumels(&trailing).is_err());
        // Count says two chunks but an interior chunk follows the terrain PNG.
        let mut extra = cache(2)?;
        interior(&mut extra, 0)?;
        assert!(terrain_lumels(&extra).is_err());
        let mut missing = good.clone();
        missing[4] = 4;
        assert!(terrain_lumels(&missing).is_err());
        let mut zero = good.clone();
        zero[4] = 1;
        assert!(terrain_lumels(&zero).is_err());
        Ok(())
    }

    /// The real caches under `work/t-229/` (`#[ignore]`d without `work/`, and all nine must be there when forced, T-255):
    /// the output is byte-identical to the live terrain bitmap the original held (`original-terrain.rgb5551`, T-229),
    /// with and without interior chunks.
    #[test]
    #[ignore = "reads the nine lightmap caches and live bitmaps from work/t-229 (git-ignored)"]
    fn real_caches_equal_the_live_bitmaps() {
        const CASES: [(&str, &str); 9] = [
            ("world_3", "world_3_26224d87"),
            ("world_4", "world_4_51a985f8"),
            ("world_5", "world_5_56f82ba"),
            ("swamp", "swamp_6be45340"),
            ("Islands", "Islands_5012219a"),
            ("metalworld_2", "metalworld_2_d9ae051"),
            ("deadcolony", "deadcolony_561bd144"),
            ("metalworld_2", "metalworld_2_terrain2"),
            ("deadcolony", "deadcolony_terrain2"),
        ];
        let work = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../work/t-229");
        let mut checked = 0_u32;
        for (map, stem) in CASES {
            let dir = work.join(map);
            let cache = std::fs::read(dir.join(format!("{stem}.ml")));
            let live = std::fs::read(dir.join("original-terrain.rgb5551"));
            assert!(
                cache.is_ok() && live.is_ok(),
                "real cache {map}/{stem} is not under work/t-229"
            );
            let (Ok(cache), Ok(live)) = (cache, live) else {
                continue;
            };
            let image = terrain_lumels(&cache);
            assert!(image.is_ok(), "{map}/{stem}: {image:?}");
            if let Ok(image) = image {
                assert!(terrain_rgb5551(&image) == live, "{map}/{stem} differs");
                checked += 1;
            }
        }
        assert!(
            checked == 9,
            "only {checked} of the nine real caches were found"
        );
    }
}
