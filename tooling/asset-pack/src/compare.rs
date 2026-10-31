//! The encoder comparison behind the choices in the README: for every image and sound of the pack, the size each
//! candidate encoder produces. External encoders (`ffmpeg`, `avifenc`, `cwebp`) are used when found on `PATH`
//! and skipped when not, so the table is the same shape on any machine.

use std::fmt::Write as _;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use image::ImageEncoder;
use image::codecs::webp::WebPEncoder;

use crate::check::decode_ogg;
use crate::encode::encode_webp;
use crate::outcome::Entry;
use crate::paths::{Kind, os_path};
use crate::plan::Asset;

/// Whether a program starts: `<program> <probe>` exits successfully.
fn available(program: &str, probe: &str) -> bool {
    Command::new(program)
        .arg(probe)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|status| status.success())
}

/// Runs a program and returns the size of the file it was asked to write, or `None` if it failed.
fn run_to_file(program: &str, args: &[&str], output: &Path) -> Option<u64> {
    let _ = fs::remove_file(output);
    let ok = Command::new(program)
        .args(args)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|status| status.success());
    if ok {
        fs::metadata(output).ok().map(|meta| meta.len())
    } else {
        None
    }
}

/// A size column: bytes, or `-` for an encoder that is absent or failed.
fn bytes(size: Option<u64>) -> String {
    size.map_or_else(|| "-".to_owned(), |n| n.to_string())
}

/// The pure-Rust lossless WebP encoder of the `image` crate, for comparison with libwebp.
fn image_webp_lossless(source: &[u8]) -> Option<u64> {
    let rgba = image::load_from_memory(source).ok()?.to_rgba8();
    let mut out = Vec::new();
    WebPEncoder::new_lossless(&mut out)
        .write_image(
            rgba.as_raw(),
            rgba.width(),
            rgba.height(),
            image::ExtendedColorType::Rgba8,
        )
        .ok()?;
    u64::try_from(out.len()).ok()
}

/// Compares image encoders over every image of the pack and returns the table.
///
/// Columns: the source, libwebp lossless (the pack's choice for lossless sources), the pure-Rust `image-webp`
/// lossless encoder, libwebp lossy at the pack's quality, and AVIF lossless from `avifenc` when it is installed.
#[must_use]
pub fn images(assets: &Path, scratch: &Path, entries: &[Entry]) -> String {
    let avifenc = available("avifenc", "--version");
    let mut text = String::from(
        "| Image | Source | libwebp lossless | image-webp lossless | libwebp q90 | avifenc lossless |\n| --- | --- | --- | --- | --- | --- |\n",
    );
    let mut totals = [0_u64; 5];
    for asset in entries
        .iter()
        .map(|entry| &entry.asset)
        .filter(|a| a.kind == Kind::Image)
    {
        let Some(source) = asset.source.as_deref() else {
            continue;
        };
        let path = os_path(assets, source);
        let Ok(data) = fs::read(&path) else { continue };
        let lossless = encode_webp(&data, true)
            .ok()
            .and_then(|v| u64::try_from(v.len()).ok());
        let pure = image_webp_lossless(&data);
        let lossy = encode_webp(&data, false)
            .ok()
            .and_then(|v| u64::try_from(v.len()).ok());
        let avif = if avifenc {
            let out: PathBuf = scratch.join("compare.avif");
            run_to_file(
                "avifenc",
                &[
                    "--lossless",
                    "-s",
                    "6",
                    &path.to_string_lossy(),
                    &out.to_string_lossy(),
                ],
                &out,
            )
        } else {
            None
        };
        let sizes = [u64::try_from(data.len()).ok(), lossless, pure, lossy, avif];
        for (total, size) in totals.iter_mut().zip(sizes) {
            *total += size.unwrap_or(0);
        }
        let _ = writeln!(
            text,
            "| `{source}` | {} | {} | {} | {} | {} |",
            bytes(sizes[0]),
            bytes(sizes[1]),
            bytes(sizes[2]),
            bytes(sizes[3]),
            bytes(sizes[4])
        );
    }
    let _ = writeln!(
        text,
        "| **total** | {} | {} | {} | {} | {} |",
        totals[0], totals[1], totals[2], totals[3], totals[4]
    );
    text
}

/// Compares audio options over every Ogg of the pack: the unchanged file against a Vorbis re-encode
/// (`ffmpeg -c:a libvorbis`) and an Opus encode (`ffmpeg -c:a libopus`), when `ffmpeg` is installed.
#[must_use]
pub fn sounds(assets: &Path, scratch: &Path, entries: &[Entry]) -> String {
    let ffmpeg = available("ffmpeg", "-version");
    let mut text = String::from(
        "| Sound | Original (Vorbis) | ffmpeg libvorbis q4 | decodes | ffmpeg libopus 64k | \n| --- | --- | --- | --- | --- |\n",
    );
    for asset in entries
        .iter()
        .map(|entry| &entry.asset)
        .filter(|a: &&Asset| a.kind == Kind::Sound)
    {
        let Some(source) = asset.source.as_deref() else {
            continue;
        };
        let path = os_path(assets, source);
        let original = fs::metadata(&path).ok().map(|meta| meta.len());
        let (vorbis, decodes, opus) = if ffmpeg {
            let input = path.to_string_lossy().into_owned();
            let vorbis_out = scratch.join("compare-vorbis.ogg");
            let opus_out = scratch.join("compare-opus.ogg");
            let vorbis = run_to_file(
                "ffmpeg",
                &[
                    "-y",
                    "-v",
                    "error",
                    "-i",
                    &input,
                    "-c:a",
                    "libvorbis",
                    "-q:a",
                    "4",
                    &vorbis_out.to_string_lossy(),
                ],
                &vorbis_out,
            );
            let decodes = fs::read(&vorbis_out).is_ok_and(|data| decode_ogg(&data).is_ok());
            let opus = run_to_file(
                "ffmpeg",
                &[
                    "-y",
                    "-v",
                    "error",
                    "-i",
                    &input,
                    "-c:a",
                    "libopus",
                    "-b:a",
                    "64k",
                    &opus_out.to_string_lossy(),
                ],
                &opus_out,
            );
            (vorbis, decodes, opus)
        } else {
            (None, false, None)
        };
        let _ = writeln!(
            text,
            "| `{source}` | {} | {} | {} | {} |",
            bytes(original),
            bytes(vorbis),
            if vorbis.is_some() {
                if decodes { "yes" } else { "NO" }
            } else {
                "-"
            },
            bytes(opus)
        );
    }
    text
}
