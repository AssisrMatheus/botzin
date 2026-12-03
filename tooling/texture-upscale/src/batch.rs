//! Runs each comparison graph over bounded batches and publishes verified exports.

use std::collections::BTreeMap;
use std::ffi::OsStr;
use std::fs::{self, File};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::Command;

use anyhow::{Context, Result, ensure};

use crate::inventory::Asset;
use crate::{Args, recipe};

/// Bound scratch usage and the work lost if a model stops halfway through its inputs.
const BATCH_SIZE: usize = 32;

/// One missing method and each source name that must receive its result.
struct Missing {
    /// Original chaiNNer save node's output directory.
    method: &'static str,
    /// Matching source paths that still need their verified export.
    exports: Vec<PathBuf>,
}

/// One content digest to process once in the current tiling class.
struct Pending<'a> {
    /// Representative source for equal input bytes.
    asset: &'a Asset,
    /// Only the missing results need to be published from the generated chain.
    missing: Vec<Missing>,
}

/// Names an exported full-resolution PNG with its original extension, scale and method.
pub(crate) fn export_path(output: &Path, relative: &Path, method: &str) -> PathBuf {
    let label = match method {
        "original_nearest" => "nearest-neighbour-reference",
        "m_realesrgan" => "RealESRGAN-x4plus",
        "m_pbrify_rplksr" => "PBRify-RPLKSRd-V3",
        "m_pbrify_dat2_v4" => "PBRify-UpscalerV4",
        "m_texture_dat2" => "TextureDAT2-otf",
        "m_ultrasharp_v2" => "UltraSharpV2",
        "v_rplksr_nopad" => "PBRify-RPLKSRd-V3-no-padding",
        "v_rplksr_sepalpha" => "PBRify-RPLKSRd-V3-separate-alpha",
        "b_rplksr_texdat_50" => "PBRify-RPLKSRd-V3-50pct_TextureDAT2-otf-50pct",
        "b_v4_texdat_50" => "PBRify-UpscalerV4-50pct_TextureDAT2-otf-50pct",
        "b_v4_lanczos_30" => "PBRify-UpscalerV4-70pct_Lanczos-30pct",
        "b_texdat_lanczos_30" => "TextureDAT2-otf-70pct_Lanczos-30pct",
        "pbr_normal_ai" => "PBRify-UpscalerV4_NormalV3",
        "pbr_roughness_ai" => "PBRify-UpscalerV4_RoughnessV2",
        "pbr_height_ai" => "PBRify-UpscalerV4_Height",
        "pbr_normal_sobel" => "PBRify-UpscalerV4_Sobel-normal",
        name => name,
    };
    let mut file = relative.file_name().unwrap_or_default().to_owned();
    file.push(format!("__4x__{label}.png"));
    output.join("results").join(relative.with_file_name(file))
}

/// Checks every pixel row and the PNG end marker before trusting a previous or new result.
fn verify(path: &Path, size: (u32, u32)) -> Result<()> {
    let mut options = png::DecodeOptions::default();
    options.set_ignore_checksums(false);
    let decoder = png::Decoder::new_with_options(BufReader::new(File::open(path)?), options);
    let mut reader = decoder.read_info()?;
    ensure!(
        (Some(reader.info().width), Some(reader.info().height))
            == (size.0.checked_mul(4), size.1.checked_mul(4)),
        "expected four times {} × {}, found {} × {}",
        size.0,
        size.1,
        reader.info().width,
        reader.info().height
    );
    while reader.next_row()?.is_some() {}
    reader.finish()?;
    Ok(())
}

/// Publishes a complete file atomically; a cross-device export uses a side-by-side copy.
fn publish(from: &Path, dest: &Path) -> Result<()> {
    fs::create_dir_all(dest.parent().context("export has no parent")?)?;
    let partial = dest.with_added_extension("partial");
    if partial.try_exists()? {
        fs::remove_file(&partial)?;
    }
    link_or_copy(from, &partial)?;
    // Windows needs an existing invalid export removed before renaming its replacement.
    if dest.try_exists()? {
        fs::remove_file(dest)?;
    }
    fs::rename(&partial, dest).with_context(|| format!("cannot publish {}", dest.display()))
}

/// Shares file data when the volume supports it, otherwise copies the bytes.
fn link_or_copy(from: &Path, to: &Path) -> Result<()> {
    if fs::hard_link(from, to).is_err() {
        let _bytes = fs::copy(from, to)
            .with_context(|| format!("cannot copy {} to {}", from.display(), to.display()))?;
    }
    Ok(())
}

/// Reuses one verified export across identical sources, recording any missing methods.
fn prepare<'a>(
    copies: &[&'a Asset],
    methods: &[&'static str],
    output: &Path,
) -> Result<Pending<'a>> {
    let asset = *copies.first().context("empty source group")?;
    let mut missing = Vec::new();
    for &method in methods {
        let mut donor = None;
        let mut exports = Vec::new();
        for copy in copies {
            let dest = export_path(output, &copy.relative, method);
            if dest.try_exists()? && verify(&dest, asset.size).is_ok() {
                if donor.is_none() {
                    donor = Some(dest);
                }
            } else {
                exports.push(dest);
            }
        }
        if let Some(from) = donor {
            for dest in exports {
                publish(&from, &dest)?;
            }
        } else {
            missing.push(Missing { method, exports });
        }
    }
    Ok(Pending { asset, missing })
}

/// Writes one verified result to its first source name, then shares it with local aliases.
fn publish_missing(group: &Pending<'_>, stage: &Path) -> Result<()> {
    for missing in &group.missing {
        let result = stage
            .join(missing.method)
            .join(format!("{}.png", group.asset.digest));
        verify(&result, group.asset.size).with_context(|| {
            format!(
                "invalid or missing {} for {}",
                missing.method,
                group.asset.relative.display()
            )
        })?;
        let (first, rest) = missing
            .exports
            .split_first()
            .context("no export destinations")?;
        publish(&result, first)?;
        for dest in rest {
            publish(first, dest)?;
        }
    }
    Ok(())
}

/// Runs one subprocess and checks the failure marker chaiNNer can emit on a successful exit.
fn execute(program: &Path, chain: &Path, log: &Path) -> Result<()> {
    let sink = File::create(log)?;
    let status = Command::new(program)
        // Electron sets this for its own helper processes. Inheriting it makes
        // chaiNNer ask Node.js to import "run" instead of opening the CLI.
        .env_remove("ELECTRON_RUN_AS_NODE")
        .arg("run")
        .arg(chain)
        .stdout(sink.try_clone()?)
        .stderr(sink)
        .status()
        .with_context(|| format!("cannot start {}", program.display()))?;
    ensure!(
        status.success(),
        "chaiNNer exited {status}; see {}",
        log.display()
    );
    let mut finished = false;
    for line in BufReader::new(File::open(log)?).split(b'\n') {
        let line = line?;
        let text = String::from_utf8_lossy(&line);
        ensure!(
            !text.contains("Error running nodes"),
            "chaiNNer node failed; see {}",
            log.display()
        );
        finished |= text.contains("› Done.");
    }
    ensure!(
        finished,
        "chaiNNer never reported completion; see {}",
        log.display()
    );
    Ok(())
}

/// Processes up to one batch of asset groups with the same wrap policy.
fn process(
    args: &Args,
    name: &str,
    tiles: bool,
    groups: &[Pending<'_>],
    batch: &Path,
    log: &Path,
) -> Result<()> {
    let input = batch.join("input");
    let output = batch.join("output");
    fs::create_dir_all(&input)?;
    fs::create_dir_all(&output)?;
    for item in groups {
        let extension = item.asset.path.extension().unwrap_or(OsStr::new("png"));
        let staged = input.join(&item.asset.digest).with_extension(extension);
        link_or_copy(&item.asset.path, &staged)?;
    }
    let chain = batch.join("batch.chn");
    recipe::write(
        name,
        tiles,
        &input,
        &output,
        &args.models,
        &args.pbr,
        &chain,
    )?;
    execute(&args.chainner, &chain, log)?;
    for group in groups {
        publish_missing(group, &output)?;
    }
    fs::remove_dir_all(batch)?;
    Ok(())
}

/// Executes all nine chains, grouping assets with identical bytes and padding behaviour.
/// Completed and interrupted invocations share the same validated export paths.
// spec: docs/upscaling/upscaling.md#generating-the-sheets
pub(crate) fn run(args: &Args, assets: &[Asset], scratch: &Path) -> Result<()> {
    let mut groups = BTreeMap::new();
    for asset in assets {
        groups
            .entry((asset.tiles, &asset.digest))
            .or_insert_with(Vec::new)
            .push(asset);
    }
    let token = scratch
        .file_name()
        .context("scratch directory needs a name")?;
    let logs = args.output.join("logs").join(token);
    fs::create_dir_all(&logs)?;
    for &(recipe, methods) in recipe::RECIPES {
        for tiles in [false, true] {
            let mut pending = Vec::new();
            for ((_, _digest), copies) in groups.iter().filter(|((wrap, _), _)| *wrap == tiles) {
                let item = prepare(copies, methods, &args.output)?;
                if !item.missing.is_empty() {
                    pending.push(item);
                }
            }
            let padding = if tiles { "wrap" } else { "no-pad" };
            for (i, chunk) in pending.chunks(BATCH_SIZE).enumerate() {
                let name = format!("{recipe}-{padding}-{:04}", i + 1);
                let log = logs.join(format!("{name}.log"));
                process(args, recipe, tiles, chunk, &scratch.join(&name), &log)
                    .with_context(|| format!("batch {name}, log {}", log.display()))?;
            }
        }
    }
    Ok(())
}
