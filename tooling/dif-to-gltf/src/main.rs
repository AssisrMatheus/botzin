//! Command-line front end of `dif-to-gltf`: parses arguments, runs the library, prints one report (T-012).

use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use botzin_dif::InteriorResource;
use dif_to_gltf::{convert::convert, files, verify::read_surfaces};

/// Usage text printed for `--help` and after an argument error.
const HELP: &str = "\
# dif-to-gltf: Torque DIF v44 interiors to glb (T-012)

synopsis:
  dif-to-gltf convert <dif-file-or-dir> --out <dir> [--textures <dir>]
      parse every .dif to its last byte and write <dir>/<relative path>.glb (detail level 0, one primitive per
      material, texgen UVs, embedded PNG/JPEG textures found beside the DIF and in its parents up to --textures,
      default: the nearest ancestor named `interiors`)
  dif-to-gltf verify <dif-dir> <glb-dir> [--only <name.dif>]...
      re-parse each DIF and check its .glb holds exactly the parsed surfaces (reads `_SURFACE` back from the file);
      with --only, just the DIFs of those file names (the asset pack checks the interiors a mission lists, T-264)

Structure check with the Khronos validator: pnpm --filter @botzin/dts-to-gltf start validate <glb-dir>
Output is original-derived: keep it under work/ (spec: docs/specs/release/versions.md#static-release-staging). Last line is PASS or FAIL.
Exit code 0 on PASS, 1 on FAIL, 2 on a usage or I/O error.
";

/// The directory textures are searched up to: `--textures`, else the nearest ancestor named `interiors`.
fn texture_stop(dif: &Path, explicit: Option<&Path>) -> PathBuf {
    explicit.map_or_else(
        || {
            dif.ancestors()
                .find(|a| {
                    a.file_name()
                        .is_some_and(|n| n.eq_ignore_ascii_case("interiors"))
                })
                .or_else(|| dif.parent())
                .unwrap_or(dif)
                .to_path_buf()
        },
        Path::to_path_buf,
    )
}

/// The `.glb` path for `dif`, mirroring its path relative to `root`.
fn glb_path(root: &Path, dif: &Path, out: &Path) -> PathBuf {
    let relative = dif
        .strip_prefix(root)
        .unwrap_or(dif.file_name().map_or(dif, Path::new));
    out.join(relative).with_extension("glb")
}

/// Converts every DIF under `input`; returns the report lines and whether every file passed.
fn run_convert(
    input: &Path,
    out: &Path,
    textures: Option<&Path>,
) -> Result<(Vec<String>, bool), String> {
    let (root, difs) = if input.is_dir() {
        (
            input.to_path_buf(),
            files::find_difs(input).map_err(|e| format!("{}: {e}", input.display()))?,
        )
    } else {
        (
            input.parent().unwrap_or(input).to_path_buf(),
            vec![input.to_path_buf()],
        )
    };
    let mut lines = Vec::new();
    let mut failed = 0;
    for dif in &difs {
        let name = dif
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("interior");
        let bytes = fs::read(dif).map_err(|e| format!("{}: {e}", dif.display()))?;
        let resource = match InteriorResource::parse(&bytes) {
            Ok(r) => r,
            Err(e) => {
                lines.push(format!("FAIL {name}: parse: {e}"));
                failed += 1;
                continue;
            }
        };
        let dif_dir = dif.parent().unwrap_or(&root);
        let stop = texture_stop(dif, textures);
        let finder = |material: &str| files::load_texture(dif_dir, &stop, material);
        match convert(&resource, name, &finder) {
            Ok(done) => {
                let target = glb_path(&root, dif, out);
                if let Some(dir) = target.parent() {
                    fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
                }
                fs::write(&target, &done.glb).map_err(|e| format!("{}: {e}", target.display()))?;
                let missing: Vec<&str> = done
                    .materials
                    .iter()
                    .filter(|(_, found)| !found)
                    .map(|(n, _)| n.as_str())
                    .collect();
                lines.push(format!(
                    "wrote {} ({} bytes): surfaces {} degenerate {} triangles {} wound-against-rule {} materials {} untextured {:?}",
                    target.display(),
                    done.glb.len(),
                    done.surfaces,
                    done.degenerate,
                    done.triangles,
                    done.exceptions,
                    done.materials.len(),
                    missing
                ));
            }
            Err(e) => {
                lines.push(format!("FAIL {name}: convert: {e}"));
                failed += 1;
            }
        }
    }
    lines.push(format!(
        "{} dif-to-gltf convert: {} file(s), {failed} failed",
        verdict(failed == 0),
        difs.len()
    ));
    Ok((lines, failed == 0))
}

/// The names of `--only <name>` pairs, or `None` when `args` holds anything else.
fn only_names<'a>(args: &[&'a str]) -> Option<Vec<&'a str>> {
    args.chunks(2)
        .map(|pair| match pair {
            ["--only", name] => Some(*name),
            _ => None,
        })
        .collect()
}

/// `PASS` or `FAIL`.
const fn verdict(ok: bool) -> &'static str {
    if ok { "PASS" } else { "FAIL" }
}

/// Checks every DIF's `.glb` surface count; returns the report lines and whether every file passed.
fn run_verify(input: &Path, glbs: &Path, only: &[&str]) -> Result<(Vec<String>, bool), String> {
    let mut difs = files::find_difs(input).map_err(|e| format!("{}: {e}", input.display()))?;
    if !only.is_empty() {
        difs.retain(|dif| {
            dif.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| only.iter().any(|wanted| wanted.eq_ignore_ascii_case(n)))
        });
    }
    let mut lines = Vec::new();
    let mut failed = 0;
    for dif in &difs {
        let bytes = fs::read(dif).map_err(|e| format!("{}: {e}", dif.display()))?;
        let resource =
            InteriorResource::parse(&bytes).map_err(|e| format!("{}: {e}", dif.display()))?;
        let parsed = resource
            .detail_levels
            .first()
            .map_or(0, |l| l.surfaces.len());
        let degenerate = resource.detail_levels.first().map_or(0, |l| {
            l.surfaces.iter().filter(|s| s.winding_count < 3).count()
        });
        let target = glb_path(input, dif, glbs);
        let glb = match fs::read(&target) {
            Ok(g) => g,
            Err(e) => {
                lines.push(format!("FAIL {}: {e}", target.display()));
                failed += 1;
                continue;
            }
        };
        let name = dif.file_name().and_then(|n| n.to_str()).unwrap_or("?");
        match read_surfaces(&glb) {
            Ok(read) => {
                let ok = read.distinct + degenerate == parsed
                    && read.recorded == parsed
                    && read.degenerate == degenerate;
                if !ok {
                    failed += 1;
                }
                lines.push(format!(
                    "{} {name}: parsed {parsed} surfaces ({degenerate} degenerate); glb has {} distinct, recorded {}",
                    verdict(ok),
                    read.distinct,
                    read.recorded
                ));
            }
            Err(e) => {
                lines.push(format!("FAIL {name}: {e}"));
                failed += 1;
            }
        }
    }
    lines.push(format!(
        "{} dif-to-gltf verify: {} file(s), {failed} failed",
        verdict(failed == 0),
        difs.len()
    ));
    Ok((lines, failed == 0))
}

/// Runs the tool and returns its exit code, or an I/O error from writing the report.
fn run() -> io::Result<ExitCode> {
    let mut out = io::stdout().lock();
    let args: Vec<String> = std::env::args().skip(1).collect();
    // `pnpm --filter` runs in the package directory and records where it was invoked in `INIT_CWD`.
    let cwd: PathBuf = match std::env::var_os("INIT_CWD") {
        Some(dir) => dir.into(),
        None => std::env::current_dir()?,
    };
    let result = match args
        .iter()
        .map(String::as_str)
        .collect::<Vec<_>>()
        .as_slice()
    {
        ["--help" | "-h"] => {
            write!(out, "{HELP}")?;
            return Ok(ExitCode::SUCCESS);
        }
        ["convert", input, "--out", dir] => run_convert(&cwd.join(input), &cwd.join(dir), None),
        ["convert", input, "--out", dir, "--textures", tex] => {
            run_convert(&cwd.join(input), &cwd.join(dir), Some(&cwd.join(tex)))
        }
        ["verify", input, glbs, rest @ ..] => {
            let Some(only) = only_names(rest) else {
                writeln!(io::stderr().lock(), "bad arguments\n\n{HELP}")?;
                return Ok(ExitCode::from(2));
            };
            run_verify(&cwd.join(input), &cwd.join(glbs), &only)
        }
        _ => {
            writeln!(io::stderr().lock(), "bad arguments\n\n{HELP}")?;
            return Ok(ExitCode::from(2));
        }
    };
    match result {
        Ok((lines, ok)) => {
            for line in lines {
                writeln!(out, "{line}")?;
            }
            Ok(if ok {
                ExitCode::SUCCESS
            } else {
                ExitCode::from(1)
            })
        }
        Err(message) => {
            writeln!(out, "FAIL dif-to-gltf: {message}")?;
            Ok(ExitCode::from(2))
        }
    }
}

/// Entry point: maps a failure to write the report onto exit code 2.
fn main() -> ExitCode {
    run().unwrap_or(ExitCode::from(2))
}
