//! Run the complete chaiNNer comparison over a source asset tree.
// spec: docs/upscaling/upscaling.md#generating-the-sheets

mod batch;
mod inventory;
mod recipe;

use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use walkdir::WalkDir;

/// CLI usage and defaults.
const HELP: &str = "# texture-upscale\n\nExport all sheet options using chaiNNer 0.26.1.\n\ntexture-upscale --chainner <executable> --models <4x weights directory> --pbr <1x weights directory> [--source originals] [--output work/texture-upscale]\n\nExample: texture-upscale --chainner ./chainner --models ./models --pbr ./pbr/Models";

/// All paths are canonicalized before graph generation.
pub(crate) struct Args {
    /// Input tree containing original assets.
    source: PathBuf,
    /// Directory owning this export.
    output: PathBuf,
    /// Installed chaiNNer CLI.
    chainner: PathBuf,
    /// Upscaling weights.
    models: PathBuf,
    /// Material map weights.
    pbr: PathBuf,
}

/// Read path flags as native OS strings.
fn arguments() -> Result<Option<Args>> {
    let mut args = std::env::args_os().skip(1);
    let mut source = PathBuf::from("originals");
    let mut output = PathBuf::from("work/texture-upscale");
    let (mut chainner, mut models, mut pbr) = (None, None, None);
    while let Some(flag) = args.next() {
        if flag == "--help" || flag == "-h" {
            return Ok(None);
        }
        let path = PathBuf::from(args.next().context("missing path after flag")?);
        match flag.to_str() {
            Some("--source") => source = path,
            Some("--output") => output = path,
            Some("--chainner") => chainner = Some(path),
            Some("--models") => models = Some(path),
            Some("--pbr") => pbr = Some(path),
            _ => bail!("unknown flag {}", flag.display()),
        }
    }
    let source = source.canonicalize().context("open source tree")?;
    let chainner = chainner.context("--chainner is required")?.canonicalize()?;
    let models = models.context("--models is required")?.canonicalize()?;
    let pbr = pbr.context("--pbr is required")?.canonicalize()?;
    fs::create_dir_all(&output)?;
    let output = output.canonicalize()?;
    ensure!(
        !output.starts_with(&source) && !source.starts_with(&output),
        "source and output trees overlap"
    );
    Ok(Some(Args {
        source,
        output,
        chainner,
        models,
        pbr,
    }))
}

/// Hash one file without buffering the complete model in RAM.
fn file_hash(path: &Path) -> Result<String> {
    let mut hash = Sha256::new();
    let _bytes = io::copy(&mut File::open(path)?, &mut hash)?;
    Ok(format!("{:x}", hash.finalize()))
}

/// Fingerprint the actual bound graphs, backend executable and referenced model files.
fn engine_identity(args: &Args, scratch: &Path) -> Result<Value> {
    let mut inputs = std::collections::BTreeMap::new();
    let mut graphs = std::collections::BTreeMap::new();
    for &(recipe, _) in recipe::RECIPES {
        for tiles in [false, true] {
            let path = scratch.join("identity.chn");
            recipe::write(
                recipe,
                tiles,
                &args.source,
                &args.output,
                &args.models,
                &args.pbr,
                &path,
            )?;
            let graph: Value = serde_json::from_reader(File::open(&path)?)?;
            let _previous = graphs.insert(format!("{recipe}-{tiles}"), file_hash(&path)?);
            for node in graph
                .pointer("/content/nodes")
                .and_then(Value::as_array)
                .context("missing nodes")?
            {
                if node.pointer("/data/schemaId").and_then(Value::as_str)
                    == Some("chainner:pytorch:load_model")
                {
                    let weight = node
                        .pointer("/data/inputData/0")
                        .and_then(Value::as_str)
                        .context("missing model path")?;
                    if !inputs.contains_key(weight) {
                        let _previous = inputs.insert(
                            weight.to_owned(),
                            file_hash(Path::new(weight))
                                .with_context(|| format!("open model {weight}"))?,
                        );
                    }
                }
            }
        }
    }
    Ok(json!({"cli_sha256":file_hash(&args.chainner)?, "models":inputs, "graphs":graphs}))
}

/// Publish the inventory before inference. A different plan requires a separate export.
fn manifest(args: &Args, assets: &[inventory::Asset], scratch: &Path) -> Result<usize> {
    let mut entries = Vec::new();
    let mut total = 0;
    for asset in assets {
        let mut outputs = std::collections::BTreeMap::new();
        for method in recipe::RECIPES
            .iter()
            .flat_map(|(_, methods)| methods.iter().copied())
        {
            let _previous = outputs.insert(
                method,
                batch::export_path(Path::new(""), &asset.relative, method),
            );
        }
        total += outputs.len();
        entries.push(json!({"source":asset.relative, "sha256":asset.digest, "size":asset.size, "tiles":asset.tiles, "exports":outputs}));
    }
    let data = serde_json::to_vec_pretty(
        &json!({"schema":1, "engine":engine_identity(args,scratch)?, "assets":entries, "total_exports":total}),
    )?;
    let path = args.output.join("manifest.json");
    if path.exists() {
        ensure!(
            fs::read(path)? == data,
            "existing manifest differs from inputs, models or recipes; choose a fresh output directory"
        );
    } else {
        ensure!(
            !args.output.join("results").exists(),
            "results exist without their manifest; choose a fresh output directory"
        );
        let tmp = scratch.join("manifest.json");
        fs::write(&tmp, data)?;
        fs::rename(tmp, path)?;
    }
    Ok(total)
}

/// Record counts of published images independently of the child process.
fn status(output: &Path, total: usize, start: Instant, state: &str) -> Result<()> {
    let root = output.join("results");
    let mut done = 0;
    if root.exists() {
        for entry in WalkDir::new(root) {
            let entry = entry?;
            if entry.file_type().is_file()
                && entry.path().extension().is_some_and(|ext| ext == "png")
            {
                done += 1;
            }
        }
    }
    let complete = state != "PASS" || done == total;
    let state = if complete { state } else { "FAIL" };
    let timestamp = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
    let line = format!(
        "unix={timestamp} elapsed={}s {state} {done}/{total} exports",
        start.elapsed().as_secs()
    );
    writeln!(
        OpenOptions::new()
            .create(true)
            .append(true)
            .open(output.join("status.log"))?,
        "{line}"
    )?;
    writeln!(io::stderr(), "{line}")?;
    ensure!(complete, "incomplete export count");
    Ok(())
}

/// Hold the export lock throughout staging, resume, and status monitoring.
fn execute(args: &Args) -> Result<()> {
    let lock = File::create(args.output.join("job.lock"))?;
    lock.try_lock()
        .context("another process owns this export")?;
    let scratch = args.output.join(format!(
        ".stage-{}",
        SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos()
    ));
    fs::create_dir(&scratch)?;
    let assets = inventory::collect(&args.source, &scratch)?;
    ensure!(
        !assets.is_empty(),
        "no source images in {}",
        args.source.display()
    );
    let total = manifest(args, &assets, &scratch)?;
    let start = Instant::now();
    status(&args.output, total, start, "START")?;
    std::thread::scope(|scope| -> Result<()> {
        let (stop, receiver) = mpsc::channel::<()>();
        let monitor = scope.spawn(move || -> Result<()> {
            while receiver.recv_timeout(Duration::from_secs(600))
                == Err(mpsc::RecvTimeoutError::Timeout)
            {
                status(&args.output, total, start, "RUNNING")?;
            }
            Ok(())
        });
        let result = batch::run(args, &assets, &scratch);
        drop(stop);
        monitor
            .join()
            .map_err(|_| anyhow::anyhow!("status thread stopped unexpectedly"))??;
        status(
            &args.output,
            total,
            start,
            if result.is_ok() { "PASS" } else { "FAIL" },
        )?;
        result
    })?;
    fs::remove_dir_all(scratch)?;
    writeln!(
        io::stdout(),
        "# Texture upscale\n\nPASS {total} exports in {}",
        args.output.display()
    )?;
    Ok(())
}

/// Write CLI failures with their causal chain.
fn main() -> std::process::ExitCode {
    let result = arguments().and_then(|args| match args {
        Some(args) => execute(&args),
        None => Ok(writeln!(io::stdout(), "{HELP}")?),
    });
    if let Err(error) = result {
        let _ = writeln!(io::stderr(), "## Error\n{error:#}");
        std::process::ExitCode::FAILURE
    } else {
        std::process::ExitCode::SUCCESS
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    /// Every sheet cell has a unique output, including equal stems across folders and formats.
    #[test]
    fn matrix_has_distinct_export_names() {
        let methods: Vec<_> = recipe::RECIPES
            .iter()
            .flat_map(|(_, names)| *names)
            .collect();
        assert_eq!(methods.len(), 17);
        let paths: BTreeSet<_> = ["sky/black.jpg", "sky/black.png", "shapes/black.png"]
            .into_iter()
            .flat_map(|relative| {
                methods.iter().map(move |method| {
                    batch::export_path(Path::new("export"), Path::new(relative), method)
                })
            })
            .collect();
        assert_eq!(paths.len(), 51);
    }
}
