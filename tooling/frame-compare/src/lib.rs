//! Compares a frame of the port with a capture of the original by the 95% look rule (T-197).
//!
//! `docs/architecture/validation.md`, "Visual parity at 95%": a look comparison passes when at least 95% of the
//! compared pixels are within the oracle's per-pixel tolerance. This crate makes that rule one repeatable check:
//!
//! - **Per-pixel test.** A port pixel is *within* when every RGB channel differs from the original's pixel by at most
//!   `tolerance` (default 24 of 255). With `shift > 0` it is within when any original pixel in the
//!   `(2 shift + 1)` square around it is, which absorbs sub-pixel offsets of edges.
//! - **What is not compared**, each counted on its own: rectangles (`--mask`, the HUD and other things the scene
//!   comparison leaves out), pixels near a key colour in either image (`--key`, such as the debug-pink prints), and
//!   bright specks in either image (`--specks`, random snowflakes): a pixel whose luma exceeds the 75th percentile of
//!   the square ring at `speck_radius` around it by more than the threshold. Key and speck masks grow by `grow` px.
//! - **Diagnosis.** A grid of per-cell scores, the mean signed difference of each channel (port minus original), and
//!   a diff image: masked pixels blue, failing pixels red by their largest channel difference, passing pixels the
//!   original in grey.
//!
//! The library holds the logic and its tests; `main.rs` only parses arguments and prints.

use image::{ImageFormat, RgbImage};

/// Why a comparison could not run.
#[derive(Debug, PartialEq, Eq, thiserror::Error)]
pub enum CompareError {
    /// The bytes are not a PNG the decoder reads.
    #[error("not a readable PNG: {0}")]
    Decode(String),
    /// The PNG encoder failed.
    #[error("PNG encoding failed: {0}")]
    Encode(String),
    /// The two images differ in size.
    #[error("size differs: port {0}x{1}, original {2}x{3}")]
    Size(u32, u32, u32, u32),
    /// A rectangle, colour or number argument does not parse.
    #[error("bad {0}: {1:?} (expected {2})")]
    Argument(&'static str, String, &'static str),
    /// A rectangle covers no pixel of the image.
    #[error("rectangle {0:?} lies outside the {1}x{2} image")]
    Outside(Rect, u32, u32),
    /// Nothing was left to compare after the masks.
    #[error("every pixel is masked")]
    NothingCompared,
}

/// An RGB image, rows top to bottom, three bytes a pixel.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Frame {
    /// Width in pixels.
    pub width: u32,
    /// Height in pixels.
    pub height: u32,
    /// `width * height * 3` bytes.
    pub rgb: Vec<u8>,
}

impl Frame {
    /// A frame of one colour.
    #[must_use]
    pub fn filled(width: u32, height: u32, colour: [u8; 3]) -> Self {
        let count = usize_of(width) * usize_of(height);
        Self {
            width,
            height,
            rgb: colour.repeat(count),
        }
    }

    /// The pixel at `(x, y)`; black outside the frame.
    #[must_use]
    pub fn pixel(&self, x: u32, y: u32) -> [u8; 3] {
        let at = self.offset(x, y);
        match at.and_then(|i| self.rgb.get(i..i + 3)) {
            Some(&[red, green, blue]) => [red, green, blue],
            _ => [0, 0, 0],
        }
    }

    /// Sets the pixel at `(x, y)`; nothing outside the frame.
    pub fn set(&mut self, x: u32, y: u32, colour: [u8; 3]) {
        if let Some(slot) = self.offset(x, y).and_then(|i| self.rgb.get_mut(i..i + 3)) {
            slot.copy_from_slice(&colour);
        }
    }

    /// Byte offset of `(x, y)`, or `None` outside the frame.
    fn offset(&self, x: u32, y: u32) -> Option<usize> {
        (x < self.width && y < self.height)
            .then(|| (usize_of(y) * usize_of(self.width) + usize_of(x)) * 3)
    }
}

/// A `u32` as `usize` (every supported target has at least 32-bit `usize`).
fn usize_of(value: u32) -> usize {
    usize::try_from(value).unwrap_or(usize::MAX)
}

/// Rec. 601 luma of a pixel, 0..=255.
fn luma(p: [u8; 3]) -> u32 {
    let [r, g, b] = p.map(u32::from);
    (r * 299 + g * 587 + b * 114) / 1000
}

/// Decodes a PNG to RGB (alpha dropped).
///
/// # Errors
/// [`CompareError::Decode`] when the bytes are not a PNG the decoder reads.
pub fn decode_png(bytes: &[u8]) -> Result<Frame, CompareError> {
    let image = image::load_from_memory_with_format(bytes, ImageFormat::Png)
        .map_err(|e| CompareError::Decode(e.to_string()))?
        .to_rgb8();
    Ok(Frame {
        width: image.width(),
        height: image.height(),
        rgb: image.into_raw(),
    })
}

/// Encodes a frame as a PNG.
///
/// # Errors
/// [`CompareError::Encode`] when the frame's bytes do not match its size or the encoder fails.
pub fn encode_png(frame: &Frame) -> Result<Vec<u8>, CompareError> {
    let image = RgbImage::from_raw(frame.width, frame.height, frame.rgb.clone())
        .ok_or_else(|| CompareError::Encode("byte count does not match the size".into()))?;
    let mut out = std::io::Cursor::new(Vec::new());
    image
        .write_to(&mut out, ImageFormat::Png)
        .map_err(|e| CompareError::Encode(e.to_string()))?;
    Ok(out.into_inner())
}

/// A pixel rectangle: left, top, width, height.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rect {
    /// Left column.
    pub x: u32,
    /// Top row.
    pub y: u32,
    /// Width in pixels.
    pub w: u32,
    /// Height in pixels.
    pub h: u32,
}

impl Rect {
    /// Parses `x,y,w,h`.
    ///
    /// # Errors
    /// [`CompareError::Argument`] for anything but four whole numbers.
    pub fn parse(text: &str) -> Result<Self, CompareError> {
        match numbers::<u32>(text).as_deref() {
            Some(&[x, y, w, h]) => Ok(Self { x, y, w, h }),
            _ => Err(CompareError::Argument("rectangle", text.into(), "x,y,w,h")),
        }
    }

    /// Whether `(x, y)` lies inside.
    #[must_use]
    pub fn contains(&self, x: u32, y: u32) -> bool {
        x >= self.x && y >= self.y && x - self.x < self.w && y - self.y < self.h
    }
}

/// A colour to leave out, with how far (largest channel difference) a pixel may be from it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct KeyColour {
    /// The colour.
    pub rgb: [u8; 3],
    /// Largest channel difference that still matches.
    pub distance: u8,
}

impl KeyColour {
    /// Parses `r,g,b,distance`.
    ///
    /// # Errors
    /// [`CompareError::Argument`] for anything but four numbers 0..=255.
    pub fn parse(text: &str) -> Result<Self, CompareError> {
        match numbers::<u8>(text).as_deref() {
            Some(&[r, g, b, distance]) => Ok(Self {
                rgb: [r, g, b],
                distance,
            }),
            _ => Err(CompareError::Argument(
                "key colour",
                text.into(),
                "r,g,b,distance with each 0..=255",
            )),
        }
    }

    /// Whether `p` is within the distance of the colour on every channel.
    fn matches(self, p: [u8; 3]) -> bool {
        p.iter()
            .zip(self.rgb)
            .all(|(&a, b)| a.abs_diff(b) <= self.distance)
    }
}

/// Comma-separated numbers, or `None` when one does not parse.
fn numbers<T: std::str::FromStr>(text: &str) -> Option<Vec<T>> {
    text.split(',')
        .map(|part| part.trim().parse().ok())
        .collect()
}

/// What to compare and how.
#[derive(Debug, Clone, PartialEq)]
pub struct Options {
    /// Largest channel difference of a pixel that is within.
    pub tolerance: u8,
    /// Search radius in pixels for a matching original pixel.
    pub shift: u32,
    /// Rectangles left out.
    pub rects: Vec<Rect>,
    /// Colours left out where either image shows them.
    pub keys: Vec<KeyColour>,
    /// Luma threshold of the speck mask; `None` turns it off.
    pub specks: Option<u8>,
    /// Ring radius of the speck test.
    pub speck_radius: u32,
    /// Pixels the key and speck masks grow by.
    pub grow: u32,
    /// Share of compared pixels, in percent, that must be within.
    pub pass_percent: f64,
    /// Cells per side of the diagnostic grid.
    pub grid: u32,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            tolerance: 24,
            shift: 0,
            rects: Vec::new(),
            keys: Vec::new(),
            specks: None,
            speck_radius: 4,
            grow: 2,
            pass_percent: 95.0,
            grid: 4,
        }
    }
}

/// One cell of the diagnostic grid.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Cell {
    /// The cell's rectangle.
    pub rect: Rect,
    /// Pixels compared in it.
    pub compared: u32,
    /// Of those, pixels within.
    pub within: u32,
}

/// Why a pixel was not compared.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Masked {
    /// Compared.
    No,
    /// Inside a `--mask` rectangle.
    Rect,
    /// Near a key colour.
    Key,
    /// Near a bright speck.
    Speck,
}

/// The result of one comparison.
#[derive(Debug, Clone, PartialEq)]
pub struct Report {
    /// Frame width.
    pub width: u32,
    /// Frame height.
    pub height: u32,
    /// Pixels left out by rectangles.
    pub masked_rect: u32,
    /// Pixels left out by key colours (after rectangles).
    pub masked_key: u32,
    /// Pixels left out as specks (after rectangles and keys).
    pub masked_speck: u32,
    /// Pixels compared.
    pub compared: u32,
    /// Compared pixels within the tolerance.
    pub within: u32,
    /// Mean signed difference per channel over the compared pixels, port minus original.
    pub bias: [f64; 3],
    /// Mean luma over the compared pixels: port, original.
    pub luma: [f64; 2],
    /// The diagnostic grid, row by row.
    pub cells: Vec<Cell>,
    /// The diff image.
    pub diff: Frame,
    /// Whether the share within reaches the pass percent.
    pub pass: bool,
}

impl Report {
    /// Share of compared pixels within, in percent.
    #[must_use]
    pub fn percent(&self) -> f64 {
        percent(self.within, self.compared)
    }
}

/// `part / whole` in percent, 0 for an empty whole.
#[must_use]
pub fn percent(part: u32, whole: u32) -> f64 {
    if whole == 0 {
        0.0
    } else {
        f64::from(part) * 100.0 / f64::from(whole)
    }
}

/// Grows a mask by `radius` pixels (square neighbourhood).
fn grow(mask: &[bool], width: u32, height: u32, radius: u32) -> Vec<bool> {
    if radius == 0 {
        return mask.to_vec();
    }
    let index = |x: u32, y: u32| usize_of(y) * usize_of(width) + usize_of(x);
    // Rows first, then columns: a square dilation in two passes.
    let mut rows = vec![false; mask.len()];
    for y in 0..height {
        for x in 0..width {
            if mask.get(index(x, y)).copied().unwrap_or(false) {
                let (from, to) = (x.saturating_sub(radius), (x + radius).min(width - 1));
                for nx in from..=to {
                    if let Some(slot) = rows.get_mut(index(nx, y)) {
                        *slot = true;
                    }
                }
            }
        }
    }
    let mut out = vec![false; mask.len()];
    for y in 0..height {
        for x in 0..width {
            if rows.get(index(x, y)).copied().unwrap_or(false) {
                let (from, to) = (y.saturating_sub(radius), (y + radius).min(height - 1));
                for ny in from..=to {
                    if let Some(slot) = out.get_mut(index(x, ny)) {
                        *slot = true;
                    }
                }
            }
        }
    }
    out
}

/// Pixels of `frame` that are bright specks: luma above the ring's 75th percentile by more than `threshold`.
fn specks(frame: &Frame, threshold: u8, radius: u32) -> Vec<bool> {
    let (w, h) = (frame.width, frame.height);
    let lumas: Vec<u32> = (0..h)
        .flat_map(|y| (0..w).map(move |x| (x, y)))
        .map(|(x, y)| luma(frame.pixel(x, y)))
        .collect();
    let at = |x: u32, y: u32| {
        lumas
            .get(usize_of(y) * usize_of(w) + usize_of(x))
            .copied()
            .unwrap_or(0)
    };
    let mut ring = Vec::new();
    let mut out = vec![false; lumas.len()];
    for y in 0..h {
        for x in 0..w {
            let centre = at(x, y);
            if radius == 0 || x < radius || y < radius || x + radius >= w || y + radius >= h {
                continue;
            }
            ring.clear();
            for d in 0..=2 * radius {
                ring.push(at(x - radius + d, y - radius));
                ring.push(at(x - radius + d, y + radius));
                if d > 0 && d < 2 * radius {
                    ring.push(at(x - radius, y - radius + d));
                    ring.push(at(x + radius, y - radius + d));
                }
            }
            ring.sort_unstable();
            let q = ring.get(ring.len() * 3 / 4).copied().unwrap_or(0);
            if centre > q + u32::from(threshold)
                && let Some(slot) = out.get_mut(usize_of(y) * usize_of(w) + usize_of(x))
            {
                *slot = true;
            }
        }
    }
    out
}

/// Whether the port pixel at `(x, y)` is within the tolerance of an original pixel in the shift window.
fn within(port: &Frame, original: &Frame, x: u32, y: u32, tolerance: u8, shift: u32) -> bool {
    let p = port.pixel(x, y);
    let (x0, x1) = (x.saturating_sub(shift), (x + shift).min(port.width - 1));
    let (y0, y1) = (y.saturating_sub(shift), (y + shift).min(port.height - 1));
    (y0..=y1).any(|oy| {
        (x0..=x1).any(|ox| {
            let o = original.pixel(ox, oy);
            p.iter().zip(o).all(|(&a, b)| a.abs_diff(b) <= tolerance)
        })
    })
}

/// Compares `port` with `original` by `options`.
///
/// # Errors
/// [`CompareError::Size`] when the sizes differ, [`CompareError::Outside`] for a rectangle outside the frame,
/// [`CompareError::NothingCompared`] when the masks leave nothing.
pub fn compare(port: &Frame, original: &Frame, options: &Options) -> Result<Report, CompareError> {
    let (width, height) = (port.width, port.height);
    if (width, height) != (original.width, original.height) {
        return Err(CompareError::Size(
            width,
            height,
            original.width,
            original.height,
        ));
    }
    if let Some(rect) = options.rects.iter().find(|r| r.x >= width || r.y >= height) {
        return Err(CompareError::Outside(*rect, width, height));
    }
    let (key, speck) = masks(port, original, options);
    let grid = options.grid.max(1);
    let mut cells = grid_cells(width, height, grid);
    let mut report = Report {
        width,
        height,
        masked_rect: 0,
        masked_key: 0,
        masked_speck: 0,
        compared: 0,
        within: 0,
        bias: [0.0; 3],
        luma: [0.0; 2],
        cells: Vec::new(),
        diff: Frame::filled(width, height, [0, 0, 0]),
        pass: false,
    };
    for y in 0..height {
        for x in 0..width {
            let at = usize_of(y) * usize_of(width) + usize_of(x);
            let state = if options.rects.iter().any(|r| r.contains(x, y)) {
                Masked::Rect
            } else if key.get(at).copied().unwrap_or(false) {
                Masked::Key
            } else if speck.get(at).copied().unwrap_or(false) {
                Masked::Speck
            } else {
                Masked::No
            };
            let cell = cells.get_mut(usize_of((y * grid / height) * grid + x * grid / width));
            tally(&mut report, cell, state, (port, original), (x, y), options);
        }
    }
    if report.compared == 0 {
        return Err(CompareError::NothingCompared);
    }
    let n = f64::from(report.compared);
    for value in report.bias.iter_mut().chain(report.luma.iter_mut()) {
        *value /= n;
    }
    report.cells = cells;
    report.pass = report.percent() >= options.pass_percent;
    Ok(report)
}

/// The key-colour and speck masks of a comparison, each grown by `options.grow`.
fn masks(port: &Frame, original: &Frame, options: &Options) -> (Vec<bool>, Vec<bool>) {
    let (width, height) = (port.width, port.height);
    let count = usize_of(width) * usize_of(height);
    let mut key = vec![false; count];
    if !options.keys.is_empty() {
        for y in 0..height {
            for x in 0..width {
                let hit = options
                    .keys
                    .iter()
                    .any(|k| k.matches(port.pixel(x, y)) || k.matches(original.pixel(x, y)));
                if let Some(slot) = key.get_mut(usize_of(y) * usize_of(width) + usize_of(x)) {
                    *slot = hit;
                }
            }
        }
    }
    let key = grow(&key, width, height, options.grow);
    let speck = match options.specks {
        Some(threshold) => {
            let ported = specks(port, threshold, options.speck_radius);
            let captured = specks(original, threshold, options.speck_radius);
            let both: Vec<bool> = ported
                .iter()
                .zip(&captured)
                .map(|(&a, &b)| a || b)
                .collect();
            grow(&both, width, height, options.grow)
        }
        None => vec![false; count],
    };
    (key, speck)
}

/// The empty cells of a `grid` x `grid` diagnostic grid over a `width` x `height` frame.
fn grid_cells(width: u32, height: u32, grid: u32) -> Vec<Cell> {
    (0..grid * grid)
        .map(|i| {
            let (cx, cy) = (i % grid, i / grid);
            let (x0, x1) = (cx * width / grid, (cx + 1) * width / grid);
            let (y0, y1) = (cy * height / grid, (cy + 1) * height / grid);
            Cell {
                rect: Rect {
                    x: x0,
                    y: y0,
                    w: x1 - x0,
                    h: y1 - y0,
                },
                compared: 0,
                within: 0,
            }
        })
        .collect()
}

/// Adds one pixel to the report, its cell and the diff image.
fn tally(
    report: &mut Report,
    cell: Option<&mut Cell>,
    state: Masked,
    (port, original): (&Frame, &Frame),
    (x, y): (u32, u32),
    options: &Options,
) {
    let captured = original.pixel(x, y);
    let grey = u8::try_from(luma(captured) / 2).unwrap_or(u8::MAX);
    match state {
        Masked::Rect => report.masked_rect += 1,
        Masked::Key => report.masked_key += 1,
        Masked::Speck => report.masked_speck += 1,
        Masked::No => {}
    }
    if state != Masked::No {
        report.diff.set(x, y, [0, 0, 96 + grey / 2]);
        return;
    }
    let ported = port.pixel(x, y);
    report.compared += 1;
    for ((bias, a), b) in report.bias.iter_mut().zip(ported).zip(captured) {
        *bias += f64::from(i16::from(a) - i16::from(b));
    }
    report.luma[0] += f64::from(luma(ported));
    report.luma[1] += f64::from(luma(captured));
    let ok = within(port, original, x, y, options.tolerance, options.shift);
    if let Some(cell) = cell {
        cell.compared += 1;
        cell.within += u32::from(ok);
    }
    if ok {
        report.within += 1;
        report.diff.set(x, y, [grey, grey, grey]);
    } else {
        let worst = ported
            .iter()
            .zip(captured)
            .map(|(&a, b)| a.abs_diff(b))
            .max()
            .unwrap_or(0);
        report.diff.set(x, y, [128 + worst / 2, 0, 0]);
    }
}

/// Mean colour of a rectangle.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RegionStats {
    /// The rectangle, clipped to the frame.
    pub rect: Rect,
    /// Pixels in it.
    pub count: u32,
    /// Mean of each channel.
    pub mean: [f64; 3],
    /// Mean luma.
    pub luma: f64,
}

/// Mean colour and luma of `rect` in `frame`.
///
/// # Errors
/// [`CompareError::Outside`] when the rectangle covers no pixel of the frame.
pub fn region(frame: &Frame, rect: Rect) -> Result<RegionStats, CompareError> {
    let x1 = rect.x.saturating_add(rect.w).min(frame.width);
    let y1 = rect.y.saturating_add(rect.h).min(frame.height);
    if rect.x >= x1 || rect.y >= y1 {
        return Err(CompareError::Outside(rect, frame.width, frame.height));
    }
    let mut sum = [0.0; 3];
    let mut sum_luma = 0.0;
    for y in rect.y..y1 {
        for x in rect.x..x1 {
            let p = frame.pixel(x, y);
            for (s, c) in sum.iter_mut().zip(p) {
                *s += f64::from(c);
            }
            sum_luma += f64::from(luma(p));
        }
    }
    let count = (x1 - rect.x) * (y1 - rect.y);
    let n = f64::from(count);
    Ok(RegionStats {
        rect: Rect {
            x: rect.x,
            y: rect.y,
            w: x1 - rect.x,
            h: y1 - rect.y,
        },
        count,
        mean: sum.map(|s| s / n),
        luma: sum_luma / n,
    })
}

/// The frames side by side, left to right, on a black background as tall as the tallest.
#[must_use]
pub fn side_by_side(frames: &[&Frame]) -> Frame {
    let width = frames.iter().map(|f| f.width).sum();
    let height = frames.iter().map(|f| f.height).max().unwrap_or(0);
    let mut out = Frame::filled(width, height, [0, 0, 0]);
    let mut left = 0;
    for frame in frames {
        for y in 0..frame.height {
            for x in 0..frame.width {
                out.set(left + x, y, frame.pixel(x, y));
            }
        }
        left += frame.width;
    }
    out
}

#[cfg(test)]
mod tests {
    //! Synthetic frames: each mask, the tolerance, the shift and the PNG round trip.

    use super::{
        CompareError, Frame, KeyColour, Options, Rect, compare, decode_png, encode_png, region,
        side_by_side,
    };

    /// A 16x16 grey frame with a 4x4 white block at (6, 6): a speck at radius 4.
    fn with_block() -> Frame {
        let mut frame = Frame::filled(16, 16, [100, 100, 100]);
        for y in 6..8 {
            for x in 6..8 {
                frame.set(x, y, [255, 255, 255]);
            }
        }
        frame
    }

    /// Equal frames are 100% within; a uniform offset at the tolerance passes, one past it fails.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn tolerance_is_inclusive() {
        let a = Frame::filled(8, 8, [100, 100, 100]);
        let report = compare(&a, &a, &Options::default()).unwrap();
        assert_eq!(
            (report.compared, report.within, report.pass),
            (64, 64, true)
        );
        let b = Frame::filled(8, 8, [124, 100, 76]);
        assert_eq!(compare(&b, &a, &Options::default()).unwrap().within, 64);
        let c = Frame::filled(8, 8, [125, 100, 100]);
        let report = compare(&c, &a, &Options::default()).unwrap();
        assert_eq!((report.within, report.pass), (0, false));
        assert!((report.bias[0] - 25.0).abs() < 1e-9);
    }

    /// Rectangles and key colours leave pixels out and count them; a key matches in either image.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn masks_count_and_exclude() {
        let original = Frame::filled(10, 10, [0, 0, 0]);
        let mut port = Frame::filled(10, 10, [0, 0, 0]);
        port.set(9, 9, [255, 0, 255]);
        let options = Options {
            rects: vec![Rect::parse("0,0,10,5").unwrap()],
            keys: vec![KeyColour::parse("255,0,255,40").unwrap()],
            grow: 1,
            ..Options::default()
        };
        let report = compare(&port, &original, &options).unwrap();
        assert_eq!(report.masked_rect, 50);
        assert_eq!(report.masked_key, 4);
        assert_eq!((report.compared, report.within), (46, 46));
    }

    /// A small bright block is a speck; a straight bright half is not.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn specks_find_dots_not_edges() {
        let flat = Frame::filled(16, 16, [100, 100, 100]);
        let options = Options {
            specks: Some(40),
            grow: 0,
            ..Options::default()
        };
        let report = compare(&flat, &with_block(), &options).unwrap();
        assert_eq!(report.masked_speck, 4);
        assert_eq!(report.within, report.compared);
        let mut half = Frame::filled(16, 16, [20, 20, 20]);
        for y in 0..16 {
            for x in 8..16 {
                half.set(x, y, [240, 240, 240]);
            }
        }
        assert_eq!(compare(&half, &half, &options).unwrap().masked_speck, 0);
    }

    /// A one-pixel offset of a sharp edge fails at shift 0 and passes at shift 1.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn shift_absorbs_an_edge_offset() {
        let mut a = Frame::filled(8, 8, [0, 0, 0]);
        let mut b = Frame::filled(8, 8, [0, 0, 0]);
        for y in 0..8 {
            for x in 4..8 {
                a.set(x, y, [200, 200, 200]);
            }
            for x in 5..8 {
                b.set(x, y, [200, 200, 200]);
            }
        }
        assert_eq!(compare(&a, &b, &Options::default()).unwrap().within, 56);
        let shifted = Options {
            shift: 1,
            ..Options::default()
        };
        assert_eq!(compare(&a, &b, &shifted).unwrap().within, 64);
    }

    /// Sizes must agree, rectangles must touch the frame, and masks may not leave nothing.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn refuses_bad_input() {
        let a = Frame::filled(4, 4, [0, 0, 0]);
        let b = Frame::filled(4, 5, [0, 0, 0]);
        assert_eq!(
            compare(&a, &b, &Options::default()),
            Err(CompareError::Size(4, 4, 4, 5))
        );
        let outside = Options {
            rects: vec![Rect::parse("9,0,1,1").unwrap()],
            ..Options::default()
        };
        assert!(matches!(
            compare(&a, &a, &outside),
            Err(CompareError::Outside(..))
        ));
        let all = Options {
            rects: vec![Rect::parse("0,0,4,4").unwrap()],
            ..Options::default()
        };
        assert_eq!(compare(&a, &a, &all), Err(CompareError::NothingCompared));
        assert!(Rect::parse("1,2,3").is_err());
        assert!(KeyColour::parse("1,2,3,300").is_err());
    }

    /// Region means, side-by-side layout and the PNG round trip.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn region_layout_and_png() {
        let frame = with_block();
        let stats = region(&frame, Rect::parse("6,6,2,2").unwrap()).unwrap();
        assert_eq!(
            (stats.count, stats.mean, stats.luma),
            (4, [255.0; 3], 255.0)
        );
        let clipped = region(&frame, Rect::parse("14,14,9,9").unwrap()).unwrap();
        assert_eq!(clipped.count, 4);
        let wide = side_by_side(&[&frame, &frame]);
        assert_eq!(
            (wide.width, wide.height, wide.pixel(22, 6)),
            (32, 16, [255; 3])
        );
        assert_eq!(decode_png(&encode_png(&frame).unwrap()).unwrap(), frame);
        assert!(decode_png(b"not a png").is_err());
    }
}
