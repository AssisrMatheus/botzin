//! Contact sheets (T-532): many labelled frames, or pairs of an original frame and a port frame, in one picture.
//!
//! Each tile is a frame scaled to the tile width (aspect kept, triangle filter), or two frames side by side at half
//! the width each, with a label strip under it drawn in a built-in 5x7 pixel font (upper-case ASCII letters, digits
//! and `-_./:()+=,%#`; other characters draw as a blank). A missing frame draws as a grey tile marked `MISSING`, so a
//! sheet can be made before every capture exists. Tiles fill rows left to right, `columns` to a row.

use image::RgbImage;
use image::imageops::{FilterType, resize};

use crate::Frame;

/// One tile of a sheet: a label and one frame, or a pair (left and right, for instance original and port).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Tile {
    /// The text under the tile.
    pub label: String,
    /// The frame, or the left frame of a pair; `None` when missing.
    pub left: Option<Frame>,
    /// The right frame of a pair; `None` for a single frame.
    pub right: Option<Option<Frame>>,
}

/// How a sheet is laid out.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SheetOptions {
    /// Tiles per row.
    pub columns: u32,
    /// Width of one tile in pixels (a pair splits it in two).
    pub tile_width: u32,
    /// The title over the sheet; empty for none.
    pub title: String,
    /// The tags drawn on the left and right halves of a pair.
    pub pair_tags: (String, String),
    /// Font scale: each font pixel is a `scale` square.
    pub scale: u32,
}

impl Default for SheetOptions {
    fn default() -> Self {
        Self {
            columns: 3,
            tile_width: 480,
            title: String::new(),
            pair_tags: ("ORIGINAL".into(), "PORT".into()),
            scale: 2,
        }
    }
}

/// Gap between tiles and around the sheet, pixels.
const GAP: u32 = 8;
/// Sheet background.
const BACKGROUND: [u8; 3] = [24, 24, 28];
/// Label colour.
const INK: [u8; 3] = [240, 240, 240];
/// A missing frame's fill.
const MISSING: [u8; 3] = [90, 90, 90];
/// The aspect a missing frame is drawn at when no frame of the sheet gives one (4:3).
const DEFAULT_ASPECT: (u32, u32) = (4, 3);

/// The 5x7 glyph of a character: seven rows, the low five bits each, most significant bit on the left.
fn glyph(c: char) -> [u8; 7] {
    match c.to_ascii_uppercase() {
        'A' => [14, 17, 17, 31, 17, 17, 17],
        'B' => [30, 17, 17, 30, 17, 17, 30],
        'C' => [14, 17, 16, 16, 16, 17, 14],
        'D' => [30, 17, 17, 17, 17, 17, 30],
        'E' => [31, 16, 16, 30, 16, 16, 31],
        'F' => [31, 16, 16, 30, 16, 16, 16],
        'G' => [14, 17, 16, 23, 17, 17, 15],
        'H' => [17, 17, 17, 31, 17, 17, 17],
        'I' => [14, 4, 4, 4, 4, 4, 14],
        'J' => [7, 2, 2, 2, 2, 18, 12],
        'K' => [17, 18, 20, 24, 20, 18, 17],
        'L' => [16, 16, 16, 16, 16, 16, 31],
        'M' => [17, 27, 21, 21, 17, 17, 17],
        'N' => [17, 17, 25, 21, 19, 17, 17],
        'O' => [14, 17, 17, 17, 17, 17, 14],
        'P' => [30, 17, 17, 30, 16, 16, 16],
        'Q' => [14, 17, 17, 17, 21, 18, 13],
        'R' => [30, 17, 17, 30, 20, 18, 17],
        'S' => [15, 16, 16, 14, 1, 1, 30],
        'T' => [31, 4, 4, 4, 4, 4, 4],
        'U' => [17, 17, 17, 17, 17, 17, 14],
        'V' => [17, 17, 17, 17, 17, 10, 4],
        'W' => [17, 17, 17, 21, 21, 21, 10],
        'X' => [17, 17, 10, 4, 10, 17, 17],
        'Y' => [17, 17, 10, 4, 4, 4, 4],
        'Z' => [31, 1, 2, 4, 8, 16, 31],
        '0' => [14, 17, 19, 21, 25, 17, 14],
        '1' => [4, 12, 4, 4, 4, 4, 14],
        '2' => [14, 17, 1, 2, 4, 8, 31],
        '3' => [31, 2, 4, 2, 1, 17, 14],
        '4' => [2, 6, 10, 18, 31, 2, 2],
        '5' => [31, 16, 30, 1, 1, 17, 14],
        '6' => [6, 8, 16, 30, 17, 17, 14],
        '7' => [31, 1, 2, 4, 8, 8, 8],
        '8' => [14, 17, 17, 14, 17, 17, 14],
        '9' => [14, 17, 17, 15, 1, 2, 12],
        '-' => [0, 0, 0, 31, 0, 0, 0],
        '_' => [0, 0, 0, 0, 0, 0, 31],
        '.' => [0, 0, 0, 0, 0, 12, 12],
        ',' => [0, 0, 0, 0, 12, 4, 8],
        '/' => [1, 1, 2, 4, 8, 16, 16],
        ':' => [0, 12, 12, 0, 12, 12, 0],
        '(' => [2, 4, 8, 8, 8, 4, 2],
        ')' => [8, 4, 2, 2, 2, 4, 8],
        '+' => [0, 4, 4, 31, 4, 4, 0],
        '=' => [0, 0, 31, 0, 31, 0, 0],
        '%' => [24, 25, 2, 4, 8, 19, 3],
        '#' => [10, 10, 31, 10, 31, 10, 10],
        _ => [0; 7],
    }
}

/// Width in pixels of `text` at `scale` (6 font columns a character, the last one a space).
#[must_use]
pub fn text_width(text: &str, scale: u32) -> u32 {
    u32::try_from(text.chars().count())
        .unwrap_or(u32::MAX)
        .saturating_mul(6 * scale)
}

/// Draws `text` with its top-left corner at `(x, y)`; pixels outside the frame are skipped.
pub fn draw_text(frame: &mut Frame, x: u32, y: u32, text: &str, scale: u32, colour: [u8; 3]) {
    for (index, c) in text.chars().enumerate() {
        let left = x + u32::try_from(index)
            .unwrap_or(u32::MAX)
            .saturating_mul(6 * scale);
        for (row, bits) in (0u32..).zip(glyph(c)) {
            for column in 0..5u32 {
                if bits & (16 >> column) == 0 {
                    continue;
                }
                for dy in 0..scale {
                    for dx in 0..scale {
                        frame.set(left + column * scale + dx, y + row * scale + dy, colour);
                    }
                }
            }
        }
    }
}

/// Fills a rectangle.
fn fill(frame: &mut Frame, x: u32, y: u32, w: u32, h: u32, colour: [u8; 3]) {
    for row in y..y + h {
        for column in x..x + w {
            frame.set(column, row, colour);
        }
    }
}

/// Copies `source` into `target` with its top-left corner at `(x, y)`.
fn blit(target: &mut Frame, source: &Frame, x: u32, y: u32) {
    for row in 0..source.height {
        for column in 0..source.width {
            target.set(x + column, y + row, source.pixel(column, row));
        }
    }
}

/// `frame` scaled to `width` x `height` (triangle filter).
fn scaled(frame: &Frame, width: u32, height: u32) -> Frame {
    let image = RgbImage::from_raw(frame.width, frame.height, frame.rgb.clone());
    image.map_or_else(
        || Frame::filled(width, height, MISSING),
        |image| {
            let out = resize(&image, width.max(1), height.max(1), FilterType::Triangle);
            Frame {
                width: out.width(),
                height: out.height(),
                rgb: out.into_raw(),
            }
        },
    )
}

/// Draws one slot (a frame or a missing mark) of `width` x `height` at `(x, y)`, with an optional tag in its corner.
fn slot(
    sheet: &mut Frame,
    frame: Option<&Frame>,
    (x, y, width, height): (u32, u32, u32, u32),
    tag: Option<&str>,
    scale: u32,
) {
    if let Some(frame) = frame {
        blit(sheet, &scaled(frame, width, height), x, y);
    } else {
        fill(sheet, x, y, width, height, MISSING);
        let text = "MISSING";
        let tx = x + width.saturating_sub(text_width(text, scale)) / 2;
        draw_text(sheet, tx, y + height / 2, text, scale, INK);
    }
    if let Some(tag) = tag {
        let pad = scale * 2;
        fill(
            sheet,
            x,
            y,
            text_width(tag, scale) + 2 * pad,
            7 * scale + 2 * pad,
            [0, 0, 0],
        );
        draw_text(sheet, x + pad, y + pad, tag, scale, INK);
    }
}

/// Builds the sheet.
#[must_use]
pub fn contact_sheet(tiles: &[Tile], options: &SheetOptions) -> Frame {
    let columns = options.columns.max(1);
    let scale = options.scale.max(1);
    let tile_width = options.tile_width.max(16);
    // The tile aspect is the first present frame's; 4:3 without one.
    let (aw, ah) = tiles
        .iter()
        .flat_map(|t| std::iter::once(t.left.as_ref()).chain(t.right.as_ref().map(Option::as_ref)))
        .flatten()
        .map(|f| (f.width.max(1), f.height.max(1)))
        .next()
        .unwrap_or(DEFAULT_ASPECT);
    let paired = tiles.iter().any(|t| t.right.is_some());
    let half = if paired { tile_width / 2 } else { tile_width };
    let image_height = half * ah / aw;
    let label_height = 7 * scale + 4 * scale;
    let tile_height = image_height + label_height;
    let count = u32::try_from(tiles.len()).unwrap_or(u32::MAX);
    let rows = count.div_ceil(columns).max(1);
    let heading = if options.title.is_empty() {
        0
    } else {
        7 * (scale + 1) + 2 * GAP
    };
    let width = GAP + columns * (tile_width + GAP);
    let height = heading + GAP + rows * (tile_height + GAP);
    let mut sheet = Frame::filled(width, height, BACKGROUND);

    if !options.title.is_empty() {
        draw_text(&mut sheet, GAP, GAP, &options.title, scale + 1, INK);
    }

    for (index, tile) in (0u32..).zip(tiles) {
        let x = GAP + (index % columns) * (tile_width + GAP);
        let y = heading + GAP + (index / columns) * (tile_height + GAP);
        match &tile.right {
            None => slot(
                &mut sheet,
                tile.left.as_ref(),
                (x, y, tile_width, image_height),
                None,
                scale,
            ),
            Some(right) => {
                let (left_tag, right_tag) = &options.pair_tags;
                slot(
                    &mut sheet,
                    tile.left.as_ref(),
                    (x, y, half, image_height),
                    Some(left_tag),
                    scale,
                );
                slot(
                    &mut sheet,
                    right.as_ref(),
                    (x + half, y, half, image_height),
                    Some(right_tag),
                    scale,
                );
            }
        }
        draw_text(
            &mut sheet,
            x,
            y + image_height + 2 * scale,
            &tile.label,
            scale,
            INK,
        );
    }

    sheet
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn lays_out_singles_in_rows() {
        let frame = Frame::filled(40, 30, [255, 0, 0]);
        let tiles: Vec<Tile> = (0..4)
            .map(|i| Tile {
                label: format!("S{i}"),
                left: Some(frame.clone()),
                right: None,
            })
            .collect();
        let options = SheetOptions {
            columns: 3,
            tile_width: 80,
            scale: 1,
            ..SheetOptions::default()
        };
        let sheet = contact_sheet(&tiles, &options);
        // 3 columns of 80 + gaps; 2 rows of 60 px image + 11 px label.
        assert_eq!(sheet.width, GAP + 3 * (80 + GAP));
        assert_eq!(sheet.height, GAP + 2 * (60 + 11 + GAP));
        // The first tile's image is red; the fourth tile starts the second row.
        assert_eq!(sheet.pixel(GAP + 1, GAP + 1), [255, 0, 0]);
        assert_eq!(sheet.pixel(GAP + 1, GAP + 71 + GAP + 1), [255, 0, 0]);
        // The fifth and sixth slots are empty background.
        assert_eq!(
            sheet.pixel(GAP + 2 * 88 + 1, GAP + 71 + GAP + 1),
            BACKGROUND
        );
    }

    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn draws_pairs_and_missing_frames() {
        let original = Frame::filled(40, 30, [0, 0, 255]);
        let tiles = vec![Tile {
            label: "A".into(),
            left: Some(original),
            right: Some(None),
        }];
        let options = SheetOptions {
            columns: 1,
            tile_width: 80,
            scale: 1,
            ..SheetOptions::default()
        };
        let sheet = contact_sheet(&tiles, &options);
        // Left half blue under its tag; right half the missing grey.
        assert_eq!(sheet.pixel(GAP + 30, GAP + 25), [0, 0, 255]);
        assert_eq!(sheet.pixel(GAP + 40 + 2, GAP + 25), MISSING);
    }

    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn draws_label_ink() {
        let mut frame = Frame::filled(20, 10, [0, 0, 0]);
        draw_text(&mut frame, 0, 0, "1", 1, INK);
        // '1' row 0 is 0b00100: column 2 inked, column 0 not.
        assert_eq!(frame.pixel(2, 0), INK);
        assert_eq!(frame.pixel(0, 0), [0, 0, 0]);
        assert_eq!(text_width("AB", 2), 24);
    }
}
