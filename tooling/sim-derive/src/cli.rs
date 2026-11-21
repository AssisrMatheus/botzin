//! The command line of `sim-derive`.

use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use botzin_log::logger;
use botzin_validator::docs::sha256_hex;

use crate::docs::{
    Derived, Originals, blob_keys, derive_for_map, encode_blob, is_interior_key, map_has_terrain,
};
use crate::interior::verify_interior;
use crate::record::{record, record_wasm};
use crate::synthetic;
use crate::tamper::tamper_set;
use crate::verify::{verify_shape, verify_terrain};

/// Usage text for `--help` and after an argument error.
pub const HELP: &str = "\
# sim-derive: derive the validator's simulation-only data from the original files (T-135)

synopsis:
  sim-derive derive --content <json> [--terrain <.ter>] --shapes-dir <dir> [--interiors-dir <dir>] --out <dir>
                    [--map world_1]
  sim-derive fixtures --out <dir> --ticks <n> (--sim-wasm <file> | --sim-build <sha256>) [--synthetic | <derive options>]
                     [--map world_1]

derive    reduces the terrain to its heights and each static's DTS to its Collision-N meshes, checks the result
          against the originals (heights equal, hull planes bit for bit, 4000 casts per shape), and writes
          manifest.json, content.json, terrain.ter and shapes.blob into --out (keep it under work/: the original
          shapes' hull data is original-derived, INV-ORIGINALS-002 applies to your copy, never commit it).
          For an interior-only map (T-239, no `terrain` in content.json), omit `--terrain`: an empty 0-byte
          `terrain.ter` is written and hashed. For a terrain map, `--terrain` is required and non-empty.
          A map with `interiors` (T-228) also reduces each `.dif` (read from --interiors-dir, default --shapes-dir)
          to its collision document (BSP, hulls, bins) and checks tables, polygons, hull queries and casts.
fixtures  records a two-peer match of <n> ticks through the FFI session with the T-134 recorder, derives the
          documents, and writes the derived documents, both peers' replays (peer0.replay, peer1.replay), the
          tamper set (case-<name>.replay) and cases.json (name, code, tick, corruption) into --out. --synthetic
          uses box shapes and a flat terrain; otherwise the original files named by the derive options.
          The replays name the sim build by hash: --sim-wasm hashes that file (the shipped botzin_sim.wasm), or
          --sim-build gives the SHA-256 directly. With --sim-wasm the peers ARE that module (run by wasmtime, as in
          the browser) and peer1.replay is a copy of peer0.replay; with --sim-build they are the in-process
          sessions (the native and the .wasm sim differ in the last bit of sin/cos/acos in the real world, so only
          the former replays validate on the .wasm validator).
--map     the content's map id (the mission stem, e.g. iceland): whose statics' shapes are read, and the mapId of the
          recorded match's setup. Default world_1.

Exit code 0 on PASS, 1 on FAIL, 2 on a usage or I/O error. Last line: PASS or FAIL.
";

/// The options of both commands.
#[derive(Default)]
struct Options {
    /// The content pack file.
    content: Option<PathBuf>,
    /// The original `.ter`.
    terrain: Option<PathBuf>,
    /// The directory of the original shapes, holding `<shape key>`.
    shapes_dir: Option<PathBuf>,
    /// The directory of the original interiors, holding `<interior key>` (defaults to the shapes directory).
    interiors_dir: Option<PathBuf>,
    /// The output directory.
    out: Option<PathBuf>,
    /// The map.
    map: String,
    /// Ticks to record.
    ticks: u32,
    /// The sim build the replays name.
    sim_build: String,
    /// The sim `.wasm` to hash for the build id.
    sim_wasm: Option<PathBuf>,
    /// Use the synthetic documents.
    synthetic: bool,
}

/// Parses the `--flag value` options.
fn options(args: &[&str], cwd: &Path) -> Option<Options> {
    let mut parsed = Options {
        map: "world_1".to_owned(),
        ticks: 4000,
        ..Options::default()
    };
    let mut rest = args;

    while let Some((flag, tail)) = rest.split_first() {
        rest = tail;
        if *flag == "--synthetic" {
            parsed.synthetic = true;
            continue;
        }
        let (value, tail) = rest.split_first()?;

        rest = tail;
        match *flag {
            "--content" => parsed.content = Some(cwd.join(value)),
            "--terrain" => parsed.terrain = Some(cwd.join(value)),
            "--shapes-dir" => parsed.shapes_dir = Some(cwd.join(value)),
            "--interiors-dir" => parsed.interiors_dir = Some(cwd.join(value)),
            "--out" => parsed.out = Some(cwd.join(value)),
            "--map" => (*value).clone_into(&mut parsed.map),
            "--ticks" => parsed.ticks = value.parse().ok()?,
            "--sim-build" => (*value).clone_into(&mut parsed.sim_build),
            "--sim-wasm" => parsed.sim_wasm = Some(cwd.join(value)),
            _ => return None,
        }
    }
    Some(parsed)
}

/// Reads a file, naming it in the error.
fn read(path: &Path) -> Result<Vec<u8>, String> {
    fs::read(path).map_err(|error| format!("{}: {error}", path.display()))
}

/// Writes a file, creating its directory.
fn write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| format!("{}: {error}", parent.display()))?;
    }
    fs::write(path, bytes).map_err(|error| format!("{}: {error}", path.display()))
}

/// The original documents named by the options, or the synthetic ones.
fn originals(options: &Options) -> Result<Originals, String> {
    if options.synthetic {
        return synthetic::originals_of(&options.map).map_err(|error| error.to_string());
    }
    let (Some(content_path), Some(dir)) = (&options.content, &options.shapes_dir) else {
        return Err("--content and --shapes-dir are required (or --synthetic)".to_owned());
    };
    let content = read(content_path)?;
    let has_terrain = map_has_terrain(&content, &options.map).map_err(|error| error.to_string())?;
    let terrain = if has_terrain {
        let path = options
            .terrain
            .as_deref()
            .ok_or_else(|| format!("--terrain is required for terrain map {}", options.map))?;
        let bytes = read(path)?;

        if bytes.is_empty() {
            return Err(format!(
                "--terrain file is empty for terrain map {}",
                options.map
            ));
        }
        bytes
    } else if let Some(path) = options.terrain.as_deref() {
        let bytes = read(path)?;

        if !bytes.is_empty() {
            return Err(format!(
                "--terrain must be omitted or empty for interior-only map {}",
                options.map
            ));
        }
        bytes
    } else {
        Vec::new()
    };
    let shapes = blob_keys(&content, &options.map)
        .map_err(|error| error.to_string())?
        .into_iter()
        .map(|key| {
            let from = if is_interior_key(&key) {
                options.interiors_dir.as_deref().unwrap_or(dir)
            } else {
                dir
            };

            read(&original_path(from, &key)).map(|bytes| (key, bytes))
        })
        .collect::<Result<Vec<_>, _>>()?;

    Ok(Originals {
        content,
        terrain,
        shapes,
    })
}

/// Derives and checks the documents; the report lines.
fn derive_checked(
    originals: &Originals,
    map_id: &str,
    lines: &mut Vec<String>,
) -> Result<Derived, String> {
    let derived = derive_for_map(originals, map_id).map_err(|error| error.to_string())?;
    let heights = verify_terrain(&originals.terrain, &derived.terrain)?;
    let blob =
        crate::docs::decode_blob(&derived.shapes).ok_or("derived shape blob does not decode")?;
    let mut planes = 0;

    lines.push("## Documents".to_owned());
    lines.push(String::new());
    lines.push(
        "| Document | Original bytes | Derived bytes | Original SHA-256 | Derived SHA-256 |"
            .to_owned(),
    );
    lines.push("| --- | --- | --- | --- | --- |".to_owned());
    let blob_original = encode_blob(&originals.shapes);

    for (name, bytes, derived_bytes, manifest) in [
        (
            "content",
            originals.content.len(),
            derived.content.len(),
            &derived.manifest.content,
        ),
        (
            "terrain",
            originals.terrain.len(),
            derived.terrain.len(),
            &derived.manifest.terrain,
        ),
        (
            "shapes",
            blob_original.len(),
            derived.shapes.len(),
            &derived.manifest.shapes,
        ),
    ] {
        lines.push(format!(
            "| {name} | {bytes} | {derived_bytes} | {} | {} |",
            manifest.source_sha256, manifest.sha256
        ));
    }
    lines.push(String::new());
    lines.push(format!("terrain: {heights} height samples equal"));
    for (name, original) in &originals.shapes {
        let reduced = blob
            .get(name)
            .ok_or_else(|| format!("shape {name} missing from the derived blob"))?;
        let count = if is_interior_key(name) {
            verify_interior(original, reduced)
                .map_err(|error| format!("interior {name}: {error}"))?
        } else {
            verify_shape(original, reduced).map_err(|error| format!("shape {name}: {error}"))?
        };

        planes += count;
        lines.push(format!(
            "{} {name}: {} -> {} bytes, {count} {} equal",
            if is_interior_key(name) {
                "interior"
            } else {
                "shape"
            },
            original.len(),
            reduced.len(),
            if is_interior_key(name) {
                "hull polygons"
            } else {
                "hull planes"
            }
        ));
    }
    lines.push(format!(
        "shapes: {planes} hull planes and polygons equal in total"
    ));
    Ok(derived)
}

/// Writes the derived documents into `dir`.
fn write_documents(dir: &Path, derived: &Derived) -> Result<(), String> {
    write(
        &dir.join("manifest.json"),
        derived.manifest.to_json()?.as_bytes(),
    )?;
    write(&dir.join("content.json"), &derived.content)?;
    write(&dir.join("terrain.ter"), &derived.terrain)?;
    write(&dir.join("shapes.blob"), &derived.shapes)
}

/// `derive`.
fn run_derive(options: &Options) -> Result<Vec<String>, String> {
    let out = options.out.as_ref().ok_or("--out is required")?;
    let originals = originals(options)?;
    let mut lines = vec![
        format!("# sim-derive derive: map {}", options.map),
        String::new(),
    ];
    let derived = derive_checked(&originals, &options.map, &mut lines)?;

    write_documents(out, &derived)?;
    lines.push(format!("wrote {}", out.display()));
    lines.push(format!(
        "PASS sim-derive derive: {} shapes, manifest {}",
        originals.shapes.len(),
        out.join("manifest.json").display()
    ));
    Ok(lines)
}

/// `fixtures`.
fn run_fixtures(options: &Options) -> Result<Vec<String>, String> {
    let out = options.out.as_ref().ok_or("--out is required")?;

    let wasm = options.sim_wasm.as_deref().map(read).transpose()?;
    let sim_build = wasm
        .as_deref()
        .map_or_else(|| options.sim_build.clone(), sha256_hex);

    if sim_build.len() != 64 {
        return Err("--sim-wasm or --sim-build (a SHA-256 in hex) is required".to_owned());
    }
    let originals = originals(options)?;
    let mut lines = vec![
        format!("# sim-derive fixtures: {} ticks", options.ticks),
        String::new(),
    ];
    let derived = derive_checked(&originals, &options.map, &mut lines)?;

    write_documents(&out.join("docs"), &derived)?;
    let seed = [2, 3];
    let recorded = match &wasm {
        // `.wasm` peers, as in the browser: the replay the `.wasm` validator must accept.
        Some(bytes) => record_wasm(&originals, &options.map, bytes, seed, options.ticks)?,
        None => record(&originals, &options.map, &sim_build, seed, options.ticks)?,
    };
    let [first, second] = &recorded.replays;

    write(&out.join("peer0.replay"), first)?;
    write(&out.join("peer1.replay"), second)?;
    let cases = tamper_set(first).ok_or("the replay is too small for a tamper set")?;
    let mut json = Vec::new();

    for case in &cases {
        write(
            &out.join(format!("case-{}.replay", case.name)),
            &case.replay,
        )?;
        json.push(serde_json::json!({
            "name": case.name,
            "file": format!("case-{}.replay", case.name),
            "code": case.code,
            "tick": case.tick,
            "corruption": case.corruption.map(|c| serde_json::json!({ "doc": c.doc.name(), "offset": c.offset })),
        }));
    }
    write(
        &out.join("cases.json"),
        serde_json::to_string_pretty(&json)
            .map_err(|error| error.to_string())?
            .as_bytes(),
    )?;
    lines.push(String::new());
    lines.push("## Replays".to_owned());
    lines.push(String::new());
    lines.push(format!("sim build named by the replays: {sim_build}"));
    lines.push(format!(
        "peer0.replay: {} bytes, SHA-256 {}",
        first.len(),
        sha256_hex(first)
    ));
    lines.push(format!(
        "peer1.replay: {} bytes, SHA-256 {}",
        second.len(),
        sha256_hex(second)
    ));
    lines.push(format!(
        "link: {} messages sent, {} dropped",
        recorded.link.0, recorded.link.1
    ));
    lines.push(format!(
        "peers agree on every confirmed hash: {}",
        recorded.hashes[0] == recorded.hashes[1]
    ));
    lines.push(format!("tamper cases: {}", cases.len()));
    lines.push(format!(
        "PASS sim-derive fixtures: {} files in {}",
        cases.len() + 2,
        out.display()
    ));
    Ok(lines)
}

/// Runs the command line `args` (without the program name) from `cwd`, writing the report to `out`.
///
/// # Errors
///
/// An error writing the report.
pub fn run(args: &[String], cwd: &Path, out: &mut impl Write) -> io::Result<ExitCode> {
    let words: Vec<&str> = args.iter().map(String::as_str).collect();
    let result = match words.as_slice() {
        ["--help" | "-h"] => {
            write!(out, "{HELP}")?;
            return Ok(ExitCode::SUCCESS);
        }
        [command @ ("derive" | "fixtures"), rest @ ..] => match options(rest, cwd) {
            Some(parsed) if *command == "derive" => run_derive(&parsed),
            Some(parsed) => run_fixtures(&parsed),
            None => {
                writeln!(out, "bad arguments\n\n{HELP}")?;
                return Ok(ExitCode::from(2));
            }
        },
        _ => {
            writeln!(out, "bad arguments\n\n{HELP}")?;
            return Ok(ExitCode::from(2));
        }
    };

    match result {
        Ok(lines) => {
            logger::info("sim-derive", "done", &[]);
            for line in lines {
                writeln!(out, "{line}")?;
            }
            Ok(ExitCode::SUCCESS)
        }
        Err(message) => {
            writeln!(
                out,
                "## Error\n\n{message}\n\nCheck the arguments; see --help."
            )?;
            writeln!(out, "FAIL sim-derive: {message}")?;
            Ok(ExitCode::from(1))
        }
    }
}

/// The file `key` names under `dir`, matching each path component without regard to case when the exact path is absent:
/// the original resolves resources case-insensitively (Windows), and a mission writes `Rocks/Rock1/rock1.dts` for the
/// directory the unpacked game holds as `rocks/Rock1/rock1.dts` (T-230).
#[must_use]
pub fn original_path(dir: &Path, key: &str) -> PathBuf {
    let exact = dir.join(key);

    if exact.exists() {
        return exact;
    }
    let mut path = dir.to_path_buf();

    for part in key.split('/') {
        let direct = path.join(part);
        let found = fs::read_dir(&path).ok().and_then(|entries| {
            entries
                .filter_map(Result::ok)
                .map(|entry| entry.file_name())
                .find(|name| name.to_string_lossy().eq_ignore_ascii_case(part))
        });

        path = found.map_or(direct, |name| path.join(name));
    }
    path
}
