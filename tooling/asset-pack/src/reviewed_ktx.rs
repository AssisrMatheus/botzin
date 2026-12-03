//! Offline reviewed-art KTX2 tier baker (`classic`, `low`, `medium`, `high`, `ultra`).
//!
//! Reads the JSONL/JSON selections exported from the reviewed upscale SQLite database, downscales each reviewed 4x
//! world texture in linear light with alpha-weighted box filtering (preserving straight alpha and top-row-first
//! orientation), encodes validated KTX2 tiers (`low`/`medium` `BasisLZ`, `high`/`ultra` UASTC LDR 4x4), and writes
//! `<stem>.<tier>.ktx2` and `<stem>.<tier>.ktx2.glb` beside the classic files under `work/converted/data/`
//! (`work/texture-contract.md`, ADR 0016). UI chrome, mission banners and DIF lightmap pages are omitted.

use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;

use image::RgbaImage;
use serde_json::{Value, json};

use crate::check::check_glb;

#[cfg(not(target_arch = "wasm32"))]
use std::fs;
#[cfg(not(target_arch = "wasm32"))]
use std::path::Path;
#[cfg(not(target_arch = "wasm32"))]
use std::sync::atomic::{AtomicUsize, Ordering};

/// Basis Universal encoding mode accepted by three.js r187's bundled transcoder (ADR 0016).
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Codec {
    /// UASTC LDR 4x4 with Zstandard supercompression and optional RDO (`lambda` in tenths, e.g. `5` for `0.5`).
    Uastc {
        /// UASTC quality level (`0..=4`).
        quality: u8,
        /// Optional RDO lambda multiplied by 10 (for `Eq`/`Hash` determinism; e.g. `Some(5)` -> `0.5`).
        rdo_tenths: Option<u16>,
        /// Zstandard supercompression level (`1..=22`).
        zstd: u8,
    },
    /// `BasisLZ` / ETC1S (low wire size and 4 bpp mobile ETC2; incompatible with `--zstd`).
    BasisLz {
        /// `BasisLZ` compression level (`0..=6`).
        clevel: u8,
        /// `BasisLZ` quality level (`1..=255`).
        qlevel: u8,
    },
}

#[cfg(not(target_arch = "wasm32"))]
use sha2::{Digest, Sha256};

#[cfg(not(target_arch = "wasm32"))]
use crate::encode_ktx2::{self, Settings, TierEncode};
#[cfg(not(target_arch = "wasm32"))]
use crate::paths::os_path;

/// Schema version baked into fingerprint hashes so encoder or filter changes force a rebuild.
#[cfg(not(target_arch = "wasm32"))]
const PIPELINE_VERSION: &str = "reviewed-ktx-v1";

/// Fingerprint cache filename under the output root (`work/converted/`).
#[cfg(not(target_arch = "wasm32"))]
const FINGERPRINT_FILE: &str = "reviewed-ktx-fingerprints.json";

/// Portable source-to-selection coverage accounting file under the output root (`work/converted/`).
#[cfg(not(target_arch = "wasm32"))]
const COVERAGE_FILE: &str = "reviewed-ktx-coverage.json";

/// Maximum single-file CDN size (25 MiB, Cloudflare Pages/Workers static asset limit).
#[cfg(not(target_arch = "wasm32"))]
const CDN_MAX_FILE_BYTES: u64 = 25 * 1024 * 1024;

/// Torque `gTexManager` extension precedence for loose textures (`paths::TEXTURE_EXTENSIONS`).
const LOOSE_EXTENSIONS: [&str; 5] = [".jpg", ".jpeg", ".png", ".gif", ".bmp"];

/// Shape and interior material texture extension precedence (`dts-to-gltf` / `dif-to-gltf`).
const MODEL_EXTENSIONS: [&str; 7] = ["", ".png", ".jpg", ".jpeg", ".bmp", ".gif", ".tga"];

/// Reviewed-art quality tiers, ordered lowest to highest (`work/texture-contract.md`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Tier {
    /// Lowest reviewed tier (`4x / 4`, max 256 px, `BasisLZ`/ETC1S).
    Low,
    /// Medium reviewed tier (`4x / 2`, max 512 px, `BasisLZ`/ETC1S).
    Medium,
    /// High reviewed tier (`4x / 1`, max 1024 px, UASTC LDR 4x4).
    High,
    /// Full reviewed 4x tier (up to 2048 px, UASTC LDR 4x4).
    Ultra,
}

impl Tier {
    /// All reviewed tiers in ascending quality order.
    pub const ALL: [Self; 4] = [Self::Low, Self::Medium, Self::High, Self::Ultra];

    /// The contract's lowercase tier token inserted before `.ktx2` / `.ktx2.glb`.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Low => "low",
            Self::Medium => "medium",
            Self::High => "high",
            Self::Ultra => "ultra",
        }
    }

    /// Parses one tier name (`low`, `medium`, `high`, `ultra`).
    #[must_use]
    pub fn from_name(name: &str) -> Option<Self> {
        match name {
            "low" => Some(Self::Low),
            "medium" => Some(Self::Medium),
            "high" => Some(Self::High),
            "ultra" => Some(Self::Ultra),
            _ => None,
        }
    }

    /// Base divisor applied to the 4x reviewed source before applying [`Self::max_edge`].
    #[must_use]
    pub const fn divisor(self) -> u32 {
        match self {
            Self::Low => 4,
            Self::Medium => 2,
            Self::High | Self::Ultra => 1,
        }
    }

    /// Maximum edge length (pixels) for this tier.
    #[must_use]
    pub const fn max_edge(self) -> u32 {
        match self {
            Self::Low => 256,
            Self::Medium => 512,
            Self::High => 1024,
            Self::Ultra => 2048,
        }
    }
}

/// Computes power-of-two target dimensions for `tier` from a 4x reviewed image, preserving aspect ratio and
/// keeping both axes at least 4 px for WebGPU 4x4 block compression.
///
/// # Errors
///
/// If the source dimensions are not power-of-two values of at least 4 px per axis.
pub fn target_dimensions(width: u32, height: u32, tier: Tier) -> Result<(u32, u32), String> {
    if width < 4 || height < 4 || !width.is_power_of_two() || !height.is_power_of_two() {
        return Err(format!(
            "reviewed texture dimensions must be powers of two >= 4, got {width}x{height}"
        ));
    }
    let divisor = tier.divisor();
    let mut w = (width / divisor).max(1);
    let mut h = (height / divisor).max(1);
    let cap = tier.max_edge();
    while w.max(h) > cap && w >= 8 && h >= 8 {
        w /= 2;
        h /= 2;
    }
    while (w < 4 || h < 4) && w * 2 <= width && h * 2 <= height {
        w *= 2;
        h *= 2;
    }
    Ok((w, h))
}

/// Chooses the Basis Universal codec for a tier, target size and colour interpretation.
///
/// Raw water textures (`NoColorSpace`) and tiny textures (`<= 16 px`) always use UASTC LDR 4x4 so they avoid
/// ETC1S codebook banding while staying negligible in size.
#[must_use]
pub const fn tier_codec(tier: Tier, width: u32, height: u32, raw: bool) -> Codec {
    let max_edge = if width > height { width } else { height };
    if raw || max_edge <= 16 {
        return Codec::Uastc {
            quality: 2,
            rdo_tenths: Some(5),
            zstd: 18,
        };
    }
    match tier {
        Tier::Low => Codec::BasisLz {
            clevel: 2,
            qlevel: 128,
        },
        Tier::Medium => Codec::BasisLz {
            clevel: 2,
            qlevel: 192,
        },
        Tier::High | Tier::Ultra => Codec::Uastc {
            quality: 2,
            rdo_tenths: Some(5),
            zstd: 18,
        },
    }
}

/// Minimum visible-pixel PSNR gate for UASTC RDO encodes (`38.0 dB`, ADR 0016); `None` for `BasisLZ`/no-RDO.
#[must_use]
pub const fn tier_min_psnr(codec: Codec) -> Option<f64> {
    match codec {
        Codec::Uastc {
            rdo_tenths: Some(_),
            ..
        } => Some(38.0),
        Codec::Uastc {
            rdo_tenths: None, ..
        }
        | Codec::BasisLz { .. } => None,
    }
}

/// Effective per-tier `(width, height, codec)` specs for one reviewed image, omitting higher tiers that are
/// identical to the previous emitted tier (the runtime falls back `ultra -> high -> medium -> low`).
///
/// # Errors
///
/// If the source dimensions are invalid for [`target_dimensions`].
pub fn distinct_tiers(
    width: u32,
    height: u32,
    raw: bool,
    enabled: &[Tier],
) -> Result<Vec<(Tier, u32, u32, Codec)>, String> {
    let mut emitted = Vec::new();
    let mut previous: Option<(u32, u32, Codec)> = None;
    for tier in Tier::ALL {
        let (w, h) = target_dimensions(width, height, tier)?;
        let codec = tier_codec(tier, w, h, raw);
        let signature = (w, h, codec);
        if previous == Some(signature) {
            continue;
        }
        previous = Some(signature);
        if enabled.contains(&tier) {
            emitted.push((tier, w, h, codec));
        }
    }
    Ok(emitted)
}

/// Converts an 8-bit sRGB channel value to linear light (`IEC 61966-2-1`).
fn srgb_to_linear(channel: u8) -> f32 {
    let s = f32::from(channel) / 255.0;
    if s <= 0.04045 {
        s / 12.92
    } else {
        ((s + 0.055) / 1.055).powf(2.4)
    }
}

/// Converts a linear-light value in `[0, 1]` back to an 8-bit sRGB channel value.
fn linear_to_srgb(linear: f32) -> u8 {
    let c = linear.clamp(0.0, 1.0);
    let s = if c <= 0.003_130_8 {
        c * 12.92
    } else {
        1.055 * c.powf(1.0 / 2.4) - 0.055
    };
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "s is clamped to [0.0, 1.0], so (s * 255.0).round() is always in 0..=255"
    )]
    {
        (s * 255.0).round() as u8
    }
}

/// Downsamples an RGBA8 image by an exact integer factor per axis, preserving straight alpha and top-row-first
/// orientation.
///
/// For sRGB textures (`raw == false`), RGB channels are converted to linear light and weighted by alpha during
/// box averaging so transparent texels never bleed dark fringes into cutouts. For raw data textures (`raw == true`),
/// channels are averaged directly without colour-space conversion (ADR 0016).
///
/// # Errors
///
/// If the target dimensions are zero or do not divide the source dimensions evenly.
pub fn downsample_pow2(
    source: &RgbaImage,
    dst_w: u32,
    dst_h: u32,
    raw: bool,
) -> Result<RgbaImage, String> {
    let (src_w, src_h) = source.dimensions();
    if dst_w == 0
        || dst_h == 0
        || src_w < dst_w
        || src_h < dst_h
        || !src_w.is_multiple_of(dst_w)
        || !src_h.is_multiple_of(dst_h)
    {
        return Err(format!(
            "cannot downsample {src_w}x{src_h} to {dst_w}x{dst_h} by integer blocks"
        ));
    }
    if (src_w, src_h) == (dst_w, dst_h) {
        return Ok(source.clone());
    }
    let fx = src_w / dst_w;
    let fy = src_h / dst_h;
    #[expect(
        clippy::cast_precision_loss,
        reason = "block pixel counts are small powers of two (<= 64)"
    )]
    let count = (fx * fy) as f32;
    let mut lut = [0.0_f32; 256];
    for (i, slot) in lut.iter_mut().enumerate() {
        #[expect(clippy::cast_possible_truncation, reason = "index i is in 0..256")]
        let value = srgb_to_linear(i as u8);
        *slot = value;
    }
    let mut out = RgbaImage::new(dst_w, dst_h);
    for dy in 0..dst_h {
        for dx in 0..dst_w {
            let mut r = 0.0_f32;
            let mut g = 0.0_f32;
            let mut b = 0.0_f32;
            let mut a = 0.0_f32;
            for oy in 0..fy {
                for ox in 0..fx {
                    let px = source.get_pixel(dx * fx + ox, dy * fy + oy).0;
                    if raw {
                        r += f32::from(px[0]);
                        g += f32::from(px[1]);
                        b += f32::from(px[2]);
                        a += f32::from(px[3]);
                    } else {
                        let alpha = f32::from(px[3]) / 255.0;
                        let lr = lut.get(usize::from(px[0])).copied().unwrap_or(0.0);
                        let lg = lut.get(usize::from(px[1])).copied().unwrap_or(0.0);
                        let lb = lut.get(usize::from(px[2])).copied().unwrap_or(0.0);
                        r += lr * alpha;
                        g += lg * alpha;
                        b += lb * alpha;
                        a += alpha;
                    }
                }
            }
            let pixel = if raw {
                #[expect(
                    clippy::cast_possible_truncation,
                    clippy::cast_sign_loss,
                    reason = "averages of u8 values are in 0.0..=255.0"
                )]
                let ch = |sum: f32| (sum / count).clamp(0.0, 255.0).round() as u8;
                [ch(r), ch(g), ch(b), ch(a)]
            } else if a > 0.0 {
                #[expect(
                    clippy::cast_possible_truncation,
                    clippy::cast_sign_loss,
                    reason = "average alpha is in [0.0, 1.0]"
                )]
                let out_a = ((a / count).clamp(0.0, 1.0) * 255.0).round() as u8;
                [
                    linear_to_srgb(r / a),
                    linear_to_srgb(g / a),
                    linear_to_srgb(b / a),
                    out_a,
                ]
            } else {
                [0, 0, 0, 0]
            };
            out.put_pixel(dx, dy, image::Rgba(pixel));
        }
    }
    Ok(out)
}

/// Classification of one reviewed selection entry from the SQLite export.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SelectionClass {
    /// Non-UI 3D world texture under `game/base/data/`.
    World,
    /// Extracted DIF detail lightmap page (`*.dif/detail-*-lightmap-*.png`; port uses `.ml` caches).
    InteriorLightmap,
    /// Mission selection banner under `game/base/data/missions/` (DOM `<img>`, not 3D KTX2).
    MissionBanner,
    /// UI chrome, fonts, HUD chrome or localized menu artwork (`game/base/client/`, `lang/`).
    Ui,
}

/// Classifies one SQLite `source` path into world vs excluded categories.
#[must_use]
pub fn classify_selection(source: &str) -> SelectionClass {
    let lower = source.replace('\\', "/").to_ascii_lowercase();
    if !lower.starts_with("game/base/data/") {
        return SelectionClass::Ui;
    }
    if lower.starts_with("game/base/data/missions/") {
        return SelectionClass::MissionBanner;
    }
    if lower.contains(".dif/") {
        return SelectionClass::InteriorLightmap;
    }
    SelectionClass::World
}

/// One selected reviewed texture from the SQLite export.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Selection {
    /// Original `source` path from the database (`game/base/data/...`).
    pub source: String,
    /// The reviewer chose the original pixels at every quality.
    pub original: bool,
    /// Absolute or resolved filesystem path to the chosen reviewed PNG.
    pub file: PathBuf,
}

/// Counts of reviewed entries by category.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct SelectionCounts {
    /// Total rows parsed from the selections file.
    pub total: usize,
    /// Non-UI 3D world textures under `game/base/data/`.
    pub world: usize,
    /// Excluded DIF lightmap pages.
    pub interior_lightmaps: usize,
    /// Excluded mission preview banners.
    pub mission_banners: usize,
    /// Excluded UI chrome / menu / locale entries.
    pub ui: usize,
}

/// Parsed selections indexed for world texture lookup.
#[derive(Clone, Debug, Default)]
pub struct ParsedSelections {
    /// World textures keyed by lower-cased `data/...` path (stripped of `game/base/`).
    pub world: BTreeMap<String, Selection>,
    /// Counts across all categories.
    pub counts: SelectionCounts,
}

/// Parses one JSON selection object `{"source": "...", "file": "..."}`.
fn parse_selection_object(value: &Value, index: usize) -> Result<Selection, String> {
    let source = value
        .get("source")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| format!("selection {index}: missing non-empty `source` string"))?;
    let file = value
        .get("file")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| format!("selection {index}: missing non-empty `file` string"))?;
    Ok(Selection {
        source: source.to_owned(),
        original: value.get("recipe").and_then(Value::as_str) == Some("original_nearest")
            || file.ends_with("__nearest-neighbour-reference.png")
            || file.ends_with("__nearest-neighbor-reference.png"),
        file: PathBuf::from(file),
    })
}

/// Parses selections exported from the reviewed SQLite database (JSONL or a JSON array of `{source, file}`).
///
/// # Errors
///
/// If the document is malformed, contains a duplicate world `source`, or is empty.
pub fn parse_selections(text: &str) -> Result<ParsedSelections, String> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Err("selections input is empty".to_owned());
    }
    let items: Vec<Selection> = if trimmed.starts_with('[') {
        let array: Vec<Value> =
            serde_json::from_str(trimmed).map_err(|e| format!("selections JSON: {e}"))?;
        array
            .iter()
            .enumerate()
            .map(|(idx, value)| parse_selection_object(value, idx + 1))
            .collect::<Result<Vec<_>, _>>()?
    } else {
        let mut parsed = Vec::new();
        for (line_no, line) in trimmed.lines().enumerate() {
            let line = line.trim();
            if line.is_empty() {
                continue;
            }
            let value: Value = serde_json::from_str(line)
                .map_err(|e| format!("selections line {}: {e}", line_no + 1))?;
            parsed.push(parse_selection_object(&value, line_no + 1)?);
        }
        parsed
    };
    let mut result = ParsedSelections::default();
    for selection in items {
        result.counts.total += 1;
        match classify_selection(&selection.source) {
            SelectionClass::World => {
                result.counts.world += 1;
                let normalized = selection.source.replace('\\', "/");
                let rel = normalized
                    .strip_prefix("game/base/")
                    .or_else(|| normalized.strip_prefix("GAME/BASE/"))
                    .ok_or_else(|| {
                        format!("world selection outside game/base/: {}", selection.source)
                    })?
                    .to_ascii_lowercase();
                if result.world.insert(rel.clone(), selection).is_some() {
                    return Err(format!("duplicate world selection: {rel}"));
                }
            }
            SelectionClass::InteriorLightmap => result.counts.interior_lightmaps += 1,
            SelectionClass::MissionBanner => result.counts.mission_banners += 1,
            SelectionClass::Ui => result.counts.ui += 1,
        }
    }
    Ok(result)
}

/// Whether a relative path under `work/converted/` is already a baked tier artifact
/// (`*.<tier>.ktx2`, `*.<tier>.ktx2.glb`, or spilled `*.<tier>.img<idx>.ktx2`).
#[must_use]
pub fn is_tier_artifact(rel_path: &str) -> bool {
    let lower = rel_path.to_ascii_lowercase();
    Tier::ALL.iter().any(|tier| {
        let tag = tier.as_str();
        if lower.ends_with(&format!(".{tag}.ktx2")) || lower.ends_with(&format!(".{tag}.ktx2.glb"))
        {
            return true;
        }
        let marker = format!(".{tag}.img");
        if let Some((_, tail)) = lower.rsplit_once(&marker)
            && let Some(digits) = tail.strip_suffix(".ktx2")
        {
            return !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit());
        }
        false
    })
}

/// Whether a `data/...` texture path is a loose weapon-fx / particle texture folder served via `/weapon-fx/`.
#[must_use]
pub fn is_weapon_fx_folder(rel_data_path: &str) -> bool {
    let lower = rel_data_path.to_ascii_lowercase();
    lower.starts_with("data/fx/exp_particles/") || lower.starts_with("data/shapes/particles/")
}

/// Resolves a loose converted texture stem (`data/skies/sky_01`) to its reviewed selection using Torque's
/// extension precedence (`.jpg` before `.png`, matching `paths::TEXTURE_EXTENSIONS` and ADR 0016).
#[must_use]
pub fn resolve_loose_selection<'a>(
    world: &'a BTreeMap<String, Selection>,
    stem: &str,
) -> Option<&'a Selection> {
    let lower = stem.to_ascii_lowercase();
    LOOSE_EXTENSIONS
        .iter()
        .find_map(|ext| world.get(&format!("{lower}{ext}")))
}

/// Resolves an embedded glTF image name inside `glb_dir` (`data/shapes/...` or `data/interiors/...`) to its
/// reviewed selection. Interior GLBs walk parent folders up to `data/interiors`.
#[must_use]
pub fn resolve_glb_image_selection<'a>(
    world: &'a BTreeMap<String, Selection>,
    glb_dir: &str,
    image_name: &str,
) -> Option<&'a Selection> {
    let stem = image_name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(image_name)
        .to_ascii_lowercase();
    if stem.is_empty() {
        return None;
    }
    let dir_lower = glb_dir.replace('\\', "/").to_ascii_lowercase();
    let mut dirs = vec![dir_lower.clone()];
    if dir_lower.starts_with("data/interiors/") {
        let mut current = dir_lower;
        while let Some((parent, _)) = current.rsplit_once('/') {
            if !parent.starts_with("data/interiors") {
                break;
            }
            dirs.push(parent.to_owned());
            current = parent.to_owned();
        }
    }
    for dir in dirs {
        for ext in MODEL_EXTENSIONS {
            let candidate = format!("{dir}/{stem}{ext}");
            if let Some(hit) = world.get(&candidate) {
                return Some(hit);
            }
        }
    }
    None
}

/// Output relative path for a loose texture tier (`<stem>.<tier>.ktx2`).
#[must_use]
pub fn tier_loose_output(stem: &str, tier: Tier) -> String {
    format!("{stem}.{}.ktx2", tier.as_str())
}

/// Output relative path for a GLB tier (`<stem>.<tier>.ktx2.glb`).
#[must_use]
pub fn tier_glb_output(glb_rel: &str, tier: Tier) -> String {
    let stem = glb_rel
        .strip_suffix(".ktx2.glb")
        .or_else(|| glb_rel.strip_suffix(".glb"))
        .unwrap_or(glb_rel);
    format!("{stem}.{}.ktx2.glb", tier.as_str())
}

/// Reads a little-endian `u32` from `bytes` at `offset` as `usize`.
fn glb_word(bytes: &[u8], offset: usize) -> Result<usize, String> {
    let end = offset.checked_add(4).ok_or("GLB offset overflow")?;
    let raw: [u8; 4] = bytes
        .get(offset..end)
        .ok_or("truncated GLB")?
        .try_into()
        .map_err(|_| "truncated GLB")?;
    usize::try_from(u32::from_le_bytes(raw)).map_err(|e| e.to_string())
}

/// Splits a binary glTF into its parsed JSON document and BIN chunk slice.
fn split_glb(bytes: &[u8]) -> Result<(Value, &[u8]), String> {
    if glb_word(bytes, 0)? != 0x4654_6c67
        || glb_word(bytes, 4)? != 2
        || glb_word(bytes, 8)? != bytes.len()
        || glb_word(bytes, 16)? != 0x4e4f_534a
    {
        return Err("invalid GLB header".into());
    }
    let json_end = 20_usize
        .checked_add(glb_word(bytes, 12)?)
        .ok_or("JSON overflow")?;
    let json = serde_json::from_slice(bytes.get(20..json_end).ok_or("truncated JSON")?)
        .map_err(|e| format!("GLB JSON: {e}"))?;
    if glb_word(bytes, json_end + 4)? != 0x004e_4942 {
        return Err("missing GLB BIN chunk".into());
    }
    let bin_start = json_end.checked_add(8).ok_or("BIN offset overflow")?;
    let bin_end = bin_start
        .checked_add(glb_word(bytes, json_end)?)
        .ok_or("BIN length overflow")?;
    if bin_end != bytes.len() {
        return Err("invalid BIN length".into());
    }
    Ok((json, bytes.get(bin_start..bin_end).ok_or("truncated BIN")?))
}

/// Extracts a checked buffer view from a GLB binary chunk.
fn glb_view<'a>(json: &Value, binary: &'a [u8], index: usize) -> Result<&'a [u8], String> {
    let item = json
        .get("bufferViews")
        .and_then(Value::as_array)
        .and_then(|v| v.get(index))
        .ok_or("missing bufferView")?;
    if item.get("buffer").and_then(Value::as_u64).unwrap_or(0) != 0 {
        return Err("external GLB buffer".into());
    }
    let offset = usize::try_from(item.get("byteOffset").and_then(Value::as_u64).unwrap_or(0))
        .map_err(|e| e.to_string())?;
    let length = usize::try_from(
        item.get("byteLength")
            .and_then(Value::as_u64)
            .ok_or("missing view length")?,
    )
    .map_err(|e| e.to_string())?;
    binary
        .get(offset..offset.checked_add(length).ok_or("view overflow")?)
        .ok_or_else(|| "view outside GLB".to_owned())
}

/// Reassembles a 4-byte-aligned GLB from JSON and BIN bytes.
fn assemble_glb(json: &Value, binary: &[u8]) -> Result<Vec<u8>, String> {
    let mut document = serde_json::to_vec(json).map_err(|e| e.to_string())?;
    while !document.len().is_multiple_of(4) {
        document.push(b' ');
    }
    let mut bin = binary.to_vec();
    while !bin.len().is_multiple_of(4) {
        bin.push(0);
    }
    let length = 28_usize
        .checked_add(document.len())
        .and_then(|n| n.checked_add(bin.len()))
        .ok_or("GLB too large")?;
    let mut output = Vec::with_capacity(length);
    for word in [
        0x4654_6c67_u32,
        2,
        u32::try_from(length).map_err(|e| e.to_string())?,
        u32::try_from(document.len()).map_err(|e| e.to_string())?,
        0x4e4f_534a,
    ] {
        output.extend_from_slice(&word.to_le_bytes());
    }
    output.extend_from_slice(&document);
    output.extend_from_slice(
        &u32::try_from(bin.len())
            .map_err(|e| e.to_string())?
            .to_le_bytes(),
    );
    output.extend_from_slice(&0x004e_4942_u32.to_le_bytes());
    output.extend_from_slice(&bin);
    Ok(output)
}

/// Returns the image index referenced by a glTF texture object (plain `source`, `EXT_texture_webp`, or `KHR_texture_basisu`).
fn texture_image_index(texture: &Value) -> Option<usize> {
    texture
        .pointer("/extensions/EXT_texture_webp/source")
        .or_else(|| texture.pointer("/extensions/KHR_texture_basisu/source"))
        .or_else(|| texture.get("source"))
        .and_then(Value::as_u64)
        .and_then(|n| usize::try_from(n).ok())
}

/// Whether any sampler referencing `image_index` repeats on either axis (glTF defaults to repeat = `10497`).
fn glb_image_repeats(document: &Value, image_index: usize) -> bool {
    document
        .get("textures")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|texture| texture_image_index(texture) == Some(image_index))
        .any(|texture| {
            let sampler = texture
                .get("sampler")
                .and_then(Value::as_u64)
                .and_then(|n| usize::try_from(n).ok())
                .and_then(|n| document.get("samplers")?.as_array()?.get(n));
            ["wrapS", "wrapT"].into_iter().any(|axis| {
                sampler
                    .and_then(|s| s.get(axis))
                    .and_then(Value::as_u64)
                    .unwrap_or(10497)
                    != 33071
            })
        })
}

/// Inspects a GLB's `images` array, returning `(name, repeats)` for every embedded image.
///
/// # Errors
///
/// If the bytes are not a valid binary glTF.
pub fn glb_images(glb: &[u8]) -> Result<Vec<(String, bool)>, String> {
    let (document, _) = split_glb(glb)?;
    let images = document
        .get("images")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    Ok(images
        .iter()
        .enumerate()
        .map(|(idx, image)| {
            let name = image
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned();
            (name, glb_image_repeats(&document, idx))
        })
        .collect())
}

/// Adds `name` once to `extensionsUsed` or `extensionsRequired`.
fn add_extension(document: &mut Value, field: &str, name: &str) -> Result<(), String> {
    let object = document
        .as_object_mut()
        .ok_or("GLB JSON is not an object")?;
    let values = object
        .entry(field)
        .or_insert_with(|| json!([]))
        .as_array_mut()
        .ok_or("bad extension list")?;
    if !values.iter().any(|v| v.as_str() == Some(name)) {
        values.push(json!(name));
    }
    Ok(())
}

/// Collects every `bufferView` index referenced anywhere in a glTF JSON document.
fn collect_referenced_views(value: &Value, used: &mut BTreeSet<usize>) {
    match value {
        Value::Object(object) => {
            if let Some(index) = object
                .get("bufferView")
                .and_then(Value::as_u64)
                .and_then(|n| usize::try_from(n).ok())
            {
                let _ = used.insert(index);
            }
            for child in object.values() {
                collect_referenced_views(child, used);
            }
        }
        Value::Array(items) => {
            for child in items {
                collect_referenced_views(child, used);
            }
        }
        _ => {}
    }
}

/// Compacts buffer views after image replacement, keeping view indices stable with 1-byte placeholders.
fn compact_glb_views(document: &mut Value, binary: &[u8]) -> Result<Vec<u8>, String> {
    let mut used = BTreeSet::new();
    collect_referenced_views(document, &mut used);
    let views = document
        .get("bufferViews")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut packed = Vec::new();
    for (index, original) in views.iter().enumerate() {
        if original.get("extensions").is_some() {
            return Err("bufferView extensions need a dedicated compactor".into());
        }
        while !packed.len().is_multiple_of(4) {
            packed.push(0);
        }
        let offset = packed.len();
        if used.contains(&index) {
            packed.extend_from_slice(glb_view(document, binary, index)?);
        } else {
            packed.push(0);
        }
        let target = document
            .get_mut("bufferViews")
            .and_then(Value::as_array_mut)
            .and_then(|a| a.get_mut(index))
            .and_then(Value::as_object_mut)
            .ok_or("missing bufferView")?;
        let _ = target.insert("byteOffset".into(), json!(offset));
        let _ = target.insert("byteLength".into(), json!(packed.len() - offset));
    }
    Ok(packed)
}

/// Rewrites a shape or interior GLB so every image in `replacements` uses embedded KTX2 via `KHR_texture_basisu`
/// (required, with no WebP/PNG/JPEG fallback `source`), preserving every node, mesh, material, animation, image
/// name and `extras` entry.
///
/// # Errors
///
/// If the GLB is invalid, an image index is out of range, or the rewritten GLB fails [`check_glb`].
pub fn rewrite_glb_ktx2(
    glb: &[u8],
    replacements: &BTreeMap<usize, Vec<u8>>,
) -> Result<Vec<u8>, String> {
    let (mut document, binary) = split_glb(glb)?;
    let image_count = document
        .get("images")
        .and_then(Value::as_array)
        .map_or(0, Vec::len);
    let mut bin = binary.to_vec();
    let mut converted = BTreeSet::new();
    for (&index, ktx_bytes) in replacements {
        if index >= image_count {
            return Err(format!("image index {index} out of range ({image_count})"));
        }
        while !bin.len().is_multiple_of(4) {
            bin.push(0);
        }
        let offset = bin.len();
        bin.extend_from_slice(ktx_bytes);
        let views = document
            .get_mut("bufferViews")
            .and_then(Value::as_array_mut)
            .ok_or("missing bufferViews")?;
        let new_view = views.len();
        views.push(json!({
            "buffer": 0,
            "byteOffset": offset,
            "byteLength": ktx_bytes.len(),
        }));
        let target = document
            .get_mut("images")
            .and_then(Value::as_array_mut)
            .and_then(|a| a.get_mut(index))
            .and_then(Value::as_object_mut)
            .ok_or("missing image")?;
        let _ = target.insert("bufferView".into(), json!(new_view));
        let _ = target.insert("mimeType".into(), json!("image/ktx2"));
        let _ = converted.insert(index);
    }
    let mut remaining_webp = false;
    if let Some(textures) = document.get_mut("textures").and_then(Value::as_array_mut) {
        for texture in textures {
            let Some(index) = texture_image_index(texture) else {
                continue;
            };
            if converted.contains(&index) {
                let object = texture
                    .as_object_mut()
                    .ok_or("texture entry is not an object")?;
                let _ = object.remove("source");
                let extensions = object
                    .entry("extensions")
                    .or_insert_with(|| json!({}))
                    .as_object_mut()
                    .ok_or("bad texture extensions")?;
                let _ = extensions.remove("EXT_texture_webp");
                let _ = extensions.insert("KHR_texture_basisu".into(), json!({ "source": index }));
            } else if texture.pointer("/extensions/EXT_texture_webp").is_some() {
                remaining_webp = true;
            }
        }
    }
    if !converted.is_empty() {
        add_extension(&mut document, "extensionsUsed", "KHR_texture_basisu")?;
        add_extension(&mut document, "extensionsRequired", "KHR_texture_basisu")?;
    }
    if !remaining_webp {
        for field in ["extensionsUsed", "extensionsRequired"] {
            if let Some(values) = document.get_mut(field).and_then(Value::as_array_mut) {
                values.retain(|v| v.as_str() != Some("EXT_texture_webp"));
            }
        }
    }
    let bin = compact_glb_views(&mut document, &bin)?;
    let buffer = document
        .get_mut("buffers")
        .and_then(Value::as_array_mut)
        .and_then(|a| a.first_mut())
        .and_then(Value::as_object_mut)
        .ok_or("missing GLB buffer")?;
    let _ = buffer.insert("byteLength".into(), json!(bin.len()));
    let output = assemble_glb(&document, &bin)?;
    let _ = check_glb(&output)?;
    Ok(output)
}

/// Relative lowercase filename for one externalized KTX2 image belonging to a tier GLB
/// (`<stem>.<tier>.img<idx>.ktx2`, e.g. `bda.ultra.img0.ktx2` for `bda.ultra.ktx2.glb`).
#[must_use]
pub fn external_image_uri(glb_output_rel: &str, image_index: usize) -> String {
    let file_name = glb_output_rel.rsplit('/').next().unwrap_or(glb_output_rel);
    let prefix = file_name
        .strip_suffix(".ktx2.glb")
        .or_else(|| file_name.strip_suffix(".glb"))
        .unwrap_or(file_name)
        .to_ascii_lowercase();
    format!("{prefix}.img{image_index}.ktx2")
}

/// Output relative path for one externalized KTX2 image beside `glb_output_rel`.
#[must_use]
pub fn external_image_rel(glb_output_rel: &str, image_index: usize) -> String {
    let uri = external_image_uri(glb_output_rel, image_index);
    match glb_output_rel.rsplit_once('/') {
        Some((dir, _)) if !dir.is_empty() => format!("{dir}/{uri}"),
        _ => uri,
    }
}

/// One externalized sibling KTX2 file written beside an oversize tier GLB (`(relative_path, ktx2_bytes)`).
pub type ExternalKtx2File = (String, Vec<u8>);

/// Rewrites a shape or interior GLB with KTX2 `KHR_texture_basisu` images; when the embedded GLB would
/// exceed `max_bytes` (e.g. the 25 MiB CDN single-file limit), externalizes its KTX2 images as relative
/// sibling files `<stem>.<tier>.img<idx>.ktx2` (`image.uri`, no `bufferView`).
///
/// Returns `(glb_bytes, external_files)`.
///
/// # Errors
///
/// If the GLB is invalid, an image index is out of range, any external image fails the KTX2 header check,
/// or the rewritten GLB fails [`check_glb`].
pub fn rewrite_glb_ktx2_bounded(
    glb: &[u8],
    glb_output_rel: &str,
    replacements: &BTreeMap<usize, Vec<u8>>,
    max_bytes: usize,
) -> Result<(Vec<u8>, Vec<ExternalKtx2File>), String> {
    let embedded = rewrite_glb_ktx2(glb, replacements)?;
    if embedded.len() <= max_bytes {
        return Ok((embedded, Vec::new()));
    }
    let (mut document, binary) = split_glb(glb)?;
    let image_count = document
        .get("images")
        .and_then(Value::as_array)
        .map_or(0, Vec::len);
    let mut converted = BTreeSet::new();
    let mut external_files = Vec::with_capacity(replacements.len());
    for (&index, ktx_bytes) in replacements {
        if index >= image_count {
            return Err(format!("image index {index} out of range ({image_count})"));
        }
        if !ktx_bytes.starts_with(b"\xABKTX 20\xBB\r\n\x1A\n") {
            return Err(format!("image {index}: invalid KTX2 identifier"));
        }
        let uri = external_image_uri(glb_output_rel, index);
        let rel = external_image_rel(glb_output_rel, index);
        let target = document
            .get_mut("images")
            .and_then(Value::as_array_mut)
            .and_then(|a| a.get_mut(index))
            .and_then(Value::as_object_mut)
            .ok_or("missing image")?;
        let _ = target.remove("bufferView");
        let _ = target.insert("uri".into(), json!(uri));
        let _ = target.insert("mimeType".into(), json!("image/ktx2"));
        let _ = converted.insert(index);
        external_files.push((rel, ktx_bytes.clone()));
    }
    let mut remaining_webp = false;
    if let Some(textures) = document.get_mut("textures").and_then(Value::as_array_mut) {
        for texture in textures {
            let Some(index) = texture_image_index(texture) else {
                continue;
            };
            if converted.contains(&index) {
                let object = texture
                    .as_object_mut()
                    .ok_or("texture entry is not an object")?;
                let _ = object.remove("source");
                let extensions = object
                    .entry("extensions")
                    .or_insert_with(|| json!({}))
                    .as_object_mut()
                    .ok_or("bad texture extensions")?;
                let _ = extensions.remove("EXT_texture_webp");
                let _ = extensions.insert("KHR_texture_basisu".into(), json!({ "source": index }));
            } else if texture.pointer("/extensions/EXT_texture_webp").is_some() {
                remaining_webp = true;
            }
        }
    }
    if !converted.is_empty() {
        add_extension(&mut document, "extensionsUsed", "KHR_texture_basisu")?;
        add_extension(&mut document, "extensionsRequired", "KHR_texture_basisu")?;
    }
    if !remaining_webp {
        for field in ["extensionsUsed", "extensionsRequired"] {
            if let Some(values) = document.get_mut(field).and_then(Value::as_array_mut) {
                values.retain(|v| v.as_str() != Some("EXT_texture_webp"));
            }
        }
    }
    let bin = compact_glb_views(&mut document, binary)?;
    let buffer = document
        .get_mut("buffers")
        .and_then(Value::as_array_mut)
        .and_then(|a| a.first_mut())
        .and_then(Value::as_object_mut)
        .ok_or("missing GLB buffer")?;
    let _ = buffer.insert("byteLength".into(), json!(bin.len()));
    let output = assemble_glb(&document, &bin)?;
    let _ = check_glb(&output)?;
    Ok((output, external_files))
}

/// Options for one offline reviewed-texture KTX2 bake run.
#[cfg(not(target_arch = "wasm32"))]
#[derive(Clone, Debug)]
pub struct BakeOptions {
    /// Path to the JSONL/JSON selections exported from the reviewed SQLite database.
    pub selections: PathBuf,
    /// Output staging root (`work/converted`, refused outside `work/`).
    pub out: PathBuf,
    /// KTX-Software 4.4.2 executable path.
    pub ktx: PathBuf,
    /// Reviewed tiers to emit (subset of [`Tier::ALL`]).
    pub tiers: Vec<Tier>,
    /// Parallel worker threads (defaults to host CPU count).
    pub jobs: usize,
    /// Rebuild every tier output even when its fingerprint matches.
    pub force: bool,
    /// Plan and report exact coverage/gaps without encoding or writing files.
    pub dry_run: bool,
}

/// Summary and coverage figures produced by [`bake`].
#[cfg(not(target_arch = "wasm32"))]
#[derive(Clone, Debug, Default)]
pub struct BakeReport {
    /// Counts across all reviewed selections parsed from the DB export.
    pub selection_counts: SelectionCounts,
    /// Classic loose `work/converted/data/*` texture stems matched to reviewed textures.
    pub loose_classic_matched: usize,
    /// Additional `/weapon-fx/` loose particle textures matched from `data/fx/exp_particles` & `data/shapes/particles`.
    pub loose_weapon_fx_matched: usize,
    /// Formerly unreferenced world selections baked as standalone lazy `<stem>.<tier>.ktx2` files.
    pub loose_standalone_baked: usize,
    /// Classic loose `work/converted/data/*` stems skipped because they are lightmaps (`*_light`, `*_interior*_lm`).
    pub loose_skipped_lightmaps: usize,
    /// Non-lightmap loose converted stems with no reviewed selection (gaps).
    pub loose_unmatched: Vec<String>,
    /// Total base `.glb` files inspected under `work/converted/data/`.
    pub glbs_total: usize,
    /// Base `.glb` files with zero embedded images (no texture tiers needed).
    pub glbs_zero_image: usize,
    /// Textured base `.glb` files matched to reviewed textures.
    pub glbs_matched: usize,
    /// Total embedded image slots across all inspected `data/**` GLBs.
    pub glb_image_slots: usize,
    /// Embedded image slots matched to reviewed textures.
    pub glb_image_slots_matched: usize,
    /// Embedded image slots that failed to match any reviewed texture (gaps).
    pub glb_image_slots_unmatched: Vec<String>,
    /// Reviewed world selections still skipped (e.g. duplicate stem like `detail1.png` shadowed by `detail1.jpg`).
    pub unused_world_selections: Vec<String>,
    /// Output files exceeding the 25 MiB CDN single-file limit (`(output_rel, bytes)`).
    pub oversize_files: Vec<(String, u64)>,
    /// Largest single output file (`(output_rel, bytes)`).
    pub largest_file: Option<(String, u64)>,
    /// Total unique `(source, target_w, target_h, codec, raw, repeat)` encode jobs needed.
    pub encode_jobs_total: usize,
    /// Encode jobs executed via `ktx create` in this run.
    pub encode_jobs_executed: usize,
    /// Outputs skipped via matching fingerprint cache.
    pub outputs_cached: usize,
    /// Loose tier `.ktx2` files written or up-to-date, per tier.
    pub loose_files_by_tier: BTreeMap<Tier, usize>,
    /// Total bytes of loose tier `.ktx2` files, per tier.
    pub loose_bytes_by_tier: BTreeMap<Tier, u64>,
    /// Tier `.ktx2.glb` files written or up-to-date, per tier.
    pub glb_files_by_tier: BTreeMap<Tier, usize>,
    /// Total bytes of tier `.ktx2.glb` files, per tier.
    pub glb_bytes_by_tier: BTreeMap<Tier, u64>,
    /// External spilled `<stem>.<tier>.img<idx>.ktx2` files written or up-to-date, per tier.
    pub external_files_by_tier: BTreeMap<Tier, usize>,
    /// Total bytes of external spilled `.ktx2` files, per tier.
    pub external_bytes_by_tier: BTreeMap<Tier, u64>,
    /// Stale tier files pruned because they were deduplicated away.
    pub pruned_files: usize,
    /// Whether this was a `--dry-run`.
    pub dry_run: bool,
}

/// Appends a bulleted markdown section when `items` is non-empty.
#[cfg(not(target_arch = "wasm32"))]
fn write_list_section(out: &mut String, heading: &str, items: &[String]) {
    use std::fmt::Write as _;
    if items.is_empty() {
        return;
    }
    let _ = writeln!(out, "\n## {heading} ({})", items.len());
    for item in items {
        let _ = writeln!(out, "- {item}");
    }
}

#[cfg(not(target_arch = "wasm32"))]
impl BakeReport {
    /// Renders a structured markdown-like coverage and output report for agents and operators.
    #[must_use]
    pub fn render(&self) -> String {
        use std::fmt::Write as _;

        let mut out = String::new();
        let _ = writeln!(out, "## Selections");
        let _ = writeln!(
            out,
            "- total: {} (world: {}, excluded UI chrome/menus: {}, excluded DIF lightmaps: {}, excluded mission banners: {})",
            self.selection_counts.total,
            self.selection_counts.world,
            self.selection_counts.ui,
            self.selection_counts.interior_lightmaps,
            self.selection_counts.mission_banners,
        );
        let _ = writeln!(out, "\n## World coverage");
        let _ = writeln!(
            out,
            "- loose textures: {} classic converted + {} weapon-fx particles + {} lazy standalone ({} lightmaps skipped, {} unmatched gaps)",
            self.loose_classic_matched,
            self.loose_weapon_fx_matched,
            self.loose_standalone_baked,
            self.loose_skipped_lightmaps,
            self.loose_unmatched.len(),
        );
        let _ = writeln!(
            out,
            "- GLB models: {}/{} textured GLBs matched ({} zero-image GLBs skipped); {}/{} embedded image slots matched ({} gaps)",
            self.glbs_matched,
            self.glbs_total.saturating_sub(self.glbs_zero_image),
            self.glbs_zero_image,
            self.glb_image_slots_matched,
            self.glb_image_slots,
            self.glb_image_slots_unmatched.len(),
        );
        let _ = writeln!(
            out,
            "- unique KTX2 encode jobs: {} planned, {} executed, {} outputs cached, {} stale pruned",
            self.encode_jobs_total,
            self.encode_jobs_executed,
            self.outputs_cached,
            self.pruned_files,
        );
        let _ = writeln!(out, "\n## Tiers");
        for tier in Tier::ALL {
            let loose_n = self.loose_files_by_tier.get(&tier).copied().unwrap_or(0);
            let loose_b = self.loose_bytes_by_tier.get(&tier).copied().unwrap_or(0);
            let glb_n = self.glb_files_by_tier.get(&tier).copied().unwrap_or(0);
            let glb_b = self.glb_bytes_by_tier.get(&tier).copied().unwrap_or(0);
            let ext_n = self.external_files_by_tier.get(&tier).copied().unwrap_or(0);
            let ext_b = self.external_bytes_by_tier.get(&tier).copied().unwrap_or(0);
            let _ = writeln!(
                out,
                "- {:6}: {:3} loose .ktx2 ({:>8} B) + {:3} .ktx2.glb ({:>10} B) + {:3} external .img.ktx2 ({:>9} B)",
                tier.as_str(),
                loose_n,
                loose_b,
                glb_n,
                glb_b,
                ext_n,
                ext_b,
            );
        }
        if let Some((path, bytes)) = &self.largest_file {
            let _ = writeln!(
                out,
                "\n## CDN size check (limit {CDN_MAX_FILE_BYTES} B / 25 MiB)\n- largest file: {path} ({bytes} B)\n- oversize (>25 MiB): {}",
                self.oversize_files.len(),
            );
            for (over_path, over_bytes) in &self.oversize_files {
                let _ = writeln!(out, "- OVERSIZE {over_path}: {over_bytes} B");
            }
        }
        write_list_section(&mut out, "Unmatched loose gaps", &self.loose_unmatched);
        write_list_section(
            &mut out,
            "Unmatched GLB image gaps",
            &self.glb_image_slots_unmatched,
        );
        write_list_section(
            &mut out,
            "Unreferenced world selections",
            &self.unused_world_selections,
        );
        let total_loose: usize = self.loose_files_by_tier.values().sum();
        let total_glbs: usize = self.glb_files_by_tier.values().sum();
        let total_ext: usize = self.external_files_by_tier.values().sum();
        let total_bytes: u64 = self.loose_bytes_by_tier.values().sum::<u64>()
            + self.glb_bytes_by_tier.values().sum::<u64>()
            + self.external_bytes_by_tier.values().sum::<u64>();
        let mode = if self.dry_run { " (dry-run)" } else { "" };
        let _ = write!(
            out,
            "\nPASS asset-pack reviewed-ktx{mode}: {total_loose} loose .ktx2 + {total_glbs} .ktx2.glb + {total_ext} external .img.ktx2 ({total_bytes} bytes total)"
        );
        out
    }
}

/// Unique KTX2 encode job key so identical reviewed textures shared across GLBs or loose routes encode once.
#[cfg(not(target_arch = "wasm32"))]
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
struct EncodeKey {
    /// Reviewed source PNG path.
    file: PathBuf,
    /// Target width after downsampling.
    width: u32,
    /// Target height after downsampling.
    height: u32,
    /// Basis Universal codec and parameters.
    codec: Codec,
    /// Whether this image is raw UNORM (`water2`, etc.).
    raw: bool,
    /// Whether mipmaps wrap (`true`) or clamp (`false`).
    repeat: bool,
}

/// Planned loose texture tier output.
#[cfg(not(target_arch = "wasm32"))]
struct LoosePlan {
    /// Output relative path (`data/skies/sky_01.high.ktx2`).
    output_rel: String,
    /// Quality tier.
    tier: Tier,
    /// Encode job needed to produce this file.
    key: EncodeKey,
    /// Content fingerprint for incremental caching.
    fingerprint: String,
}

/// Planned GLB tier output.
#[cfg(not(target_arch = "wasm32"))]
struct GlbPlan {
    /// Base `.glb` relative path under `out`.
    base_glb_rel: String,
    /// Output relative path (`data/shapes/player/bot01/player.high.ktx2.glb`).
    output_rel: String,
    /// Quality tier.
    tier: Tier,
    /// Embedded image index -> `(encode key, selection source)`.
    images: BTreeMap<usize, (EncodeKey, String)>,
    /// Content fingerprint for incremental caching.
    fingerprint: String,
}

/// Recursively lists all files below `dir` as `/`-separated relative paths, sorted deterministically.
#[cfg(not(target_arch = "wasm32"))]
fn walk_relative(dir: &Path) -> Result<Vec<String>, String> {
    if !dir.exists() {
        return Ok(Vec::new());
    }
    let mut stack = vec![(dir.to_path_buf(), String::new())];
    let mut out = Vec::new();
    while let Some((current, prefix)) = stack.pop() {
        for entry in fs::read_dir(&current).map_err(|e| format!("{}: {e}", current.display()))? {
            let entry = entry.map_err(|e| e.to_string())?;
            let name = entry.file_name().to_string_lossy().into_owned();
            let rel = if prefix.is_empty() {
                name
            } else {
                format!("{prefix}/{name}")
            };
            let ft = entry.file_type().map_err(|e| e.to_string())?;
            if ft.is_dir() {
                stack.push((entry.path(), rel));
            } else if ft.is_file() {
                out.push(rel);
            }
        }
    }
    out.sort();
    Ok(out)
}

/// SHA-256 hex digest of a byte slice.
#[cfg(not(target_arch = "wasm32"))]
fn sha256_hex(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

/// Cached source PNG metadata (dimensions and SHA-256) read once per reviewed PNG.
#[cfg(not(target_arch = "wasm32"))]
#[derive(Clone, Debug)]
struct SourceMeta {
    /// Pixel width.
    width: u32,
    /// Pixel height.
    height: u32,
    /// SHA-256 hex of the reviewed PNG bytes.
    sha256: String,
}

/// Loads or initializes the reviewed-KTX2 fingerprint map (`output_rel -> hash`).
#[cfg(not(target_arch = "wasm32"))]
fn load_fingerprints(out: &Path) -> BTreeMap<String, String> {
    let path = out.join(FINGERPRINT_FILE);
    let Ok(bytes) = fs::read(path) else {
        return BTreeMap::new();
    };
    let Ok(Value::Object(root)) = serde_json::from_slice::<Value>(&bytes) else {
        return BTreeMap::new();
    };
    let Some(Value::Object(entries)) = root.get("outputs") else {
        return BTreeMap::new();
    };
    entries
        .iter()
        .filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_owned())))
        .collect()
}

/// Saves the reviewed-KTX2 fingerprint map atomically.
#[cfg(not(target_arch = "wasm32"))]
fn save_fingerprints(out: &Path, entries: &BTreeMap<String, String>) -> Result<(), String> {
    let path = out.join(FINGERPRINT_FILE);
    let mut bytes = serde_json::to_vec_pretty(&json!({
        "version": PIPELINE_VERSION,
        "outputs": entries,
    }))
    .map_err(|e| e.to_string())?;
    bytes.push(b'\n');
    write_atomic(&path, &bytes)
}

/// Writes bytes via a sibling temporary file and atomic rename.
#[cfg(not(target_arch = "wasm32"))]
fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path.parent().ok_or("output path has no parent")?;
    fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
    let name = path
        .file_name()
        .ok_or("output path has no filename")?
        .to_string_lossy()
        .into_owned();
    let temp = parent.join(format!(".{name}.tmp-{}", std::process::id()));
    fs::write(&temp, bytes).map_err(|e| format!("{}: {e}", temp.display()))?;
    fs::rename(&temp, path).map_err(|e| format!("{}: {e}", path.display()))
}

/// Deterministic fingerprint for one encode key given its source PNG SHA-256.
#[cfg(not(target_arch = "wasm32"))]
fn encode_key_fingerprint(key: &EncodeKey, source_sha256: &str) -> String {
    let codec_tag = match key.codec {
        Codec::Uastc {
            quality,
            rdo_tenths,
            zstd,
        } => format!("uastc:{quality}:{rdo_tenths:?}:{zstd}"),
        Codec::BasisLz { clevel, qlevel } => format!("basislz:{clevel}:{qlevel}"),
    };
    let text = format!(
        "{PIPELINE_VERSION}|{source_sha256}|{}x{}|{codec_tag}|raw={}|repeat={}",
        key.width, key.height, key.raw, key.repeat
    );
    sha256_hex(text.as_bytes())
}

/// Whether a converted `data/terrains/*` stem is a generated terrain or interior lightmap.
#[cfg(not(target_arch = "wasm32"))]
fn is_lightmap_stem(stem: &str) -> bool {
    let lower = stem.to_ascii_lowercase();
    lower.ends_with("_light") || lower.ends_with("_lm")
}

/// Supplies a Classic KTX2 for an original-only loose texture that had no prior converted route.
#[cfg(not(target_arch = "wasm32"))]
fn ensure_original_texture(
    options: &BakeOptions,
    selection: &Selection,
    rel: &str,
) -> Result<(), String> {
    let path = os_path(&options.out, rel);
    if path.is_file() || options.dry_run {
        return Ok(());
    }
    let source = Path::new("originals").join(&selection.source);
    let image = image::open(&source)
        .map_err(|e| format!("{}: {e}", source.display()))?
        .to_rgba8();
    fs::create_dir_all(path.parent().ok_or("missing parent")?).map_err(|e| e.to_string())?;
    let temporary = path.with_extension(format!("{}.png", std::process::id()));
    image.save(&temporary).map_err(|e| e.to_string())?;
    let raw = encode_ktx2::is_raw_texture(&selection.source);
    let transfer = if raw { "linear" } else { "srgb" };
    let format = if raw {
        "R8G8B8A8_UNORM"
    } else {
        "R8G8B8A8_SRGB"
    };
    let built = path.with_extension(format!("{}.ktx2", std::process::id()));
    let result = std::process::Command::new(&options.ktx)
        .args([
            "create",
            "--format",
            format,
            "--assign-tf",
            transfer,
            "--assign-primaries",
            if raw { "none" } else { "bt709" },
            "--zstd",
            "18",
            "--generate-mipmap",
            "--mipmap-filter",
            "box",
            "--mipmap-wrap",
            if rel.contains("/skies/") {
                "clamp"
            } else {
                "wrap"
            },
        ])
        .arg(&temporary)
        .arg(&built)
        .output();
    let _ = fs::remove_file(temporary);
    let output = result.map_err(|e| e.to_string())?;
    if !output.status.success() {
        let _ = fs::remove_file(built);
        return Err(String::from_utf8_lossy(&output.stderr).into_owned());
    }
    fs::rename(built, path).map_err(|e| e.to_string())
}

/// Reads and hashes a reviewed PNG file once, caching it in `metas`.
#[cfg(not(target_arch = "wasm32"))]
fn load_source_meta<'a>(
    metas: &'a mut BTreeMap<PathBuf, SourceMeta>,
    file: &Path,
) -> Result<&'a SourceMeta, String> {
    if !metas.contains_key(file) {
        let bytes = fs::read(file).map_err(|e| format!("{}: {e}", file.display()))?;
        let (width, height) =
            image::image_dimensions(file).map_err(|e| format!("{}: {e}", file.display()))?;
        let sha256 = sha256_hex(&bytes);
        let _ = metas.insert(
            file.to_path_buf(),
            SourceMeta {
                width,
                height,
                sha256,
            },
        );
    }
    metas
        .get(file)
        .ok_or_else(|| format!("missing cached metadata for {}", file.display()))
}

/// Per-job output slot filled by one worker thread without cross-job locking.
#[cfg(not(target_arch = "wasm32"))]
type EncodeSlot = std::sync::Mutex<Option<Result<Vec<u8>, String>>>;

/// Executes unique KTX2 encode jobs in parallel on a scoped worker pool, returning bytes in input order.
///
/// Uses a content-addressed on-disk blob cache under `cache_dir` so each completed KTX2 persists across runs.
#[cfg(not(target_arch = "wasm32"))]
fn run_encode_pool(
    ktx: &Path,
    scratch_root: &Path,
    cache_dir: &Path,
    force: bool,
    jobs: &[(EncodeKey, String)],
    worker_count: usize,
) -> Result<Vec<Vec<u8>>, String> {
    if jobs.is_empty() {
        return Ok(Vec::new());
    }
    fs::create_dir_all(scratch_root).map_err(|e| format!("{}: {e}", scratch_root.display()))?;
    fs::create_dir_all(cache_dir).map_err(|e| format!("{}: {e}", cache_dir.display()))?;
    let next_index = AtomicUsize::new(0);
    let slots: Vec<EncodeSlot> = (0..jobs.len())
        .map(|_| std::sync::Mutex::new(None))
        .collect();
    let workers = worker_count.max(1).min(jobs.len());
    std::thread::scope(|scope| {
        for worker_id in 0..workers {
            let next_ref = &next_index;
            let slots_ref = &slots;
            let scratch = scratch_root.join(format!("w-{worker_id}"));
            let _handle = scope.spawn(move || {
                let mut decoded_cache: Option<(PathBuf, RgbaImage)> = None;
                loop {
                    let idx = next_ref.fetch_add(1, Ordering::Relaxed);
                    let Some((job, fp)) = jobs.get(idx) else {
                        break;
                    };
                    let encoded = (|| -> Result<Vec<u8>, String> {
                        let cached_blob = cache_dir.join(format!("{fp}.ktx2"));
                        if !force
                            && let Ok(existing) = fs::read(&cached_blob)
                            && existing.starts_with(b"\xABKTX 20\xBB\r\n\x1A\n")
                        {
                            return Ok(existing);
                        }
                        let source_img = match &decoded_cache {
                            Some((cached_path, img)) if cached_path == &job.file => img,
                            _ => {
                                let loaded = image::open(&job.file)
                                    .map_err(|e| format!("{}: {e}", job.file.display()))?
                                    .to_rgba8();
                                decoded_cache = Some((job.file.clone(), loaded));
                                &decoded_cache.as_ref().ok_or("decoded cache missing")?.1
                            }
                        };
                        let resized = downsample_pow2(source_img, job.width, job.height, job.raw)?;
                        let (bytes, _) = encode_ktx2::encode_rgba8(
                            ktx,
                            &resized,
                            TierEncode {
                                settings: Settings {
                                    raw: job.raw,
                                    repeat: job.repeat,
                                },
                                codec: job.codec,
                                min_psnr: tier_min_psnr(job.codec),
                            },
                            &scratch,
                        )
                        .map_err(|e| {
                            format!("{} ({}x{}): {e}", job.file.display(), job.width, job.height)
                        })?;
                        let tmp = cache_dir.join(format!(".{fp}.w{worker_id}.tmp"));
                        if fs::write(&tmp, &bytes).is_ok() {
                            let _ = fs::rename(&tmp, &cached_blob);
                        }
                        Ok(bytes)
                    })();
                    if let Some(slot) = slots_ref.get(idx)
                        && let Ok(mut guard) = slot.lock()
                    {
                        *guard = Some(encoded);
                    }
                }
            });
        }
    });
    let _ = fs::remove_dir_all(scratch_root);
    let mut results = Vec::with_capacity(jobs.len());
    for (idx, slot) in slots.into_iter().enumerate() {
        let outcome = slot
            .into_inner()
            .map_err(|_| format!("worker panicked on job {idx}"))?
            .ok_or_else(|| format!("missing result for job {idx}"))?;
        results.push(outcome?);
    }
    Ok(results)
}

/// Tracks the largest single output file and flags any file exceeding the 25 MiB CDN cap.
#[cfg(not(target_arch = "wasm32"))]
fn record_output_size(report: &mut BakeReport, output_rel: &str, bytes: u64) {
    if bytes > CDN_MAX_FILE_BYTES {
        report.oversize_files.push((output_rel.to_owned(), bytes));
    }
    if report
        .largest_file
        .as_ref()
        .is_none_or(|(_, max_bytes)| bytes > *max_bytes)
    {
        report.largest_file = Some((output_rel.to_owned(), bytes));
    }
}

/// Writes the portable source-to-selection coverage accounting JSON (`reviewed-ktx-coverage.json`).
#[cfg(not(target_arch = "wasm32"))]
fn save_coverage(
    out: &Path,
    parsed: &ParsedSelections,
    metas: &BTreeMap<PathBuf, SourceMeta>,
    outputs_by_source: &BTreeMap<String, BTreeSet<String>>,
    output_sizes: &BTreeMap<String, u64>,
    report: &BakeReport,
) -> Result<(), String> {
    let mut world_entries = serde_json::Map::new();
    for sel in parsed.world.values() {
        let variant = sel
            .file
            .file_name()
            .map_or_default(|n| n.to_string_lossy().into_owned());
        let meta = metas.get(&sel.file);
        let outputs: Vec<Value> = outputs_by_source
            .get(&sel.source)
            .into_iter()
            .flatten()
            .map(|rel| {
                json!({
                    "path": rel,
                    "bytes": output_sizes.get(rel).copied().or_else(|| fs::metadata(os_path(out, rel)).ok().map(|f| f.len())).unwrap_or(0),
                })
            })
            .collect();
        let _ = world_entries.insert(
            sel.source.clone(),
            json!({
                "selectedFile": variant,
                "originalAtEveryTier": sel.original,
                "width": meta.map_or(0, |m| m.width),
                "height": meta.map_or(0, |m| m.height),
                "sourceSha256": meta.map_or_default(|m| m.sha256.as_str()),
                "outputs": outputs,
            }),
        );
    }
    let doc = json!({
        "version": PIPELINE_VERSION,
        "counts": {
            "total": parsed.counts.total,
            "world": parsed.counts.world,
            "excludedUi": parsed.counts.ui,
            "excludedInteriorLightmaps": parsed.counts.interior_lightmaps,
            "excludedMissionBanners": parsed.counts.mission_banners,
            "looseClassicMatched": report.loose_classic_matched,
            "looseWeaponFxMatched": report.loose_weapon_fx_matched,
            "looseStandaloneBaked": report.loose_standalone_baked,
            "glbsMatched": report.glbs_matched,
            "glbImageSlotsMatched": report.glb_image_slots_matched,
            "oversizeCount": report.oversize_files.len(),
        },
        "oversizeFiles": report
            .oversize_files
            .iter()
            .map(|(p, b)| json!({ "path": p, "bytes": b }))
            .collect::<Vec<_>>(),
        "unreferenced": report.unused_world_selections,
        "world": world_entries,
    });
    let mut bytes = serde_json::to_vec_pretty(&doc).map_err(|e| e.to_string())?;
    bytes.push(b'\n');
    write_atomic(&out.join(COVERAGE_FILE), &bytes)
}

/// Runs the offline reviewed-texture KTX2 tier bake into `options.out` (`work/converted/`).
///
/// Discovers every loose classic texture and every textured `data/**/*.glb` under `options.out/data/`, plus
/// loose `/weapon-fx/` particle textures, builds deduplicated tier plans (`low`, `medium`, `high`, `ultra`),
/// encodes any missing or changed KTX2 textures in parallel (`--threads 1` per `ktx create` invocation),
/// validates every output, and updates `reviewed-ktx-fingerprints.json`.
///
/// # Errors
///
/// If the selections file, KTX-Software, any source PNG, any GLB rewrite, or I/O fails.
#[cfg(not(target_arch = "wasm32"))]
#[expect(
    clippy::too_many_lines,
    reason = "single linear orchestration of discovery, planning, parallel encoding, GLB assembly and reporting"
)]
pub fn bake(options: &BakeOptions) -> Result<BakeReport, String> {
    let text = fs::read_to_string(&options.selections)
        .map_err(|e| format!("{}: {e}", options.selections.display()))?;
    let parsed = parse_selections(&text)?;
    let mut report = BakeReport {
        selection_counts: parsed.counts,
        dry_run: options.dry_run,
        ..BakeReport::default()
    };

    let data_root = options.out.join("data");
    let converted_files: Vec<String> = walk_relative(&data_root)?
        .into_iter()
        .map(|rel| format!("data/{rel}"))
        .collect();

    // 1. Collect classic loose stems and base GLBs (ignoring existing tier artifacts).
    let mut loose_stems = BTreeSet::new();
    let mut base_glbs = Vec::new();
    let mut existing_tiers = BTreeSet::new();
    for rel in &converted_files {
        if is_tier_artifact(rel) {
            let _ = existing_tiers.insert(rel.clone());
            continue;
        }
        if let Some(stem) = rel
            .strip_suffix(".webp")
            .or_else(|| rel.strip_suffix(".ktx2"))
        {
            let _ = loose_stems.insert(stem.to_owned());
        } else if Path::new(rel)
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("glb"))
            && !rel.to_ascii_lowercase().ends_with(".ktx2.glb")
        {
            base_glbs.push(rel.clone());
        }
    }

    let mut metas = BTreeMap::new();
    let mut used_sources = BTreeSet::new();
    let mut planned_loose_stems_lower = BTreeSet::new();
    let mut outputs_by_source: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    let mut loose_plans = Vec::new();
    let mut glb_plans = Vec::new();
    let mut planned_outputs = BTreeSet::new();

    // 2. Plan GLBs first so embedded particle textures (shockwave, sphere) are marked used before weapon-fx fallback.
    report.glbs_total = base_glbs.len();
    for glb_rel in &base_glbs {
        let glb_path = os_path(&options.out, glb_rel);
        let glb_bytes = fs::read(&glb_path).map_err(|e| format!("{}: {e}", glb_path.display()))?;
        let images = glb_images(&glb_bytes).map_err(|e| format!("{glb_rel}: {e}"))?;
        if images.is_empty() {
            report.glbs_zero_image += 1;
            continue;
        }
        let glb_dir = glb_rel.rsplit_once('/').map_or("", |(parent, _)| parent);
        let mut resolved_images: BTreeMap<usize, (Selection, bool, SourceMeta)> = BTreeMap::new();
        for (idx, (name, repeat)) in images.iter().enumerate() {
            report.glb_image_slots += 1;
            if let Some(sel) = resolve_glb_image_selection(&parsed.world, glb_dir, name) {
                report.glb_image_slots_matched += 1;
                let _ = used_sources.insert(sel.source.clone());
                let meta = load_source_meta(&mut metas, &sel.file)?.clone();
                let _ = resolved_images.insert(idx, (sel.clone(), *repeat, meta));
            } else {
                report
                    .glb_image_slots_unmatched
                    .push(format!("{glb_rel} image {idx} ({name})"));
            }
        }
        if resolved_images.is_empty() {
            continue;
        }
        report.glbs_matched += 1;
        // In mixed models begin with the shipped Classic model. A nearest-reference
        // slot stays byte-for-byte intact while other image slots receive their reviewed tiers.
        let mut base = glb_rel.clone();
        let mut glb_sha = sha256_hex(&glb_bytes);
        if resolved_images.values().any(|(sel, _, _)| sel.original) {
            base = glb_rel.trim_end_matches(".glb").to_owned() + ".ktx2.glb";
            let classic_bytes =
                fs::read(os_path(&options.out, &base)).map_err(|e| format!("{base}: {e}"))?;
            glb_sha = sha256_hex(&classic_bytes);
            if glb_images(&classic_bytes)?
                .iter()
                .map(|(name, _)| name)
                .ne(images.iter().map(|(name, _)| name))
            {
                return Err(format!(
                    "{base}: Classic image ordering differs from {glb_rel}"
                ));
            }
            for (sel, _, _) in resolved_images.values().filter(|(sel, _, _)| sel.original) {
                let _ = outputs_by_source
                    .entry(sel.source.clone())
                    .or_default()
                    .insert(base.clone());
            }
            resolved_images.retain(|_, (sel, _, _)| !sel.original);
            if resolved_images.is_empty() {
                continue;
            }
        }
        let mut previous_sig: Option<Vec<(usize, u32, u32, Codec)>> = None;
        for tier in Tier::ALL {
            let mut tier_images = BTreeMap::new();
            let mut sig = Vec::with_capacity(resolved_images.len());
            let mut fp_parts = vec![
                PIPELINE_VERSION.to_owned(),
                "spill25m".to_owned(),
                glb_sha.clone(),
            ];
            for (&idx, (sel, repeat, meta)) in &resolved_images {
                let raw = encode_ktx2::is_raw_texture(&sel.source);
                let (w, h) = target_dimensions(meta.width, meta.height, tier)
                    .map_err(|e| format!("{glb_rel} ({}): {e}", sel.source))?;
                let codec = tier_codec(tier, w, h, raw);
                sig.push((idx, w, h, codec));
                let key = EncodeKey {
                    file: sel.file.clone(),
                    width: w,
                    height: h,
                    codec,
                    raw,
                    repeat: *repeat,
                };
                fp_parts.push(format!(
                    "{idx}:{}",
                    encode_key_fingerprint(&key, &meta.sha256)
                ));
                let _ = tier_images.insert(idx, (key, sel.source.clone()));
            }
            if previous_sig.as_ref() == Some(&sig) {
                continue;
            }
            previous_sig = Some(sig);
            if !options.tiers.contains(&tier) {
                continue;
            }
            let output_rel = tier_glb_output(glb_rel, tier);
            let _ = planned_outputs.insert(output_rel.clone());
            for (sel, _, _) in resolved_images.values() {
                let _ = outputs_by_source
                    .entry(sel.source.clone())
                    .or_default()
                    .insert(output_rel.clone());
            }
            glb_plans.push(GlbPlan {
                base_glb_rel: base.clone(),
                output_rel,
                tier,
                images: tier_images,
                fingerprint: sha256_hex(fp_parts.join("|").as_bytes()),
            });
        }
    }

    // 3. Plan classic loose textures in work/converted/data/*.
    let mut plan_loose_stem = |stem: &str,
                               sel: &Selection,
                               metas: &mut BTreeMap<PathBuf, SourceMeta>|
     -> Result<(), String> {
        let meta = load_source_meta(metas, &sel.file)?.clone();
        if sel.original {
            let rel = format!("{stem}.ktx2");
            ensure_original_texture(options, sel, &rel)?;
            let _ = outputs_by_source
                .entry(sel.source.clone())
                .or_default()
                .insert(rel);
            return Ok(());
        }
        let raw = encode_ktx2::is_raw_texture(&sel.source);
        let repeat = !stem.to_ascii_lowercase().contains("/skies/");
        let tiers = distinct_tiers(meta.width, meta.height, raw, &options.tiers)
            .map_err(|e| format!("{stem}: {e}"))?;
        for (tier, w, h, codec) in tiers {
            let key = EncodeKey {
                file: sel.file.clone(),
                width: w,
                height: h,
                codec,
                raw,
                repeat,
            };
            let output_rel = tier_loose_output(stem, tier);
            let _ = planned_outputs.insert(output_rel.clone());
            let _ = outputs_by_source
                .entry(sel.source.clone())
                .or_default()
                .insert(output_rel.clone());
            loose_plans.push(LoosePlan {
                output_rel,
                tier,
                fingerprint: encode_key_fingerprint(&key, &meta.sha256),
                key,
            });
        }
        Ok(())
    };

    for stem in &loose_stems {
        if is_lightmap_stem(stem) {
            report.loose_skipped_lightmaps += 1;
            continue;
        }
        if let Some(sel) = resolve_loose_selection(&parsed.world, stem) {
            report.loose_classic_matched += 1;
            let _ = used_sources.insert(sel.source.clone());
            let _ = planned_loose_stems_lower.insert(stem.to_ascii_lowercase());
            plan_loose_stem(stem, sel, &mut metas)?;
        } else {
            report.loose_unmatched.push(stem.clone());
        }
    }

    // 4. Plan loose /weapon-fx/ particle textures not already converted or embedded in particle GLBs.
    for (rel_data, sel) in &parsed.world {
        if used_sources.contains(&sel.source) || !is_weapon_fx_folder(rel_data) {
            continue;
        }
        let stem = rel_data
            .rsplit_once('.')
            .map_or(rel_data.as_str(), |(s, _)| s);
        if planned_loose_stems_lower.contains(&stem.to_ascii_lowercase()) {
            continue;
        }
        report.loose_weapon_fx_matched += 1;
        let _ = used_sources.insert(sel.source.clone());
        let _ = planned_loose_stems_lower.insert(stem.to_ascii_lowercase());
        plan_loose_stem(stem, sel, &mut metas)?;
    }

    // 5. Bake remaining unreferenced world selections as lazy standalone `<stem>.<tier>.ktx2` files
    //    so every reviewed pick survives for maps not yet ported with zero startup fetch. When two selections
    //    share a stem (e.g. `detail1.png` shadowed by runtime-resolved `detail1.jpg`), disambiguate the secondary
    //    source as `<stem>.<source-ext>.<tier>.ktx2` so all 352 world selections produce outputs.
    for (rel_data, sel) in &parsed.world {
        if used_sources.contains(&sel.source) {
            continue;
        }
        let orig_rel = sel
            .source
            .strip_prefix("game/base/")
            .unwrap_or(rel_data.as_str());
        let (base_stem, ext) = orig_rel
            .rsplit_once('.')
            .map_or((orig_rel, ""), |(s, e)| (s, e));
        let chosen_stem = if planned_loose_stems_lower.insert(base_stem.to_ascii_lowercase()) {
            base_stem.to_owned()
        } else {
            let disambiguated = format!("{base_stem}.{}", ext.to_ascii_lowercase());
            if !planned_loose_stems_lower.insert(disambiguated.to_ascii_lowercase()) {
                report.unused_world_selections.push(sel.source.clone());
                continue;
            }
            disambiguated
        };
        report.loose_standalone_baked += 1;
        let _ = used_sources.insert(sel.source.clone());
        plan_loose_stem(&chosen_stem, sel, &mut metas)?;
    }

    // 6. Determine which outputs are cached vs need encoding.
    let mut fingerprints = if options.force {
        BTreeMap::new()
    } else {
        load_fingerprints(&options.out)
    };
    let mut needed_keys = BTreeSet::new();
    let mut loose_pending = Vec::new();
    let mut glb_pending = Vec::new();
    let mut output_sizes: BTreeMap<String, u64> = BTreeMap::new();

    for plan in &loose_plans {
        let out_path = os_path(&options.out, &plan.output_rel);
        let up_to_date = !options.force
            && out_path.is_file()
            && fingerprints.get(&plan.output_rel) == Some(&plan.fingerprint);
        if up_to_date {
            report.outputs_cached += 1;
            *report.loose_files_by_tier.entry(plan.tier).or_insert(0) += 1;
            let len = fs::metadata(&out_path).map_or(0, |m| m.len());
            *report.loose_bytes_by_tier.entry(plan.tier).or_insert(0) += len;
            let _ = output_sizes.insert(plan.output_rel.clone(), len);
            record_output_size(&mut report, &plan.output_rel, len);
        } else {
            let _ = needed_keys.insert(plan.key.clone());
            loose_pending.push(plan);
        }
    }
    for plan in &glb_plans {
        let out_path = os_path(&options.out, &plan.output_rel);
        let up_to_date = !options.force
            && out_path.is_file()
            && fingerprints.get(&plan.output_rel) == Some(&plan.fingerprint)
            && plan.images.keys().all(|idx| {
                let ext_rel = external_image_rel(&plan.output_rel, *idx);
                !fingerprints.contains_key(&ext_rel) || os_path(&options.out, &ext_rel).is_file()
            });
        if up_to_date {
            report.outputs_cached += 1;
            *report.glb_files_by_tier.entry(plan.tier).or_insert(0) += 1;
            let len = fs::metadata(&out_path).map_or(0, |m| m.len());
            *report.glb_bytes_by_tier.entry(plan.tier).or_insert(0) += len;
            let _ = output_sizes.insert(plan.output_rel.clone(), len);
            record_output_size(&mut report, &plan.output_rel, len);
            for (idx, (_, source_name)) in &plan.images {
                let ext_rel = external_image_rel(&plan.output_rel, *idx);
                let ext_path = os_path(&options.out, &ext_rel);
                if fingerprints.contains_key(&ext_rel) && ext_path.is_file() {
                    let _ = planned_outputs.insert(ext_rel.clone());
                    let _ = outputs_by_source
                        .entry(source_name.clone())
                        .or_default()
                        .insert(ext_rel.clone());
                    let ext_len = fs::metadata(&ext_path).map_or(0, |m| m.len());
                    *report.external_files_by_tier.entry(plan.tier).or_insert(0) += 1;
                    *report.external_bytes_by_tier.entry(plan.tier).or_insert(0) += ext_len;
                    let _ = output_sizes.insert(ext_rel.clone(), ext_len);
                    record_output_size(&mut report, &ext_rel, ext_len);
                }
            }
        } else {
            for (key, _) in plan.images.values() {
                let _ = needed_keys.insert(key.clone());
            }
            glb_pending.push(plan);
        }
    }

    let unique_jobs: Vec<EncodeKey> = needed_keys.into_iter().collect();
    report.encode_jobs_total = unique_jobs.len();

    if options.dry_run {
        for plan in loose_pending {
            *report.loose_files_by_tier.entry(plan.tier).or_insert(0) += 1;
        }
        for plan in glb_pending {
            *report.glb_files_by_tier.entry(plan.tier).or_insert(0) += 1;
        }
        return Ok(report);
    }

    // 7. Execute unique KTX2 encode jobs in parallel (persisted to a sibling content-addressed blob cache).
    let scratch = options
        .out
        .join(format!(".reviewed-ktx-scratch-{}", std::process::id()));
    let cache_dir = options
        .out
        .parent()
        .unwrap_or(&options.out)
        .join(".reviewed-ktx-cache");
    let jobs_with_fp: Vec<(EncodeKey, String)> = unique_jobs
        .iter()
        .map(|key| {
            let src_sha = metas.get(&key.file).map_or_default(|m| m.sha256.as_str());
            (key.clone(), encode_key_fingerprint(key, src_sha))
        })
        .collect();
    let encoded_list = run_encode_pool(
        &options.ktx,
        &scratch,
        &cache_dir,
        options.force,
        &jobs_with_fp,
        options.jobs,
    )?;
    report.encode_jobs_executed = encoded_list.len();
    let encoded_map: BTreeMap<EncodeKey, Vec<u8>> =
        unique_jobs.into_iter().zip(encoded_list).collect();

    // 8. Write pending loose tier .ktx2 files.
    for plan in loose_pending {
        let bytes = encoded_map
            .get(&plan.key)
            .ok_or_else(|| format!("missing encoded bytes for {}", plan.output_rel))?;
        let out_path = os_path(&options.out, &plan.output_rel);
        write_atomic(&out_path, bytes)?;
        let len = bytes.len() as u64;
        let _ = fingerprints.insert(plan.output_rel.clone(), plan.fingerprint.clone());
        let _ = output_sizes.insert(plan.output_rel.clone(), len);
        record_output_size(&mut report, &plan.output_rel, len);
        *report.loose_files_by_tier.entry(plan.tier).or_insert(0) += 1;
        *report.loose_bytes_by_tier.entry(plan.tier).or_insert(0) += len;
    }

    // 9. Assemble and validate pending tier .ktx2.glb files.
    let mut base_glb_cache: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    for plan in glb_pending {
        if !base_glb_cache.contains_key(&plan.base_glb_rel) {
            let base_path = os_path(&options.out, &plan.base_glb_rel);
            let bytes =
                fs::read(&base_path).map_err(|e| format!("{}: {e}", base_path.display()))?;
            let _ = base_glb_cache.insert(plan.base_glb_rel.clone(), bytes);
        }
        let base_bytes = base_glb_cache
            .get(&plan.base_glb_rel)
            .ok_or("missing base GLB bytes")?;
        let mut replacements = BTreeMap::new();
        for (&idx, (key, _)) in &plan.images {
            let bytes = encoded_map
                .get(key)
                .ok_or_else(|| format!("missing encoded image {idx} for {}", plan.output_rel))?;
            let _ = replacements.insert(idx, bytes.clone());
        }
        let max_bytes = usize::try_from(CDN_MAX_FILE_BYTES).map_err(|e| e.to_string())?;
        let (rewritten, external_files) =
            rewrite_glb_ktx2_bounded(base_bytes, &plan.output_rel, &replacements, max_bytes)
                .map_err(|e| format!("{}: {e}", plan.output_rel))?;
        let out_path = os_path(&options.out, &plan.output_rel);
        write_atomic(&out_path, &rewritten)?;
        let len = rewritten.len() as u64;
        let _ = fingerprints.insert(plan.output_rel.clone(), plan.fingerprint.clone());
        let _ = output_sizes.insert(plan.output_rel.clone(), len);
        record_output_size(&mut report, &plan.output_rel, len);
        *report.glb_files_by_tier.entry(plan.tier).or_insert(0) += 1;
        *report.glb_bytes_by_tier.entry(plan.tier).or_insert(0) += len;
        for (idx, (ext_rel, ext_bytes)) in plan.images.keys().zip(external_files) {
            let ext_path = os_path(&options.out, &ext_rel);
            write_atomic(&ext_path, &ext_bytes)?;
            let ext_len = ext_bytes.len() as u64;
            let _ = planned_outputs.insert(ext_rel.clone());
            let _ = fingerprints.insert(ext_rel.clone(), plan.fingerprint.clone());
            let _ = output_sizes.insert(ext_rel.clone(), ext_len);
            record_output_size(&mut report, &ext_rel, ext_len);
            if let Some((_, source_name)) = plan.images.get(idx) {
                let _ = outputs_by_source
                    .entry(source_name.clone())
                    .or_default()
                    .insert(ext_rel);
            }
            *report.external_files_by_tier.entry(plan.tier).or_insert(0) += 1;
            *report.external_bytes_by_tier.entry(plan.tier).or_insert(0) += ext_len;
        }
    }

    // 10. Prune stale tier files when baking all four tiers so deduplicated tiers never linger on disk.
    if options.tiers.len() == Tier::ALL.len() {
        for stale in existing_tiers.difference(&planned_outputs) {
            let path = os_path(&options.out, stale);
            if path.is_file() {
                fs::remove_file(&path).map_err(|e| format!("{}: {e}", path.display()))?;
                let _ = fingerprints.remove(stale);
                report.pruned_files += 1;
            }
        }
    }

    save_fingerprints(&options.out, &fingerprints)?;
    save_coverage(
        &options.out,
        &parsed,
        &metas,
        &outputs_by_source,
        &output_sizes,
        &report,
    )?;
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgba;

    /// A nearest reference means the original at every tier for either supported selection export.
    #[test]
    fn nearest_reference_means_original_pixels() {
        for row in [
            json!({"source":"a","file":"relative.png","recipe":"original_nearest"}),
            json!({"source":"a","file":"x__4x__nearest-neighbour-reference.png"}),
            json!({"source":"a","file":"x__4x__nearest-neighbor-reference.png"}),
        ] {
            assert!(parse_selection_object(&row, 1).unwrap().original);
        }
        assert!(
            !parse_selection_object(&json!({"source":"a","file":"x__4x__smoother.png"}), 1)
                .unwrap()
                .original
        );
    }

    /// Target dimension ladder preserves aspect ratios, stays power-of-two >= 4, and deduplicates higher tiers.
    #[test]
    fn tier_ladder_preserves_aspect_and_deduplicates_identical_tiers() {
        // 512x512 original -> 2048x2048 reviewed: 4 distinct tiers.
        let large = distinct_tiers(2048, 2048, false, &Tier::ALL).unwrap();
        assert_eq!(
            large
                .iter()
                .map(|(t, w, h, _)| (*t, *w, *h))
                .collect::<Vec<_>>(),
            vec![
                (Tier::Low, 256, 256),
                (Tier::Medium, 512, 512),
                (Tier::High, 1024, 1024),
                (Tier::Ultra, 2048, 2048),
            ]
        );
        // 256x256 original -> 1024x1024 reviewed: ultra == high, so ultra is omitted.
        let mid = distinct_tiers(1024, 1024, false, &Tier::ALL).unwrap();
        assert_eq!(
            mid.iter()
                .map(|(t, w, h, _)| (*t, *w, *h))
                .collect::<Vec<_>>(),
            vec![
                (Tier::Low, 256, 256),
                (Tier::Medium, 512, 512),
                (Tier::High, 1024, 1024),
            ]
        );
        // Rectangular 128x512 original -> 512x2048 reviewed preserves exact 1:4 aspect ratio.
        let rect = distinct_tiers(512, 2048, false, &Tier::ALL).unwrap();
        assert_eq!(
            rect.iter()
                .map(|(t, w, h, _)| (*t, *w, *h))
                .collect::<Vec<_>>(),
            vec![
                (Tier::Low, 64, 256),
                (Tier::Medium, 128, 512),
                (Tier::High, 256, 1024),
                (Tier::Ultra, 512, 2048),
            ]
        );
        // Tiny 2x2 original -> 8x8 reviewed stays >= 4px and deduplicates medium == low.
        let tiny = distinct_tiers(8, 8, false, &Tier::ALL).unwrap();
        assert_eq!(
            tiny.iter()
                .map(|(t, w, h, _)| (*t, *w, *h))
                .collect::<Vec<_>>(),
            vec![(Tier::Low, 4, 4), (Tier::High, 8, 8)]
        );
        assert!(target_dimensions(928, 152, Tier::High).is_err());
    }

    /// Raw textures and tiny textures always pick UASTC; low/medium sRGB textures pick `BasisLZ`.
    #[test]
    fn codec_selection_respects_raw_and_size_rules() {
        assert!(matches!(
            tier_codec(Tier::Low, 256, 256, false),
            Codec::BasisLz { qlevel: 128, .. }
        ));
        assert!(matches!(
            tier_codec(Tier::Medium, 512, 512, false),
            Codec::BasisLz { qlevel: 192, .. }
        ));
        assert!(matches!(
            tier_codec(Tier::High, 1024, 1024, false),
            Codec::Uastc {
                quality: 2,
                rdo_tenths: Some(5),
                zstd: 18
            }
        ));
        assert!(matches!(
            tier_codec(Tier::Low, 256, 256, true),
            Codec::Uastc { .. }
        ));
        assert!(matches!(
            tier_codec(Tier::Low, 16, 16, false),
            Codec::Uastc { .. }
        ));
    }

    /// Alpha-weighted linear-light downsampling prevents black fringing from transparent pixels and preserves orientation.
    #[test]
    fn downsample_preserves_orientation_and_avoids_alpha_dark_fringing() {
        let mut src = RgbaImage::new(4, 4);
        // Top-left 2x2 block: 2 white opaque pixels + 2 transparent black pixels -> must stay white (255,255,255) at 50% alpha!
        src.put_pixel(0, 0, Rgba([255, 255, 255, 255]));
        src.put_pixel(1, 0, Rgba([255, 255, 255, 255]));
        src.put_pixel(0, 1, Rgba([0, 0, 0, 0]));
        src.put_pixel(1, 1, Rgba([0, 0, 0, 0]));
        // Bottom-right 2x2 block: solid red to confirm orientation is not flipped.
        for y in 2..4 {
            for x in 2..4 {
                src.put_pixel(x, y, Rgba([200, 0, 0, 255]));
            }
        }
        let dst = downsample_pow2(&src, 2, 2, false).unwrap();
        let tl = dst.get_pixel(0, 0).0;
        assert_eq!([tl[0], tl[1], tl[2]], [255, 255, 255]);
        assert!((i16::from(tl[3]) - 128).abs() <= 1, "alpha={}", tl[3]);
        assert_eq!(dst.get_pixel(1, 1).0, [200, 0, 0, 255]);
        assert_eq!(dst.get_pixel(1, 0).0, [0, 0, 0, 0]);
        assert_eq!(dst.get_pixel(0, 1).0, [0, 0, 0, 0]);
    }

    /// Selection parser classifies world, UI chrome, mission banners and DIF lightmaps accurately.
    #[test]
    fn parse_selections_classifies_world_and_omits_ui_chrome() {
        let jsonl = "\
{\"source\":\"game/base/client/ui/botzinWindow.png\",\"file\":\"/tmp/a.png\"}
{\"source\":\"game/lang/en-us/base/client/ui/menu/foo.png\",\"file\":\"/tmp/b.png\"}
{\"source\":\"game/base/data/missions/world_1.png\",\"file\":\"/tmp/c.png\"}
{\"source\":\"game/base/data/interiors/spacemap.dif/detail-00-lightmap-000.png\",\"file\":\"/tmp/d.png\"}
{\"source\":\"game/base/data/terrains/detail1.jpg\",\"file\":\"/tmp/e.png\"}
{\"source\":\"game/base/data/terrains/detail1.png\",\"file\":\"/tmp/f.png\"}
{\"source\":\"game/base/data/interiors/metalplate1.JPG\",\"file\":\"/tmp/g.png\"}
";
        let parsed = parse_selections(jsonl).unwrap();
        assert_eq!(parsed.counts.total, 7);
        assert_eq!(parsed.counts.ui, 2);
        assert_eq!(parsed.counts.mission_banners, 1);
        assert_eq!(parsed.counts.interior_lightmaps, 1);
        assert_eq!(parsed.counts.world, 3);
        // Loose lookup prefers .jpg over .png (Torque gTexManager order).
        let detail = resolve_loose_selection(&parsed.world, "data/terrains/detail1").unwrap();
        assert_eq!(detail.source, "game/base/data/terrains/detail1.jpg");
        // Interior lookup walks parent folders up to data/interiors.
        let plate = resolve_glb_image_selection(
            &parsed.world,
            "data/interiors/buildings/platform",
            "METALPLATE1",
        )
        .unwrap();
        assert_eq!(plate.source, "game/base/data/interiors/metalplate1.JPG");
    }

    /// Rewriting both WebP-extension shape GLBs and plain PNG interior GLBs produces valid `KHR_texture_basisu` GLBs.
    #[test]
    fn rewrite_glb_handles_both_webp_shapes_and_plain_interior_textures() {
        let fake_ktx2 = b"\xABKTX 20\xBB\r\n\x1A\npayload".to_vec();
        // Interior-style GLB: plain `textures[0].source = 0`, PNG mimeType.
        let interior_doc = json!({
            "asset": { "version": "2.0" },
            "buffers": [{ "byteLength": 8 }],
            "bufferViews": [
                { "buffer": 0, "byteOffset": 0, "byteLength": 4 },
                { "buffer": 0, "byteOffset": 4, "byteLength": 4 }
            ],
            "accessors": [{ "bufferView": 0 }],
            "images": [{ "bufferView": 1, "mimeType": "image/png", "name": "GROUND_GRID" }],
            "textures": [{ "sampler": 0, "source": 0 }],
            "samplers": [{ "wrapS": 10497, "wrapT": 10497 }],
            "materials": [{ "name": "GROUND_GRID", "pbrMetallicRoughness": { "baseColorTexture": { "index": 0 } } }],
            "nodes": [{ "name": "platform" }],
            "meshes": [{ "name": "platform" }]
        });
        let interior_glb = assemble_glb(&interior_doc, b"meshpng!").unwrap();
        assert_eq!(
            glb_images(&interior_glb).unwrap(),
            vec![("GROUND_GRID".to_owned(), true)]
        );
        let rewritten = rewrite_glb_ktx2(&interior_glb, &BTreeMap::from([(0, fake_ktx2)])).unwrap();
        let (doc, _) = split_glb(&rewritten).unwrap();
        assert_eq!(doc["images"][0]["mimeType"], "image/ktx2");
        assert_eq!(doc["images"][0]["name"], "GROUND_GRID");
        assert!(doc["textures"][0].get("source").is_none());
        assert_eq!(
            doc.pointer("/textures/0/extensions/KHR_texture_basisu/source"),
            Some(&json!(0))
        );
        assert_eq!(doc["extensionsRequired"], json!(["KHR_texture_basisu"]));
    }

    /// Tier artifact detection distinguishes classic outputs from baked tier files.
    #[test]
    fn tier_artifact_detection_and_naming_match_contract() {
        assert!(!is_tier_artifact("data/skies/sky_01.ktx2"));
        assert!(!is_tier_artifact(
            "data/shapes/player/bot01/player.ktx2.glb"
        ));
        assert!(is_tier_artifact("data/skies/sky_01.high.ktx2"));
        assert!(is_tier_artifact(
            "data/shapes/player/bot01/player.ultra.ktx2.glb"
        ));
        assert!(is_tier_artifact(
            "data/interiors/buildings/building_a/bda.ultra.img0.ktx2"
        ));
        assert_eq!(
            external_image_uri("data/interiors/buildings/building_a/BDA.ultra.ktx2.glb", 0),
            "bda.ultra.img0.ktx2"
        );
        assert_eq!(
            tier_loose_output("data/skies/sky_01", Tier::High),
            "data/skies/sky_01.high.ktx2"
        );
        assert_eq!(
            tier_glb_output("data/interiors/spacemap.glb", Tier::Ultra),
            "data/interiors/spacemap.ultra.ktx2.glb"
        );
        assert_eq!(
            tier_glb_output("data/shapes/player/bot01/player.ktx2.glb", Tier::Low),
            "data/shapes/player/bot01/player.low.ktx2.glb"
        );
    }

    /// Oversize GLBs externalize their KTX2 images into lowercase relative sibling `<stem>.<tier>.img<idx>.ktx2` files.
    #[test]
    fn bounded_glb_rewrite_spills_external_ktx2_uris_when_over_limit() {
        let mut fake_ktx2 = b"\xABKTX 20\xBB\r\n\x1A\n".to_vec();
        fake_ktx2.extend(std::iter::repeat_n(0x42_u8, 64));
        let interior_doc = json!({
            "asset": { "version": "2.0" },
            "buffers": [{ "byteLength": 8 }],
            "bufferViews": [
                { "buffer": 0, "byteOffset": 0, "byteLength": 4 },
                { "buffer": 0, "byteOffset": 4, "byteLength": 4 }
            ],
            "accessors": [{ "bufferView": 0 }],
            "images": [{ "bufferView": 1, "mimeType": "image/png", "name": "WALL" }],
            "textures": [{ "sampler": 0, "source": 0 }],
            "samplers": [{ "wrapS": 10497, "wrapT": 10497 }],
            "materials": [{ "name": "WALL", "pbrMetallicRoughness": { "baseColorTexture": { "index": 0 } } }],
            "nodes": [{ "name": "bda" }],
            "meshes": [{ "name": "bda" }]
        });
        let glb = assemble_glb(&interior_doc, b"meshpng!").unwrap();
        let (spilled_glb, externals) = rewrite_glb_ktx2_bounded(
            &glb,
            "data/interiors/buildings/building_a/bda.ultra.ktx2.glb",
            &BTreeMap::from([(0, fake_ktx2.clone())]),
            16,
        )
        .unwrap();
        assert_eq!(externals.len(), 1);
        assert_eq!(
            externals[0].0,
            "data/interiors/buildings/building_a/bda.ultra.img0.ktx2"
        );
        assert_eq!(externals[0].1, fake_ktx2);
        let (doc, _) = split_glb(&spilled_glb).unwrap();
        assert!(doc["images"][0].get("bufferView").is_none());
        assert_eq!(doc["images"][0]["uri"], "bda.ultra.img0.ktx2");
        assert_eq!(doc["images"][0]["mimeType"], "image/ktx2");
        assert_eq!(
            doc.pointer("/textures/0/extensions/KHR_texture_basisu/source"),
            Some(&json!(0))
        );
        assert!(doc["textures"][0].get("source").is_none());
    }
}
