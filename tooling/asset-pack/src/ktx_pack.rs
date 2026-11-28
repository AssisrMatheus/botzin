//! Builds KTX2 images and glTF copies from the validated WebP pack (ADR 0016).

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

use serde_json::{Value, json};

use crate::encode_ktx2::{self, Settings};
use crate::fingerprint::{FingerprintManifest, KtxGlbAction, ktx_glb_action, sha256_hex};
use crate::outcome::{Entry, Outcome, RECONVERTED_NOTE};
use crate::paths::{Kind, os_path};

/// Output of the KTX conversion, for the build report.
#[derive(Default)]
pub struct Report {
    /// Output lines, including fallbacks.
    pub lines: Vec<String>,
    /// Total generated KTX2 bytes, including embedded images.
    pub bytes: usize,
}

/// Reads a GLB word without assuming valid offsets.
fn word(bytes: &[u8], offset: usize) -> Result<usize, String> {
    let end = offset.checked_add(4).ok_or("GLB offset overflow")?;
    let word: [u8; 4] = bytes
        .get(offset..end)
        .ok_or("truncated GLB")?
        .try_into()
        .map_err(|_| "truncated GLB")?;
    usize::try_from(u32::from_le_bytes(word)).map_err(|e| e.to_string())
}

/// Splits a GLB into its JSON document and binary chunk.
fn split_glb(bytes: &[u8]) -> Result<(Value, &[u8]), String> {
    if word(bytes, 0)? != 0x4654_6c67
        || word(bytes, 4)? != 2
        || word(bytes, 8)? != bytes.len()
        || word(bytes, 16)? != 0x4e4f_534a
    {
        return Err("invalid GLB header".into());
    }
    let end = 20_usize
        .checked_add(word(bytes, 12)?)
        .ok_or("JSON overflow")?;
    let json = serde_json::from_slice(bytes.get(20..end).ok_or("truncated JSON")?)
        .map_err(|e| format!("GLB JSON: {e}"))?;
    if word(bytes, end + 4)? != 0x004e_4942 {
        return Err("missing GLB BIN chunk".into());
    }
    let start = end.checked_add(8).ok_or("BIN offset overflow")?;
    let finish = start
        .checked_add(word(bytes, end)?)
        .ok_or("BIN length overflow")?;
    if finish != bytes.len() {
        return Err("invalid BIN length".into());
    }
    Ok((json, bytes.get(start..finish).ok_or("truncated BIN")?))
}

/// Extracts a checked buffer view from the binary chunk.
fn view<'a>(json: &Value, binary: &'a [u8], index: usize) -> Result<&'a [u8], String> {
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

/// Returns whether a WebP contains a lossless VP8L image chunk.
fn lossless_webp(data: &[u8]) -> bool {
    if data.get(..4) != Some(b"RIFF") || data.get(8..12) != Some(b"WEBP") {
        return false;
    }
    let mut offset = 12_usize;
    while let (Some(kind), Ok(length)) = (
        data.get(offset..offset.saturating_add(4)),
        word(data, offset.saturating_add(4)),
    ) {
        if kind == b"VP8L" {
            return true;
        }
        if kind == b"VP8 " {
            return false;
        }
        let Some(next) = offset
            .checked_add(8)
            .and_then(|v| v.checked_add(length))
            .and_then(|v| v.checked_add(length % 2))
        else {
            break;
        };
        if next > data.len() {
            break;
        }
        offset = next;
    }
    false
}

/// Finds the source bitmap as the DTS converter does: case-insensitive, next to the shape.
fn original_image(directory: &Path, name: &str) -> Result<Vec<u8>, String> {
    let stem = name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(name)
        .to_ascii_lowercase();
    let names = fs::read_dir(directory)
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    for ext in ["", ".png", ".jpg", ".jpeg", ".bmp", ".gif", ".tga"] {
        let candidate = format!("{stem}{ext}");
        if let Some(entry) = names.iter().find(|entry| {
            entry
                .file_name()
                .to_string_lossy()
                .eq_ignore_ascii_case(&candidate)
        }) {
            return fs::read(entry.path()).map_err(|e| e.to_string());
        }
    }
    Err(format!(
        "source image {name} not found in {}",
        directory.display()
    ))
}

/// Whether any texture referencing the image repeats on either axis (glTF defaults to repeat).
fn repeats(json: &Value, image_index: usize) -> bool {
    json.get("textures")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|texture| {
            texture
                .pointer("/extensions/EXT_texture_webp/source")
                .and_then(Value::as_u64)
                .and_then(|n| usize::try_from(n).ok())
                == Some(image_index)
        })
        .any(|texture| {
            let sampler = texture
                .get("sampler")
                .and_then(Value::as_u64)
                .and_then(|n| usize::try_from(n).ok())
                .and_then(|n| json.get("samplers")?.as_array()?.get(n));
            ["wrapS", "wrapT"].into_iter().any(|axis| {
                sampler
                    .and_then(|s| s.get(axis))
                    .and_then(Value::as_u64)
                    .unwrap_or(10497)
                    != 33071
            })
        })
}

/// Writes a chunk-aligned GLB with rewritten JSON and binary data.
fn assemble(json: &Value, binary: &[u8]) -> Result<Vec<u8>, String> {
    let mut document = serde_json::to_vec(json).map_err(|e| e.to_string())?;
    while document.len() % 4 != 0 {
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
    for n in [
        0x4654_6c67_u32,
        2,
        u32::try_from(length).map_err(|e| e.to_string())?,
        u32::try_from(document.len()).map_err(|e| e.to_string())?,
        0x4e4f_534a,
    ] {
        output.extend_from_slice(&n.to_le_bytes());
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

/// Adds an extension once to one of the glTF extension arrays.
fn extension(json: &mut Value, field: &str, name: &str) -> Result<(), String> {
    let object = json.as_object_mut().ok_or("GLB JSON is not an object")?;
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

/// Updates texture extension references after image conversion.
fn rewrite_extensions(document: &mut Value, converted: &BTreeSet<usize>) -> Result<(), String> {
    let mut remaining_webp = false;
    if let Some(textures) = document.get_mut("textures").and_then(Value::as_array_mut) {
        for texture in textures {
            let image_index = texture
                .pointer("/extensions/EXT_texture_webp/source")
                .and_then(Value::as_u64)
                .and_then(|n| usize::try_from(n).ok());
            if let Some(index) = image_index {
                if converted.contains(&index) {
                    let extensions = texture
                        .get_mut("extensions")
                        .and_then(Value::as_object_mut)
                        .ok_or("missing texture extensions")?;
                    let _ = extensions.remove("EXT_texture_webp");
                    let _ = extensions.insert("KHR_texture_basisu".into(), json!({"source":index}));
                } else {
                    remaining_webp = true;
                }
            }
        }
    }
    if !converted.is_empty() {
        extension(document, "extensionsUsed", "KHR_texture_basisu")?;
        extension(document, "extensionsRequired", "KHR_texture_basisu")?;
    }
    if !remaining_webp {
        for field in ["extensionsUsed", "extensionsRequired"] {
            if let Some(values) = document.get_mut(field).and_then(Value::as_array_mut) {
                values.retain(|v| v.as_str() != Some("EXT_texture_webp"));
            }
        }
    }
    Ok(())
}

/// Collects buffer-view references, including sparse accessors and extension objects.
fn referenced_views(value: &Value, used: &mut BTreeSet<usize>) {
    match value {
        Value::Object(object) => {
            if let Some(index) = object
                .get("bufferView")
                .and_then(Value::as_u64)
                .and_then(|n| usize::try_from(n).ok())
            {
                let _ = used.insert(index);
            }
            for value in object.values() {
                referenced_views(value, used);
            }
        }
        Value::Array(values) => {
            for value in values {
                referenced_views(value, used);
            }
        }
        _ => {}
    }
}

/// Compacts buffer views after replacement; unused WebP views become one-byte placeholders, keeping indices stable.
fn compact_views(document: &mut Value, binary: &[u8]) -> Result<Vec<u8>, String> {
    let mut used = BTreeSet::new();
    referenced_views(document, &mut used);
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
            packed.extend_from_slice(view(document, binary, index)?);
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

/// Rewrites a validated WebP GLB, appending compressed image buffer views and retaining WebP exceptions.
fn convert_glb(
    ktx: &Path,
    glb: &[u8],
    original_dir: &Path,
    scratch: &Path,
    report: &mut Report,
    label: &str,
) -> Result<Vec<u8>, String> {
    let (mut document, binary) = split_glb(glb)?;
    let images = document
        .get("images")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut bin = binary.to_vec();
    let mut converted = BTreeSet::new();
    for (index, image) in images.iter().enumerate() {
        let view_index = image
            .get("bufferView")
            .and_then(Value::as_u64)
            .and_then(|n| usize::try_from(n).ok())
            .ok_or("image without bufferView")?;
        let data = view(&document, binary, view_index)?;
        let source = if lossless_webp(data) {
            data.to_vec()
        } else {
            original_image(
                original_dir,
                image
                    .get("name")
                    .and_then(Value::as_str)
                    .ok_or("lossy image without name")?,
            )?
        };
        let encoded = encode_ktx2::encode(
            ktx,
            &source,
            Settings {
                raw: false,
                repeat: repeats(&document, index),
            },
            scratch,
        )
        .map_err(|error| format!("{label} image {index}: {error}"))?;
        let Some((bytes, psnr)) = encoded else {
            let reason = encode_ktx2::fallback_reason(&source)?;
            report
                .lines
                .push(format!("{label} image {index}: WebP fallback ({reason})"));
            continue;
        };
        while !bin.len().is_multiple_of(4) {
            bin.push(0);
        }
        let offset = bin.len();
        bin.extend_from_slice(&bytes);
        let views = document
            .get_mut("bufferViews")
            .and_then(Value::as_array_mut)
            .ok_or("missing bufferViews")?;
        let new_view = views.len();
        views.push(json!({"buffer": 0, "byteOffset": offset, "byteLength": bytes.len()}));
        let target = document
            .get_mut("images")
            .and_then(Value::as_array_mut)
            .and_then(|a| a.get_mut(index))
            .and_then(Value::as_object_mut)
            .ok_or("missing image")?;
        let _ = target.insert("bufferView".into(), json!(new_view));
        let _ = target.insert("mimeType".into(), json!("image/ktx2"));
        let _ = converted.insert(index);
        report.bytes += bytes.len();
        report.lines.push(format!(
            "{label} image {index}: {} bytes, PSNR {psnr:.2} dB",
            bytes.len()
        ));
    }
    rewrite_extensions(&mut document, &converted)?;
    let bin = compact_views(&mut document, &bin)?;
    let buffer = document
        .get_mut("buffers")
        .and_then(Value::as_array_mut)
        .and_then(|a| a.first_mut())
        .and_then(Value::as_object_mut)
        .ok_or("missing GLB buffer")?;
    let _ = buffer.insert("byteLength".into(), json!(bin.len()));
    assemble(&document, &bin)
}

/// Writes a generated file, or checks it is identical to the first pass.
fn write_output(path: &Path, bytes: &[u8], repeat: bool) -> Result<(), String> {
    if repeat {
        let previous = fs::read(path).map_err(|e| format!("{}: {e}", path.display()))?;
        if previous != bytes {
            return Err(format!(
                "{}: non-repeatable KTX output (ADR 0016 R6)",
                path.display()
            ));
        }
        Ok(())
    } else {
        fs::write(path, bytes).map_err(|e| format!("{}: {e}", path.display()))
    }
}

/// Keeps the entries an earlier build of other missions left in the manifest.
///
/// A build lists only the textures of the missions it was given, but the KTX2 files of earlier builds stay on disk, so
/// a manifest that forgot them made the dev server refuse every other mission ("texture missing from KTX2 manifest").
/// An earlier entry is kept only when the file it selects still exists; this build's own entries win. Idempotent, so
/// the repeat pass writes the same bytes.
fn merge_manifest(
    path: &Path,
    out: &Path,
    mut textures: BTreeMap<String, String>,
) -> BTreeMap<String, String> {
    let Ok(bytes) = fs::read(path) else {
        return textures;
    };
    let Ok(Value::Object(root)) = serde_json::from_slice::<Value>(&bytes) else {
        return textures;
    };
    let Some(Value::Object(previous)) = root.get("textures") else {
        return textures;
    };
    for (key, value) in previous {
        if let Some(selected) = value.as_str()
            && !textures.contains_key(key)
            && os_path(out, selected).is_file()
        {
            let _ = textures.insert(key.clone(), selected.to_owned());
        }
    }
    textures
}

/// Replaces the `.glb` extension of a `/`-separated output path with `.ktx2.glb`.
fn ktx2_glb_output(output: &str) -> String {
    let stem = output.strip_suffix(".glb").unwrap_or(output);
    format!("{stem}.ktx2.glb")
}

/// Planned KTX2 rebuild decision for one shape's `.glb` -> `.ktx2.glb`.
struct ShapeKtxPlan {
    /// Whether the `.ktx2.glb` is missing, stale, or up to date.
    action: KtxGlbAction,
    /// Relative `/`-separated `.ktx2.glb` output path.
    ktx2_output: String,
    /// SHA-256 of the source `.glb` bytes on disk.
    glb_sha256: String,
}

/// Computes the `.ktx2.glb` build/rebuild/skip plan for every converted shape in `entries`.
fn plan_shape_ktx(
    out: &Path,
    manifest: &FingerprintManifest,
    entries: &[Entry],
) -> Result<BTreeMap<String, ShapeKtxPlan>, String> {
    let mut plans = BTreeMap::new();
    for entry in entries {
        if entry.asset.kind != Kind::Shape || entry.asset.source.is_none() {
            continue;
        }
        let Outcome::Converted { output, detail } = &entry.outcome else {
            continue;
        };
        let glb_path = os_path(out, output);
        let glb_bytes = fs::read(&glb_path).map_err(|e| format!("{}: {e}", glb_path.display()))?;
        let glb_sha256 = sha256_hex(&glb_bytes);
        let ktx2_output = ktx2_glb_output(output);
        let ktx2_path = os_path(out, &ktx2_output);
        let glb_reconverted = detail.contains(RECONVERTED_NOTE);
        let action = ktx_glb_action(
            ktx2_path.is_file(),
            glb_reconverted,
            manifest.ktx2(&ktx2_output),
            &glb_sha256,
        );
        let _ = plans.insert(
            output.clone(),
            ShapeKtxPlan {
                action,
                ktx2_output,
                glb_sha256,
            },
        );
    }
    Ok(plans)
}

/// Shared paths and shape plans for one KTX2 build.
struct BuildContext<'a> {
    /// KTX-Software executable.
    ktx: &'a Path,
    /// Source assets root (`work/assets`).
    assets: &'a Path,
    /// Output root (`work/converted`).
    out: &'a Path,
    /// Scratch directory for temporary files.
    scratch: &'a Path,
    /// Per-shape KTX2 rebuild plans keyed by `.glb` output path.
    shape_plans: &'a BTreeMap<String, ShapeKtxPlan>,
}

/// Runs one encoding pass, comparing output against the first pass when requested.
fn build_once<F>(
    ctx: &BuildContext<'_>,
    entries: &[Entry],
    repeat_pass: bool,
    encode_shape: &F,
) -> Result<Report, String>
where
    F: Fn(&[u8], &Path, &mut Report, &str) -> Result<Vec<u8>, String>,
{
    let mut report = Report::default();
    let mut textures = BTreeMap::new();
    for entry in entries {
        let Some(source) = entry.asset.source.as_deref() else {
            continue;
        };
        let Outcome::Converted { output, .. } = &entry.outcome else {
            continue;
        };
        let path = os_path(ctx.out, output);
        match entry.asset.kind {
            Kind::Image => {
                let original = fs::read(os_path(ctx.assets, source)).map_err(|e| e.to_string())?;
                let raw = encode_ktx2::is_raw_texture(source);
                let repeat = !source.to_ascii_lowercase().contains("/skies/");
                let dest = path.with_extension("ktx2");
                if let Some((bytes, psnr)) =
                    encode_ktx2::encode(ctx.ktx, &original, Settings { raw, repeat }, ctx.scratch)
                        .map_err(|error| format!("{source}: {error}"))?
                {
                    write_output(&dest, &bytes, repeat_pass)?;
                    let key = output.strip_suffix(".webp").ok_or("expected WebP output")?;
                    let _ = textures.insert(output.clone(), format!("{key}.ktx2"));
                    report.bytes += bytes.len();
                    report.lines.push(format!(
                        "{source}: {} bytes, PSNR {psnr:.2} dB",
                        bytes.len()
                    ));
                } else {
                    if dest.exists() {
                        if repeat_pass {
                            return Err(format!(
                                "{}: fallback changed on repeat (ADR 0016 R6)",
                                dest.display()
                            ));
                        }
                        fs::remove_file(&dest).map_err(|e| e.to_string())?;
                    }
                    let _ = textures.insert(output.clone(), output.clone());
                    let reason = encode_ktx2::fallback_reason(&original)?;
                    report
                        .lines
                        .push(format!("{source}: WebP fallback ({reason})"));
                }
            }
            Kind::Shape => {
                let plan = ctx
                    .shape_plans
                    .get(output)
                    .ok_or_else(|| format!("{source}: missing KTX2 plan"))?;
                if plan.action == KtxGlbAction::Skip {
                    report
                        .lines
                        .push(format!("{source}: KTX2 GLB up to date (skipped)"));
                    continue;
                }
                let bytes = fs::read(&path).map_err(|e| e.to_string())?;
                let source_path = os_path(ctx.assets, source);
                let directory = source_path.parent().ok_or("shape has no directory")?;
                let result = encode_shape(&bytes, directory, &mut report, source)?;
                let _ = crate::check::check_glb(&result)
                    .map_err(|e| format!("{source}: structural check: {e}"))?;
                if plan.action == KtxGlbAction::RebuildChanged {
                    report
                        .lines
                        .push(format!("{source}: KTX2 GLB rebuilt (source .glb changed)"));
                }
                report.lines.push(format!("{source}: structural GLB check and embedded ktx validate PASS (dts-to-gltf verify rejects KHR_texture_basisu before validation)"));
                let mut dest: PathBuf = path.clone();
                let _ = dest.set_extension("ktx2.glb");
                write_output(&dest, &result, repeat_pass)?;
            }
            _ => {}
        }
    }
    let manifest_path = ctx.out.join("ktx2-manifest.json");
    let merged = merge_manifest(&manifest_path, ctx.out, textures);
    let manifest =
        serde_json::to_vec_pretty(&json!({"textures": merged})).map_err(|e| e.to_string())?;
    write_output(&manifest_path, &manifest, repeat_pass)?;
    Ok(report)
}

/// Runs the two-pass KTX2 build using `encode_shape` for shapes and persists updated `.ktx2.glb` fingerprints.
fn build_with<F>(
    ktx: &Path,
    assets: &Path,
    out: &Path,
    scratch: &Path,
    entries: &[Entry],
    encode_shape: F,
) -> Result<Report, String>
where
    F: Fn(&[u8], &Path, &mut Report, &str) -> Result<Vec<u8>, String>,
{
    let result = (|| {
        let mut manifest = FingerprintManifest::load(out);
        let shape_plans = plan_shape_ktx(out, &manifest, entries)?;
        let ctx = BuildContext {
            ktx,
            assets,
            out,
            scratch,
            shape_plans: &shape_plans,
        };
        let mut first = build_once(&ctx, entries, false, &encode_shape)?;
        let second = build_once(&ctx, entries, true, &encode_shape)?;
        if first.bytes != second.bytes || first.lines != second.lines {
            return Err("KTX2 report changed between builds (ADR 0016 R6)".into());
        }
        let mut updated = false;
        for plan in shape_plans.values() {
            if plan.action != KtxGlbAction::Skip {
                manifest.set_ktx2(plan.ktx2_output.clone(), plan.glb_sha256.clone());
                updated = true;
            }
        }
        if updated {
            manifest.save(out).map_err(|e| e.to_string())?;
        }
        first
            .lines
            .push("two KTX2 and KTX2 GLB builds byte-identical".into());
        Ok(first)
    })();
    let _ = fs::remove_dir_all(scratch);
    result
}

/// Produces KTX2 files and GLB copies, then rebuilds and compares every byte (ADR 0016 R6).
///
/// # Errors
///
/// If a source, encoder, output, or repeatability check fails.
pub fn build(
    ktx: &Path,
    assets: &Path,
    out: &Path,
    scratch: &Path,
    entries: &[Entry],
) -> Result<Report, String> {
    build_with(
        ktx,
        assets,
        out,
        scratch,
        entries,
        |glb, dir, report, label| convert_glb(ktx, glb, dir, scratch, report, label),
    )
}

#[cfg(test)]
mod tests {
    use super::{
        assemble, compact_views, lossless_webp, merge_manifest, repeats, rewrite_extensions,
        split_glb, view, write_output,
    };
    use serde_json::json;
    use std::collections::BTreeSet;

    #[test]
    fn a_later_build_keeps_the_earlier_missions_textures() {
        let dir = std::env::temp_dir().join(format!("asset-pack-merge-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("data/skies")).unwrap();
        std::fs::write(dir.join("data/skies/redsky_01.ktx2"), b"k").unwrap();
        std::fs::write(
            dir.join("ktx2-manifest.json"),
            br#"{"textures":{"data/skies/redsky_01.webp":"data/skies/redsky_01.ktx2","data/skies/gone.webp":"data/skies/gone.ktx2","data/skies/new.webp":"data/skies/old.webp"}}"#,
        )
        .unwrap();
        let mut fresh = std::collections::BTreeMap::new();
        let _ = fresh.insert(
            "data/skies/new.webp".to_owned(),
            "data/skies/new.ktx2".to_owned(),
        );
        let merged = merge_manifest(&dir.join("ktx2-manifest.json"), &dir, fresh);
        assert_eq!(merged.len(), 2);
        assert_eq!(merged["data/skies/new.webp"], "data/skies/new.ktx2");
        assert_eq!(
            merged["data/skies/redsky_01.webp"],
            "data/skies/redsky_01.ktx2"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn repeat_wins_when_multiple_samplers_use_one_image() {
        let mut document = json!({
            "textures": [
                {"sampler": 0, "extensions": {"EXT_texture_webp": {"source": 0}}},
                {"sampler": 1, "extensions": {"EXT_texture_webp": {"source": 0}}}
            ],
            "samplers": [{"wrapS":33071,"wrapT":33071},{"wrapS":10497,"wrapT":33071}]
        });
        assert!(repeats(&document, 0));
        document["samplers"][1]["wrapS"] = json!(33071);
        assert!(!repeats(&document, 0));
        let _ = document["samplers"][1]
            .as_object_mut()
            .unwrap()
            .remove("wrapS");
        assert!(repeats(&document, 0));
    }

    #[test]
    fn converted_and_fallback_images_keep_the_correct_required_extensions() {
        let mut document = json!({
            "extensionsUsed": ["EXT_texture_webp"], "extensionsRequired": ["EXT_texture_webp"],
            "textures": [
                {"extensions": {"EXT_texture_webp": {"source":0}}},
                {"extensions": {"EXT_texture_webp": {"source":1}}}
            ]
        });
        rewrite_extensions(&mut document, &BTreeSet::from([0])).unwrap();
        assert_eq!(
            document.pointer("/textures/0/extensions/KHR_texture_basisu/source"),
            Some(&json!(0))
        );
        assert_eq!(
            document.pointer("/textures/0/extensions/EXT_texture_webp"),
            None
        );
        assert_eq!(
            document.pointer("/textures/1/extensions/EXT_texture_webp/source"),
            Some(&json!(1))
        );
        assert_eq!(
            document["extensionsRequired"],
            json!(["EXT_texture_webp", "KHR_texture_basisu"])
        );
    }

    #[test]
    fn glb_round_trip_checks_lengths_and_view_bounds() {
        let document = json!({"bufferViews":[{"buffer":0,"byteOffset":1,"byteLength":2}]});
        let bytes = assemble(&document, &[7, 8, 9]).unwrap();
        let (decoded, bin) = split_glb(&bytes).unwrap();
        assert_eq!(view(&decoded, bin, 0).unwrap(), &[8, 9]);
        assert!(split_glb(&bytes[..bytes.len() - 1]).is_err());
        assert!(
            view(
                &json!({"bufferViews":[{"byteOffset":3,"byteLength":2}]}),
                bin,
                0
            )
            .is_err()
        );
    }

    #[test]
    fn compaction_preserves_referenced_views_and_discards_unused_image_data() {
        let mut document = json!({
            "bufferViews":[{"buffer":0,"byteOffset":0,"byteLength":4},
                           {"buffer":0,"byteOffset":4,"byteLength":4},
                           {"buffer":0,"byteOffset":8,"byteLength":4}],
            "accessors":[{"bufferView":0}], "images":[{"bufferView":2}]
        });
        let packed = compact_views(&mut document, b"meshwebpktx2").unwrap();
        assert_eq!(view(&document, &packed, 0).unwrap(), b"mesh");
        assert_eq!(view(&document, &packed, 2).unwrap(), b"ktx2");
        assert_eq!(view(&document, &packed, 1).unwrap(), &[0]);
    }

    #[test]
    fn repeatability_check_rejects_changed_bytes() {
        let dir = std::env::temp_dir().join(format!("botzin-ktx-repeat-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("image.ktx2");
        write_output(&path, b"first", false).unwrap();
        assert!(write_output(&path, b"first", true).is_ok());
        assert!(write_output(&path, b"other", true).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn detects_vp8l_after_extended_header() {
        let mut webp = b"RIFF\0\0\0\0WEBPVP8X\x02\0\0\0aaVP8L\x01\0\0\0x\0".to_vec();
        assert!(lossless_webp(&webp));
        webp.truncate(21);
        assert!(!lossless_webp(&webp));
    }

    /// A `.ktx2.glb` is built when missing, skipped when its `.glb` is unchanged, and rebuilt whenever its `.glb`
    /// bytes change or the shape was reconverted.
    #[test]
    fn shape_ktx2_glb_skips_unchanged_and_rebuilds_when_glb_changes() {
        use std::cell::Cell;
        use std::path::Path;

        use crate::outcome::{Entry, Outcome, RECONVERTED_NOTE};
        use crate::paths::Kind;
        use crate::plan::Asset;

        let dir = std::env::temp_dir().join(format!("botzin-ktx-shape-fp-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let (assets, out, scratch) = (dir.join("assets"), dir.join("out"), dir.join("scratch"));
        std::fs::create_dir_all(assets.join("data").join("shapes")).unwrap();
        std::fs::create_dir_all(out.join("data").join("shapes")).unwrap();
        std::fs::write(assets.join("data").join("shapes").join("bot.dts"), b"dts").unwrap();

        let glb_v1 = assemble(&json!({"asset":{"version":"2.0"}}), &[1, 2, 3, 4]).unwrap();
        let glb_v2 = assemble(&json!({"asset":{"version":"2.0"}}), &[5, 6, 7, 8]).unwrap();
        let glb_path = out.join("data").join("shapes").join("bot.glb");
        std::fs::write(&glb_path, &glb_v1).unwrap();

        let calls = Cell::new(0_usize);
        let run = |reconverted: bool| {
            calls.set(0);
            let entries = vec![Entry {
                asset: Asset {
                    kind: Kind::Shape,
                    install_path: "base/data/shapes/bot.dts".to_owned(),
                    source: Some("data/shapes/bot.dts".to_owned()),
                    cites: Vec::new(),
                    roots: vec!["root".to_owned()],
                    via: Vec::new(),
                    sequence_name: None,
                    part_of: None,
                },
                outcome: Outcome::Converted {
                    output: "data/shapes/bot.glb".to_owned(),
                    detail: if reconverted {
                        format!("ok; {RECONVERTED_NOTE}")
                    } else {
                        "ok".to_owned()
                    },
                },
            }];
            let encoder = |glb: &[u8], _dir: &Path, _report: &mut super::Report, _label: &str| {
                calls.set(calls.get() + 1);
                Ok(glb.to_vec())
            };
            super::build_with(Path::new("ktx"), &assets, &out, &scratch, &entries, encoder).unwrap()
        };

        // 1. Missing `.ktx2.glb` -> builds (two passes for ADR 0016 R6 repeatability).
        let report1 = run(false);
        assert_eq!(calls.get(), 2);
        assert!(
            out.join("data")
                .join("shapes")
                .join("bot.ktx2.glb")
                .is_file()
        );
        assert!(!report1.lines.iter().any(|l| l.contains("skipped")));

        // 2. Unchanged `.glb` -> skips (0 encoder calls).
        let report2 = run(false);
        assert_eq!(calls.get(), 0);
        assert!(
            report2
                .lines
                .iter()
                .any(|l| l.contains("up to date (skipped)"))
        );

        // 3. `.glb` bytes changed on disk -> rebuilds (two passes).
        std::fs::write(&glb_path, &glb_v2).unwrap();
        let report3 = run(false);
        assert_eq!(calls.get(), 2);
        assert!(
            report3
                .lines
                .iter()
                .any(|l| l.contains("rebuilt (source .glb changed)"))
        );
        assert_eq!(
            std::fs::read(out.join("data").join("shapes").join("bot.ktx2.glb")).unwrap(),
            glb_v2
        );

        // 4. `.glb` marked reconverted even with identical bytes -> rebuilds (two passes).
        let report4 = run(true);
        assert_eq!(calls.get(), 2);
        assert!(
            report4
                .lines
                .iter()
                .any(|l| l.contains("rebuilt (source .glb changed)"))
        );

        let _ = std::fs::remove_dir_all(&dir);
    }
}
