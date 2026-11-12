//! Decode the interior chunks of a version 16 mission-lighting cache and rebuild each placed interior's lightmaps (T-270).
//!
//! **Read.** The original reads a chunk of type 1 with `bin:0x5d64a0` (`SceneLighting::PersistInfo::InteriorChunk::read`;
//! stock `sceneLighting.cc:377-490`, reference only): after the common `type` and `crc` words (`bin:0x5d0e90`), with
//! vertex lighting off (`DAT_009b2a99 == 0`), a `u32` mini-chunk size, `u32` count and that many detail-level lightmap
//! counts, `u32` count and that many lightmap indices, `u32` lightmap count and that many PNGs; then the vertex-colour
//! block (`u32` size, a zip stream of the alarm flag, per-detail vertex counts and colours). The block is kept raw here:
//! a build that draws per-surface lightmaps does not use it (`smUseVertexLighting` is false; `bin:0x598aa0` is the
//! lightmap renderer, the vertex-colour ones are `bin:0x597be0` and `bin:0x598140`).
//!
//! **Apply.** `bin:0x5d6c10` (`InteriorProxy::setPersistInfo`) checks the chunk's detail count and each lightmap's size
//! against the interior's own pages, duplicates the base page of every listed index and stores `base + diff` per byte
//! (`*dest = *base + *diff` on three bytes per texel, wrapping at 8 bits; stock `sceneLighting.cc:2140-2155`). A page the
//! chunk does not list keeps the base page. The base pages are the lightmaps embedded in the `.dif` (nearly empty:
//! `docs/research/world-lighting.md`), so the diff carries the light.
//!
//! **Vertex colours (T-288).** The same block is what a dynamic shape standing on the interior takes its ambient colour
//! from: `bin:0x5d6c10` copies the persisted block to the instance for every detail level (`memcpy` of `count * 4` bytes
//! into the instance's normal-colour vector, and the alarm vector when the block has an alarm state), whatever
//! `DAT_009b2a99` says, and stock `SceneObject::getLightingAmbientColor` reads it by winding-list index.
//! [`vertex_colors`] inflates it and returns detail level 0 as RGB bytes.
//!
//! The chunk's CRC is the file CRC of the `.dif` as the engine computes it: CRC-32 with the initial value `0xFFFFFFFF`
//! and no final complement (`platform.dif` gives `0xeb31528e`, `pier.dif` `0x1ed46525`, as in `metalworld_2`'s chunks).

use image::{GenericImage, ImageFormat, RgbImage};

use crate::lighting::{png_length, word};

/// One interior chunk as stored.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InteriorChunk {
    /// The `.dif` CRC the chunk was written for.
    pub crc: u32,
    /// Lit pages per detail level.
    pub detail_counts: Vec<u32>,
    /// Page index of each stored diff, detail level by detail level.
    pub indices: Vec<u32>,
    /// The stored diff pages, in the same order as `indices`.
    pub diffs: Vec<RgbImage>,
    /// The zipped vertex-colour block, not decoded.
    pub vertex_zip: Vec<u8>,
}

/// The vertex colours of detail level 0 as RGB bytes, three per winding-list entry (stock `sceneLighting.cc:425-483`).
///
/// The block is a raw deflate stream of `u32` alarm flag, `u32` detail count `n`, `n` per-detail vertex counts, then per detail
/// its colours (four bytes each, `ColorI`) and, with an alarm state, the alarm flag and colours; detail 0 comes first.
///
/// # Errors
/// A message when the stream does not inflate, is cut, or holds no detail level.
pub fn vertex_colors(chunk: &InteriorChunk) -> Result<Vec<u8>, String> {
    // `ZipSubWStream` writes raw deflate data (no zlib header or Adler-32; checked on the real caches: a zlib decoder
    // refuses the block and a raw one inflates it). The reader stops where the data ends, so the end is not required.
    let deflate = chunk.vertex_zip.as_slice();
    let raw = miniz_oxide::inflate::decompress_to_vec(deflate).or_else(|error| {
        if error.output.is_empty() {
            Err(format!(
                "the vertex-colour block does not inflate: {:?}",
                error.status
            ))
        } else {
            Ok(error.output)
        }
    })?;
    let cut = || "the vertex-colour block is cut".to_owned();
    let (head, at) = words(&raw, 0, 2).ok_or_else(cut)?;
    let details = head.get(1).copied().ok_or_else(cut)?;
    let (counts, at) = words(&raw, at, details).ok_or_else(cut)?;
    let first = *counts
        .first()
        .ok_or("the vertex-colour block holds no detail level")?;
    let bytes = usize::try_from(first)
        .ok()
        .and_then(|n| n.checked_mul(4))
        .ok_or_else(cut)?;
    let colors = raw
        .get(at..at.checked_add(bytes).ok_or_else(cut)?)
        .ok_or_else(cut)?;
    Ok(colors
        .as_chunks::<4>()
        .0
        .iter()
        .flat_map(|c| [c[0], c[1], c[2]])
        .collect())
}

/// The CRC the engine stores for a file: standard CRC-32 without the final complement.
#[must_use]
pub fn torque_crc(bytes: &[u8]) -> u32 {
    let mut crc = u32::MAX;
    for &byte in bytes {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            crc = if crc & 1 == 1 {
                (crc >> 1) ^ 0xEDB8_8320
            } else {
                crc >> 1
            };
        }
    }
    crc
}

/// Reads `count` words from `at`; returns them and the offset after.
fn words(bytes: &[u8], at: usize, count: u32) -> Option<(Vec<u32>, usize)> {
    let count = usize::try_from(count).ok()?;
    let end = at.checked_add(count.checked_mul(4)?)?;
    if end > bytes.len() {
        return None;
    }
    let list = (0..count)
        .map(|i| word(bytes, at + i * 4))
        .collect::<Option<Vec<_>>>()?;
    Some((list, end))
}

/// Decodes one RGB8 PNG.
fn rgb_page(png: &[u8], what: &str) -> Result<RgbImage, String> {
    let image = image::ImageReader::with_format(std::io::Cursor::new(png), ImageFormat::Png)
        .decode()
        .map_err(|error| format!("{what}: invalid PNG: {error}"))?;
    if image.color() != image::ColorType::Rgb8 {
        return Err(format!("{what}: expected an RGB8 page"));
    }
    Ok(image.into_rgb8())
}

/// Reads the interior chunks (type 1) of a cache, in file order: one per `InteriorInstance`.
///
/// # Errors
///
/// Returns a description if the cache is not the supported layout (version 16, a mission chunk, a terrain chunk,
/// then interior chunks to the last byte), a page is not an RGB8 PNG, or the counts disagree.
pub fn interior_chunks(bytes: &[u8]) -> Result<Vec<InteriorChunk>, String> {
    if word(bytes, 0) != Some(16) || word(bytes, 8) != Some(0) || word(bytes, 16) != Some(2) {
        return Err("expected version 16 with a mission chunk then a terrain chunk".into());
    }
    let chunks = word(bytes, 4).ok_or("missing chunk count")?;
    if chunks < 2 {
        return Err("expected a mission chunk and a terrain chunk".into());
    }
    let mut at = 24
        + png_length(bytes.get(24..).ok_or("missing terrain PNG")?)
            .ok_or("the terrain PNG is cut short")?;
    let mut list = Vec::new();
    for chunk in 2..chunks {
        let cut = || format!("interior chunk {chunk} is cut short");
        if word(bytes, at) != Some(1) {
            return Err(format!(
                "chunk {chunk} is not an interior chunk (type 1) at byte {at}"
            ));
        }
        let crc = word(bytes, at + 4).ok_or_else(cut)?;
        let mini =
            usize::try_from(word(bytes, at + 8).ok_or_else(cut)?).map_err(|e| e.to_string())?;
        let body = at + 12;
        let (detail_counts, next) =
            words(bytes, body + 4, word(bytes, body).ok_or_else(cut)?).ok_or_else(cut)?;
        let (indices, next) =
            words(bytes, next + 4, word(bytes, next).ok_or_else(cut)?).ok_or_else(cut)?;
        let pages = word(bytes, next).ok_or_else(cut)?;
        let mut cursor = next + 4;
        let mut diffs = Vec::new();
        for page in 0..pages {
            let length = png_length(bytes.get(cursor..).ok_or_else(cut)?).ok_or_else(cut)?;
            let png = bytes.get(cursor..cursor + length).ok_or_else(cut)?;
            diffs.push(rgb_page(
                png,
                &format!("interior chunk {chunk} page {page}"),
            )?);
            cursor += length;
        }
        if cursor != body + mini {
            return Err(format!(
                "interior chunk {chunk}: the mini-chunk size says it ends at byte {}, the pages end at {cursor}",
                body + mini
            ));
        }
        let listed: u64 = detail_counts.iter().map(|count| u64::from(*count)).sum();
        if listed != indices.len() as u64 || listed != diffs.len() as u64 {
            return Err(format!(
                "interior chunk {chunk}: {listed} lit pages listed, {} indices, {} pages",
                indices.len(),
                diffs.len()
            ));
        }
        let zip =
            usize::try_from(word(bytes, cursor).ok_or_else(cut)?).map_err(|e| e.to_string())?;
        let end = (cursor + 4)
            .checked_add(zip)
            .filter(|end| *end <= bytes.len())
            .ok_or_else(cut)?;
        list.push(InteriorChunk {
            crc,
            detail_counts,
            indices,
            diffs,
            vertex_zip: bytes.get(cursor + 4..end).ok_or_else(cut)?.to_vec(),
        });
        at = end;
    }
    if at != bytes.len() {
        return Err(format!("{} bytes follow the last chunk", bytes.len() - at));
    }
    Ok(list)
}

/// One lightmap page of detail level 0 as the instance holds it: the base page, or `base + diff` when listed.
///
/// `base_pages` are the `.dif`'s embedded pages per detail level (PNG bytes). The sizes and the detail count are
/// checked as `bin:0x5d6c10` checks them; a mismatch is an error, as the original refuses the chunk.
///
/// # Errors
///
/// Returns a description if the chunk does not fit the interior.
pub fn instance_pages(
    chunk: &InteriorChunk,
    base_pages: &[Vec<Vec<u8>>],
) -> Result<Vec<RgbImage>, String> {
    if chunk.detail_counts.len() != base_pages.len() {
        return Err(format!(
            "the chunk has {} detail levels, the interior {}",
            chunk.detail_counts.len(),
            base_pages.len()
        ));
    }
    let mut first_level: Vec<RgbImage> = Vec::new();
    let mut next = 0_usize;
    for (level, (count, pages)) in chunk.detail_counts.iter().zip(base_pages).enumerate() {
        if usize::try_from(*count).map_err(|e| e.to_string())? > pages.len() {
            return Err(format!(
                "detail {level}: {count} lit pages, the interior has {}",
                pages.len()
            ));
        }
        let mut instance = pages
            .iter()
            .enumerate()
            .map(|(index, png)| rgb_page(png, &format!("detail {level} base page {index}")))
            .collect::<Result<Vec<_>, _>>()?;
        for _ in 0..*count {
            let index = usize::try_from(*chunk.indices.get(next).ok_or("indices run out")?)
                .map_err(|e| e.to_string())?;
            let diff = chunk.diffs.get(next).ok_or("pages run out")?;
            let page = instance
                .get_mut(index)
                .ok_or_else(|| format!("detail {level}: page index {index} out of range"))?;
            if diff.dimensions() != page.dimensions() {
                return Err(format!(
                    "detail {level} page {index}: the diff is {:?}, the base {:?}",
                    diff.dimensions(),
                    page.dimensions()
                ));
            }
            for (out, delta) in page.as_mut().iter_mut().zip(diff.as_raw()) {
                *out = out.wrapping_add(*delta);
            }
            next += 1;
        }
        if level == 0 {
            first_level = instance;
        }
    }
    Ok(first_level)
}

/// Stacks pages top to bottom, left aligned, as `botzin_dif::atlas_layout` places them; unused texels are black.
///
/// # Errors
///
/// Returns a description if the pages do not fit the layout.
pub fn stack_pages(pages: &[RgbImage]) -> Result<RgbImage, String> {
    let sizes: Vec<(u32, u32)> = pages.iter().map(RgbImage::dimensions).collect();
    let atlas = botzin_dif::atlas_layout(&sizes).ok_or("no lightmap page")?;
    let mut image = RgbImage::new(atlas.width, atlas.height);
    for (page, rect) in pages.iter().zip(&atlas.pages) {
        image
            .copy_from(page, rect.x, rect.y)
            .map_err(|error| error.to_string())?;
    }
    Ok(image)
}

#[cfg(test)]
mod tests {
    //! Tests of the interior chunk reader and the base + diff rule.

    use super::{
        InteriorChunk, instance_pages, interior_chunks, stack_pages, torque_crc, vertex_colors,
    };
    use image::{ImageFormat, Rgb, RgbImage};
    use std::io::Cursor;
    use std::path::Path;

    /// An RGB8 PNG of one colour.
    fn png(colour: [u8; 3], width: u32, height: u32) -> Vec<u8> {
        let mut bytes = Cursor::new(Vec::new());
        let image =
            image::DynamicImage::ImageRgb8(RgbImage::from_pixel(width, height, Rgb(colour)));
        assert!(image.write_to(&mut bytes, ImageFormat::Png).is_ok());
        bytes.into_inner()
    }

    /// Little-endian words appended to `out`.
    fn words(out: &mut Vec<u8>, values: &[u32]) {
        for value in values {
            out.extend(value.to_le_bytes());
        }
    }

    /// A cache with a 512x512 terrain PNG and one interior chunk of one detail level that lists page 1 with `diff`.
    fn cache(diff: [u8; 3]) -> Vec<u8> {
        let mut bytes = Vec::new();
        words(&mut bytes, &[16, 3, 0, 0, 2, 0]);
        bytes.extend(png([1, 2, 3], 512, 512));
        let lightmap = png(diff, 4, 4);
        let mut body = Vec::new();
        words(&mut body, &[1, 1, 1, 1, 1]);
        body.extend(&lightmap);
        words(
            &mut bytes,
            &[1, 0xABCD, u32::try_from(body.len()).unwrap_or(0)],
        );
        bytes.extend(&body);
        words(&mut bytes, &[2]);
        bytes.extend([7, 7]);
        bytes
    }

    /// The CRC is the standard CRC-32 without the final complement: the standard check value of `123456789` is `0xCBF43926`.
    #[test]
    fn crc_has_no_final_complement() {
        assert_eq!(torque_crc(b"123456789"), 0xCBF4_3926 ^ u32::MAX);
        assert_eq!(torque_crc(b""), u32::MAX);
    }

    /// The chunk reader returns the CRC, the lists and the diff page, and refuses a cut or padded file.
    #[test]
    fn reads_one_interior_chunk() {
        let bytes = cache([5, 6, 7]);
        let chunks = interior_chunks(&bytes);
        assert!(chunks.is_ok(), "{chunks:?}");
        let chunks = chunks.unwrap_or_default();
        assert_eq!(chunks.len(), 1);
        let chunk = chunks.first();
        assert_eq!(chunk.map(|chunk| chunk.crc), Some(0xABCD));
        assert_eq!(chunk.map(|chunk| chunk.indices.clone()), Some(vec![1]));
        assert_eq!(
            chunk.map(|chunk| chunk.vertex_zip.clone()),
            Some(vec![7, 7])
        );
        assert_eq!(
            chunk
                .and_then(|chunk| chunk.diffs.first())
                .map(|page| page.get_pixel(3, 3).0),
            Some([5, 6, 7])
        );
        let mut cut = bytes.clone();
        cut.truncate(cut.len() - 1);
        assert!(interior_chunks(&cut).is_err());
        let mut padded = bytes.clone();
        padded.push(0);
        assert!(interior_chunks(&padded).is_err());
        let mut lying = bytes;
        lying[24 + png([1, 2, 3], 512, 512).len() + 8] ^= 1;
        assert!(
            interior_chunks(&lying).is_err(),
            "a wrong mini-chunk size is refused"
        );
    }

    /// `base + diff` wraps at 8 bits per channel; a page the chunk does not list keeps its base; sizes must match.
    #[test]
    fn instance_page_is_base_plus_diff() {
        let chunk = InteriorChunk {
            crc: 0,
            detail_counts: vec![1],
            indices: vec![1],
            diffs: vec![RgbImage::from_pixel(2, 2, Rgb([10, 250, 0]))],
            vertex_zip: Vec::new(),
        };
        let base = vec![vec![png([9, 9, 9], 2, 2), png([250, 10, 3], 2, 2)]];
        let pages = instance_pages(&chunk, &base);
        assert_eq!(
            pages.as_ref().map(|pages| pages
                .iter()
                .map(|page| page.get_pixel(1, 1).0)
                .collect::<Vec<_>>()),
            Ok(vec![[9, 9, 9], [4, 4, 3]])
        );
        let wrong_size = vec![vec![png([0; 3], 2, 2), png([0; 3], 4, 4)]];
        assert!(instance_pages(&chunk, &wrong_size).is_err());
        assert!(
            instance_pages(&chunk, &[vec![png([0; 3], 2, 2)]]).is_err(),
            "index past the pages"
        );
        assert!(
            instance_pages(&chunk, &[base[0].clone(), base[0].clone()]).is_err(),
            "detail count"
        );
    }

    /// Pages stack top to bottom in page order.
    #[test]
    fn pages_stack_in_order() {
        let pages = [
            RgbImage::from_pixel(4, 2, Rgb([1, 1, 1])),
            RgbImage::from_pixel(2, 2, Rgb([2, 2, 2])),
        ];
        let atlas = stack_pages(&pages);
        assert_eq!(atlas.as_ref().map(RgbImage::dimensions), Ok((4, 4)));
        assert_eq!(
            atlas.as_ref().map(|atlas| atlas.get_pixel(3, 1).0),
            Ok([1, 1, 1])
        );
        assert_eq!(
            atlas.as_ref().map(|atlas| atlas.get_pixel(1, 3).0),
            Ok([2, 2, 2])
        );
        assert_eq!(
            atlas.as_ref().map(|atlas| atlas.get_pixel(3, 3).0),
            Ok([0, 0, 0])
        );
    }

    /// The vertex-colour block of a made-up chunk: a raw deflate stream of the alarm flag 0, two details with 3 and 2 colours and
    /// their four-byte colours; detail level 0 comes back as three RGB bytes per entry, the alpha dropped.
    #[test]
    fn vertex_colours_of_detail_zero_are_rgb_triples() {
        let mut raw = Vec::new();
        words(&mut raw, &[0, 2, 3, 2]);
        raw.extend([10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 255]);
        raw.extend([1, 2, 3, 255, 4, 5, 6, 255]);
        let chunk = InteriorChunk {
            crc: 0,
            detail_counts: vec![],
            indices: vec![],
            diffs: vec![],
            vertex_zip: miniz_oxide::deflate::compress_to_vec(&raw, 6),
        };
        assert_eq!(
            vertex_colors(&chunk),
            Ok(vec![10, 20, 30, 40, 50, 60, 70, 80, 90])
        );
    }

    /// A block that is not a deflate stream, and one cut inside the colours, are refused.
    #[test]
    fn a_bad_vertex_colour_block_is_refused() {
        let mut chunk = InteriorChunk {
            crc: 0,
            detail_counts: vec![],
            indices: vec![],
            diffs: vec![],
            vertex_zip: vec![1, 2, 3],
        };
        assert!(vertex_colors(&chunk).is_err());
        let mut raw = Vec::new();
        words(&mut raw, &[0, 1, 5]);
        raw.extend([1, 2, 3, 255]);
        chunk.vertex_zip = miniz_oxide::deflate::compress_to_vec(&raw, 6);
        assert!(vertex_colors(&chunk).is_err());
    }

    /// The real `deadcolony` cache's first interior (`bda.dif`): its detail-0 block has one colour per winding entry of the
    /// `.dif`'s detail level 0, and the first colours are the ones read with `work/t-288/vcol.py` (Python `zlib`, raw inflate):
    /// (26, 26, 26) three times, then (74, 74, 71).
    #[test]
    #[ignore = "reads work/t-229 and work/assets (git-ignored)"]
    fn named_vertex_colours_of_the_real_cache() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        let cache = std::fs::read(root.join("work/t-229/deadcolony/deadcolony_561bd144.ml"));
        let dif =
            std::fs::read(root.join("work/assets/data/interiors/buildings/building_a/bda.dif"));
        assert!(
            cache.is_ok() && dif.is_ok(),
            "real files are not under work/"
        );
        let (Ok(cache), Ok(dif)) = (cache, dif) else {
            return;
        };
        let chunks = interior_chunks(&cache).unwrap_or_default();
        let colors = chunks.first().map(vertex_colors);
        let Some(Ok(colors)) = colors else {
            panic!("vertex colours")
        };
        assert_eq!(
            &colors[..12],
            &[26, 26, 26, 26, 26, 26, 26, 26, 26, 74, 74, 71]
        );
        let resource = botzin_dif::InteriorResource::parse(&dif);
        assert!(resource.is_ok());
        let Ok(resource) = resource else { return };
        assert_eq!(
            Some(colors.len() / 3),
            resource
                .detail_levels
                .first()
                .map(|level| level.windings.len())
        );
    }

    /// Named lumels of the real `metalworld_2` cache (`work/t-229`, git-ignored): the first `platform` instance's page 0
    /// texel (10, 20) is the cache's stored diff `(51, 64, 51)` on a zero base, and page 1 texel (128, 200) stores a
    /// zero diff on the `.dif`'s own fill, `(255, 0, 255)`. The expected values were read from the cache's PNG
    /// (offsets from `work/t-229/mlwalk.py`, decoded with Pillow) and from the `.dif`'s page, not from this code.
    #[test]
    #[ignore = "reads work/t-229 and work/assets (git-ignored)"]
    fn named_lumels_of_the_real_cache() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        let cache = std::fs::read(root.join("work/t-229/metalworld_2/metalworld_2_d9ae051.ml"));
        let dif =
            std::fs::read(root.join("work/assets/data/interiors/buildings/platform/platform.dif"));
        assert!(
            cache.is_ok() && dif.is_ok(),
            "real files are not under work/"
        );
        let (Ok(cache), Ok(dif)) = (cache, dif) else {
            return;
        };
        let chunks = interior_chunks(&cache).unwrap_or_default();
        assert_eq!(chunks.len(), 5);
        let resource = botzin_dif::InteriorResource::parse(&dif);
        assert!(resource.is_ok());
        let Ok(resource) = resource else { return };
        assert_eq!(
            chunks.first().map(|chunk| chunk.crc),
            Some(torque_crc(&dif))
        );
        let base: Vec<Vec<Vec<u8>>> = resource
            .detail_levels
            .iter()
            .map(|level| level.lightmaps.clone())
            .collect();
        let pages = chunks.first().map(|chunk| instance_pages(chunk, &base));
        let Some(Ok(pages)) = pages else {
            panic!("pages")
        };
        assert_eq!(pages.len(), 2);
        assert_eq!(
            pages.first().map(|page| page.get_pixel(10, 20).0),
            Some([51, 64, 51])
        );
        assert_eq!(
            pages.get(1).map(|page| page.get_pixel(128, 200).0),
            Some([255, 0, 255])
        );
        let atlas = stack_pages(&pages);
        assert_eq!(
            atlas
                .as_ref()
                .map(|atlas| atlas.get_pixel(128, 256 + 200).0),
            Ok([255, 0, 255])
        );
    }
}
