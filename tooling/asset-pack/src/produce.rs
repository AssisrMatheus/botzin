//! Produces and checks every asset's output under the output root (`work/converted`).
//!
//! | Kind | Output | Check |
//! | --- | --- | --- |
//! | shape | `.glb` from `dts-to-gltf` (converted when missing or fingerprint changed) | container structure, then the Khronos validator on the listed shapes only (T-240) |
//! | animation | merged into its shape's `.glb` | the `.dsq` exists and the `.glb` holds at least as many animations |
//! | image | lossless WebP (lossy for JPEG) | decoded and compared with the source |
//! | sound | `.ogg` copied unchanged | decoded to the end |
//! | list | `.json` manifest of its textures | every texture is in the list of assets |
//! | terrain | none, read directly | parsed to the last byte by `botzin-terrain` |
//! | movie | `data/movies/<name>.json`, written by `asset-headers movie` (T-262) | decoded to the last byte by `@botzin/asset-headers` (`decodeMv`, T-013), then the JSON written |
//! | interior | `.glb` from `tooling/dif-to-gltf` (T-012, T-264) | container structure and embedded images, then `dif-to-gltf verify --only` (surface count read back) |

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use botzin_log::{Value, logger};
use image::ImageFormat;

use crate::check::{
    GlbInfo, check_glb, check_interior_glb, compare_images, decode_ogg, parse_wav_info,
};
use crate::encode::{LOSSY_QUALITY, LOSSY_QUALITY_LADDER, encode_webp_at};
use crate::error::PackError;
use crate::fingerprint::{
    FingerprintManifest, ShapeAction, converter_fingerprint, shape_action, shape_fingerprint,
};
use crate::outcome::{Entry, Outcome, RECONVERTED_NOTE};
use crate::paths::{Kind, join_virtual, os_path};
use crate::plan::{Asset, Plan};

/// The loader that reads a `.mv` directly (`packages/asset-headers`, T-013).
pub const MOVIE_LOADER: &str = "tooling/asset-headers/src/mv.ts (decodeMv, T-013)";
/// The source file of [`MOVIE_LOADER`], relative to the repository root.
const MOVIE_LOADER_FILE: &str = "tooling/asset-headers/src/mv.ts";
/// The loader that reads a `.ter` directly (`packages/terrain`, T-014).
pub const TERRAIN_LOADER: &str = "packages/terrain/src/terrain-wasm.ts (TerrainWasm, T-014)";

/// The shapes and `.dsq` files the plan lists, by folder: the file names `dts-to-gltf verify --only` checks, and the
/// source paths of the shapes the folder's check needs converted first (T-240).
type Listed = BTreeMap<String, (Vec<String>, Vec<String>)>;

/// Converted shapes by lower-case source path: the `.glb` path and what its structure holds.
type Glbs = BTreeMap<String, (String, GlbInfo)>;

/// Per-run shape conversion state: converter fingerprint, persisted manifest, per-shape actions, folder verdicts,
/// and parsed `.glb` info for animation checks.
struct ShapeState {
    /// SHA-256 over `tooling/dts-to-gltf/src/**` and `package.json`.
    converter_hash: String,
    /// Persisted shape fingerprints loaded from `shape-fingerprints.json`.
    manifest: FingerprintManifest,
    /// Whether any shape fingerprint was recorded or updated in this run.
    manifest_dirty: bool,
    /// Action taken for each shape source path already handled in this run.
    actions: BTreeMap<String, ShapeAction>,
    /// Folder -> `dts-to-gltf verify` verdict line.
    validated: BTreeMap<String, String>,
    /// Lower-case source path -> (`.glb` output path, parsed GLB info).
    glbs: Glbs,
}

/// The shape converter and validator, as a seam so tests need no Node.
pub trait ShapeTool {
    /// Converts one `.dts` into `output_root`, mirroring its layout under `work/assets`.
    ///
    /// # Errors
    ///
    /// If the tool cannot run or fails.
    fn convert(&self, shape: &Path, output_root: &Path) -> Result<(), PackError>;

    /// Verifies the `.glb` of the shapes named in `only` (file names of `.dts` and `.dsq` files in `input_dir`)
    /// against `output_dir`; the first line of its report. Files of `input_dir` that are not named are not checked.
    ///
    /// # Errors
    ///
    /// If the tool cannot run.
    fn verify(
        &self,
        input_dir: &Path,
        output_dir: &Path,
        only: &[String],
    ) -> Result<String, PackError>;
}

/// `tooling/dts-to-gltf`, run through `pnpm` from the repository root.
pub struct DtsToGltf {
    /// The repository root.
    pub root: PathBuf,
}

impl DtsToGltf {
    /// Runs `pnpm --filter @botzin/dts-to-gltf start <args>` and returns its standard output.
    fn run(&self, args: &[&str]) -> Result<String, PackError> {
        let program = if cfg!(windows) { "pnpm.cmd" } else { "pnpm" };
        let output = Command::new(program)
            .args(["--filter", "@botzin/dts-to-gltf", "start"])
            .args(args)
            .current_dir(&self.root)
            .output()
            .map_err(|e| PackError::Tool {
                tool: "dts-to-gltf".to_owned(),
                what: format!("cannot run {program}: {e}"),
            })?;
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    }
}

impl ShapeTool for DtsToGltf {
    fn convert(&self, shape: &Path, output_root: &Path) -> Result<(), PackError> {
        let shape = shape.to_string_lossy();
        let out = output_root.to_string_lossy();
        let report = self.run(&["convert", &shape, "--out", &out])?;
        if report.contains("converted: 1/1") {
            Ok(())
        } else {
            Err(PackError::Tool {
                tool: "dts-to-gltf".to_owned(),
                what: report.lines().take(6).collect::<Vec<_>>().join(" | "),
            })
        }
    }

    fn verify(
        &self,
        input_dir: &Path,
        output_dir: &Path,
        only: &[String],
    ) -> Result<String, PackError> {
        let input = input_dir.to_string_lossy();
        let out = output_dir.to_string_lossy();
        let mut args = vec!["verify", &*input, "--out", &*out];
        for name in only {
            args.push("--only");
            args.push(name);
        }
        let report = self.run(&args)?;
        report
            .lines()
            .find(|line| line.starts_with("PASS") || line.starts_with("FAIL"))
            .map(str::to_owned)
            .ok_or_else(|| PackError::Tool {
                tool: "dts-to-gltf".to_owned(),
                what: "verify printed no PASS or FAIL line".to_owned(),
            })
    }
}

/// The `.mv` decoder, as a seam so tests need no Bun.
pub trait MovieTool {
    /// Decodes one `.mv` to the last byte and returns what the decoder found (key counts and duration).
    ///
    /// # Errors
    ///
    /// If the tool cannot run, or the decoder rejects the file.
    fn decode(&self, movie: &Path) -> Result<String, PackError>;

    /// Writes the decoded movie as the JSON `packages/movie` plays to `target` (`asset-headers movie`, T-110).
    ///
    /// # Errors
    ///
    /// If the tool cannot run, or does not report a written file.
    fn write_json(&self, movie: &Path, target: &Path) -> Result<(), PackError>;
}

/// The interior converter and checker, as a seam so tests need no cargo.
pub trait InteriorTool {
    /// Converts one `.dif` into `output_dir`, as `<output_dir>/<stem>.glb`; the last line of its report.
    ///
    /// # Errors
    ///
    /// If the tool cannot run or reports a failure.
    fn convert(&self, dif: &Path, output_dir: &Path) -> Result<String, PackError>;

    /// Re-parses the `.dif` named `only` (a file name) under `input_dir` and checks its `.glb` under `output_dir` holds
    /// exactly the parsed surfaces; the last line of its report.
    ///
    /// # Errors
    ///
    /// If the tool cannot run.
    fn verify(&self, input_dir: &Path, output_dir: &Path, only: &str) -> Result<String, PackError>;
}

/// `tooling/dif-to-gltf`, run through `pnpm` from the repository root.
pub struct DifToGltf {
    /// The repository root.
    pub root: PathBuf,
}

impl DifToGltf {
    /// Runs `pnpm --filter @botzin/dif-to-gltf start <args>` and returns its standard output.
    fn run(&self, args: &[&str]) -> Result<String, PackError> {
        let program = if cfg!(windows) { "pnpm.cmd" } else { "pnpm" };
        let output = Command::new(program)
            .args(["--filter", "@botzin/dif-to-gltf", "start"])
            .args(args)
            .current_dir(&self.root)
            .output()
            .map_err(|e| PackError::Tool {
                tool: "dif-to-gltf".to_owned(),
                what: format!("cannot run {program}: {e}"),
            })?;
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    }
}

/// The last `PASS` or `FAIL` line of a `dif-to-gltf` report.
fn verdict_line(report: &str) -> Option<String> {
    report
        .lines()
        .rev()
        .find(|line| line.starts_with("PASS") || line.starts_with("FAIL"))
        .map(str::to_owned)
}

impl InteriorTool for DifToGltf {
    fn convert(&self, dif: &Path, output_dir: &Path) -> Result<String, PackError> {
        let report = self.run(&[
            "convert",
            &dif.to_string_lossy(),
            "--out",
            &output_dir.to_string_lossy(),
        ])?;
        match verdict_line(&report) {
            Some(line) if line.starts_with("PASS") && line.contains("1 file(s), 0 failed") => {
                Ok(line)
            }
            _ => Err(PackError::Tool {
                tool: "dif-to-gltf".to_owned(),
                what: report.lines().take(6).collect::<Vec<_>>().join(" | "),
            }),
        }
    }

    fn verify(&self, input_dir: &Path, output_dir: &Path, only: &str) -> Result<String, PackError> {
        let report = self.run(&[
            "verify",
            &input_dir.to_string_lossy(),
            &output_dir.to_string_lossy(),
            "--only",
            only,
        ])?;
        verdict_line(&report).ok_or_else(|| PackError::Tool {
            tool: "dif-to-gltf".to_owned(),
            what: "verify printed no PASS or FAIL line".to_owned(),
        })
    }
}

/// `tooling/asset-headers`, run through `pnpm` from the repository root; its `file` command calls `decodeMv`.
pub struct AssetHeaders {
    /// The repository root.
    pub root: PathBuf,
}

impl MovieTool for AssetHeaders {
    fn decode(&self, movie: &Path) -> Result<String, PackError> {
        let program = if cfg!(windows) { "pnpm.cmd" } else { "pnpm" };
        let output = Command::new(program)
            .args(["--filter", "@botzin/asset-headers", "start", "file"])
            .arg(movie)
            .current_dir(&self.root)
            .output()
            .map_err(|e| PackError::Tool {
                tool: "asset-headers".to_owned(),
                what: format!("cannot run {program}: {e}"),
            })?;
        let report = String::from_utf8_lossy(&output.stdout);
        movie_detail(&report).ok_or_else(|| PackError::Tool {
            tool: "asset-headers".to_owned(),
            what: report
                .lines()
                .find_map(|line| line.strip_prefix("what: "))
                .unwrap_or("it printed no decoded mv fields")
                .to_owned(),
        })
    }

    fn write_json(&self, movie: &Path, target: &Path) -> Result<(), PackError> {
        let report = self.write(movie, target)?;
        if report.contains("result: PASS") && target.is_file() {
            Ok(())
        } else {
            Err(PackError::Tool {
                tool: "asset-headers".to_owned(),
                what: report
                    .lines()
                    .find_map(|line| line.strip_prefix("what: "))
                    .unwrap_or("movie wrote no JSON")
                    .to_owned(),
            })
        }
    }
}

impl AssetHeaders {
    /// Runs `pnpm --filter @botzin/asset-headers start movie <movie> --out <target>` and returns its standard output.
    fn write(&self, movie: &Path, target: &Path) -> Result<String, PackError> {
        let program = if cfg!(windows) { "pnpm.cmd" } else { "pnpm" };
        let output = Command::new(program)
            .args(["--filter", "@botzin/asset-headers", "start", "movie"])
            .arg(movie)
            .arg("--out")
            .arg(target)
            .current_dir(&self.root)
            .output()
            .map_err(|e| PackError::Tool {
                tool: "asset-headers".to_owned(),
                what: format!("cannot run {program}: {e}"),
            })?;
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    }
}

/// What `asset-headers file` printed for a decoded `.mv`; `None` unless it is an `mv` with all three fields.
pub(crate) fn movie_detail(report: &str) -> Option<String> {
    let field = |name: &str| {
        report.lines().find_map(|line| {
            let cells: Vec<&str> = line.split('|').map(str::trim).collect();
            match cells.as_slice() {
                ["", key, value, ""] if *key == name => Some((*value).to_owned()),
                _ => None,
            }
        })
    };
    if !report.lines().any(|line| line.trim() == "format: mv") {
        return None;
    }
    Some(format!(
        "decoded to the last byte, {} transform keys, {} script keys, {} ms",
        field("transformKeys")?,
        field("scriptKeys")?,
        field("durationMs")?
    ))
}

/// The WAV-to-Ogg encoder, as a seam so unit tests need no external `ffmpeg`.
pub trait SoundTool {
    /// Encodes a RIFF WAVE PCM file at `input` into a deterministic Ogg Vorbis file at `output` (INV-ASSETS-001).
    ///
    /// # Errors
    ///
    /// If the encoder cannot run or fails.
    fn wav_to_ogg(&self, input: &Path, output: &Path) -> Result<(), PackError>;
}

/// `ffmpeg` with `libvorbis`, run from `PATH` with deterministic Ogg output (`-fflags +bitexact`, INV-PLATFORM-005).
pub struct FfmpegSoundTool;

impl SoundTool for FfmpegSoundTool {
    fn wav_to_ogg(&self, input: &Path, output: &Path) -> Result<(), PackError> {
        let program = if cfg!(windows) {
            "ffmpeg.exe"
        } else {
            "ffmpeg"
        };
        let result = Command::new(program)
            .args(["-y", "-v", "error", "-i"])
            .arg(input)
            .args([
                "-map_metadata",
                "-1",
                "-fflags",
                "+bitexact",
                "-c:a",
                "libvorbis",
                "-q:a",
                "4",
                "-f",
                "ogg",
            ])
            .arg(output)
            .output()
            .map_err(|e| PackError::Tool {
                tool: "ffmpeg".to_owned(),
                what: format!("cannot run {program}: {e}"),
            })?;
        if result.status.success() {
            Ok(())
        } else {
            let stderr = String::from_utf8_lossy(&result.stderr).trim().to_owned();
            Err(PackError::Tool {
                tool: "ffmpeg".to_owned(),
                what: if stderr.is_empty() {
                    format!("exited with {}", result.status)
                } else {
                    stderr
                },
            })
        }
    }
}

/// Where things are.
pub struct Context<'a> {
    /// The repository root.
    pub root: &'a Path,
    /// The install's `base/` copy (`work/assets`).
    pub assets: &'a Path,
    /// The output root (`work/converted`).
    pub out: &'a Path,
    /// The shape converter.
    pub shapes: &'a dyn ShapeTool,
    /// The `.mv` decoder.
    pub movies: &'a dyn MovieTool,
    /// The interior converter.
    pub interiors: &'a dyn InteriorTool,
    /// The WAV-to-Ogg encoder.
    pub sounds: &'a dyn SoundTool,
}

/// Replaces the extension of a `/`-separated path.
fn with_extension(relative: &str, extension: &str) -> String {
    let (stem, _) = relative.rsplit_once('.').unwrap_or((relative, ""));
    format!("{stem}.{extension}")
}

/// The directory part of a `/`-separated path.
fn directory(relative: &str) -> &str {
    relative
        .rsplit_once('/')
        .map_or("", |(directory, _)| directory)
}

/// Writes `bytes` to `path`, creating its directory.
fn write(path: &Path, bytes: &[u8]) -> Result<(), PackError> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| PackError::io(parent, e))?;
    }
    fs::write(path, bytes).map_err(|e| PackError::io(path, e))
}

/// Produces and checks every asset of the plan.
///
/// # Errors
///
/// Only for failures that stop the whole run; a failing asset becomes [`Outcome::Failed`].
pub fn produce(context: &Context<'_>, plan: &Plan) -> Result<Vec<Entry>, PackError> {
    let mut shapes = ShapeState {
        converter_hash: converter_fingerprint(context.root)?,
        manifest: FingerprintManifest::load(context.out),
        manifest_dirty: false,
        actions: BTreeMap::new(),
        validated: BTreeMap::new(),
        glbs: Glbs::new(),
    };
    let mut listed = Listed::new();
    for asset in &plan.assets {
        let Some(source) = asset.source.as_deref() else {
            continue;
        };
        if matches!(asset.kind, Kind::Shape | Kind::Animation) {
            let (names, folder_shapes) = listed.entry(directory(source).to_owned()).or_default();
            names.push(source.rsplit('/').next().unwrap_or(source).to_owned());
            if asset.kind == Kind::Shape {
                folder_shapes.push(source.to_owned());
            }
        }
    }
    let mut entries = Vec::new();
    // Shapes first, so their animations can look at the result.
    let mut order: Vec<&Asset> = plan.assets.iter().collect();
    order.sort_by_key(|asset| asset.kind != Kind::Shape);
    let known: BTreeSet<String> = plan
        .assets
        .iter()
        .filter_map(|asset| asset.source.as_ref().map(|s| s.to_ascii_lowercase()))
        .collect();
    for asset in order {
        let outcome = one(context, asset, &known, &listed, &mut shapes).unwrap_or_else(|error| {
            Outcome::Failed {
                why: error.to_string(),
            }
        });
        logger::debug(
            "asset-pack",
            "asset",
            &[Value::Map(vec![
                ("path".to_owned(), asset.install_path.as_str().into()),
                ("outcome".to_owned(), format!("{outcome:?}").into()),
            ])],
        );
        entries.push(Entry {
            asset: asset.clone(),
            outcome,
        });
    }
    if shapes.manifest_dirty {
        shapes.manifest.save(context.out)?;
    }
    entries.sort_by(|a, b| {
        (a.asset.kind, &a.asset.install_path).cmp(&(b.asset.kind, &b.asset.install_path))
    });
    Ok(entries)
}

/// Produces and checks one asset.
fn one(
    context: &Context<'_>,
    asset: &Asset,
    known: &BTreeSet<String>,
    listed: &Listed,
    shapes: &mut ShapeState,
) -> Result<Outcome, PackError> {
    let Some(source) = asset.source.as_deref() else {
        return Ok(Outcome::Absent);
    };
    match asset.kind {
        Kind::Interior => interior(context, source),
        Kind::Movie => movie(context, source),
        Kind::Terrain => terrain(context, source),
        Kind::Image => image(context, source),
        Kind::Sound => sound(context, source),
        Kind::List => list(context, source, known),
        Kind::Shape => shape(context, source, listed, shapes),
        Kind::Animation => animation(context, asset, source, &shapes.glbs),
    }
}

/// A `.mv` is decoded to the last byte, and its JSON (`data/movies/<name>.json`, the file `packages/movie` plays) is
/// written by the same tool and command as `asset-headers movie` (T-262), so the two outputs are one.
fn movie(context: &Context<'_>, source: &str) -> Result<Outcome, PackError> {
    if !context.root.join(MOVIE_LOADER_FILE).is_file() {
        return Err(PackError::Check {
            path: source.to_owned(),
            what: format!("the decoder {MOVIE_LOADER_FILE} does not exist"),
        });
    }
    let input = os_path(context.assets, source);
    let detail = context.movies.decode(&input)?;
    let output = with_extension(source, "json");
    let target = os_path(context.out, &output);
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| PackError::io(parent, e))?;
    }
    context.movies.write_json(&input, &target)?;
    let size = fs::metadata(&target)
        .map_err(|e| PackError::io(&target, e))?
        .len();
    Ok(Outcome::Converted {
        output,
        detail: format!("{MOVIE_LOADER}: {detail}; JSON {size} bytes"),
    })
}

/// An interior becomes a `.glb` (`dif-to-gltf`, converted when missing); its structure and embedded images are checked
/// here and the converter's `verify` reads the surface count back from the file (T-012 oracle).
fn interior(context: &Context<'_>, source: &str) -> Result<Outcome, PackError> {
    let output = with_extension(source, "glb");
    let glb_path = os_path(context.out, &output);
    let folder = directory(source);
    let folder_out = os_path(context.out, folder);
    if !glb_path.is_file() {
        let _ = context
            .interiors
            .convert(&os_path(context.assets, source), &folder_out)?;
    }
    let bytes = fs::read(&glb_path).map_err(|e| PackError::io(&glb_path, e))?;
    let info = check_interior_glb(&bytes).map_err(|what| PackError::Check {
        path: output.clone(),
        what,
    })?;
    let name = source.rsplit('/').next().unwrap_or(source);
    let verdict = context
        .interiors
        .verify(&os_path(context.assets, folder), &folder_out, name)?;
    if !verdict.starts_with("PASS") || verdict.contains(" 0 file(s)") {
        return Err(PackError::Check {
            path: output,
            what: format!("dif-to-gltf verify of {source}: {verdict}"),
        });
    }
    Ok(Outcome::Converted {
        output,
        detail: format!(
            "{} meshes, {}/{} materials textured, {} embedded images, {verdict}",
            info.meshes, info.textured, info.materials, info.images
        ),
    })
}

/// A `.ter` is read directly: parsed to the last byte, and the loader must exist in the repository.
fn terrain(context: &Context<'_>, source: &str) -> Result<Outcome, PackError> {
    let path = os_path(context.assets, source);
    let bytes = fs::read(&path).map_err(|e| PackError::io(&path, e))?;
    let terrain = botzin_terrain::parse(&bytes).map_err(|e| PackError::Check {
        path: source.to_owned(),
        what: e.to_string(),
    })?;
    if !context
        .root
        .join("packages/terrain/src/terrain-wasm.ts")
        .is_file()
    {
        return Err(PackError::Check {
            path: source.to_owned(),
            what: "the loader packages/terrain/src/terrain-wasm.ts does not exist".to_owned(),
        });
    }
    Ok(Outcome::Direct {
        loader: TERRAIN_LOADER.to_owned(),
        detail: format!(
            "parsed to the last byte, {} materials, heights {}..{}",
            terrain.material_names.len(),
            terrain.height_range().0,
            terrain.height_range().1
        ),
    })
}

/// An image becomes a WebP and is compared with its source.
fn image(context: &Context<'_>, source: &str) -> Result<Outcome, PackError> {
    let path = os_path(context.assets, source);
    let bytes = fs::read(&path).map_err(|e| PackError::io(&path, e))?;
    let lossless = image::guess_format(&bytes).map_err(|e| PackError::Check {
        path: source.to_owned(),
        what: e.to_string(),
    })? != ImageFormat::Jpeg;
    let output = with_extension(source, "webp");
    // Lossless sources encode once. A JPEG starts at `LOSSY_QUALITY` and climbs the ladder only while the output is
    // below the PSNR bar, so an image that passes at q90 is encoded exactly as before.
    let mut qualities = vec![LOSSY_QUALITY];
    if !lossless {
        qualities.extend(LOSSY_QUALITY_LADDER);
    }
    let mut last = None;
    for quality in qualities {
        let webp = encode_webp_at(&bytes, lossless, quality).map_err(|what| PackError::Check {
            path: source.to_owned(),
            what,
        })?;
        write(&os_path(context.out, &output), &webp)?;
        match compare_images(&bytes, &webp, lossless) {
            Ok(detail) => {
                return Ok(Outcome::Converted {
                    detail: format!(
                        "{} WebP {} -> {} bytes, {detail}",
                        if lossless {
                            "lossless".to_owned()
                        } else {
                            format!("lossy q{quality}")
                        },
                        bytes.len(),
                        webp.len()
                    ),
                    output,
                });
            }
            Err(what) => last = Some(what),
        }
    }
    Err(PackError::Check {
        path: output,
        what: last.unwrap_or_default(),
    })
}

/// An Ogg is copied unchanged and decoded; a PCM WAV is validated, encoded to `.ogg` (INV-ASSETS-001) and decoded to
/// the end so `/__dev/sound/*.ogg` and bundles serve one format.
fn sound(context: &Context<'_>, source: &str) -> Result<Outcome, PackError> {
    let path = os_path(context.assets, source);
    let bytes = fs::read(&path).map_err(|e| PackError::io(&path, e))?;
    let ext = Path::new(source).extension();
    if ext.is_some_and(|e| e.eq_ignore_ascii_case("ogg")) {
        write(&os_path(context.out, source), &bytes)?;
        let copied = fs::read(os_path(context.out, source))
            .map_err(|e| PackError::io(os_path(context.out, source), e))?;
        if copied != bytes {
            return Err(PackError::Check {
                path: source.to_owned(),
                what: "the copy differs from the source".to_owned(),
            });
        }
        let info = decode_ogg(&copied).map_err(|what| PackError::Check {
            path: source.to_owned(),
            what,
        })?;
        return Ok(Outcome::Copied {
            output: source.to_owned(),
            detail: format!(
                "Vorbis {} ch {} Hz {:.1} s, decoded to the end",
                info.channels, info.sample_rate, info.seconds
            ),
        });
    }
    if ext.is_some_and(|e| e.eq_ignore_ascii_case("wav")) {
        let wav = parse_wav_info(&bytes).map_err(|what| PackError::Check {
            path: source.to_owned(),
            what,
        })?;
        let output = with_extension(source, "ogg");
        let target = os_path(context.out, &output);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|e| PackError::io(parent, e))?;
        }
        context.sounds.wav_to_ogg(&path, &target)?;
        let encoded = fs::read(&target).map_err(|e| PackError::io(&target, e))?;
        let info = decode_ogg(&encoded).map_err(|what| PackError::Check {
            path: output.clone(),
            what,
        })?;
        if u16::from(info.channels) != wav.channels || info.sample_rate != wav.sample_rate {
            return Err(PackError::Check {
                path: output,
                what: format!(
                    "encoded Vorbis ({} ch {} Hz) disagrees with WAV ({} ch {} Hz)",
                    info.channels, info.sample_rate, wav.channels, wav.sample_rate
                ),
            });
        }
        if (info.seconds - wav.seconds).abs() > 0.25 {
            return Err(PackError::Check {
                path: output,
                what: format!(
                    "encoded Vorbis duration ({:.2} s) disagrees with WAV ({:.2} s)",
                    info.seconds, wav.seconds
                ),
            });
        }
        return Ok(Outcome::Converted {
            output,
            detail: format!(
                "WAV -> Vorbis {} ch {} Hz {:.1} s ({} -> {} bytes), decoded to the end",
                info.channels,
                info.sample_rate,
                info.seconds,
                bytes.len(),
                encoded.len()
            ),
        });
    }
    Err(PackError::Check {
        path: source.to_owned(),
        what: "unsupported sound extension (expected .ogg or .wav)".to_owned(),
    })
}

/// A `.dml` becomes a JSON manifest of its textures, each of which must be in the list of assets.
fn list(
    context: &Context<'_>,
    source: &str,
    known: &BTreeSet<String>,
) -> Result<Outcome, PackError> {
    let path = os_path(context.assets, source);
    let text = fs::read_to_string(&path).map_err(|e| PackError::io(&path, e))?;
    let folder = directory(source);
    let mut textures = Vec::new();
    for name in text.lines().map(str::trim).filter(|line| !line.is_empty()) {
        let found = crate::paths::locate(context.assets, &join_virtual(&[folder, name]))?;
        let Some(found) = found.filter(|found| known.contains(&found.to_ascii_lowercase())) else {
            return Err(PackError::Check {
                path: source.to_owned(),
                what: format!("texture `{name}` is not an asset of the pack"),
            });
        };
        textures.push(serde_json::json!({ "name": name, "file": with_extension(&found, "webp") }));
    }
    let manifest = serde_json::json!({ "source": source, "textures": textures });
    let output = with_extension(source, "json");
    let body = serde_json::to_vec_pretty(&manifest).map_err(|e| PackError::Check {
        path: output.clone(),
        what: e.to_string(),
    })?;
    write(&os_path(context.out, &output), &body)?;
    Ok(Outcome::Converted {
        detail: format!("manifest of {} textures", textures.len()),
        output,
    })
}

/// Converts `source` if its `.glb` is missing or its input fingerprint changed, recording the action once per run.
fn ensure_shape_converted(
    context: &Context<'_>,
    source: &str,
    shapes: &mut ShapeState,
) -> Result<ShapeAction, PackError> {
    if let Some(&action) = shapes.actions.get(source) {
        return Ok(action);
    }
    let output = with_extension(source, "glb");
    let glb_path = os_path(context.out, &output);
    let current = shape_fingerprint(&shapes.converter_hash, context.assets, source)?;
    let action = shape_action(glb_path.is_file(), shapes.manifest.shape(&output), &current);
    match action {
        ShapeAction::ConvertMissing | ShapeAction::ReconvertChanged => {
            context
                .shapes
                .convert(&os_path(context.assets, source), context.out)?;
            shapes.manifest.set_shape(output, current);
            shapes.manifest_dirty = true;
        }
        ShapeAction::Skip => {}
    }
    let _ = shapes.actions.insert(source.to_owned(), action);
    Ok(action)
}

/// A shape's `.glb`: converted when missing or when its converter/source fingerprint changed, structure checked here,
/// validated by the Khronos validator through `dts-to-gltf verify` once per directory.
fn shape(
    context: &Context<'_>,
    source: &str,
    listed: &Listed,
    shapes: &mut ShapeState,
) -> Result<Outcome, PackError> {
    let output = with_extension(source, "glb");
    let glb_path = os_path(context.out, &output);
    let action = ensure_shape_converted(context, source, shapes)?;
    let bytes = fs::read(&glb_path).map_err(|e| PackError::io(&glb_path, e))?;
    let info = check_glb(&bytes).map_err(|what| PackError::Check {
        path: output.clone(),
        what,
    })?;
    let folder = directory(source).to_owned();
    if !shapes.validated.contains_key(&folder) {
        let (names, folder_shapes) = listed.get(&folder).cloned().unwrap_or_default();
        // The check covers the folder's listed shapes, so each must have been converted (or reconverted if stale)
        // before it runs; a shape that fails here fails again, and is reported, when its own turn comes.
        for other in &folder_shapes {
            let _ = ensure_shape_converted(context, other, shapes);
        }
        let line = context.shapes.verify(
            &os_path(context.assets, &folder),
            &os_path(context.out, &folder),
            &names,
        )?;
        let _ = shapes.validated.insert(folder.clone(), line);
    }
    let verdict = shapes.validated.get(&folder).cloned().unwrap_or_default();
    if !verdict.starts_with("PASS") {
        return Err(PackError::Check {
            path: output,
            what: format!("dts-to-gltf verify of {folder}: {verdict}"),
        });
    }
    let mut detail = format!(
        "{} nodes, {} meshes, {} animations, {}/{} materials textured, {} WebP images, Khronos validator PASS for {folder}",
        info.nodes,
        info.meshes,
        info.animations.len(),
        info.textured,
        info.materials,
        info.images
    );
    if action == ShapeAction::ReconvertChanged {
        detail.push_str("; ");
        detail.push_str(RECONVERTED_NOTE);
    }
    let _ = shapes
        .glbs
        .insert(source.to_ascii_lowercase(), (output.clone(), info));
    Ok(Outcome::Converted { output, detail })
}

/// A `.dsq` lives inside its shape's `.glb`: the file must exist, the shape's `.glb` must hold animations, and
/// the name the constructor gives is compared with the names there.
fn animation(
    context: &Context<'_>,
    asset: &Asset,
    source: &str,
    glbs: &Glbs,
) -> Result<Outcome, PackError> {
    let shape = asset
        .part_of
        .as_deref()
        .and_then(|path| path.strip_prefix("base/"))
        .map(str::to_ascii_lowercase)
        .ok_or_else(|| PackError::Check {
            path: source.to_owned(),
            what: "the animation names no shape".to_owned(),
        })?;
    let (holder, info) = glbs.get(&shape).ok_or_else(|| PackError::Check {
        path: source.to_owned(),
        what: format!("its shape {shape} was not converted"),
    })?;
    let file = os_path(context.assets, source);
    let size = fs::metadata(&file)
        .map_err(|e| PackError::io(&file, e))?
        .len();
    let wanted = asset.sequence_name.as_deref().unwrap_or_default();
    let filename = source.rsplit('/').next().unwrap_or(source);
    if !info.animations.iter().any(|(name, origin)| {
        name.eq_ignore_ascii_case(wanted) && origin.eq_ignore_ascii_case(filename)
    }) {
        return Err(PackError::Check {
            path: holder.clone(),
            what: format!("missing animation `{wanted}` from {filename}"),
        });
    }
    Ok(Outcome::Merged {
        output: holder.clone(),
        detail: format!("{size} bytes; animation `{wanted}` from {filename} present"),
    })
}
