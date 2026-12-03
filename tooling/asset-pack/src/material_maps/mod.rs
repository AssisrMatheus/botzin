//! Material-map planning, content-addressed encoding and publication.
use std::collections::BTreeMap;
use std::fs;
use std::io::{self, Write};
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;

use asset_pack::reviewed_ktx::{Tier, parse_selections, target_dimensions};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

mod bindings;

#[cfg(test)]
mod tests;

/// CLI, filesystem and encoder errors share one diagnostic path.
type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

/// Hash of input bytes or encoded output.
fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

/// A distinct input and target size, deduplicated across materials and tiers.
struct Job {
    /// Portable manifest input checked against its digest before encoding.
    input: PathBuf,
    /// Target mip-zero dimensions.
    size: (u32, u32),
    /// Tangent-space XYZ channels require unit vector filtering.
    normal: bool,
}

/// Writes a sibling temporary file before publishing the new content.
fn publish(path: &Path, bytes: &[u8]) -> Result<()> {
    let tmp = path.with_extension(format!("tmp-{}", std::process::id()));
    fs::write(&tmp, bytes)?;
    fs::rename(tmp, path)?;
    Ok(())
}

/// Runs the pinned KTX encoder and verifies every new payload before publication.
// spec: docs/specs/game/engine/asset-bundles.md#optional-generated-material-maps
fn encode(ktx: &Path, job: &Job, dest: &Path) -> Result<()> {
    let tmp = dest.with_extension(format!("partial-{}", std::process::id()));
    let mut cmd = Command::new(ktx);
    let _ = cmd.args([
        "create",
        "--format",
        "R8G8B8_UNORM",
        "--assign-tf",
        "linear",
        "--assign-primaries",
        "none",
        "--assign-texcoord-origin",
        "top-left",
        "--encode",
        "uastc",
        "--uastc-quality",
        "1",
        "--threads",
        "1",
        "--zstd",
        "3",
        "--generate-mipmap",
        "--mipmap-filter",
        "box",
        "--width",
        &job.size.0.to_string(),
        "--height",
        &job.size.1.to_string(),
    ]);
    if job.normal {
        let _ = cmd.arg("--normalize");
    } else {
        let _ = cmd.args(["--input-swizzle", "rrr1"]);
    }
    let output = cmd.arg(&job.input).arg(&tmp).output()?;
    if !output.status.success() {
        return Err(format!(
            "{}: {}",
            job.input.display(),
            String::from_utf8_lossy(&output.stderr)
        )
        .into());
    }
    let output = Command::new(ktx).arg("validate").arg(&tmp).output()?;
    if !output.status.success() {
        return Err(format!(
            "{}: {}",
            tmp.display(),
            String::from_utf8_lossy(&output.stderr)
        )
        .into());
    }
    fs::rename(tmp, dest)?;
    Ok(())
}

/// Plans all distinct quality tiers for one recipe channel, validating its source digest.
fn channel(
    entry: &Value,
    name: &str,
    corpus: &Path,
    jobs: &mut BTreeMap<String, Job>,
) -> Result<BTreeMap<&'static str, String>> {
    let file = entry
        .get("file")
        .and_then(Value::as_str)
        .ok_or("missing channel file")?;
    if !Path::new(file)
        .components()
        .all(|part| matches!(part, Component::Normal(_)))
    {
        return Err(format!("invalid relative path: {file}").into());
    }
    let input = corpus.join(file);
    let expected = entry
        .get("sha256")
        .and_then(Value::as_str)
        .ok_or("missing channel digest")?;
    if digest(&fs::read(&input)?) != expected {
        return Err(format!("input SHA-256 mismatch: {file}").into());
    }
    let (width, height) = image::image_dimensions(&input)?;
    let normal = matches!(name, "normal" | "sobel");
    let kind = if normal { "xyz" } else { "scalar" };
    let mut tiers = BTreeMap::new();
    let mut previous = None;
    for tier in Tier::ALL {
        let size = target_dimensions(width, height, tier)?;
        if previous == Some(size) {
            continue;
        }
        previous = Some(size);
        let rel = format!(
            "material-maps/{kind}/{expected}.{}x{}.v1.ktx2",
            size.0, size.1
        );
        let _ = jobs.entry(rel.clone()).or_insert_with(|| Job {
            input: input.clone(),
            size,
            normal,
        });
        if tier == Tier::Low {
            let _ = tiers.insert("classic", rel.clone());
        }
        let _ = tiers.insert(tier.as_str(), rel);
    }
    Ok(tiers)
}

/// Validates cached outputs by SHA-256, rebuilding missing or damaged files.
fn bake_jobs(
    jobs: &BTreeMap<String, Job>,
    out: &Path,
    cache: &Path,
    ktx: &Path,
    workers: usize,
) -> Result<usize> {
    let entries: Vec<_> = jobs.iter().collect();
    let next = AtomicUsize::new(0);
    let built = AtomicUsize::new(0);
    for dir in ["xyz", "scalar"] {
        fs::create_dir_all(out.join("material-maps").join(dir))?;
    }
    fs::create_dir_all(cache)?;
    thread::scope(|scope| -> Result<()> {
        let mut handles = Vec::new();
        for _ in 0..workers {
            handles.push(scope.spawn(|| -> Result<()> {
                while let Some(&(rel, job)) = entries.get(next.fetch_add(1, Ordering::Relaxed)) {
                    let dest = out.join(rel);
                    let record = cache.join(digest(rel.as_bytes()));
                    if let (Ok(expected), Ok(bytes)) =
                        (fs::read_to_string(&record), fs::read(&dest))
                        && digest(&bytes) == expected
                    {
                        continue;
                    }
                    encode(ktx, job, &dest)?;
                    publish(&record, digest(&fs::read(&dest)?).as_bytes())?;
                    let _ = built.fetch_add(1, Ordering::Relaxed);
                }
                Ok(())
            }));
        }
        for handle in handles {
            handle.join().map_err(|_| "encode worker panicked")??;
        }
        Ok(())
    })?;
    Ok(built.into_inner())
}

/// Prunes outputs superseded by a new recipe after the replacement index has been published.
fn prune(out: &Path, jobs: &BTreeMap<String, Job>) -> Result<()> {
    for family in ["xyz", "scalar"] {
        let folder = format!("material-maps/{family}");
        for entry in fs::read_dir(out.join(&folder))? {
            let entry = entry?;
            let name = entry.file_name();
            let name = name.to_str().ok_or("non-UTF-8 material-map filename")?;
            if let Some((hash, _)) = name.split_once('.')
                && hash.len() == 64
                && hash.bytes().all(|b| b.is_ascii_hexdigit())
                && !jobs.contains_key(&format!("{folder}/{name}"))
                && entry.file_type()?.is_file()
            {
                fs::remove_file(entry.path())?;
            }
        }
    }
    Ok(())
}

/// Reads the portable recipe, verifies coverage against reviewed albedos and publishes the index last.
pub(super) fn run() -> Result<()> {
    let mut args = std::env::args_os().skip(1);
    let corpus = PathBuf::from(
        args.next()
            .ok_or("material-maps CORPUS [KTX [JOBS]] (run at repo root)")?,
    );
    if corpus == Path::new("--help") {
        writeln!(
            io::stdout(),
            "# material-maps\n\nFrom the repository root: material-maps <texture-upscale> [<ktx> [<jobs>]]\n\nUses KTX-Software 4.4.2 (default ktx on PATH) and four workers by default.\nExample: material-maps work/texture-upscale ktx 8"
        )?;
        return Ok(());
    }
    let ktx = PathBuf::from(args.next().unwrap_or_else(|| "ktx".into()));
    let workers = args
        .next()
        .map_or(Ok(4), |s| s.to_string_lossy().parse::<usize>())?;
    if workers == 0 || args.next().is_some() {
        return Err("expected positive JOBS and no extra arguments".into());
    }
    asset_pack::encode_ktx2::check_version(&ktx)?;
    let lock = fs::File::create("work/.material-maps.lock")?;
    lock.lock()?;
    let out = Path::new("work/converted");
    let selections = parse_selections(&fs::read_to_string(
        "docs/upscaling/reviewed-textures.jsonl",
    )?)?;
    let text = fs::read_to_string("docs/upscaling/reviewed-material-maps.jsonl")?;
    let mut jobs = BTreeMap::new();
    let mut sources = BTreeMap::new();
    for line in text.lines() {
        let row: Value = serde_json::from_str(line)?;
        let id = row
            .get("source")
            .and_then(Value::as_str)
            .and_then(|s| s.strip_prefix("game/base/"))
            .ok_or("invalid source")?
            .to_ascii_lowercase();
        if !selections.world.contains_key(&id) {
            return Err(format!("unreviewed source: {id}").into());
        }
        let mut channels = BTreeMap::new();
        for name in ["normal", "sobel", "roughness", "height"] {
            let entry = row
                .get(name)
                .ok_or_else(|| format!("{id}: missing {name}"))?;
            let _ = channels.insert(name, channel(entry, name, &corpus, &mut jobs)?);
        }
        if sources.insert(id.clone(), channels).is_some() {
            return Err(format!("duplicate source: {id}").into());
        }
    }
    if sources.len() != selections.world.len() {
        return Err("incomplete material-map recipes".into());
    }
    let (loose, models) = bindings::build(out, &selections.world)?;
    writeln!(
        io::stderr(),
        "Encoding {} distinct maps for {} sources",
        jobs.len(),
        sources.len()
    )?;
    let built = bake_jobs(
        &jobs,
        out,
        Path::new("work/.material-maps-cache"),
        &ktx,
        workers,
    )?;
    let index = json!({"version":1, "sources":sources, "loose":loose, "models":models});
    publish(
        &out.join("material-maps.json"),
        &serde_json::to_vec(&index)?,
    )?;
    prune(out, &jobs)?;
    writeln!(
        io::stdout(),
        "PASS {} sources, {} distinct files, {built} encoded",
        sources.len(),
        jobs.len()
    )?;
    Ok(())
}
