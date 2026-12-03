//! The glyph atlas (T-424): every glyph of the original's bitmap fonts the HUD draws, packed into one lossless WebP.
//!
//! The owner ships the original's glyphs (2026-11-20, ADR 0042): "converted into an atlas with all the glyphs". The
//! input is `tooling/gft-convert`'s output under `client/ui/cache` of the output root (`<stem>.json` and its sheets,
//! `docs/research/gft-fonts.md`); the fonts are [`HUD_GLYPH_FONTS`], the `glyphs` values of the HUD manifest
//! (`packages/design-system/src/components.ts`). Each inked glyph (a positive size on a sheet) becomes one cell, packed
//! by the icon atlases' shelf packer ([`crate::atlas::pack`]: tallest first, then name, one-pixel gutter, so equal
//! inputs give equal bytes) as `(g, g, g, 255)` texels on a transparent ground, which `GlyphText`'s luminance mask
//! reads as the sheet's coverage. The step writes `client/ui/atlas/glyphs.webp` and `glyphs.json`: per font the
//! metrics `gft-convert` wrote, with one sheet (the atlas) and each glyph's `x`, `y` moved to its cell
//! (`docs/specs/ui/components.md#glyph-text`). It decodes the image back and compares every cell with its sheet,
//! pixel for pixel. Output is git-ignored scratch under `work/`; it ships only inside a released `ui/atlases` bundle
//! (spec: docs/specs/release/versions.md#static-release-staging, ADR 0042).

use std::collections::BTreeSet;
use std::fmt::Write as _;
use std::fs;
use std::path::Path;

use image::{GrayImage, Rgba, RgbaImage};
use serde_json::Value;

use crate::Layout;
use crate::atlas::{Atlas, AtlasEntry, OUT_DIR, pack};
use crate::encode::encode_rgba_lossless;
use crate::error::PackError;

// spec: docs/specs/ui/components.md#glyph-text
/// The cached fonts the HUD draws glyphs from: the `glyphs` values of `packages/design-system/src/components.ts`
/// (`Ozone_24` for the Score totals, `customProfiles.cs:234-247`; `Ozone_38` for the round clock, `:202-207`). A test
/// keeps the two lists equal.
pub const HUD_GLYPH_FONTS: &[&str] = &["Ozone_24", "Ozone_38"];
/// The atlas's name: `client/ui/atlas/glyphs.webp` and `.json`.
pub const NAME: &str = "glyphs";
/// Where `gft-convert` writes the fonts, under the output root.
pub const CACHE_DIR: [&str; 3] = ["client", "ui", "cache"];
/// The order of a glyph record's fields, as `gft-convert` writes and `parseGuiFontMetrics` reads them.
const CHAR_FIELDS: [&str; 8] = [
    "sheet",
    "x",
    "y",
    "width",
    "height",
    "xOrigin",
    "yOrigin",
    "xIncrement",
];

/// One converted font: its metrics and its sheets as coverage images.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SourceFont {
    /// The cache's stem, `Ozone_24`.
    pub stem: String,
    /// The cell height (`GFont::getHeight`).
    pub height: i64,
    /// Rows from the cell's top to the baseline.
    pub baseline: i64,
    /// Character code to glyph index; `-1` means no glyph.
    pub remap: Vec<i64>,
    /// The glyph records, in the converter's `charFields` order.
    pub chars: Vec<[i64; 8]>,
    /// The sheets, by index.
    pub sheets: Vec<GrayImage>,
}

/// A font problem, as a [`PackError::Check`] on its file.
fn bad(stem: &str, what: impl Into<String>) -> PackError {
    PackError::Check {
        path: format!("{}/{stem}.json", CACHE_DIR.join("/")),
        what: what.into(),
    }
}

/// Reads an array of integers.
fn integers(value: Option<&Value>) -> Option<Vec<i64>> {
    value?.as_array()?.iter().map(Value::as_i64).collect()
}

/// Reads one converted font and decodes its sheets.
///
/// # Errors
///
/// A missing or malformed metrics file, a missing sheet, or a sheet whose size differs from its record.
pub fn read_font(dir: &Path, stem: &str) -> Result<SourceFont, PackError> {
    let path = dir.join(format!("{stem}.json"));
    let text = fs::read_to_string(&path).map_err(|e| PackError::io(&path, e))?;
    let raw: Value = serde_json::from_str(&text).map_err(|e| bad(stem, e.to_string()))?;
    if raw.get("version").and_then(Value::as_i64) != Some(1) {
        return Err(bad(stem, "is not a version 1 font"));
    }
    let fields: Option<Vec<&str>> = raw
        .get("charFields")
        .and_then(Value::as_array)
        .and_then(|items| items.iter().map(Value::as_str).collect());
    if fields.as_deref() != Some(&CHAR_FIELDS[..]) {
        return Err(bad(stem, "charFields differ from the converter's order"));
    }
    let number = |key: &str| {
        raw.get(key)
            .and_then(Value::as_i64)
            .ok_or_else(|| bad(stem, format!("`{key}` is an integer")))
    };
    let (height, baseline) = (number("height")?, number("baseline")?);
    let remap = integers(raw.get("remap")).ok_or_else(|| bad(stem, "`remap` is integers"))?;
    let chars = raw
        .get("chars")
        .and_then(Value::as_array)
        .ok_or_else(|| bad(stem, "`chars` is an array"))?
        .iter()
        .map(|record| {
            integers(Some(record))
                .and_then(|fields| <[i64; 8]>::try_from(fields).ok())
                .ok_or_else(|| bad(stem, "a glyph record is eight integers"))
        })
        .collect::<Result<Vec<_>, _>>()?;
    let mut sheets = Vec::new();
    for entry in raw
        .get("sheets")
        .and_then(Value::as_array)
        .ok_or_else(|| bad(stem, "`sheets` is an array"))?
    {
        let file = entry
            .get("file")
            .and_then(Value::as_str)
            .filter(|file| !file.contains(['/', '\\']))
            .ok_or_else(|| bad(stem, "a sheet names a file in its folder"))?;
        let sheet_path = dir.join(file);
        let bytes = fs::read(&sheet_path).map_err(|e| PackError::io(&sheet_path, e))?;
        let sheet = image::load_from_memory(&bytes)
            .map_err(|e| bad(stem, format!("{file}: {e}")))?
            .to_luma8();
        let size = (
            entry.get("width").and_then(Value::as_u64),
            entry.get("height").and_then(Value::as_u64),
        );
        if size
            != (
                Some(u64::from(sheet.width())),
                Some(u64::from(sheet.height())),
            )
        {
            return Err(bad(stem, format!("{file} is not the size its record says")));
        }
        sheets.push(sheet);
    }
    Ok(SourceFont {
        stem: stem.to_owned(),
        height,
        baseline,
        remap,
        chars,
        sheets,
    })
}

/// A glyph's cell name: the font and the glyph index, `Ozone_24/016`.
fn cell_name(stem: &str, index: usize) -> String {
    format!("{stem}/{index:03}")
}

/// The rectangle of an inked glyph on its sheet, or `None` for a glyph that draws nothing.
fn inked(record: &[i64; 8]) -> Option<(usize, [u32; 4])> {
    let [sheet, x, y, w, h, ..] = *record;
    let sheet = usize::try_from(sheet).ok()?;
    let rect = [x, y, w, h].map(|v| u32::try_from(v).ok());
    match rect {
        [Some(x), Some(y), Some(w), Some(h)] if w > 0 && h > 0 => Some((sheet, [x, y, w, h])),
        _ => None,
    }
}

/// Cuts every inked glyph of every font as a cell, `(g, g, g, 255)` per texel.
///
/// # Errors
///
/// A glyph whose sheet does not exist or whose rectangle leaves its sheet.
pub fn cut_glyphs(fonts: &[SourceFont]) -> Result<Vec<(String, RgbaImage)>, PackError> {
    let mut cells = Vec::new();
    for font in fonts {
        for (index, record) in font.chars.iter().enumerate() {
            let Some((sheet, [x, y, w, h])) = inked(record) else {
                continue;
            };
            let source = font
                .sheets
                .get(sheet)
                .filter(|s| x + w <= s.width() && y + h <= s.height())
                .ok_or_else(|| {
                    bad(
                        &font.stem,
                        format!("glyph {index} leaves sheet {sheet} or names none"),
                    )
                })?;
            let cell = RgbaImage::from_fn(w, h, |cx, cy| {
                let grey = source.get_pixel(x + cx, y + cy).0[0];
                Rgba([grey, grey, grey, 255])
            });
            cells.push((cell_name(&font.stem, index), cell));
        }
    }
    Ok(cells)
}

/// Joins integers as a JSON array.
fn array(values: &[i64]) -> String {
    let items: Vec<String> = values.iter().map(i64::to_string).collect();
    format!("[{}]", items.join(","))
}

/// The atlas's JSON: its size, then per font (by stem) the metrics with one sheet, the atlas, and each inked glyph at
/// its cell; a glyph that draws nothing keeps its size and offsets at `0, 0` of the sheet (`-1` sheets stay `-1`).
/// One glyph per line, ending in a newline.
#[must_use]
pub fn atlas_json(fonts: &[SourceFont], atlas: &Atlas) -> String {
    let (width, height) = atlas.image.dimensions();
    let mut text =
        format!("{{\n  \"version\": 1,\n  \"size\": [{width}, {height}],\n  \"fonts\": {{\n");
    let mut sorted: Vec<&SourceFont> = fonts.iter().collect();
    sorted.sort_by(|a, b| a.stem.cmp(&b.stem));
    let fields: Vec<String> = CHAR_FIELDS.iter().map(|f| format!("\"{f}\"")).collect();
    for (font_index, font) in sorted.iter().enumerate() {
        let key = serde_json::to_string(&font.stem).unwrap_or_default();
        // NOTE: writing to a String cannot fail.
        let _ = write!(
            text,
            "    {key}: {{\n      \"version\": 1,\n      \"height\": {},\n      \"baseline\": {},\n      \"sheets\": [{{ \"file\": \"{NAME}.webp\", \"width\": {width}, \"height\": {height} }}],\n      \"charFields\": [{}],\n      \"remap\": {},\n      \"chars\": [\n",
            font.height,
            font.baseline,
            fields.join(","),
            array(&font.remap)
        );
        let last = font.chars.len().saturating_sub(1);
        for (index, record) in font.chars.iter().enumerate() {
            let [sheet, _, _, w, h, x_origin, y_origin, x_increment] = *record;
            let moved = match atlas.cells.get(&cell_name(&font.stem, index)) {
                Some(&[cx, cy, _, _]) => [
                    0,
                    i64::from(cx),
                    i64::from(cy),
                    w,
                    h,
                    x_origin,
                    y_origin,
                    x_increment,
                ],
                None => [sheet.min(0), 0, 0, w, h, x_origin, y_origin, x_increment],
            };
            let comma = if index == last { "" } else { "," };
            let _ = writeln!(text, "        {}{comma}", array(&moved));
        }
        let comma = if font_index + 1 == sorted.len() {
            ""
        } else {
            ","
        };
        let _ = writeln!(text, "      ]\n    }}{comma}");
    }
    text.push_str("  }\n}\n");
    text
}

/// Decodes the written image and compares every glyph, read through the JSON as a client reads it, with its sheet.
fn verify(fonts: &[SourceFont], webp: &[u8], json: &str) -> Result<(), PackError> {
    let fail = |what: String| PackError::Check {
        path: format!("{}/{NAME}.webp", OUT_DIR.join("/")),
        what,
    };
    let decoded = image::load_from_memory_with_format(webp, image::ImageFormat::WebP)
        .map_err(|e| fail(e.to_string()))?
        .to_rgba8();
    let parsed: Value = serde_json::from_str(json).map_err(|e| fail(e.to_string()))?;
    for font in fonts {
        let entry = parsed
            .get("fonts")
            .and_then(|f| f.get(&font.stem))
            .ok_or_else(|| fail(format!("{} is not in the JSON", font.stem)))?;
        if integers(entry.get("remap")).as_ref() != Some(&font.remap) {
            return Err(fail(format!("{}: the remap differs", font.stem)));
        }
        let chars = entry.get("chars").and_then(Value::as_array);
        if chars.map(Vec::len) != Some(font.chars.len()) {
            return Err(fail(format!("{}: the glyph count differs", font.stem)));
        }
        for (index, record) in font.chars.iter().enumerate() {
            let moved = chars
                .and_then(|c| integers(c.get(index)))
                .and_then(|fields| <[i64; 8]>::try_from(fields).ok())
                .ok_or_else(|| fail(format!("{} glyph {index} is malformed", font.stem)))?;
            if moved[3..] != record[3..] {
                return Err(fail(format!(
                    "{} glyph {index}: the metrics differ",
                    font.stem
                )));
            }
            let Some((sheet, [x, y, w, h])) = inked(record) else {
                continue;
            };
            let (Some(source), Some((0, [ax, ay, _, _]))) = (font.sheets.get(sheet), inked(&moved))
            else {
                return Err(fail(format!("{} glyph {index} has no cell", font.stem)));
            };
            let same = (0..h).all(|cy| {
                (0..w).all(|cx| {
                    let grey = source.get_pixel(x + cx, y + cy).0[0];
                    ax + cx < decoded.width()
                        && ay + cy < decoded.height()
                        && decoded.get_pixel(ax + cx, ay + cy).0 == [grey, grey, grey, 255]
                })
            });
            if !same {
                return Err(fail(format!(
                    "{} glyph {index} decodes to different pixels",
                    font.stem
                )));
            }
        }
    }
    Ok(())
}

// spec: docs/specs/ui/components.md#glyph-text
/// Packs the given fonts from `<out>/client/ui/cache` into `<out>/client/ui/atlas/glyphs.webp` and `.json`, and
/// verifies them.
///
/// # Errors
///
/// A missing or malformed font, a glyph outside its sheet, a write failure or a failed verification.
pub fn produce_glyph_atlas_of(layout: &Layout, stems: &[&str]) -> Result<AtlasEntry, PackError> {
    let cache = CACHE_DIR.iter().fold(layout.out.clone(), |p, s| p.join(s));
    let fonts = stems
        .iter()
        .map(|stem| read_font(&cache, stem))
        .collect::<Result<Vec<_>, _>>()?;
    let cells = cut_glyphs(&fonts)?;
    let atlas = pack(&cells).map_err(|what| PackError::Check {
        path: NAME.to_owned(),
        what,
    })?;
    let webp = encode_rgba_lossless(
        atlas.image.as_raw(),
        atlas.image.width(),
        atlas.image.height(),
    )
    .map_err(|what| PackError::Check {
        path: NAME.to_owned(),
        what,
    })?;
    let json = atlas_json(&fonts, &atlas);
    verify(&fonts, &webp, &json)?;
    let dir = OUT_DIR.iter().fold(layout.out.clone(), |p, s| p.join(s));
    fs::create_dir_all(&dir).map_err(|e| PackError::io(&dir, e))?;
    let image_path = dir.join(format!("{NAME}.webp"));
    let json_path = dir.join(format!("{NAME}.json"));
    fs::write(&image_path, &webp).map_err(|e| PackError::io(&image_path, e))?;
    fs::write(&json_path, &json).map_err(|e| PackError::io(&json_path, e))?;
    Ok(AtlasEntry {
        name: NAME.to_owned(),
        width: atlas.image.width(),
        height: atlas.image.height(),
        members: atlas.cells.len(),
        bytes: webp.len(),
        output: format!("{}/{NAME}.webp", OUT_DIR.join("/")),
    })
}

/// [`produce_glyph_atlas_of`] for [`HUD_GLYPH_FONTS`].
///
/// # Errors
///
/// As [`produce_glyph_atlas_of`].
pub fn produce_glyph_atlas(layout: &Layout) -> Result<AtlasEntry, PackError> {
    produce_glyph_atlas_of(layout, HUD_GLYPH_FONTS)
}

/// The `glyphs` values of the HUD manifest's source, sorted and once each (the consistency test's reader).
#[must_use]
pub fn manifest_glyph_fonts(components_ts: &str) -> Vec<String> {
    let mut stems = BTreeSet::new();
    for line in components_ts.lines() {
        let Some(rest) = line.trim_start().strip_prefix("glyphs: '") else {
            continue;
        };
        if let Some(stem) = rest.split('\'').next() {
            let _ = stems.insert(stem.to_owned());
        }
    }
    stems.into_iter().collect()
}

#[cfg(test)]
mod tests {
    //! Tests of the glyph atlas: reading a converted font, cutting and packing its glyphs, the JSON a client reads,
    //! a full run on a scratch output root, and the font list against the HUD manifest. The run on the real cache is
    //! the T-424 oracle.

    use super::*;
    use image::Luma;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};

    /// A scratch directory removed on drop.
    struct Scratch(PathBuf);

    impl Scratch {
        /// Makes a fresh empty directory.
        fn new() -> Self {
            static COUNTER: AtomicUsize = AtomicUsize::new(0);
            let path = std::env::temp_dir().join(format!(
                "botzin-glyphs-{}-{}",
                std::process::id(),
                COUNTER.fetch_add(1, Ordering::Relaxed)
            ));
            let _ = fs::remove_dir_all(&path);
            fs::create_dir_all(&path).unwrap_or_default();
            Self(path)
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    /// A layout whose output root holds one converted font, `Test_10`: a space (no ink), `A` 3x4 on sheet 0, `B` 2x2 on
    /// sheet 1, and an undrawn record.
    fn layout(scratch: &Scratch) -> Layout {
        let layout = Layout {
            root: scratch.0.clone(),
            scripts: scratch.0.join("scripts"),
            assets: scratch.0.join("assets"),
            out: scratch.0.join("out"),
            lang: scratch.0.join("lang"),
            missions: Vec::new(),
            weapons: Vec::new(),
            mvp_only: false,
        };
        let cache = CACHE_DIR.iter().fold(layout.out.clone(), |p, s| p.join(s));
        fs::create_dir_all(&cache).unwrap_or_default();
        let sheet0 = GrayImage::from_fn(8, 8, |x, y| {
            Luma([u8::try_from((x * 31 + y * 7) % 256).unwrap_or(0)])
        });
        let sheet1 =
            GrayImage::from_fn(4, 4, |x, y| Luma([u8::try_from(200 + x + y).unwrap_or(0)]));
        sheet0.save(cache.join("Test_10.0.png")).unwrap_or_default();
        sheet1.save(cache.join("Test_10.1.png")).unwrap_or_default();
        let mut remap = vec![-1; 256];
        remap[32] = 0;
        remap[65] = 1;
        remap[66] = 2;
        remap[67] = 3;
        let json = format!(
            r#"{{"version":1,"height":10,"baseline":8,"sheets":[{{"file":"Test_10.0.png","width":8,"height":8}},{{"file":"Test_10.1.png","width":4,"height":4}}],"remap":{},"charFields":["sheet","x","y","width","height","xOrigin","yOrigin","xIncrement"],"chars":[[0,5,5,0,0,0,0,3],[0,2,1,3,4,0,4,4],[1,1,1,2,2,1,2,3],[-1,0,0,0,0,0,0,0]]}}"#,
            array(&remap)
        );
        fs::write(cache.join("Test_10.json"), json).unwrap_or_default();
        layout
    }

    #[test]
    fn a_font_reads_with_its_sheets_and_cuts_only_inked_glyphs() {
        let scratch = Scratch::new();
        let layout = layout(&scratch);
        let cache = CACHE_DIR.iter().fold(layout.out.clone(), |p, s| p.join(s));
        let font = read_font(&cache, "Test_10").unwrap_or_else(|e| panic!("{e}"));
        assert_eq!((font.height, font.baseline, font.sheets.len()), (10, 8, 2));
        let cells = cut_glyphs(&[font]).unwrap_or_default();
        let names: Vec<&str> = cells.iter().map(|(n, _)| n.as_str()).collect();
        assert_eq!(names, ["Test_10/001", "Test_10/002"]);
        assert_eq!(cells[0].1.dimensions(), (3, 4));
        // (2 + 1) * 31 + (1 + 2) * 7 = 114, painted as an opaque grey texel.
        assert_eq!(cells[0].1.get_pixel(1, 2).0, [114, 114, 114, 255]);
    }

    #[test]
    fn a_glyph_outside_its_sheet_or_a_missing_sheet_fails_naming_the_font() {
        let scratch = Scratch::new();
        let layout = layout(&scratch);
        let cache = CACHE_DIR.iter().fold(layout.out.clone(), |p, s| p.join(s));
        let mut font = read_font(&cache, "Test_10").unwrap_or_else(|e| panic!("{e}"));
        font.chars[1] = [0, 6, 6, 3, 4, 0, 4, 4];
        let error = cut_glyphs(&[font]).map(|_| ()).unwrap_err().to_string();
        assert!(
            error.contains("Test_10.json") && error.contains("glyph 1"),
            "{error}"
        );
        fs::remove_file(cache.join("Test_10.1.png")).unwrap_or_default();
        assert!(read_font(&cache, "Test_10").is_err());
    }

    #[test]
    fn the_atlas_json_moves_each_glyph_to_its_cell_and_keeps_the_metrics() {
        let scratch = Scratch::new();
        let layout = layout(&scratch);
        let entry = produce_glyph_atlas_of(&layout, &["Test_10"]).unwrap_or_else(|e| panic!("{e}"));
        assert_eq!((entry.name.as_str(), entry.members), ("glyphs", 2));
        let dir = OUT_DIR.iter().fold(layout.out.clone(), |p, s| p.join(s));
        let json: Value =
            serde_json::from_str(&fs::read_to_string(dir.join("glyphs.json")).unwrap_or_default())
                .unwrap_or_default();
        let font = &json["fonts"]["Test_10"];
        assert_eq!(font["sheets"][0]["file"], "glyphs.webp");
        assert_eq!(font["sheets"][0]["width"], json["size"][0]);
        assert_eq!(font["height"], 10);
        assert_eq!(font["remap"][65], 1);
        // Tallest first: `A` (4 rows) at the origin, `B` after it and the gutter.
        assert_eq!(
            font["chars"][1],
            serde_json::json!([0, 0, 0, 3, 4, 0, 4, 4])
        );
        assert_eq!(
            font["chars"][2],
            serde_json::json!([0, 4, 0, 2, 2, 1, 2, 3])
        );
        assert_eq!(
            font["chars"][0],
            serde_json::json!([0, 0, 0, 0, 0, 0, 0, 3])
        );
        assert_eq!(
            font["chars"][3],
            serde_json::json!([-1, 0, 0, 0, 0, 0, 0, 0])
        );
        // Equal inputs give equal bytes.
        let first = fs::read(dir.join("glyphs.webp")).unwrap_or_default();
        let _ = produce_glyph_atlas_of(&layout, &["Test_10"]).unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(first, fs::read(dir.join("glyphs.webp")).unwrap_or_default());
    }

    #[test]
    fn a_missing_font_fails() {
        let scratch = Scratch::new();
        let layout = layout(&scratch);
        assert!(produce_glyph_atlas_of(&layout, &["Missing_9"]).is_err());
    }

    #[test]
    fn the_font_list_is_the_hud_manifests_glyphs_values() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../packages/design-system/src/components.ts");
        let source = fs::read_to_string(&path).unwrap_or_else(|e| panic!("{e}"));
        let mut expected: Vec<&str> = HUD_GLYPH_FONTS.to_vec();
        expected.sort_unstable();
        assert_eq!(manifest_glyph_fonts(&source), expected);
    }
}
