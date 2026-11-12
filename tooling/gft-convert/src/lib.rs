//! Reads Torque `GOldFont` `.gft` bitmap fonts (T-115).
//!
//! The layout is stock Torque's `GFont::read`, file version 1 (`vendor/Torque-Marble-Blast-Gold/engine/dgl/gFont.cc`
//! lines 388-439), all little-endian: `u32` version, `u32` font height, `u32` baseline, `u32` glyph count, then per
//! glyph nine bytes (`i16` bitmap index, `u8` x offset, `u8` y offset, `u8` width, `u8` height, `i8` x origin,
//! `i8` y origin, `i8` x increment), then `u32` sheet count, then each sheet as a complete PNG file, then the
//! character remap table, 256 `i16` (`-1`: no glyph). Nothing may follow. The reader fails on any deviation, so every
//! byte of a file is accounted for. Findings: `docs/research/gft-fonts.md`.

use std::fmt::Write as _;

/// The only file version the engine reads (`csm_fileVersion`).
pub const FILE_VERSION: u32 = 1;
/// Entries of the character remap table.
pub const REMAP_LEN: usize = 256;
/// The eight-byte PNG signature that starts each sheet.
const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
/// Most glyph records a file may declare; the remap table cannot name more than `i16::MAX`.
const MAX_GLYPHS: u32 = 0x7fff;
/// Most sheets a file may declare, a sanity bound against corrupt counts.
const MAX_SHEETS: u32 = 64;

/// Why a file was rejected.
#[derive(Debug, Eq, PartialEq, thiserror::Error)]
pub enum GftError {
    /// The file ended inside a field.
    #[error("file ends inside {0} at offset {1}")]
    Truncated(&'static str, usize),
    /// The version is not the one the engine reads.
    #[error("unsupported version {0} (the engine reads {FILE_VERSION})")]
    Version(u32),
    /// A count is implausible.
    #[error("{0} count {1} is out of range")]
    Count(&'static str, u32),
    /// A sheet does not start with the PNG signature.
    #[error("sheet {0} at offset {1} is not a PNG")]
    NotPng(usize, usize),
    /// A sheet has no valid header chunk or no end chunk.
    #[error("sheet {0} is a malformed PNG")]
    BadPng(usize),
    /// Bytes remain after the remap table.
    #[error("{0} trailing bytes after the remap table")]
    Trailing(usize),
}

/// One glyph record (`GFont::CharInfo`).
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct CharInfo {
    /// The sheet the glyph is on; `-1` marks a character that is not drawn.
    pub bitmap_index: i16,
    /// Left edge of the glyph on its sheet, in pixels.
    pub x_offset: u8,
    /// Top edge of the glyph on its sheet, in pixels.
    pub y_offset: u8,
    /// Glyph width in pixels.
    pub width: u8,
    /// Glyph height in pixels (rows).
    pub height: u8,
    /// Pen offset to the glyph's left edge (`dglDrawText` adds it to x).
    pub x_origin: i8,
    /// Rows from the baseline up to the glyph's top (`dglDrawText` draws the top at `baseline - y_origin`).
    pub y_origin: i8,
    /// Pen advance in pixels.
    pub x_increment: i8,
}

/// One texture sheet: a PNG file kept byte for byte.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Sheet {
    /// The PNG file's bytes.
    pub png: Vec<u8>,
    /// Width from the PNG header.
    pub width: u32,
    /// Height from the PNG header.
    pub height: u32,
}

/// A parsed font.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Font {
    /// Ascent plus descent, the cell height (`GFont::getHeight`).
    pub height: u32,
    /// Rows from the cell's top to the baseline (`GFont::getBaseline`).
    pub baseline: u32,
    /// The glyph records.
    pub chars: Vec<CharInfo>,
    /// The texture sheets.
    pub sheets: Vec<Sheet>,
    /// Character code to glyph record index; `-1` means no glyph.
    pub remap: Vec<i16>,
}

/// A bounds-checked little-endian cursor.
struct Reader<'a> {
    /// The whole file.
    bytes: &'a [u8],
    /// The next byte to read.
    at: usize,
}

impl<'a> Reader<'a> {
    /// Takes `n` bytes, naming `what` on failure.
    fn take(&mut self, n: usize, what: &'static str) -> Result<&'a [u8], GftError> {
        let end = self
            .at
            .checked_add(n)
            .ok_or(GftError::Truncated(what, self.at))?;
        let slice = self
            .bytes
            .get(self.at..end)
            .ok_or(GftError::Truncated(what, self.at))?;
        self.at = end;
        Ok(slice)
    }

    /// Reads a little-endian `u32`.
    fn u32(&mut self, what: &'static str) -> Result<u32, GftError> {
        let b: [u8; 4] = self
            .take(4, what)?
            .try_into()
            .map_err(|_| GftError::Truncated(what, self.at))?;
        Ok(u32::from_le_bytes(b))
    }
}

/// Reads a big-endian `u32` at the start of a slice.
fn be_u32(bytes: &[u8]) -> Option<u32> {
    let b: [u8; 4] = bytes.get(..4)?.try_into().ok()?;
    Some(u32::from_be_bytes(b))
}

/// Reads one PNG file starting at the cursor: the signature, then chunks through `IEND`.
fn read_sheet(reader: &mut Reader<'_>, index: usize) -> Result<Sheet, GftError> {
    let start = reader.at;
    if reader.take(8, "PNG signature")? != PNG_SIGNATURE {
        return Err(GftError::NotPng(index, start));
    }
    let (mut width, mut height) = (0, 0);
    loop {
        let head = reader.take(8, "PNG chunk header")?;
        let length = be_u32(head).ok_or(GftError::BadPng(index))?;
        let kind = head.get(4..8).ok_or(GftError::BadPng(index))?;
        let body = reader.take(
            usize::try_from(length).map_err(|_| GftError::BadPng(index))?,
            "PNG chunk",
        )?;
        let _crc = reader.take(4, "PNG chunk checksum")?;
        if kind == b"IHDR" {
            width = be_u32(body).ok_or(GftError::BadPng(index))?;
            height = body
                .get(4..)
                .and_then(be_u32)
                .ok_or(GftError::BadPng(index))?;
        } else if kind == b"IEND" {
            break;
        }
    }
    if width == 0 || height == 0 {
        return Err(GftError::BadPng(index));
    }
    let png = reader
        .bytes
        .get(start..reader.at)
        .ok_or(GftError::BadPng(index))?
        .to_vec();
    Ok(Sheet { png, width, height })
}

/// Parses a whole `.gft` file.
///
/// # Errors
///
/// Returns a [`GftError`] when the file is truncated, is not version 1, holds a malformed sheet, or has trailing bytes.
pub fn parse(bytes: &[u8]) -> Result<Font, GftError> {
    let mut reader = Reader { bytes, at: 0 };
    let version = reader.u32("version")?;
    if version != FILE_VERSION {
        return Err(GftError::Version(version));
    }
    let height = reader.u32("font height")?;
    let baseline = reader.u32("baseline")?;
    let count = reader.u32("glyph count")?;
    if count > MAX_GLYPHS {
        return Err(GftError::Count("glyph", count));
    }
    let mut chars = Vec::new();
    for _ in 0..count {
        let r = reader.take(9, "glyph record")?;
        let [
            b0,
            b1,
            x_offset,
            y_offset,
            width,
            glyph_height,
            x_origin,
            y_origin,
            x_increment,
        ] = *r
        else {
            return Err(GftError::Truncated("glyph record", reader.at));
        };
        chars.push(CharInfo {
            bitmap_index: i16::from_le_bytes([b0, b1]),
            x_offset,
            y_offset,
            width,
            height: glyph_height,
            x_origin: i8::from_le_bytes([x_origin]),
            y_origin: i8::from_le_bytes([y_origin]),
            x_increment: i8::from_le_bytes([x_increment]),
        });
    }
    let sheet_count = reader.u32("sheet count")?;
    if sheet_count > MAX_SHEETS {
        return Err(GftError::Count("sheet", sheet_count));
    }
    let mut sheets = Vec::new();
    for index in 0..usize::try_from(sheet_count).unwrap_or(0) {
        sheets.push(read_sheet(&mut reader, index)?);
    }
    let table = reader.take(REMAP_LEN * 2, "remap table")?;
    let remap = table
        .as_chunks::<2>()
        .0
        .iter()
        .map(|pair| i16::from_le_bytes(*pair))
        .collect();
    let rest = bytes.len().saturating_sub(reader.at);
    if rest != 0 {
        return Err(GftError::Trailing(rest));
    }
    Ok(Font {
        height,
        baseline,
        chars,
        sheets,
        remap,
    })
}

impl Font {
    /// The glyph for a character code, as `GFont::getCharInfo` resolves it through the remap table.
    #[must_use]
    pub fn glyph(&self, code: u8) -> Option<&CharInfo> {
        let index = usize::try_from(*self.remap.get(usize::from(code))?).ok()?;
        self.chars.get(index)
    }

    /// The advance of a string in pixels: the sum of each glyph's `x_increment` (`GFont::getStrNWidth`). Bytes with
    /// no glyph add nothing.
    #[must_use]
    pub fn string_width(&self, text: &str) -> i32 {
        text.bytes()
            .filter_map(|code| self.glyph(code))
            .map(|glyph| i32::from(glyph.x_increment))
            .sum()
    }

    /// The metrics as JSON; `stem` names the sheet files (`<stem>.png`, or `<stem>.<n>.png` with several sheets).
    #[must_use]
    pub fn metrics_json(&self, stem: &str) -> String {
        let mut out = String::from("{\n");
        let _ = writeln!(out, "  \"version\": {FILE_VERSION},");
        let _ = writeln!(out, "  \"height\": {},", self.height);
        let _ = writeln!(out, "  \"baseline\": {},", self.baseline);
        out.push_str("  \"sheets\": [\n");
        for (index, sheet) in self.sheets.iter().enumerate() {
            let sep = if index + 1 < self.sheets.len() {
                ","
            } else {
                ""
            };
            let _ = writeln!(
                out,
                "    {{ \"file\": \"{}\", \"width\": {}, \"height\": {} }}{sep}",
                self.sheet_file(stem, index),
                sheet.width,
                sheet.height
            );
        }
        out.push_str("  ],\n  \"remap\": [");
        out.push_str(&join(self.remap.iter().map(ToString::to_string)));
        out.push_str("],\n  \"chars\": [\n");
        for (index, c) in self.chars.iter().enumerate() {
            let sep = if index + 1 < self.chars.len() {
                ","
            } else {
                ""
            };
            let _ = writeln!(
                out,
                "    [{}, {}, {}, {}, {}, {}, {}, {}]{sep}",
                c.bitmap_index,
                c.x_offset,
                c.y_offset,
                c.width,
                c.height,
                c.x_origin,
                c.y_origin,
                c.x_increment
            );
        }
        out.push_str("  ],\n  \"charFields\": [\"sheet\", \"x\", \"y\", \"width\", \"height\", \"xOrigin\", \"yOrigin\", \"xIncrement\"]\n}\n");
        out
    }

    /// The file name of sheet `index` for the output stem.
    #[must_use]
    pub fn sheet_file(&self, stem: &str, index: usize) -> String {
        if self.sheets.len() == 1 {
            format!("{stem}.png")
        } else {
            format!("{stem}.{index}.png")
        }
    }
}

/// Joins strings with commas.
fn join(items: impl Iterator<Item = String>) -> String {
    items.collect::<Vec<_>>().join(",")
}

#[cfg(test)]
mod tests {
    //! Unit tests on a synthetic font; the real `Arial_14.gft` check lives in `native_tests`.

    use super::{GftError, parse};

    /// A minimal valid PNG: signature, `IHDR` for a 4x2 image, `IEND` (checksums are not checked).
    fn tiny_png() -> Vec<u8> {
        let mut png = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
        png.extend_from_slice(&13u32.to_be_bytes());
        png.extend_from_slice(b"IHDR");
        png.extend_from_slice(&4u32.to_be_bytes());
        png.extend_from_slice(&2u32.to_be_bytes());
        png.extend_from_slice(&[8, 0, 0, 0, 0, 0, 0, 0, 0]);
        png.extend_from_slice(&0u32.to_be_bytes());
        png.extend_from_slice(b"IEND");
        png.extend_from_slice(&0u32.to_be_bytes());
        png
    }

    /// A font with a space (advance 3) and an `A` (advance 6, 5 rows), remapped from 32 and 65.
    fn font_bytes() -> Vec<u8> {
        let mut b = Vec::new();
        for v in [1u32, 14, 11, 2] {
            b.extend_from_slice(&v.to_le_bytes());
        }
        b.extend_from_slice(&[0, 0, 0, 0, 0, 0, 0, 0, 3]);
        b.extend_from_slice(&[0, 0, 1, 0, 5, 5, 0, 5, 6]);
        b.extend_from_slice(&1u32.to_le_bytes());
        b.extend_from_slice(&tiny_png());
        for code in 0..256u16 {
            let entry: i16 = match code {
                32 => 0,
                65 => 1,
                _ => -1,
            };
            b.extend_from_slice(&entry.to_le_bytes());
        }
        b
    }

    /// Every field of the synthetic file is decoded and the string width sums the increments.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn decodes_every_field() {
        let font = parse(&font_bytes()).expect("valid font");
        assert_eq!((font.height, font.baseline), (14, 11));
        assert_eq!(
            font.sheets.first().map(|s| (s.width, s.height)),
            Some((4, 2))
        );
        assert_eq!(font.glyph(65).map(|g| g.height), Some(5));
        assert_eq!(font.glyph(66), None);
        assert_eq!(font.string_width("A A"), 15);
        assert!(font.metrics_json("f").contains("\"file\": \"f.png\""));
    }

    /// A wrong version, trailing bytes and truncation are all rejected.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn rejects_bad_files() {
        let mut wrong = font_bytes();
        wrong[0] = 2;
        assert_eq!(parse(&wrong), Err(GftError::Version(2)));
        let mut trailing = font_bytes();
        trailing.push(0);
        assert_eq!(parse(&trailing), Err(GftError::Trailing(1)));
        let short = font_bytes();
        assert!(matches!(
            parse(short.get(..40).unwrap_or(&[])),
            Err(GftError::Truncated(..))
        ));
    }
}

#[cfg(test)]
#[cfg(not(target_arch = "wasm32"))]
mod native_tests {
    //! Reads the real `Arial_14.gft` from `work/` (T-115 oracle item 2); `#[ignore]`d where `work/` is absent (T-255).

    use std::path::PathBuf;

    use super::parse;

    /// `Player (1)` advances 47 px and the capital `P` is 8 rows tall (T-109's measurements).
    #[test]
    #[ignore = "reads the original Arial_14.gft from work/assets (git-ignored)"]
    fn arial_14_matches_t109() {
        let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../work/assets/client/ui/cache/Arial_14.gft");
        let bytes = std::fs::read(path).expect("work/assets Arial_14.gft is readable");
        let font = parse(&bytes).expect("Arial_14.gft parses");
        assert_eq!(font.string_width("Player (1)"), 47);
        assert_eq!(font.glyph(b'P').map(|g| g.height), Some(8));
        assert_eq!((font.height, font.baseline), (14, 11));
    }
}
