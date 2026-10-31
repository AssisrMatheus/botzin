//! Checks on outputs: a decoded image against its source, an Ogg Vorbis stream decoded to the end, and the
//! structure of a binary glTF (the Khronos validator itself runs through `dts-to-gltf verify`).

use std::io::Cursor;

use image::ImageFormat;
use lewton::audio::{PreviousWindowRight, read_audio_packet};
use lewton::header::{read_header_comment, read_header_ident, read_header_setup};
use ogg::reading::PacketReader;
use serde_json::Value;

/// Peak signal-to-noise ratio (dB) a lossy WebP must keep against its decoded JPEG source.
pub const MIN_LOSSY_PSNR_DB: f64 = 38.0;

/// Decodes an image of any supported format into RGBA8 pixels with its size.
///
/// # Errors
///
/// If the bytes are not a decodable image.
pub fn decode_rgba(
    bytes: &[u8],
    format: Option<ImageFormat>,
) -> Result<(u32, u32, Vec<u8>), String> {
    let image = match format {
        Some(format) => image::load_from_memory_with_format(bytes, format),
        None => image::load_from_memory(bytes),
    }
    .map_err(|e| e.to_string())?;
    let rgba = image.to_rgba8();
    Ok((rgba.width(), rgba.height(), rgba.into_raw()))
}

/// Compares a decoded WebP with its source image and returns a one-line detail.
///
/// A lossless output must equal the source in every pixel that can be seen (a fully transparent pixel's colour
/// is not compared). A lossy output must keep [`MIN_LOSSY_PSNR_DB`].
///
/// # Errors
///
/// If either image does not decode, the sizes differ, or the fidelity is below the bar.
pub fn compare_images(source: &[u8], webp: &[u8], lossless: bool) -> Result<String, String> {
    let (width, height, original) = decode_rgba(source, None)?;
    let (out_width, out_height, converted) = decode_rgba(webp, Some(ImageFormat::WebP))?;
    if (width, height) != (out_width, out_height) {
        return Err(format!(
            "size {width}x{height} became {out_width}x{out_height}"
        ));
    }
    let mut squared_error = 0.0_f64;
    let mut differing = 0_usize;
    let (original_pixels, _) = original.as_chunks::<4>();
    let (converted_pixels, _) = converted.as_chunks::<4>();
    for (a, b) in original_pixels.iter().zip(converted_pixels) {
        let invisible = a[3] == 0 && b[3] == 0;
        if invisible {
            continue;
        }
        if a != b {
            differing += 1;
        }
        for (x, y) in a.iter().zip(b) {
            let delta = f64::from(*x) - f64::from(*y);
            squared_error += delta * delta;
        }
    }
    if lossless {
        return if differing == 0 {
            Ok(format!("{width}x{height}, every visible pixel equal"))
        } else {
            Err(format!("{differing} pixels differ after a lossless encode"))
        };
    }
    let samples = f64::from(width) * f64::from(height) * 4.0;
    let psnr = if squared_error == 0.0 {
        f64::INFINITY
    } else {
        10.0 * (255.0_f64 * 255.0 / (squared_error / samples)).log10()
    };
    if psnr >= MIN_LOSSY_PSNR_DB {
        Ok(format!("{width}x{height}, PSNR {psnr:.1} dB"))
    } else {
        Err(format!("PSNR {psnr:.1} dB is below {MIN_LOSSY_PSNR_DB} dB"))
    }
}

/// What decoding an Ogg Vorbis stream to its end found.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct OggInfo {
    /// Channels.
    pub channels: u8,
    /// Sample rate in Hz.
    pub sample_rate: u32,
    /// Duration in seconds.
    pub seconds: f64,
}

/// The largest Vorbis block (samples): a decoder that does not trim the final packet returns up to one block more
/// than the last page's granule position says, and some encoders (ffmpeg's libvorbis) write a granule up to one
/// block past what a decoder returns.
const MAX_BLOCK: u64 = 8192;

/// Decodes every packet of an Ogg Vorbis stream and compares the sample count with the last page's granule
/// position.
///
/// # Errors
///
/// If the stream is not Ogg Vorbis, a packet does not decode, it holds no samples, or the decoded length
/// disagrees with the granule position.
pub fn decode_ogg(bytes: &[u8]) -> Result<OggInfo, String> {
    let mut reader = PacketReader::new(Cursor::new(bytes));
    let mut header = |what: &str| -> Result<Vec<u8>, String> {
        reader
            .read_packet()
            .map_err(|e| format!("{what} header: {e}"))?
            .map(|packet| packet.data)
            .ok_or_else(|| format!("missing {what} header"))
    };
    let ident = read_header_ident(&header("identification")?)
        .map_err(|e| format!("identification header: {e}"))?;
    let _comment =
        read_header_comment(&header("comment")?).map_err(|e| format!("comment header: {e}"))?;
    let setup = read_header_setup(
        &header("setup")?,
        ident.audio_channels,
        (ident.blocksize_0, ident.blocksize_1),
    )
    .map_err(|e| format!("setup header: {e}"))?;
    let mut window = PreviousWindowRight::new();
    let mut frames = 0_u64;
    let mut granule = 0_u64;
    while let Some(packet) = reader.read_packet().map_err(|e| e.to_string())? {
        let decoded: Vec<Vec<i16>> = read_audio_packet(&ident, &setup, &packet.data, &mut window)
            .map_err(|e| format!("audio packet: {e}"))?;
        frames += decoded.first().map_or(0, |channel| channel.len() as u64);
        if packet.last_in_page() {
            granule = packet.absgp_page();
        }
    }
    if frames == 0 || ident.audio_sample_rate == 0 {
        return Err("no samples decoded".to_owned());
    }
    if frames.abs_diff(granule) > MAX_BLOCK {
        return Err(format!(
            "decoded {frames} samples but the last granule position is {granule}"
        ));
    }
    #[expect(
        clippy::cast_precision_loss,
        reason = "a duration for display; frame counts are far below 2^52"
    )]
    let seconds = frames as f64 / f64::from(ident.audio_sample_rate);
    Ok(OggInfo {
        channels: ident.audio_channels,
        sample_rate: ident.audio_sample_rate,
        seconds,
    })
}

/// What the structure of a binary glTF holds.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct GlbInfo {
    /// Node count.
    pub nodes: usize,
    /// Mesh count.
    pub meshes: usize,
    /// Animation names, in file order.
    pub animations: Vec<String>,
    /// Material count.
    pub materials: usize,
    /// Materials with a base colour texture.
    pub textured: usize,
    /// Embedded images, decoded as WebP or checked for the KTX2 identifier.
    pub images: usize,
}

/// A JSON number as a `usize`, `None` when absent, negative or too large.
fn size(value: Option<&Value>) -> Option<usize> {
    value?.as_u64().and_then(|n| usize::try_from(n).ok())
}

/// Reads a little-endian `u32` at `at`.
fn word(bytes: &[u8], at: usize) -> Option<u32> {
    let end = at.checked_add(4)?;
    Some(u32::from_le_bytes(bytes.get(at..end)?.try_into().ok()?))
}

/// Checks a `.glb`: container header and lengths, JSON chunk, every buffer view inside the binary chunk, every
/// embedded image decodable.
///
/// # Errors
///
/// With the first structural problem found.
pub fn check_glb(bytes: &[u8]) -> Result<GlbInfo, String> {
    if word(bytes, 0) != Some(0x4654_6C67) || word(bytes, 4) != Some(2) {
        return Err("not a glTF 2 binary (magic or version)".to_owned());
    }
    if word(bytes, 8).map(u64::from) != Some(bytes.len() as u64) {
        return Err("header length differs from the file size".to_owned());
    }
    let json_length = word(bytes, 12).ok_or("truncated JSON chunk header")? as usize;
    if word(bytes, 16) != Some(0x4E4F_534A) {
        return Err("first chunk is not JSON".to_owned());
    }
    let json_end = 20_usize
        .checked_add(json_length)
        .ok_or("JSON chunk length overflows")?;
    let json: Value =
        serde_json::from_slice(bytes.get(20..json_end).ok_or("JSON chunk past the end")?)
            .map_err(|e| format!("JSON chunk: {e}"))?;
    let binary_length = word(bytes, json_end).ok_or("missing BIN chunk")? as usize;
    if word(bytes, json_end + 4) != Some(0x004E_4942) {
        return Err("second chunk is not BIN".to_owned());
    }
    let binary = bytes
        .get(json_end + 8..json_end + 8 + binary_length)
        .ok_or("BIN chunk past the end")?;
    if json.pointer("/asset/version").and_then(Value::as_str) != Some("2.0") {
        return Err("asset.version is not 2.0".to_owned());
    }
    let list = |name: &str| {
        json.get(name)
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default()
    };
    let views = list("bufferViews");
    let mut ranges = Vec::new();
    for (number, view) in views.iter().enumerate() {
        let offset = size(view.get("byteOffset")).unwrap_or(0);
        let length =
            size(view.get("byteLength")).ok_or("bufferView without a usable byteLength")?;
        let end = offset.checked_add(length).ok_or("bufferView overflows")?;
        let slice = binary
            .get(offset..end)
            .ok_or_else(|| format!("bufferView {number} is outside the BIN chunk"))?;
        ranges.push(slice);
    }
    let mut images = 0;
    for (number, image) in list("images").iter().enumerate() {
        let view = image
            .get("bufferView")
            .and_then(Value::as_u64)
            .ok_or_else(|| format!("image {number} has no bufferView"))?;
        let data = usize::try_from(view)
            .ok()
            .and_then(|v| ranges.get(v))
            .ok_or_else(|| format!("image {number}: bad bufferView"))?;
        match image.get("mimeType").and_then(Value::as_str) {
            Some("image/ktx2") => {
                if !data.starts_with(b"\xABKTX 20\xBB\r\n\x1A\n") {
                    return Err(format!("image {number}: invalid KTX2 identifier"));
                }
            }
            Some("image/webp") => {
                let _ = decode_rgba(data, Some(ImageFormat::WebP))
                    .map_err(|e| format!("image {number}: {e}"))?;
            }
            _ => return Err(format!("image {number}: unsupported mimeType")),
        }
        images += 1;
    }
    let materials = list("materials");
    let textured = materials
        .iter()
        .filter(|material| {
            material
                .pointer("/pbrMetallicRoughness/baseColorTexture")
                .is_some()
        })
        .count();
    Ok(GlbInfo {
        nodes: list("nodes").len(),
        meshes: list("meshes").len(),
        animations: list("animations")
            .iter()
            .map(|a| {
                a.get("name")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned()
            })
            .collect(),
        materials: materials.len(),
        textured,
        images,
    })
}
