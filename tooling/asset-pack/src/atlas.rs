//! The icon atlas step (T-416): crops the original's pictorial art into one lossless WebP atlas per context.
//!
//! The spec is data, `packages/design-system/src/atlases.json` (`docs/specs/ui/design-system.md#icon-atlases`): the
//! `general` atlas lists its members one by one, the `weapons` atlas lists each item with the states the install has
//! a picture for and one crop rule per state. For every member this step finds the source image (the language copy
//! first, then `work/assets`, like the HUD step), crops the rectangle, turns the member's `keyOut` colour into
//! transparency, packs all members with a one-pixel transparent gutter by shelf packing (tallest first, ties by
//! name, so equal inputs give equal bytes) and writes `client/ui/atlas/<name>.webp` and `<name>.json`
//! (`{ "size": [w, h], "cells": { "<name>": [x, y, w, h] } }`, the `AtlasManifest` of `atlases.ts`) under the
//! output root. The output is git-ignored scratch under `work/` (spec: docs/specs/release/versions.md#static-release-staging, spec: docs/specs/release/versions.md#static-release-staging); the image is
//! lossless WebP (INV-ASSETS-001). After writing, each atlas is decoded again and every cell is compared with its
//! cropped source, pixel for pixel.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;
use std::fs;
use std::path::Path;

use image::RgbaImage;
use serde_json::Value;

use crate::Layout;
use crate::encode::encode_rgba_lossless;
use crate::error::PackError;
use crate::hud::locate_source;

/// The manifest's path from the repository root.
pub const SPEC: &str = "packages/design-system/src/atlases.json";
/// Transparent pixels between neighbouring cells, so smooth sampling at a cell's edge never reads another icon.
pub const GUTTER: u32 = 1;
/// Output folder under the output root.
pub const OUT_DIR: [&str; 3] = crate::bundles::UI_ATLAS_DIR;
/// The prefix of a manifest `source` that names the language copy; the rest is a `base/...` path inside it.
const LANG_PREFIX: &str = "lang/en-us/";

/// A crop rectangle `[x, y, width, height]` in source pixels.
pub type Rect = [u32; 4];

/// One icon to cut: its name, where it comes from and how.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Member {
    /// The icon's name in the manifest (`stopwatch`, `singlecannon-idle`).
    pub name: String,
    /// The source image, relative to the install root (`base/...` or `lang/en-us/base/...`).
    pub source: String,
    /// The crop in the source image.
    pub rect: Rect,
    /// The colour made transparent, if any.
    pub key_out: Option<[u8; 3]>,
}

/// One atlas to build: its name and its members in spec order.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Spec {
    /// `general` or `weapons`.
    pub name: String,
    /// Every member.
    pub members: Vec<Member>,
}

/// One built atlas: the image and each cell's rectangle in it.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Atlas {
    /// The atlas image.
    pub image: RgbaImage,
    /// Icon name to `[x, y, width, height]` in `image`.
    pub cells: BTreeMap<String, Rect>,
}

/// What one atlas wrote, for the report.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AtlasEntry {
    /// The atlas name.
    pub name: String,
    /// The image's width.
    pub width: u32,
    /// The image's height.
    pub height: u32,
    /// How many icons it holds.
    pub members: usize,
    /// The WebP's size in bytes.
    pub bytes: usize,
    /// The output path of the image, relative to the output root.
    pub output: String,
}

/// A manifest problem, as a [`PackError::Parse`] on the spec file.
fn bad(what: impl Into<String>) -> PackError {
    PackError::Parse {
        path: SPEC.to_owned(),
        line: 0,
        what: what.into(),
    }
}

/// Reads a `[x, y, w, h]` array of non-negative integers.
fn rect_of(value: &Value, context: &str) -> Result<Rect, PackError> {
    let numbers: Option<Vec<u32>> = value.as_array().and_then(|items| {
        items
            .iter()
            .map(|item| item.as_u64().and_then(|n| u32::try_from(n).ok()))
            .collect()
    });
    match numbers.as_deref() {
        Some(&[x, y, w, h]) if w > 0 && h > 0 => Ok([x, y, w, h]),
        _ => Err(bad(format!(
            "{context}: a rect is four integers with a positive size"
        ))),
    }
}

/// Reads `null` or `#rrggbb`.
fn key_of(value: &Value, context: &str) -> Result<Option<[u8; 3]>, PackError> {
    if value.is_null() {
        return Ok(None);
    }
    let text = value
        .as_str()
        .and_then(|s| s.strip_prefix('#'))
        .filter(|s| s.len() == 6)
        .ok_or_else(|| bad(format!("{context}: keyOut is null or `#rrggbb`")))?;
    let channel = |i: usize| {
        text.get(i..i + 2)
            .and_then(|pair| u8::from_str_radix(pair, 16).ok())
            .ok_or_else(|| bad(format!("{context}: keyOut is null or `#rrggbb`")))
    };
    Ok(Some([channel(0)?, channel(2)?, channel(4)?]))
}

/// Reads a string field.
fn text_of<'a>(value: &'a Value, key: &str, context: &str) -> Result<&'a str, PackError> {
    value
        .get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| bad(format!("{context}: `{key}` is a string")))
}

// spec: docs/specs/ui/design-system.md#icon-atlases
/// Parses the atlas specs (`atlases.json`): `general` members as listed, `weapons` expanded per item and state
/// (`<item>-<state>`, the item lower-cased as `weaponIconName` does).
///
/// # Errors
///
/// [`PackError::Parse`] if the JSON or any member does not have the documented shape.
pub fn parse_specs(json: &str) -> Result<Vec<Spec>, PackError> {
    let root: Value = serde_json::from_str(json).map_err(|e| bad(e.to_string()))?;
    let atlases = root
        .get("atlases")
        .ok_or_else(|| bad("no `atlases` object"))?;
    let general = atlases
        .get("general")
        .and_then(|g| g.get("members"))
        .and_then(Value::as_array)
        .ok_or_else(|| bad("general.members is an array"))?;
    let mut members = Vec::new();
    for (index, member) in general.iter().enumerate() {
        let context = format!("general.members[{index}]");
        members.push(Member {
            name: text_of(member, "name", &context)?.to_owned(),
            source: text_of(member, "source", &context)?.to_owned(),
            rect: rect_of(member.get("rect").unwrap_or(&Value::Null), &context)?,
            key_out: key_of(member.get("keyOut").unwrap_or(&Value::Null), &context)?,
        });
    }
    let mut specs = vec![Spec {
        name: "general".to_owned(),
        members,
    }];

    let weapons = atlases
        .get("weapons")
        .ok_or_else(|| bad("no `weapons` atlas"))?;
    let items = weapons
        .get("items")
        .and_then(Value::as_object)
        .ok_or_else(|| bad("weapons.items is an object"))?;
    let pattern = weapons
        .get("pattern")
        .and_then(Value::as_object)
        .ok_or_else(|| bad("weapons.pattern is an object"))?;
    let mut members = Vec::new();
    for (item, states) in items {
        let states = states
            .as_array()
            .ok_or_else(|| bad(format!("weapons.items.{item} is an array")))?;
        for state in states {
            let state = state
                .as_str()
                .ok_or_else(|| bad(format!("weapons.items.{item}: a state is a string")))?;
            let rule = pattern
                .get(state)
                .ok_or_else(|| bad(format!("weapons.pattern has no `{state}`")))?;
            let context = format!("weapons.pattern.{state}");
            members.push(Member {
                name: format!("{}-{state}", item.to_lowercase()),
                source: text_of(rule, "source", &context)?.replace("{item}", item),
                rect: rect_of(rule.get("rect").unwrap_or(&Value::Null), &context)?,
                key_out: key_of(rule.get("keyOut").unwrap_or(&Value::Null), &context)?,
            });
        }
    }
    specs.push(Spec {
        name: "weapons".to_owned(),
        members,
    });
    Ok(specs)
}

/// Crops `rect` out of `source` and turns every pixel equal to `key_out` fully transparent (`0, 0, 0, 0`).
///
/// # Errors
///
/// A message if the rectangle does not lie inside the image.
pub fn crop_and_key(
    source: &RgbaImage,
    rect: Rect,
    key_out: Option<[u8; 3]>,
) -> Result<RgbaImage, String> {
    let [x, y, w, h] = rect;
    let inside = x
        .checked_add(w)
        .is_some_and(|right| right <= source.width())
        && y.checked_add(h)
            .is_some_and(|bottom| bottom <= source.height());
    if !inside {
        return Err(format!(
            "crop {x},{y},{w},{h} is outside the {}x{} image",
            source.width(),
            source.height()
        ));
    }
    let mut cell = image::imageops::crop_imm(source, x, y, w, h).to_image();
    if let Some([r, g, b]) = key_out {
        for pixel in cell.pixels_mut() {
            if pixel.0[..3] == [r, g, b] {
                pixel.0 = [0, 0, 0, 0];
            }
        }
    }
    Ok(cell)
}

/// The atlas width: the power of two (at least 16 and the widest cell) nearest above the side of a square that holds
/// every cell with its gutter.
fn atlas_width(cells: &[(String, RgbaImage)]) -> u32 {
    let area: u64 = cells
        .iter()
        .map(|(_, c)| u64::from(c.width() + GUTTER) * u64::from(c.height() + GUTTER))
        .sum();
    let widest = cells.iter().map(|(_, c)| c.width()).max().unwrap_or(1);
    let mut width = 16_u32;
    while u64::from(width) * u64::from(width) < area || width < widest + GUTTER {
        width *= 2;
    }
    width
}

/// Packs named cells into one image by shelf packing: tallest first, then widest, then by name, each cell followed
/// and each shelf closed by a [`GUTTER`]. The result depends only on the cells' names and pixels.
///
/// # Errors
///
/// A message if two cells share a name.
pub fn pack(cells: &[(String, RgbaImage)]) -> Result<Atlas, String> {
    let mut seen = BTreeSet::new();
    if let Some((name, _)) = cells.iter().find(|(name, _)| !seen.insert(name.as_str())) {
        return Err(format!("two members are named `{name}`"));
    }
    let mut order: Vec<&(String, RgbaImage)> = cells.iter().collect();
    order.sort_by(|a, b| {
        b.1.height()
            .cmp(&a.1.height())
            .then(b.1.width().cmp(&a.1.width()))
            .then(a.0.cmp(&b.0))
    });
    let width = atlas_width(cells);
    let mut placed = BTreeMap::new();
    let (mut x, mut y, mut shelf) = (0_u32, 0_u32, 0_u32);
    for (name, cell) in &order {
        if x > 0 && x + cell.width() + GUTTER > width {
            y += shelf + GUTTER;
            (x, shelf) = (0, 0);
        }
        let _ = placed.insert(name.clone(), [x, y, cell.width(), cell.height()]);
        x += cell.width() + GUTTER;
        shelf = shelf.max(cell.height());
    }
    let height = (y + shelf).max(1);
    let mut image = RgbaImage::new(width, height);
    for (name, cell) in cells {
        if let Some(&[cx, cy, _, _]) = placed.get(name) {
            image::imageops::replace(&mut image, cell, i64::from(cx), i64::from(cy));
        }
    }
    Ok(Atlas {
        image,
        cells: placed,
    })
}

/// The manifest JSON of an atlas: `size` and `cells` in name order, one cell per line, ending in a newline.
#[must_use]
pub fn manifest_json(atlas: &Atlas) -> String {
    let mut text = format!(
        "{{\n  \"size\": [{}, {}],\n  \"cells\": {{\n",
        atlas.image.width(),
        atlas.image.height()
    );
    let last = atlas.cells.len().saturating_sub(1);
    for (index, (name, [x, y, w, h])) in atlas.cells.iter().enumerate() {
        let key = serde_json::to_string(name).unwrap_or_default();
        let comma = if index == last { "" } else { "," };
        // NOTE: writing to a String cannot fail.
        let _ = writeln!(text, "    {key}: [{x}, {y}, {w}, {h}]{comma}");
    }
    text.push_str("  }\n}\n");
    text
}

/// Reads and decodes a member's source image through the language copy, then `work/assets`.
fn load_source(layout: &Layout, source: &str) -> Result<RgbaImage, PackError> {
    let install = source.strip_prefix(LANG_PREFIX).unwrap_or(source);
    let (path, _) = locate_source(layout, install)?.ok_or_else(|| PackError::Check {
        path: source.to_owned(),
        what: format!(
            "is in neither {} nor {}",
            layout.lang.display(),
            layout.assets.display()
        ),
    })?;
    let bytes = fs::read(&path).map_err(|e| PackError::io(&path, e))?;
    image::load_from_memory(&bytes)
        .map(|decoded| decoded.to_rgba8())
        .map_err(|e| PackError::Check {
            path: source.to_owned(),
            what: e.to_string(),
        })
}

/// Cuts every member of one spec; each source is decoded once.
///
/// # Errors
///
/// The first member whose source is missing, does not decode or does not hold its crop.
pub fn cut_members(layout: &Layout, spec: &Spec) -> Result<Vec<(String, RgbaImage)>, PackError> {
    let mut sources: BTreeMap<&str, RgbaImage> = BTreeMap::new();
    let mut cells = Vec::with_capacity(spec.members.len());
    for member in &spec.members {
        if !sources.contains_key(member.source.as_str()) {
            let _ = sources.insert(&member.source, load_source(layout, &member.source)?);
        }
        let Some(source) = sources.get(member.source.as_str()) else {
            continue;
        };
        let cell =
            crop_and_key(source, member.rect, member.key_out).map_err(|what| PackError::Check {
                path: format!("{}/{}", spec.name, member.name),
                what: format!("{} ({what})", member.source),
            })?;
        cells.push((member.name.clone(), cell));
    }
    Ok(cells)
}

/// Decodes a written atlas and compares every cell with its cropped source, pixel for pixel, and the manifest with
/// the spec's member names.
fn verify(
    spec: &Spec,
    cells: &[(String, RgbaImage)],
    atlas: &Atlas,
    webp: &[u8],
    manifest: &str,
) -> Result<(), PackError> {
    let fail = |what: String| PackError::Check {
        path: format!("{}.webp", spec.name),
        what,
    };
    let decoded = image::load_from_memory_with_format(webp, image::ImageFormat::WebP)
        .map_err(|e| fail(e.to_string()))?
        .to_rgba8();
    if decoded.dimensions() != atlas.image.dimensions() {
        return Err(fail("the decoded size differs".to_owned()));
    }
    let expected: BTreeSet<&str> = spec.members.iter().map(|m| m.name.as_str()).collect();
    let present: BTreeSet<&str> = atlas.cells.keys().map(String::as_str).collect();
    if expected != present {
        return Err(fail(
            "the manifest's members differ from the spec".to_owned(),
        ));
    }
    let parsed: Value = serde_json::from_str(manifest).map_err(|e| fail(e.to_string()))?;
    let listed = parsed
        .get("cells")
        .and_then(Value::as_object)
        .map_or(0, serde_json::Map::len);
    if listed != cells.len() {
        return Err(fail("the manifest JSON lists a different count".to_owned()));
    }
    for (name, cell) in cells {
        let Some(&[x, y, w, h]) = atlas.cells.get(name) else {
            return Err(fail(format!("`{name}` has no cell")));
        };
        let same = image::imageops::crop_imm(&decoded, x, y, w, h).to_image() == *cell;
        if !same {
            return Err(fail(format!("`{name}` decodes to different pixels")));
        }
    }
    Ok(())
}

// spec: docs/specs/ui/design-system.md#icon-atlases
/// Builds one atlas from its spec, writes `<out>/client/ui/atlas/<name>.webp` and `.json`, and verifies them.
///
/// # Errors
///
/// A missing source, a crop outside its image, a duplicate name, a write failure or a failed verification.
pub fn produce_atlas(layout: &Layout, spec: &Spec) -> Result<AtlasEntry, PackError> {
    let cells = cut_members(layout, spec)?;
    let atlas = pack(&cells).map_err(|what| PackError::Check {
        path: spec.name.clone(),
        what,
    })?;
    let webp = encode_rgba_lossless(
        atlas.image.as_raw(),
        atlas.image.width(),
        atlas.image.height(),
    )
    .map_err(|what| PackError::Check {
        path: spec.name.clone(),
        what,
    })?;
    let manifest = manifest_json(&atlas);
    verify(spec, &cells, &atlas, &webp, &manifest)?;
    let dir = OUT_DIR.iter().fold(layout.out.clone(), |p, s| p.join(s));
    fs::create_dir_all(&dir).map_err(|e| PackError::io(&dir, e))?;
    let image_path = dir.join(format!("{}.webp", spec.name));
    let manifest_path = dir.join(format!("{}.json", spec.name));
    fs::write(&image_path, &webp).map_err(|e| PackError::io(&image_path, e))?;
    fs::write(&manifest_path, &manifest).map_err(|e| PackError::io(&manifest_path, e))?;
    Ok(AtlasEntry {
        name: spec.name.clone(),
        width: atlas.image.width(),
        height: atlas.image.height(),
        members: atlas.cells.len(),
        bytes: webp.len(),
        output: format!("{}/{}.webp", OUT_DIR.join("/"), spec.name),
    })
}

/// Reads the spec from `layout.root` and produces every atlas.
///
/// # Errors
///
/// The first atlas that cannot be produced or checked.
pub fn produce_atlases(layout: &Layout) -> Result<Vec<AtlasEntry>, PackError> {
    produce_atlases_from(layout, &layout.root.join(SPEC))
}

/// Like [`produce_atlases`], with the spec file given (the seam the tests use).
///
/// # Errors
///
/// The first atlas that cannot be produced or checked.
pub fn produce_atlases_from(layout: &Layout, spec: &Path) -> Result<Vec<AtlasEntry>, PackError> {
    let json = fs::read_to_string(spec).map_err(|e| PackError::io(spec, e))?;
    parse_specs(&json)?
        .iter()
        .map(|spec| produce_atlas(layout, spec))
        .collect()
}

#[cfg(test)]
mod tests {
    //! Tests of the atlas step: parsing, cropping and keying, packing, the manifest, and a full run on a scratch
    //! install. The run on the real install is the T-416 oracle.

    use super::*;
    use image::Rgba;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};

    /// A scratch directory removed on drop.
    struct Scratch(PathBuf);

    impl Scratch {
        /// Makes a fresh empty directory.
        fn new() -> Self {
            static COUNTER: AtomicUsize = AtomicUsize::new(0);
            let path = std::env::temp_dir().join(format!(
                "botzin-atlas-{}-{}",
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

    /// A solid-colour image.
    fn solid(w: u32, h: u32, rgba: [u8; 4]) -> RgbaImage {
        RgbaImage::from_pixel(w, h, Rgba(rgba))
    }

    /// A gradient image whose pixels all differ.
    fn gradient(w: u32, h: u32) -> RgbaImage {
        RgbaImage::from_fn(w, h, |x, y| {
            Rgba([
                u8::try_from(x * 7 % 256).unwrap_or(0),
                u8::try_from(y * 11 % 256).unwrap_or(0),
                90,
                255,
            ])
        })
    }

    /// The spec JSON of the tests: two general members and one weapon item with two states.
    const SPEC_JSON: &str = r##"{"atlases":{
        "general":{"members":[
            {"keyOut":"#102030","name":"a","rect":[1,1,3,2],"source":"lang/en-us/base/client/ui/sheet.png","usedBy":"X"},
            {"keyOut":null,"name":"b","rect":[0,0,4,4],"source":"base/client/ui/b.png","usedBy":"X"}]},
        "weapons":{"items":{"Gun":["idle","crosshair"]},
            "pattern":{
                "crosshair":{"keyOut":null,"rect":[0,0,4,4],"source":"base/client/ui/weapons/{item}_ch.png"},
                "idle":{"keyOut":"#102030","rect":[0,1,5,3],"source":"base/client/ui/weapons/{item}_n.png"},
                "mounted":{"keyOut":null,"rect":[0,1,5,3],"source":"base/client/ui/weapons/{item}_d.png"}},
            "usedBy":"Y"}}}"##;

    /// Writes `image` as a PNG at `path`, making its folders.
    fn write_png(path: &Path, image: &RgbaImage) {
        fs::create_dir_all(path.parent().unwrap_or(path)).unwrap_or_default();
        image.save(path).unwrap_or_default();
    }

    /// A layout over a scratch install holding every source `SPEC_JSON` names.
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
        let mut sheet = gradient(8, 8);
        sheet.put_pixel(1, 1, Rgba([0x10, 0x20, 0x30, 255]));
        write_png(&layout.lang.join("base/client/ui/sheet.png"), &sheet);
        write_png(&layout.assets.join("client/ui/b.png"), &gradient(4, 4));
        write_png(
            &layout.assets.join("client/ui/weapons/Gun_ch.png"),
            &gradient(4, 4),
        );
        write_png(
            &layout.assets.join("client/ui/weapons/Gun_n.png"),
            &solid(5, 5, [1, 2, 3, 255]),
        );
        layout
    }

    #[test]
    fn atlas_specs_expand_weapon_items_per_state_and_lowercase_the_name() {
        let specs = parse_specs(SPEC_JSON).unwrap_or_default();
        let names: Vec<(&str, Vec<&str>)> = specs
            .iter()
            .map(|s| {
                (
                    s.name.as_str(),
                    s.members.iter().map(|m| m.name.as_str()).collect(),
                )
            })
            .collect();
        assert_eq!(
            names,
            vec![
                ("general", vec!["a", "b"]),
                ("weapons", vec!["gun-idle", "gun-crosshair"])
            ]
        );
        let idle = specs.get(1).and_then(|s| s.members.first());
        assert_eq!(
            idle.map(|m| m.source.as_str()),
            Some("base/client/ui/weapons/Gun_n.png")
        );
        assert_eq!(idle.and_then(|m| m.key_out), Some([0x10, 0x20, 0x30]));
        assert_eq!(idle.map(|m| m.rect), Some([0, 1, 5, 3]));
    }

    #[test]
    fn atlas_specs_reject_a_bad_rect_key_or_state() {
        let bad_rect = SPEC_JSON.replace("[1,1,3,2]", "[1,1,0,2]");
        assert!(parse_specs(&bad_rect).is_err());
        let bad_key = SPEC_JSON.replace("#102030\",\"name\":\"a", "102030\",\"name\":\"a");
        assert!(parse_specs(&bad_key).is_err());
        let bad_state = SPEC_JSON.replace("\"crosshair\"]}", "\"missing\"]}");
        assert!(parse_specs(&bad_state).is_err());
    }

    #[test]
    fn atlas_crop_keys_out_only_the_exact_colour_and_refuses_an_outside_rect() {
        let mut source = solid(4, 4, [9, 9, 9, 255]);
        source.put_pixel(1, 1, Rgba([1, 2, 3, 255]));
        source.put_pixel(2, 1, Rgba([1, 2, 4, 255]));
        let cell = crop_and_key(&source, [1, 1, 2, 2], Some([1, 2, 3])).unwrap_or_default();
        assert_eq!(cell.get_pixel(0, 0).0, [0, 0, 0, 0]);
        assert_eq!(cell.get_pixel(1, 0).0, [1, 2, 4, 255]);
        assert_eq!(cell.get_pixel(0, 1).0, [9, 9, 9, 255]);
        assert!(crop_and_key(&source, [3, 3, 2, 2], None).is_err());
        assert!(crop_and_key(&source, [u32::MAX, 0, 2, 2], None).is_err());
    }

    #[test]
    fn atlas_packing_keeps_cells_apart_inside_the_image_and_is_deterministic() {
        let cells: Vec<(String, RgbaImage)> = (0..20)
            .map(|i| (format!("c{i:02}"), gradient(5 + i % 4, 6 + i % 3)))
            .collect();
        let first = pack(&cells).unwrap_or_default();
        let mut reversed = cells.clone();
        reversed.reverse();
        let second = pack(&reversed).unwrap_or_default();
        assert_eq!(first, second, "input order must not change the atlas");
        let rects: Vec<&Rect> = first.cells.values().collect();
        for (i, a) in rects.iter().enumerate() {
            assert!(a[0] + a[2] <= first.image.width() && a[1] + a[3] <= first.image.height());
            for b in rects.iter().skip(i + 1) {
                let apart = a[0] + a[2] + GUTTER <= b[0]
                    || b[0] + b[2] + GUTTER <= a[0]
                    || a[1] + a[3] + GUTTER <= b[1]
                    || b[1] + b[3] + GUTTER <= a[1];
                assert!(apart, "{a:?} touches {b:?}");
            }
        }
        for (name, cell) in &cells {
            let [x, y, w, h] = first.cells.get(name).copied().unwrap_or_default();
            assert_eq!(
                &image::imageops::crop_imm(&first.image, x, y, w, h).to_image(),
                cell
            );
        }
        assert_eq!(first.image.width() % 16, 0);
    }

    #[test]
    fn atlas_packing_refuses_a_duplicate_name() {
        let cells = vec![
            ("a".to_owned(), solid(2, 2, [1; 4])),
            ("a".to_owned(), solid(2, 2, [2; 4])),
        ];
        assert!(pack(&cells).is_err());
    }

    #[test]
    fn atlas_manifest_lists_size_and_every_cell_in_name_order() {
        let cells = vec![
            ("b".to_owned(), solid(2, 3, [1; 4])),
            ("a".to_owned(), solid(2, 2, [2; 4])),
        ];
        let atlas = pack(&cells).unwrap_or_default();
        let json = manifest_json(&atlas);
        let value: Value = serde_json::from_str(&json).unwrap_or_default();
        assert_eq!(
            value["size"],
            serde_json::json!([atlas.image.width(), atlas.image.height()])
        );
        let names: Vec<&String> = value["cells"]
            .as_object()
            .map_or_else(Vec::new, |m| m.keys().collect());
        assert_eq!(names, ["a", "b"]);
        let [x, y, w, h] = atlas.cells["b"];
        assert_eq!(value["cells"]["b"], serde_json::json!([x, y, w, h]));
    }

    #[test]
    fn atlas_step_writes_both_atlases_twice_with_the_same_bytes() {
        let scratch = Scratch::new();
        let mut layout = layout(&scratch);
        // The weapons spec wants a `Gun_n.png` crop of 5x3 from the solid 5x5, and the mounted rule is unused.
        let spec = scratch.0.join("atlases.json");
        assert!(fs::write(&spec, SPEC_JSON).is_ok());
        let produced = produce_atlases_from(&layout, &spec);
        assert!(produced.is_ok(), "{produced:?}");
        let entries = produced.unwrap_or_default();
        assert_eq!(
            entries
                .iter()
                .map(|e| (e.name.as_str(), e.members))
                .collect::<Vec<_>>(),
            [("general", 2), ("weapons", 2)]
        );
        let dir = layout.out.join("client/ui/atlas");
        layout.out = scratch.0.join("second");
        assert_eq!(produce_atlases_from(&layout, &spec).ok(), Some(entries));
        for file in [
            "general.webp",
            "general.json",
            "weapons.webp",
            "weapons.json",
        ] {
            let first = fs::read(dir.join(file)).unwrap_or_default();
            assert_ne!(first, Vec::<u8>::new());
            assert_eq!(
                Some(first),
                fs::read(layout.out.join("client/ui/atlas").join(file)).ok()
            );
        }
    }

    #[test]
    fn atlas_step_fails_when_a_member_has_no_source_image() {
        let scratch = Scratch::new();
        let layout = layout(&scratch);
        fs::remove_file(layout.assets.join("client/ui/b.png")).unwrap_or_default();
        let spec = scratch.0.join("atlases.json");
        fs::write(&spec, SPEC_JSON).unwrap_or_default();
        let error = produce_atlases_from(&layout, &spec)
            .err()
            .map(|e| e.to_string());
        assert!(error.is_some_and(|e| e.contains("base/client/ui/b.png")));
    }

    #[test]
    fn atlas_step_fails_when_a_crop_leaves_its_source() {
        let scratch = Scratch::new();
        let layout = layout(&scratch);
        write_png(&layout.assets.join("client/ui/b.png"), &gradient(3, 3));
        let spec = scratch.0.join("atlases.json");
        fs::write(&spec, SPEC_JSON).unwrap_or_default();
        let error = produce_atlases_from(&layout, &spec)
            .err()
            .map(|e| e.to_string());
        assert!(error.is_some_and(|e| e.contains("outside")));
    }
}
