//! Crops the reset e-mail's artwork from the original Portuguese login art (T-515, owner 2026-11-28): the
//! BOTZIN!!! wordmark from the panel, the yellow mascot from the left half, the brushed backdrop and the panel's
//! steel gradient. Nothing derived from the originals is
//! committed (spec: docs/specs/release/versions.md#static-release-staging); a checkout without `originals/` uses the published CDN art pin and omits the local picture bytes.
//! spec: docs/specs/networking/accounts.md#password-reset

use std::env;
use std::fs;
use std::path::{Path, PathBuf};

use image::imageops::FilterType;
use image::{DynamicImage, ImageFormat};

/// The Portuguese v1.16 login art, 800 x 600.
const ART: &str = "originals/game-pt-br/lang/pt-br/base/client/ui/menu/login/bg_login.png";
/// The wordmark on the panel: x 400..560, y 86..132 (the red letters span x 402..555, y 91..123).
const LOGO: (u32, u32, u32, u32) = (400, 86, 160, 46);
/// The mascot pointing right, from the art's left edge to the panel: x 0..392, y 0..560.
const MASCOT: (u32, u32, u32, u32) = (0, 0, 392, 560);
/// The mascot's size in the e-mail (half the art's scale).
const MASCOT_SIZE: (u32, u32) = (196, 280);
/// The backdrop's vertical light, a 4-unit slice of the brushed metal right of the panel (x 756..760, y 4..600),
/// halved like the mascot so its rows line up with the mascot's own background; the e-mail stretches it sideways.
const BACKDROP: (u32, u32, u32, u32) = (756, 4, 4, 596);
/// The panel's steel gradient, a slice of the panel face right of the big display: x 690..698, y 82..380.
const STEEL: (u32, u32, u32, u32) = (690, 82, 8, 298);
/// How many rows at the mascot's bottom, and columns at its right, fade into the backdrop.
const MASCOT_FADE: (u32, u32) = (60, 36);

/// Writes `bytes` to `OUT_DIR/name`, reporting a failure as a build warning.
fn write(out: &Path, name: &str, bytes: &[u8]) {
    if let Err(error) = fs::write(out.join(name), bytes) {
        println!("cargo::warning=cannot write {name}: {error}");
    }
}

/// How far (sum of channel differences) a wordmark pixel may sit from the panel steel and still count as steel.
const STEEL_TOLERANCE: u32 = 60;

/// Makes the panel's steel around the wordmark transparent, so the letters sit on any panel colour. The steel is
/// sampled at the crop's top-left corner.
fn key_out_steel(logo: &DynamicImage) -> DynamicImage {
    let mut rgba = logo.to_rgba8();
    let steel = *rgba.get_pixel(0, 0);
    for pixel in rgba.pixels_mut() {
        let distance: u32 = pixel
            .0
            .iter()
            .zip(steel.0.iter())
            .take(3)
            .map(|(a, b)| u32::from(a.abs_diff(*b)))
            .sum();
        if distance <= STEEL_TOLERANCE {
            pixel.0[3] = 0;
        }
    }
    DynamicImage::ImageRgba8(rgba)
}

/// Fades the mascot's bottom and right edges to transparent, so it melts into the backdrop instead of ending in a
/// hard rectangle (an alpha matte from the picture itself).
fn fade_edges(mascot: &DynamicImage) -> DynamicImage {
    let mut rgba = mascot.to_rgba8();
    let (width, height) = rgba.dimensions();
    for (x, y, pixel) in rgba.enumerate_pixels_mut() {
        let bottom = (height - 1 - y).min(MASCOT_FADE.0);
        let right = (width - 1 - x).min(MASCOT_FADE.1);
        // The weaker of the two edges, as a fraction of its fade length, scales the alpha.
        let keep = (bottom * MASCOT_FADE.1).min(right * MASCOT_FADE.0);
        let full = MASCOT_FADE.0 * MASCOT_FADE.1;
        let alpha = u32::from(pixel.0[3]) * keep / full;
        pixel.0[3] = u8::try_from(alpha).unwrap_or(u8::MAX);
    }
    DynamicImage::ImageRgba8(rgba)
}

/// Encodes one image as PNG.
fn png(image: &DynamicImage) -> Option<Vec<u8>> {
    let mut bytes = Vec::new();
    image
        .write_to(&mut std::io::Cursor::new(&mut bytes), ImageFormat::Png)
        .ok()?;
    Some(bytes)
}

/// The e-mail's pictures, in the order of [`NAMES`].
type Pictures = [Vec<u8>; 4];

/// File names of the pictures, served by the account worker under `/api/account/email/<version>/`.
const NAMES: [&str; 4] = ["logo.png", "mascot.png", "backdrop.png", "steel.png"];

/// Crops every picture, or answers `None` when the art is missing or unreadable.
fn crops(art: &Path) -> Option<Pictures> {
    let source = image::open(art).ok()?;
    let logo = key_out_steel(&source.crop_imm(LOGO.0, LOGO.1, LOGO.2, LOGO.3));
    let mascot = fade_edges(
        &source
            .crop_imm(MASCOT.0, MASCOT.1, MASCOT.2, MASCOT.3)
            .resize_exact(MASCOT_SIZE.0, MASCOT_SIZE.1, FilterType::Lanczos3),
    );
    let backdrop = source
        .crop_imm(BACKDROP.0, BACKDROP.1, BACKDROP.2, BACKDROP.3)
        .resize_exact(BACKDROP.2, BACKDROP.3 / 2, FilterType::Lanczos3);
    let steel = source.crop_imm(STEEL.0, STEEL.1, STEEL.2, STEEL.3);
    Some([png(&logo)?, png(&mascot)?, png(&backdrop)?, png(&steel)?])
}

/// A short content hash (FNV-1a, 64 bit) that versions the served pictures' URLs.
fn version(pictures: &Pictures) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in pictures.iter().flatten() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    format!("{hash:016x}")
}

fn main() {
    let Some(out) = env::var_os("OUT_DIR").map(PathBuf::from) else {
        println!("cargo::warning=OUT_DIR is not set");
        return;
    };
    let root = env::var_os("CARGO_MANIFEST_DIR")
        .map_or_else(PathBuf::new, PathBuf::from)
        .join("../..");
    let art = root.join(ART);
    println!("cargo::rerun-if-changed={}", art.display());
    println!("cargo::rerun-if-changed=build.rs");
    let pictures = crops(&art).unwrap_or_else(|| {
        println!("cargo::warning=no login art at {ART}: local picture routes unavailable");
        Default::default()
    });
    for (name, bytes) in NAMES.iter().zip(&pictures) {
        write(&out, &format!("email-{name}"), bytes);
    }
    write(&out, "email-version.txt", version(&pictures).as_bytes());
}
