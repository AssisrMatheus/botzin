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

pub mod sheet;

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

/// Decodes a PNG or JPEG (format guessed from the bytes) to RGB, alpha dropped (`look`, T-467: the reference sheets
/// are JPEG).
///
/// # Errors
/// [`CompareError::Decode`] when the bytes are no image the decoder reads.
pub fn decode_image(bytes: &[u8]) -> Result<Frame, CompareError> {
    let image = image::load_from_memory(bytes)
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

/// What the cell rule compares and how (owner rule 2026-11-11, `docs/architecture/validation.md`).
#[derive(Debug, Clone, PartialEq)]
pub struct CellOptions {
    /// Cell side in pixels (50; edge cells of a frame that is not a multiple are smaller).
    pub cell: u32,
    /// Largest difference of a cell's mean R, G, B or luma, in 0..=255 units (13, 5% of full scale).
    pub bound: f64,
    /// Share of a cell's pixels that must be unmasked for the cell to be compared (0.5).
    pub min_unmasked: f64,
    /// Rectangles masked in both frames.
    pub rects: Vec<Rect>,
    /// Luma threshold of the speck mask; `None` turns it off.
    pub specks: Option<u8>,
    /// Ring radius of the speck test.
    pub speck_radius: u32,
    /// Pixels the speck mask grows by.
    pub grow: u32,
    /// Named regions; a cell belongs to one when the cell's centre is inside. Empty means the whole frame.
    pub regions: Vec<(String, Rect)>,
}

impl Default for CellOptions {
    fn default() -> Self {
        Self {
            cell: 50,
            bound: 13.0,
            min_unmasked: 0.5,
            rects: Vec::new(),
            specks: None,
            speck_radius: 4,
            grow: 2,
            regions: Vec::new(),
        }
    }
}

/// The verdict on one cell of the grid.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CellVerdict {
    /// Row-major index in the grid.
    pub index: u32,
    /// The cell's rectangle (clipped to the frame).
    pub rect: Rect,
    /// Pixels in the cell that no mask covers.
    pub unmasked: u32,
    /// Whether the cell had enough unmasked pixels to be compared.
    pub compared: bool,
    /// Whether the cell passes; `true` for a cell that is not compared.
    pub pass: bool,
    /// Mean R, G, B and luma of the port over the unmasked pixels (0 when not compared).
    pub port: [f64; 4],
    /// Mean R, G, B and luma of the original over the same pixels (0 when not compared).
    pub original: [f64; 4],
}

impl CellVerdict {
    /// Port minus original for R, G, B and luma.
    #[must_use]
    pub fn delta(&self) -> [f64; 4] {
        std::array::from_fn(|i| {
            self.port.get(i).copied().unwrap_or(0.0) - self.original.get(i).copied().unwrap_or(0.0)
        })
    }
}

/// One region's tally.
#[derive(Debug, Clone, PartialEq)]
pub struct RegionVerdict {
    /// The region's name (`frame` when none was given).
    pub name: String,
    /// Indexes (into [`CellsReport::cells`]) of the cells that belong to it.
    pub members: Vec<usize>,
    /// Member cells that were compared.
    pub compared: u32,
    /// Compared member cells that fail.
    pub failing: u32,
}

impl RegionVerdict {
    /// A region passes when it compared at least one cell and none fails.
    #[must_use]
    pub fn pass(&self) -> bool {
        self.compared > 0 && self.failing == 0
    }
}

/// The result of the cell rule on one pair of frames.
#[derive(Debug, Clone, PartialEq)]
pub struct CellsReport {
    /// Frame width.
    pub width: u32,
    /// Frame height.
    pub height: u32,
    /// Cells per row.
    pub columns: u32,
    /// Every cell, row by row.
    pub cells: Vec<CellVerdict>,
    /// Each region, in the order given.
    pub regions: Vec<RegionVerdict>,
    /// Pixels masked (rectangles and specks) in both frames.
    pub masked: u32,
    /// The mask, row by row.
    pub mask: Vec<bool>,
    /// Whether every region passes.
    pub pass: bool,
}

/// Whether the centre of `cell` lies inside `region`.
fn centre_inside(cell: Rect, region: Rect) -> bool {
    // Doubled coordinates keep the centre exact: (2x + w) / 2 against the region's edges.
    let (cx, cy) = (
        2 * u64::from(cell.x) + u64::from(cell.w),
        2 * u64::from(cell.y) + u64::from(cell.h),
    );
    cx >= 2 * u64::from(region.x)
        && cy >= 2 * u64::from(region.y)
        && cx < 2 * (u64::from(region.x) + u64::from(region.w))
        && cy < 2 * (u64::from(region.y) + u64::from(region.h))
}

/// Mean R, G, B and luma from channel sums over `count` pixels.
fn means(sum: [f64; 3], count: u32) -> [f64; 4] {
    let n = f64::from(count);
    let [r, g, b] = sum.map(|s| s / n);
    [r, g, b, 0.299 * r + 0.587 * g + 0.114 * b]
}

/// Scores `port` against `original` by the cell rule.
///
/// The mask (rectangles, plus specks of either frame grown by `grow`) applies to both frames. A cell is compared when
/// at least `min_unmasked` of its pixels are unmasked; it passes when the mean R, G, B and luma of the port over the
/// unmasked pixels are each within `bound` of the original's. A region passes when it compared a cell and every
/// compared cell passes; the report passes when every region does.
///
/// # Errors
/// [`CompareError::Size`] when the sizes differ, [`CompareError::Argument`] for a zero cell size,
/// [`CompareError::Outside`] for a rectangle or region outside the frame.
pub fn compare_cells(
    port: &Frame,
    original: &Frame,
    options: &CellOptions,
) -> Result<CellsReport, CompareError> {
    let (width, height) = (port.width, port.height);
    if (width, height) != (original.width, original.height) {
        return Err(CompareError::Size(
            width,
            height,
            original.width,
            original.height,
        ));
    }
    if options.cell == 0 {
        return Err(CompareError::Argument(
            "cell",
            "0".into(),
            "a size of at least 1",
        ));
    }
    let frame = Rect {
        x: 0,
        y: 0,
        w: width,
        h: height,
    };
    let outside = options
        .rects
        .iter()
        .chain(options.regions.iter().map(|(_, r)| r))
        .find(|r| r.x >= width || r.y >= height || r.w == 0 || r.h == 0);
    if let Some(rect) = outside {
        return Err(CompareError::Outside(*rect, width, height));
    }
    let speck_options = Options {
        specks: options.specks,
        speck_radius: options.speck_radius,
        grow: options.grow,
        ..Options::default()
    };
    let (_, speck) = masks(port, original, &speck_options);
    let mask: Vec<bool> = (0..height)
        .flat_map(|y| (0..width).map(move |x| (x, y)))
        .map(|(x, y)| {
            speck
                .get(usize_of(y) * usize_of(width) + usize_of(x))
                .copied()
                .unwrap_or(false)
                || options.rects.iter().any(|r| r.contains(x, y))
        })
        .collect();
    let columns = width.div_ceil(options.cell);
    let rows = height.div_ceil(options.cell);
    let mut cells = Vec::new();
    for index in 0..columns * rows {
        let (x, y) = (
            (index % columns) * options.cell,
            (index / columns) * options.cell,
        );
        let rect = Rect {
            x,
            y,
            w: options.cell.min(width - x),
            h: options.cell.min(height - y),
        };
        cells.push(score_cell(index, rect, (port, original), &mask, options));
    }
    let named: Vec<(String, Rect)> = if options.regions.is_empty() {
        vec![("frame".into(), frame)]
    } else {
        options.regions.clone()
    };
    let regions: Vec<RegionVerdict> = named
        .into_iter()
        .map(|(name, area)| {
            let members: Vec<usize> = cells
                .iter()
                .enumerate()
                .filter(|(_, c)| centre_inside(c.rect, area))
                .map(|(i, _)| i)
                .collect();
            let of = |i: &usize| cells.get(*i).copied();
            let compared = members.iter().filter_map(of).filter(|c| c.compared).count();
            let failing = members.iter().filter_map(of).filter(|c| !c.pass).count();
            RegionVerdict {
                name,
                members,
                compared: u32::try_from(compared).unwrap_or(u32::MAX),
                failing: u32::try_from(failing).unwrap_or(u32::MAX),
            }
        })
        .collect();
    let pass = regions.iter().all(RegionVerdict::pass);
    let masked = u32::try_from(mask.iter().filter(|&&m| m).count()).unwrap_or(u32::MAX);
    Ok(CellsReport {
        width,
        height,
        columns,
        cells,
        regions,
        masked,
        mask,
        pass,
    })
}

/// The verdict on one cell.
fn score_cell(
    index: u32,
    rect: Rect,
    (port, original): (&Frame, &Frame),
    mask: &[bool],
    options: &CellOptions,
) -> CellVerdict {
    let mut unmasked = 0_u32;
    let (mut sum_port, mut sum_original) = ([0.0_f64; 3], [0.0_f64; 3]);
    for y in rect.y..rect.y + rect.h {
        for x in rect.x..rect.x + rect.w {
            if mask
                .get(usize_of(y) * usize_of(port.width) + usize_of(x))
                .copied()
                .unwrap_or(true)
            {
                continue;
            }
            unmasked += 1;
            for ((s, c), t) in sum_port
                .iter_mut()
                .zip(port.pixel(x, y))
                .zip(sum_original.iter_mut().zip(original.pixel(x, y)))
            {
                *s += f64::from(c);
                *t.0 += f64::from(t.1);
            }
        }
    }
    let total = rect.w * rect.h;
    let compared = unmasked > 0 && f64::from(unmasked) >= options.min_unmasked * f64::from(total);
    if !compared {
        return CellVerdict {
            index,
            rect,
            unmasked,
            compared,
            pass: true,
            port: [0.0; 4],
            original: [0.0; 4],
        };
    }
    let (p, o) = (means(sum_port, unmasked), means(sum_original, unmasked));
    let pass = p
        .iter()
        .zip(&o)
        .all(|(a, b)| (a - b).abs() <= options.bound);
    CellVerdict {
        index,
        rect,
        unmasked,
        compared,
        pass,
        port: p,
        original: o,
    }
}

/// Draws the verdicts: the original, dimmed, with masked pixels tinted blue and each compared cell tinted green
/// (pass) or red (fail) and outlined; a cell in no region is dimmer.
#[must_use]
pub fn cell_overlay(original: &Frame, report: &CellsReport) -> Frame {
    let mut out = Frame::filled(original.width, original.height, [0, 0, 0]);
    let in_region: Vec<bool> = report
        .cells
        .iter()
        .enumerate()
        .map(|(i, _)| report.regions.iter().any(|r| r.members.contains(&i)))
        .collect();
    for (cell, &inside) in report.cells.iter().zip(&in_region) {
        let tint: Option<[u8; 3]> = match (cell.compared, cell.pass) {
            (true, true) => Some([0, 200, 0]),
            (true, false) => Some([230, 0, 0]),
            _ => None,
        };
        for y in cell.rect.y..cell.rect.y + cell.rect.h {
            for x in cell.rect.x..cell.rect.x + cell.rect.w {
                let at = usize_of(y) * usize_of(report.width) + usize_of(x);
                let mut p = original.pixel(x, y).map(|c| u16::from(c) / 2);
                if report.mask.get(at).copied().unwrap_or(false) {
                    let top = p.iter().copied().max().unwrap_or(0);
                    p = [p[0] / 2, p[1] / 2, top / 2 + 100];
                } else if let (Some(tone), true) = (tint, inside) {
                    let [pr, pg, pb] = p;
                    let [tr, tg, tb] = tone.map(u16::from);
                    p = [(pr * 2 + tr) / 3, (pg * 2 + tg) / 3, (pb * 2 + tb) / 3];
                } else if !inside {
                    p = p.map(|c| c / 2);
                }
                let edge = x == cell.rect.x || y == cell.rect.y;
                let colour = match (edge, tint, inside) {
                    (true, Some(tone), true) => tone,
                    (true, _, _) => [40, 40, 40],
                    _ => p.map(|c| u8::try_from(c).unwrap_or(u8::MAX)),
                };
                out.set(x, y, colour);
            }
        }
    }
    out
}

/// The frame with every pixel the score excluded (`report.mask`: rectangles and specks of either frame) painted
/// 60% opaque blue over the image, so a reviewer sees exactly what the cell rule did not compare.
#[must_use]
pub fn mask_overlay(frame: &Frame, report: &CellsReport) -> Frame {
    let mut out = frame.clone();
    for y in 0..frame.height {
        for x in 0..frame.width {
            let at = usize_of(y) * usize_of(report.width) + usize_of(x);
            if report.mask.get(at).copied().unwrap_or(false) {
                // 0.4 * pixel + 0.6 * blue(0, 0, 255), rounded.
                let [r, g, b] = frame.pixel(x, y).map(u16::from);
                let mix =
                    |v: u16, blue: u16| u8::try_from((2 * v + 3 * blue + 2) / 5).unwrap_or(u8::MAX);
                out.set(x, y, [mix(r, 0), mix(g, 0), mix(b, 255)]);
            }
        }
    }
    out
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

/// The tonal measures of one rectangle of a frame (`look`, T-467): how dark its darks go, how bright its brights,
/// how saturated and how contrasty locally. They compare a port frame's look with a reference frame's.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LookStats {
    /// The rectangle, clipped to the frame.
    pub rect: Rect,
    /// Pixels in it.
    pub count: u32,
    /// Rec. 601 luma (0..=255) at the 1st, 5th, 50th, 95th and 99th percentiles.
    pub percentiles: [u8; 5],
    /// Mean luma.
    pub mean: f64,
    /// Mean HSV saturation, `(max - min) / max` per pixel (0 for black), 0..=1.
    pub saturation: f64,
    /// Local contrast: the mean over the rectangle's whole 8x8 blocks of the luma standard deviation inside each.
    pub local_contrast: f64,
    /// Share of pixels with luma below 32: how much of the frame reaches near black.
    pub dark_share: f64,
}

/// Side of the blocks the local contrast is measured over.
const LOOK_BLOCK: u32 = 8;

/// The percentile `p` (0..=100) of a 256-bin histogram holding `count` values.
fn histogram_percentile(histogram: &[u32; 256], count: u32, p: u32) -> u8 {
    let target = (u64::from(count) * u64::from(p)).div_ceil(100).max(1);
    let mut seen = 0_u64;
    for (value, &n) in (0_u8..=255).zip(histogram.iter()) {
        seen += u64::from(n);
        if seen >= target {
            return value;
        }
    }
    255
}

/// Tonal measures of `rect` in `frame` ([`LookStats`]).
///
/// # Errors
/// [`CompareError::Outside`] when the rectangle covers no pixel of the frame.
pub fn look(frame: &Frame, rect: Rect) -> Result<LookStats, CompareError> {
    let x1 = rect.x.saturating_add(rect.w).min(frame.width);
    let y1 = rect.y.saturating_add(rect.h).min(frame.height);
    if rect.x >= x1 || rect.y >= y1 {
        return Err(CompareError::Outside(rect, frame.width, frame.height));
    }
    let mut histogram = [0_u32; 256];
    let mut sum_luma = 0.0;
    let mut sum_saturation = 0.0;
    let mut dark = 0_u32;
    for y in rect.y..y1 {
        for x in rect.x..x1 {
            let p = frame.pixel(x, y);
            let l = luma(p);
            if let Some(bin) = histogram.get_mut(usize_of(l)) {
                *bin += 1;
            }
            sum_luma += f64::from(l);
            dark += u32::from(l < 32);
            let high = p.iter().copied().max().unwrap_or(0);
            let low = p.iter().copied().min().unwrap_or(0);
            if high > 0 {
                sum_saturation += f64::from(high - low) / f64::from(high);
            }
        }
    }
    let mut sum_block = 0.0;
    let mut blocks = 0_u32;
    let mut by = rect.y;
    while by + LOOK_BLOCK <= y1 {
        let mut bx = rect.x;
        while bx + LOOK_BLOCK <= x1 {
            let (mut s, mut s2) = (0.0, 0.0);
            for y in by..by + LOOK_BLOCK {
                for x in bx..bx + LOOK_BLOCK {
                    let l = f64::from(luma(frame.pixel(x, y)));
                    s += l;
                    s2 += l * l;
                }
            }
            let n = f64::from(LOOK_BLOCK * LOOK_BLOCK);
            let mean = s / n;
            sum_block += (s2 / n - mean * mean).max(0.0).sqrt();
            blocks += 1;
            bx += LOOK_BLOCK;
        }
        by += LOOK_BLOCK;
    }
    let count = (x1 - rect.x) * (y1 - rect.y);
    let n = f64::from(count);
    Ok(LookStats {
        rect: Rect {
            x: rect.x,
            y: rect.y,
            w: x1 - rect.x,
            h: y1 - rect.y,
        },
        count,
        percentiles: [1, 5, 50, 95, 99].map(|p| histogram_percentile(&histogram, count, p)),
        mean: sum_luma / n,
        saturation: sum_saturation / n,
        local_contrast: if blocks == 0 {
            0.0
        } else {
            sum_block / f64::from(blocks)
        },
        dark_share: f64::from(dark) / n,
    })
}

#[cfg(test)]
mod tests {
    //! Synthetic frames: each mask, the tolerance, the shift and the PNG round trip.

    use super::{
        CellOptions, CompareError, Frame, KeyColour, Options, Rect, cell_overlay, compare,
        compare_cells, decode_png, encode_png, look, mask_overlay, region, side_by_side,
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

    /// Fills a rectangle of a frame.
    fn paint(frame: &mut Frame, rect: &str, colour: [u8; 3]) {
        let r = Rect::parse(rect).unwrap();
        for y in r.y..r.y + r.h {
            for x in r.x..r.x + r.w {
                frame.set(x, y, colour);
            }
        }
    }

    /// The grid is `cell` px, row-major, with smaller cells at the edge; each side's mean is bounded inclusively
    /// on R, G and B alone and on luma alone.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn cells_grid_and_bound() {
        let original = Frame::filled(120, 100, [100, 100, 100]);
        let options = CellOptions::default();
        let same = compare_cells(&original, &original, &options).unwrap();
        assert_eq!((same.columns, same.cells.len(), same.pass), (3, 6, true));
        let last = same.cells.last().unwrap();
        assert_eq!(
            (last.index, last.rect),
            (5, Rect::parse("100,50,20,50").unwrap())
        );
        // 13 on one channel passes, 14 fails; the share of the frame that differs does not matter.
        let mut port = original.clone();
        paint(&mut port, "0,0,50,50", [113, 100, 100]);
        let report = compare_cells(&port, &original, &options).unwrap();
        assert!(report.pass);
        paint(&mut port, "0,0,50,50", [114, 100, 100]);
        let report = compare_cells(&port, &original, &options).unwrap();
        let first = report.cells.first().unwrap();
        assert!(!report.pass && !first.pass);
        assert!((first.delta()[0] - 14.0).abs() < 1e-9 && first.delta()[1].abs() < 1e-9);
        assert_eq!(
            report.regions.first().map(|r| (r.compared, r.failing)),
            Some((6, 1))
        );
        // Luma is a convex mix of R, G and B, so it never fails alone; it is still reported and bounded: all three
        // channels at 14 give a luma delta of 14.
        let mut mixed = original.clone();
        paint(&mut mixed, "50,0,50,50", [113, 113, 113]);
        assert!(compare_cells(&mixed, &original, &options).unwrap().pass);
        paint(&mut mixed, "50,0,50,50", [114, 114, 114]);
        let failing = compare_cells(&mixed, &original, &options).unwrap();
        let cell = &failing.cells[1];
        assert!(!cell.pass && cell.delta()[3] > 13.0);
    }

    /// The mean, not each pixel: a cell whose pixels differ wildly but average inside the bound passes.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn cells_use_the_mean() {
        let original = Frame::filled(50, 50, [100, 100, 100]);
        let mut port = original.clone();
        paint(&mut port, "0,0,25,50", [200, 200, 200]);
        paint(&mut port, "25,0,25,50", [0, 0, 0]);
        assert!(
            compare_cells(&port, &original, &CellOptions::default())
                .unwrap()
                .pass
        );
    }

    /// A mask applies to both frames: a rectangle that hides the only difference passes the cell, and the compared
    /// mean uses the same pixels in both.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn cells_mask_both_frames() {
        let mut original = Frame::filled(50, 50, [100, 100, 100]);
        let mut port = original.clone();
        paint(&mut port, "0,0,50,10", [255, 0, 0]);
        paint(&mut original, "0,40,50,10", [0, 255, 0]);
        let options = CellOptions {
            rects: vec![
                Rect::parse("0,0,50,10").unwrap(),
                Rect::parse("0,40,50,10").unwrap(),
            ],
            ..CellOptions::default()
        };
        let report = compare_cells(&port, &original, &options).unwrap();
        let cell = report.cells.first().unwrap();
        assert_eq!(
            (report.pass, cell.unmasked, report.masked),
            (true, 1500, 1000)
        );
        assert_eq!(cell.port, cell.original);
        let open = CellOptions::default();
        assert!(!compare_cells(&port, &original, &open).unwrap().pass);
    }

    /// A cell with exactly half its pixels unmasked is compared; one pixel fewer is not, and an uncompared cell
    /// cannot fail.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn cells_need_half_unmasked() {
        let original = Frame::filled(50, 50, [100, 100, 100]);
        let port = Frame::filled(50, 50, [200, 100, 100]);
        let half = CellOptions {
            rects: vec![Rect::parse("0,0,50,25").unwrap()],
            ..CellOptions::default()
        };
        let report = compare_cells(&port, &original, &half).unwrap();
        let cell = report.cells.first().unwrap();
        assert_eq!(
            (cell.compared, cell.unmasked, cell.pass),
            (true, 1250, false)
        );
        let more = CellOptions {
            rects: vec![
                Rect::parse("0,0,50,25").unwrap(),
                Rect::parse("0,25,1,1").unwrap(),
            ],
            ..CellOptions::default()
        };
        let report = compare_cells(&port, &original, &more).unwrap();
        let cell = report.cells.first().unwrap();
        // Skipped, so the cell passes, but a region with nothing compared does not.
        assert_eq!(
            (cell.compared, cell.unmasked, cell.pass),
            (false, 1249, true)
        );
        assert_eq!(
            report.regions.first().map(|r| (r.compared, r.failing)),
            Some((0, 0))
        );
        assert!(!report.pass);
    }

    /// A region takes the cells whose centre is inside; a cell outside every region is not scored, and the report
    /// passes only when every region does.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn cells_regions_by_centre() {
        let original = Frame::filled(100, 100, [100, 100, 100]);
        let mut port = original.clone();
        paint(&mut port, "50,50,50,50", [200, 200, 200]);
        let region = |name: &str, rect: &str| (name.to_string(), Rect::parse(rect).unwrap());
        // Cell 3 (50,50) fails. The first region reaches only the top row of cells by centre (25 and 75 inside y 0..60).
        let options = CellOptions {
            regions: vec![
                region("top", "0,0,100,60"),
                region("low-right", "40,40,60,60"),
            ],
            ..CellOptions::default()
        };
        let report = compare_cells(&port, &original, &options).unwrap();
        let tally: Vec<_> = report
            .regions
            .iter()
            .map(|r| (r.name.as_str(), r.members.len(), r.compared, r.failing))
            .collect();
        // "top" holds cells 0 and 1 (centres y 25); cell 2 and 3 have centre y 75, outside 0..60.
        assert_eq!(tally, vec![("top", 2, 2, 0), ("low-right", 1, 1, 1)]);
        assert_eq!(
            report
                .regions
                .iter()
                .map(super::RegionVerdict::pass)
                .collect::<Vec<_>>(),
            vec![true, false]
        );
        assert!(!report.pass);
        let only_top = CellOptions {
            regions: vec![region("top", "0,0,100,60")],
            ..CellOptions::default()
        };
        assert!(compare_cells(&port, &original, &only_top).unwrap().pass);
        // No region: the whole frame, where the failing cell counts.
        assert!(
            !compare_cells(&port, &original, &CellOptions::default())
                .unwrap()
                .pass
        );
    }

    /// Specks of either frame are masked; sizes, cell size and rectangles are checked; the overlay has the frame size.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn cells_specks_errors_and_overlay() {
        let flat = Frame::filled(50, 50, [100, 100, 100]);
        let mut dotted = flat.clone();
        paint(&mut dotted, "20,20,2,2", [255, 255, 255]);
        let specked = CellOptions {
            specks: Some(40),
            grow: 1,
            ..CellOptions::default()
        };
        let report = compare_cells(&dotted, &flat, &specked).unwrap();
        assert_eq!(report.masked, 16);
        let first = report.cells.first().unwrap();
        assert_eq!(first.port, first.original);
        let big = Frame::filled(8, 8, [0, 0, 0]);
        assert!(matches!(
            compare_cells(&flat, &big, &CellOptions::default()),
            Err(CompareError::Size(..))
        ));
        let zero = CellOptions {
            cell: 0,
            ..CellOptions::default()
        };
        assert!(matches!(
            compare_cells(&flat, &flat, &zero),
            Err(CompareError::Argument(..))
        ));
        let outside = CellOptions {
            rects: vec![Rect::parse("60,0,5,5").unwrap()],
            ..CellOptions::default()
        };
        assert!(matches!(
            compare_cells(&flat, &flat, &outside),
            Err(CompareError::Outside(..))
        ));
        let overlay = cell_overlay(&flat, &report);
        assert_eq!((overlay.width, overlay.height), (50, 50));
    }

    /// The masked overlay paints exactly the masked pixels 60% blue and leaves the rest untouched.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn masked_overlay_paints_the_mask() {
        let flat = Frame::filled(50, 50, [100, 200, 50]);
        let mut dotted = flat.clone();
        paint(&mut dotted, "20,20,2,2", [255, 255, 255]);
        let options = CellOptions {
            specks: Some(40),
            grow: 1,
            rects: vec![Rect::parse("0,0,3,2").unwrap()],
            ..CellOptions::default()
        };
        let report = compare_cells(&dotted, &flat, &options).unwrap();
        for frame in [&dotted, &flat] {
            let out = mask_overlay(frame, &report);
            let mut painted = 0;
            for y in 0..50 {
                for x in 0..50 {
                    let masked = report.mask[(y * 50 + x) as usize];
                    if masked {
                        painted += 1;
                        let [r, g, b] = frame.pixel(x, y).map(u16::from);
                        let want = [(2 * r + 2) / 5, (2 * g + 2) / 5, (2 * b + 765 + 2) / 5];
                        assert_eq!(out.pixel(x, y).map(u16::from), want, "{x},{y}");
                    } else {
                        assert_eq!(out.pixel(x, y), frame.pixel(x, y));
                    }
                }
            }
            assert_eq!(painted, report.masked);
        }
        // Flat grey (100,200,50) under the rectangle becomes (40,80,170) at 60% blue.
        assert_eq!(mask_overlay(&flat, &report).pixel(0, 0), [40, 80, 173]);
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

    /// A flat grey frame: every percentile is its luma, no saturation, no local contrast.
    #[test]
    fn look_of_a_flat_frame() {
        let frame = Frame::filled(16, 16, [100, 100, 100]);
        let stats = look(
            &frame,
            Rect {
                x: 0,
                y: 0,
                w: 16,
                h: 16,
            },
        )
        .expect("inside");
        assert_eq!(stats.percentiles, [100; 5]);
        assert!((stats.mean - 100.0).abs() < 1e-9);
        assert!(stats.saturation.abs() < 1e-9);
        assert!(stats.local_contrast.abs() < 1e-9);
        assert!(stats.dark_share.abs() < 1e-9);
    }

    /// Half black, half saturated red in alternate columns: dark share, saturation, contrast and both tails.
    #[test]
    fn look_of_stripes() {
        let mut frame = Frame::filled(16, 16, [0, 0, 0]);
        for y in 0..16 {
            for x in (0..16).step_by(2) {
                frame.set(x, y, [200, 0, 0]);
            }
        }
        let stats = look(
            &frame,
            Rect {
                x: 0,
                y: 0,
                w: 16,
                h: 16,
            },
        )
        .expect("inside");
        // Red 200 has Rec. 601 luma 59.
        assert_eq!(stats.percentiles, [0, 0, 0, 59, 59]);
        assert!((stats.dark_share - 0.5).abs() < 1e-9);
        assert!((stats.saturation - 0.5).abs() < 1e-9);
        assert!((stats.local_contrast - 29.5).abs() < 1e-9);
    }

    /// A rectangle outside the frame is an error, as for `region`.
    #[test]
    fn look_outside_is_an_error() {
        let frame = Frame::filled(4, 4, [0, 0, 0]);
        assert!(
            look(
                &frame,
                Rect {
                    x: 8,
                    y: 8,
                    w: 2,
                    h: 2
                }
            )
            .is_err()
        );
    }
}
