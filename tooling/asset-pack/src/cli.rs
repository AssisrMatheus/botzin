//! The command line of `asset-pack`: parses arguments, runs the pack, prints one report.
//!
//! All logic lives in the `asset_pack` library so it is unit-tested natively.

use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use asset_pack::atlas::produce_atlases;
use asset_pack::glyph_atlas::{HUD_GLYPH_FONTS, produce_glyph_atlas};
use asset_pack::hud::produce_hud;
use asset_pack::outcome::{Entry, Outcome};
use asset_pack::paths::Kind;
use asset_pack::plan::{Citation, Plan};
use asset_pack::produce::{AssetHeaders, Context, DifToGltf, DtsToGltf, FfmpegSoundTool, produce};
use asset_pack::report::{Summary, render};
use asset_pack::reviewed_ktx::{self, BakeOptions, Tier};
use asset_pack::{Layout, Resolved, compare, encode_ktx2, ktx_pack, resolve};
use botzin_log::{Value, logger};

/// Usage text printed for `--help` and after an argument error.
const HELP: &str = "\
# asset-pack: the MVP asset pack (T-060)

synopsis: asset-pack [build|list|encoders|lighting|interior-lighting|sounds|hud|menu-layout|atlas|reviewed-ktx|bundle|bundle-lobby|check-bundles|check-lobby|push] [--root <repo>] [--out <path>] [--version <id>] [--app <dir>]... [--lang <dir>] [--input <file>] [--selections <jsonl>] [--tiers <list>] [--jobs <n>] [--force] [--dry-run] [--ktx <path>] [--mission <stem>]... [--weapon <name>]... [--mvp]

- bundle          write an immutable version under work/cdn/assets (or --out)
- bundle-lobby    stage the lobby's immutable private pack under work/private-lobby/assets (or --out)
- check-lobby     check that private pack (latest or --version)
- push            copy the newest released version under work/cdn/assets (or --out; or --version) into each app's
                  git-ignored public/assets/ (apps/game the whole version, apps/storybook only ui/atlases; or each
                  --app) and write public/assets/dev/index.json,
                  the development pointer to it (T-427, ADR 0043); refuses a folder git does not ignore and a file that
                  differs from the released one
- --app <dir>[=<bundle>,...]  an app folder apps/<name> for push, with the bundles it reads (none: all; repeatable;
                  default: apps/game, and apps/storybook=ui/atlases)
- check-bundles   check the latest version (or --version) under work/cdn/assets (or --out)
- --version <id>  assets release ID year-month-day-hour.min.sec, local time, no zero padding (default: now)

- build           (default) resolve every asset the MVP names, convert what the renderer cannot load, check each
                  output, print the table and one PASS or FAIL line
- encoders        compare the candidate image and audio encoders over the pack's files (README: Encoder choice);
                  external ones (ffmpeg, avifenc) are used when on PATH; scratch is under the output root
- list            resolve only: print every asset with its citation, write nothing
- sounds          resolve, then produce and check only the sounds (Ogg copied, decoded to the end); needs no KTX
- hud             copy the in-match HUD's PNGs to client/ui/hud/ after checking the script line that names each
                  (build runs it too when the language copy exists); reads --lang (default: work/lang/en-us, a copy of
                  the install's lang/en-us folder) before work/assets
- menu-layout     recover the original GUI control trees and properties in client/ui/menu-layout.json
- atlas           pack the icon atlases (packages/design-system/src/atlases.json) into client/ui/atlas/<name>.webp
                  (lossless) and <name>.json (size and cell rectangles) under --out; sources as for hud (T-416);
                  then every glyph of the HUD's fonts (gft-convert output in client/ui/cache) into
                  client/ui/atlas/glyphs.webp and glyphs.json (per font the metrics at the atlas cells, T-424)
- lighting        decode a mission-lighting cache's 5-bit terrain PNG (mission chunk, terrain chunk, then any
                  interior chunks, skipped by size and not decoded; other layouts are refused); requires --input and --out
- interior-lighting  rebuild each placed interior's lightmaps from the interior chunks of a mission-lighting cache
                  (base page + stored diff, the original's `bin:0x5d6c10`; T-270): requires --input <cache.ml>,
                  --mission <stem> (the output name), --out <dir> and one --dif <file> per interior chunk, in the
                  mission's `InteriorInstance` order; writes <dir>/<stem>_interior<k>_vc.bin (detail 0's vertex colours, RGB bytes per winding entry; T-288) and <dir>/<stem>_interior<k>_lm.webp, the pages of detail
                  level 0 stacked as `botzin_dif::atlas_layout` places them (lossless); refuses a CRC, size or count
                  mismatch
- reviewed-ktx    bake reviewed world textures (low, medium, high, ultra) into `<stem>.<tier>.ktx2` and
                  `<stem>.<tier>.ktx2.glb` beside classic files under --out (default work/converted); omits UI chrome,
                  mission banners and DIF lightmap pages; requires --selections <jsonl>
- --selections <file> JSONL or JSON array of `{\"source\",\"file\"}` rows exported from the reviewed selections SQLite DB
- --tiers <list>  comma-separated subset of `low,medium,high,ultra` for `reviewed-ktx` (default: all four)
- --jobs <n>      parallel worker threads for `reviewed-ktx` (default: host CPU count)
- --force         rebuild every `reviewed-ktx` output ignoring `reviewed-ktx-fingerprints.json`
- --dry-run       plan `reviewed-ktx` and report exact coverage/gaps without encoding or writing files
- --dif <file>    a `.dif` copy under work/ for `interior-lighting` (repeatable)
- --root <repo>   repository root (default: found from the current directory)
- --lang <dir>    copy of the install's lang/en-us folder (default: work/lang/en-us)
- --out <dir>     output root (default: work/converted); refused outside work/
- --ktx <path>    KTX-Software 4.4.2 executable (default: ktx on PATH)
- --mission <stem> also resolve and convert base/data/missions/<stem>.mis (repeatable; `iceland`, T-192); the
                  default is world_1 alone, whose output does not change
- --weapon <name> also resolve and convert the weapon datablock <name> (repeatable; e.g. `DualCannon`, `SubFlakCannon`)
- --mvp           resolve only the MVP roots (`world_1`, `Bot01Shape`, `SingleCannon`, `BoobyTrap`, `DoubleDamage`,
                  `HealthPack`, `AudioClockEnding`, plus any explicit `--mission`/`--weapon`), skipping automatic
                  staging of registered bots, weapons and engineering items from `base/main.cs`

Roots: mission world_1, datablocks Bot01Shape, SingleCannon, BoobyTrap, DoubleDamage, HealthPack, AudioClockEnding, and
(unless `--mvp` is passed) every registered bot, weapon and engineering class from `base/main.cs` (`scanItems()`). Reads
work/scripts/decompiled and work/assets. Shapes are converted by tooling/dts-to-gltf through pnpm (needs `pnpm install`
done); images become WebP, Ogg is copied, PCM WAV is encoded to deterministic Ogg Vorbis via ffmpeg, MV is decoded by
tooling/asset-headers (T-013), DIF by tooling/dif-to-gltf (T-012). Last line of output is PASS or FAIL.
Exit code 0 on PASS, 1 on FAIL, 2 on a usage or I/O error.
Diagnostics go to stderr through botzin-log (docs/architecture/logging.md): BOTZIN_LOG=info or =debug shows them.
";

/// What the command line asked for.
enum Request {
    /// Print the usage text.
    Help,
    /// Run a command.
    Run(Box<RunArgs>),
}

/// Parsed arguments for a `Request::Run` invocation, boxed to keep `Request` small.
struct RunArgs {
    /// `build` or `list`.
    command: String,
    /// Repository root override.
    root: Option<PathBuf>,
    /// Output root override.
    out: Option<PathBuf>,
    /// Language folder copy override.
    lang: Option<PathBuf>,
    /// KTX-Software executable override.
    ktx: Option<PathBuf>,
    /// Input mission-lighting cache for `lighting`.
    input: Option<PathBuf>,
    /// Extra missions to resolve, by file stem.
    missions: Vec<String>,
    /// Extra weapon datablocks to resolve, by name.
    weapons: Vec<String>,
    /// Restrict to the MVP roots only, skipping automatic registered bot/weapon/engineering discovery.
    mvp: bool,
    /// The interiors of `interior-lighting`, in chunk order.
    difs: Vec<PathBuf>,
    /// The release commands' options.
    release: ReleaseArgs,
    /// The `reviewed-ktx` command's options.
    reviewed: ReviewedArgs,
}

/// The options of `reviewed-ktx`.
struct ReviewedArgs {
    /// Path to JSONL/JSON selections exported from the reviewed SQLite DB.
    selections: Option<PathBuf>,
    /// Optional tier subset.
    tiers: Vec<Tier>,
    /// Optional parallel worker count.
    jobs: Option<usize>,
    /// Rebuild ignoring fingerprint cache.
    force: bool,
    /// Plan only, write nothing.
    dry_run: bool,
}

/// The options of `bundle`, `check-bundles` and `push`.
struct ReleaseArgs {
    /// Asset release identifier.
    version: Option<String>,
    /// The apps `push` copies into.
    apps: Vec<PathBuf>,
}

/// Parses a comma-separated `--tiers` list into unique [`Tier`] values.
fn parse_tiers_arg(raw: &str, tiers: &mut Vec<Tier>) -> Result<(), String> {
    for name in raw.split(',').filter(|s| !s.is_empty()) {
        let tier = Tier::from_name(name)
            .ok_or_else(|| format!("unknown tier: {name} (expected low,medium,high,ultra)"))?;
        if !tiers.contains(&tier) {
            tiers.push(tier);
        }
    }
    if tiers.is_empty() {
        return Err("--tiers needs at least one tier".to_owned());
    }
    Ok(())
}

/// Parses the arguments after the program name; `Err` carries the message to print.
fn parse_args(args: impl Iterator<Item = String>) -> Result<Request, String> {
    let (mut command, mut root, mut out, mut lang, mut ktx, mut input) =
        (None, None, None, None, None, None);
    let mut missions = Vec::new();
    let mut weapons = Vec::new();
    let mut mvp = false;
    let mut difs = Vec::new();
    let mut apps = Vec::new();
    let mut version = None;
    let mut selections = None;
    let mut tiers = Vec::new();
    let mut jobs = None;
    let mut force = false;
    let mut dry_run = false;
    let mut args = args;
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--help" | "-h" => return Ok(Request::Help),
            "--root" => root = Some(args.next().ok_or("--root needs a directory")?.into()),
            "--out" => out = Some(args.next().ok_or("--out needs a directory")?.into()),
            "--lang" => lang = Some(args.next().ok_or("--lang needs a directory")?.into()),
            "--ktx" => ktx = Some(args.next().ok_or("--ktx needs an executable path")?.into()),
            "--dif" => difs.push(args.next().ok_or("--dif needs a file")?.into()),
            "--app" => apps.push(args.next().ok_or("--app needs an app folder")?.into()),
            "--input" => input = Some(args.next().ok_or("--input needs a file")?.into()),
            "--version" => version = Some(args.next().ok_or("--version needs an ID")?),
            "--selections" => {
                selections = Some(args.next().ok_or("--selections needs a file")?.into());
            }
            "--tiers" => {
                let raw = args.next().ok_or("--tiers needs a comma-separated list")?;
                parse_tiers_arg(&raw, &mut tiers)?;
            }
            "--jobs" => {
                let raw = args.next().ok_or("--jobs needs a positive integer")?;
                let parsed: usize = raw
                    .parse()
                    .map_err(|_| format!("invalid --jobs value: {raw}"))?;
                if parsed == 0 {
                    return Err("--jobs must be at least 1".to_owned());
                }
                jobs = Some(parsed);
            }
            "--force" => force = true,
            "--dry-run" => dry_run = true,
            "--mission" => {
                let stem = args.next().ok_or("--mission needs a mission file stem")?;
                if stem.is_empty() || !stem.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
                    return Err(format!(
                        "--mission {stem}: a stem is letters, digits and `_`"
                    ));
                }
                missions.push(stem);
            }
            "--weapon" => {
                let name = args
                    .next()
                    .ok_or("--weapon needs a weapon datablock name")?;
                if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
                    return Err(format!(
                        "--weapon {name}: a name is letters, digits and `_`"
                    ));
                }
                weapons.push(name);
            }
            "--mvp" => mvp = true,
            "build" | "list" | "encoders" | "lighting" | "interior-lighting" | "sounds" | "hud"
            | "menu-layout" | "atlas" | "reviewed-ktx" | "bundle" | "bundle-lobby"
            | "check-bundles" | "check-lobby" | "push"
                if command.is_none() =>
            {
                command = Some(arg);
            }
            other => return Err(format!("unknown argument: {other}")),
        }
    }
    Ok(Request::Run(Box::new(RunArgs {
        command: command.unwrap_or_else(|| "build".to_owned()),
        root,
        out,
        lang,
        ktx,
        input,
        missions,
        weapons,
        mvp,
        difs,
        release: ReleaseArgs { version, apps },
        reviewed: ReviewedArgs {
            selections,
            tiers,
            jobs,
            force,
            dry_run,
        },
    })))
}

/// The repository root: the nearest ancestor of `start` that holds `pnpm-workspace.yaml`.
fn find_repo_root(start: &Path) -> Option<PathBuf> {
    start
        .ancestors()
        .find(|directory| directory.join("pnpm-workspace.yaml").is_file())
        .map(Path::to_path_buf)
}

/// Runs the tool and returns its exit code, or an I/O error from writing the report.
fn run() -> io::Result<ExitCode> {
    let mut out = io::stdout().lock();
    let run = match parse_args(std::env::args().skip(1)) {
        Ok(Request::Help) => {
            write!(out, "{HELP}")?;
            return Ok(ExitCode::SUCCESS);
        }
        Ok(Request::Run(run)) => *run,
        Err(message) => {
            logger::error("asset-pack", "bad arguments", &[message.as_str().into()]);
            writeln!(io::stderr().lock(), "{message}\n\n{HELP}")?;
            return Ok(ExitCode::from(2));
        }
    };
    let cwd = std::env::current_dir()?;
    let root = run.root.as_ref().map_or_else(
        || find_repo_root(&cwd).unwrap_or_else(|| cwd.clone()),
        |r| cwd.join(r),
    );
    if let Some(result) = bundles_command(
        &mut out,
        &run.command,
        &root,
        run.out.as_deref(),
        run.release.version.as_deref(),
        &run.release.apps,
    )? {
        return Ok(result);
    }
    if let Some(result) = lighting_command(&mut out, &run, &root)? {
        return Ok(result);
    }
    if run.command == "reviewed-ktx" {
        return reviewed_ktx_command(&mut out, &run, &root, &cwd);
    }
    let layout = match Layout::new(&root, run.out.map(|path| cwd.join(path)).as_deref()) {
        Ok(mut layout) => {
            if let Some(lang) = run.lang {
                layout.lang = cwd.join(lang);
            }
            layout
                .with_missions(run.missions)
                .with_weapons(run.weapons)
                .with_mvp_only(run.mvp)
        }
        Err(error) => {
            writeln!(out, "FAIL asset-pack: {error}")?;
            return Ok(ExitCode::from(2));
        }
    };
    if run.command == "menu-layout" {
        return report_command(
            &mut out,
            "menu-layout",
            asset_pack::menu_layout::produce(&layout),
        );
    }
    log_resolving(&run.command, &layout);
    let resolved = match resolve(&layout) {
        Ok(resolved) => resolved,
        Err(error) => {
            logger::error(
                "asset-pack",
                "resolve failed",
                &[error.to_string().as_str().into()],
            );
            writeln!(out, "FAIL asset-pack: {error}")?;
            return Ok(ExitCode::from(2));
        }
    };
    if run.command == "list" {
        return list(&mut out, &resolved);
    }
    if run.command == "hud" {
        return hud(&mut out, &layout);
    }
    if run.command == "atlas" {
        return atlas(&mut out, &layout);
    }
    if run.command == "sounds" {
        return sounds(&mut out, &layout, &resolved);
    }
    let ktx = run
        .ktx
        .unwrap_or_else(|| PathBuf::from(if cfg!(windows) { "ktx.exe" } else { "ktx" }));
    if let Err(error) = encode_ktx2::check_version(&ktx) {
        writeln!(
            out,
            "FAIL asset-pack: KTX-Software 4.4.2 required; install the official release or pass --ktx: {error}"
        )?;
        return Ok(ExitCode::from(2));
    }
    if run.command == "encoders" {
        return encoders(&mut out, &layout, &resolved, &ktx);
    }
    build(&mut out, &layout, &resolved, &ktx)
}

/// Runs `reviewed-ktx`, baking reviewed world textures into `<stem>.<tier>.ktx2[.glb]` under `work/`.
fn reviewed_ktx_command(
    out: &mut impl Write,
    run: &RunArgs,
    root: &Path,
    cwd: &Path,
) -> io::Result<ExitCode> {
    let Some(selections) = run.reviewed.selections.as_ref() else {
        writeln!(
            out,
            "FAIL asset-pack reviewed-ktx: requires --selections <jsonl>"
        )?;
        return Ok(ExitCode::from(2));
    };
    let layout = match Layout::new(root, run.out.as_ref().map(|p| cwd.join(p)).as_deref()) {
        Ok(layout) => layout,
        Err(error) => {
            writeln!(out, "FAIL asset-pack reviewed-ktx: {error}")?;
            return Ok(ExitCode::from(2));
        }
    };
    let ktx = run
        .ktx
        .clone()
        .unwrap_or_else(|| PathBuf::from(if cfg!(windows) { "ktx.exe" } else { "ktx" }));
    if !run.reviewed.dry_run
        && let Err(error) = encode_ktx2::check_version(&ktx)
    {
        writeln!(
            out,
            "FAIL asset-pack reviewed-ktx: KTX-Software 4.4.2 required; install the official release or pass --ktx: {error}"
        )?;
        return Ok(ExitCode::from(2));
    }
    let tiers = if run.reviewed.tiers.is_empty() {
        Tier::ALL.to_vec()
    } else {
        run.reviewed.tiers.clone()
    };
    let jobs = run
        .reviewed
        .jobs
        .unwrap_or_else(|| std::thread::available_parallelism().map_or(1, usize::from));
    let options = BakeOptions {
        selections: cwd.join(selections),
        out: layout.out,
        ktx,
        tiers,
        jobs,
        force: run.reviewed.force,
        dry_run: run.reviewed.dry_run,
    };
    match reviewed_ktx::bake(&options) {
        Ok(report) => {
            writeln!(out, "# asset-pack reviewed-ktx\n\n{}", report.render())?;
            Ok(ExitCode::SUCCESS)
        }
        Err(error) => {
            writeln!(out, "FAIL asset-pack reviewed-ktx: {error}")?;
            Ok(ExitCode::FAILURE)
        }
    }
}

/// Runs a lighting extraction before constructing the conversion layout.
fn lighting_command(
    out: &mut impl Write,
    run: &RunArgs,
    root: &Path,
) -> io::Result<Option<ExitCode>> {
    if run.command == "lighting" {
        let result = lighting(root, run.input.as_deref(), run.out.as_deref());
        return report_command(out, "lighting", result).map(Some);
    }
    if run.command == "interior-lighting" {
        let stem = run.missions.first().map(String::as_str);
        let result = interior_lighting(
            root,
            run.input.as_deref(),
            run.out.as_deref(),
            stem,
            &run.difs,
        );
        return report_command(out, "interior-lighting", result).map(Some);
    }
    Ok(None)
}

/// Logs the plan inputs before resolving them.
fn log_resolving(command: &str, layout: &Layout) {
    logger::info(
        "asset-pack",
        "resolving",
        &[Value::Map(vec![
            ("command".to_owned(), command.into()),
            (
                "scripts".to_owned(),
                layout.scripts.display().to_string().into(),
            ),
            (
                "assets".to_owned(),
                layout.assets.display().to_string().into(),
            ),
        ])],
    );
}

/// Dispatches asset bundle release commands (`bundle`, `check-bundles`, `push`) before the conversion path.
// spec: docs/specs/game/engine/asset-bundles.md#producing-bundles
fn bundles_command(
    out: &mut impl Write,
    command: &str,
    root: &Path,
    output: Option<&Path>,
    version: Option<&str>,
    apps: &[PathBuf],
) -> io::Result<Option<ExitCode>> {
    if command == "push" {
        let result = push_command(root, output, version, apps);
        return report_command(out, "push", result).map(Some);
    }
    let default_base = match command {
        "bundle" | "check-bundles" => "work/cdn/assets",
        "bundle-lobby" | "check-lobby" => "work/private-lobby/assets",
        _ => return Ok(None),
    };
    let base = output.map_or_else(|| root.join(default_base), |path| root.join(path));
    let result = match command {
        "bundle" => asset_pack::bundles::bundle(root, &base, version),
        "bundle-lobby" => asset_pack::bundles::bundle_lobby(root, &base, version),
        "check-lobby" => asset_pack::bundles::check_lobby(&base, version),
        _ => asset_pack::bundles::check(&base, version),
    };
    report_command(out, command, result).map(Some)
}

/// Copies a released version into each app's `public/assets/` and reports one line per app (T-427).
// spec: docs/specs/game/engine/asset-bundles.md#apps-public-assets-folder
fn push_command(
    root: &Path,
    output: Option<&Path>,
    version: Option<&str>,
    apps: &[PathBuf],
) -> Result<String, String> {
    let source = output.map_or_else(|| root.join("work/cdn/assets"), |path| root.join(path));
    let apps: Vec<asset_pack::push::AppPush> = if apps.is_empty() {
        asset_pack::push::ASSET_APPS
            .iter()
            .map(|(app, bundles)| asset_pack::push::AppPush {
                app: PathBuf::from(app),
                bundles: bundles.iter().map(|name| (*name).to_owned()).collect(),
            })
            .collect()
    } else {
        apps.iter()
            .map(|app| asset_pack::push::AppPush::parse(&app.to_string_lossy()))
            .collect()
    };
    let (version, pushed) = asset_pack::push::push(root, &source, version, &apps, |path| {
        asset_pack::push::git_ignores(root, path)
    })?;
    let lines: Vec<String> = pushed
        .iter()
        .map(|app| {
            format!(
                "- {}/public/assets: {version} ({} files copied, {} already there), dev/index.json -> {version}",
                app.app, app.copied, app.kept
            )
        })
        .collect();
    Ok(format!(
        "version {version} from {}\n{}",
        source.display(),
        lines.join("\n")
    ))
}

/// Prints one command's result as a report ending in `PASS <name>` or `FAIL <name>: <message>`.
fn report_command(
    out: &mut impl Write,
    name: &str,
    result: Result<String, String>,
) -> io::Result<ExitCode> {
    match result {
        Ok(message) => {
            writeln!(out, "# asset-pack {name}\n\n{message}\n\nPASS {name}")?;
            Ok(ExitCode::SUCCESS)
        }
        Err(message) => {
            writeln!(out, "# asset-pack {name}\n\nFAIL {name}: {message}")?;
            Ok(ExitCode::from(1))
        }
    }
}

/// Rebuilds each interior's lightmap atlas from the cache's interior chunks (T-270) and writes one lossless WebP each.
fn interior_lighting(
    root: &Path,
    input: Option<&Path>,
    output: Option<&Path>,
    stem: Option<&str>,
    difs: &[PathBuf],
) -> Result<String, String> {
    let input = input.ok_or("interior-lighting requires --input")?;
    let output = output.ok_or("interior-lighting requires --out")?;
    let stem = stem.ok_or("interior-lighting requires --mission <stem>")?;
    let work = root
        .join("work")
        .canonicalize()
        .map_err(|error| error.to_string())?;
    std::fs::create_dir_all(output).map_err(|error| error.to_string())?;
    let output = output.canonicalize().map_err(|error| error.to_string())?;
    if !output.starts_with(&work) {
        return Err("output must be under work/".into());
    }
    let input = input.canonicalize().map_err(|error| error.to_string())?;
    if !input.starts_with(&work) {
        return Err("input must be a copy under work/".into());
    }
    let cache = std::fs::read(&input).map_err(|error| error.to_string())?;
    let chunks = asset_pack::interior_lighting::interior_chunks(&cache)?;
    if chunks.len() != difs.len() {
        return Err(format!(
            "the cache has {} interior chunks, {} --dif given",
            chunks.len(),
            difs.len()
        ));
    }
    let mut report = Vec::new();
    for (index, (chunk, dif)) in chunks.iter().zip(difs).enumerate() {
        let dif = dif
            .canonicalize()
            .map_err(|error| format!("{}: {error}", dif.display()))?;
        if !dif.starts_with(&work) {
            return Err("a --dif must be a copy under work/".into());
        }
        let bytes = std::fs::read(&dif).map_err(|error| error.to_string())?;
        let crc = asset_pack::interior_lighting::torque_crc(&bytes);
        if crc != chunk.crc {
            return Err(format!(
                "interior {index}: {} has CRC {crc:#x}, the chunk {:#x}",
                dif.display(),
                chunk.crc
            ));
        }
        let resource = botzin_dif::InteriorResource::parse(&bytes)
            .map_err(|error| format!("{}: {error}", dif.display()))?;
        let base: Vec<Vec<Vec<u8>>> = resource
            .detail_levels
            .iter()
            .map(|level| level.lightmaps.clone())
            .collect();
        let pages = asset_pack::interior_lighting::instance_pages(chunk, &base)
            .map_err(|error| format!("interior {index}: {error}"))?;
        let atlas = asset_pack::interior_lighting::stack_pages(&pages)?;
        let path = output.join(format!("{stem}_interior{index}_lm.webp"));
        atlas
            .save_with_format(&path, image::ImageFormat::WebP)
            .map_err(|error| error.to_string())?;
        let check = image::open(&path)
            .map_err(|error| error.to_string())?
            .into_rgb8();
        if check != atlas {
            return Err(format!("{} does not read back identical", path.display()));
        }
        let colors = asset_pack::interior_lighting::vertex_colors(chunk)
            .map_err(|error| format!("interior {index}: {error}"))?;
        let windings = resource
            .detail_levels
            .first()
            .map_or(0, |level| level.windings.len());
        if colors.len() != windings * 3 {
            return Err(format!(
                "interior {index}: {} vertex colours for {windings} winding entries",
                colors.len() / 3
            ));
        }
        let colors_path = output.join(format!("{stem}_interior{index}_vc.bin"));
        std::fs::write(&colors_path, &colors).map_err(|error| error.to_string())?;
        report.push(format!(
            "- interior {index}: {} -> {} ({}x{}, {} pages, {} lit)",
            dif.display(),
            path.display(),
            atlas.width(),
            atlas.height(),
            pages.len(),
            chunk.detail_counts.first().copied().unwrap_or(0)
        ));
        report.push(format!(
            "  vertex colours: {} ({} winding entries)",
            colors_path.display(),
            windings
        ));
    }
    Ok(report.join("\n"))
}

/// Decode the cache to a PNG under work; the pixels remain raw five-bit lumels.
fn lighting(root: &Path, input: Option<&Path>, output: Option<&Path>) -> Result<String, String> {
    let input = input.ok_or("lighting requires --input")?;
    let output = output.ok_or("lighting requires --out")?;
    let work = root
        .join("work")
        .canonicalize()
        .map_err(|error| error.to_string())?;
    let parent = output
        .parent()
        .ok_or("output needs a parent directory")?
        .canonicalize()
        .map_err(|error| error.to_string())?;
    if !parent.starts_with(&work) {
        return Err("output must be under work/".into());
    }
    let input = input.canonicalize().map_err(|error| error.to_string())?;
    if !input.starts_with(&work) {
        return Err("input must be a copy under work/".into());
    }
    if output
        .symlink_metadata()
        .is_ok_and(|metadata| metadata.file_type().is_symlink())
    {
        return Err("output must not be a symlink".into());
    }
    let data = std::fs::read(&input).map_err(|error| error.to_string())?;
    let image = asset_pack::lighting::terrain_lumels(&data)?;
    if output
        .extension()
        .is_some_and(|extension| extension == "rgb5551")
    {
        std::fs::write(output, asset_pack::lighting::terrain_rgb5551(&image))
            .map_err(|error| error.to_string())?;
    } else if output
        .extension()
        .is_some_and(|extension| extension == "webp")
    {
        image
            .save_with_format(output, image::ImageFormat::WebP)
            .map_err(|error| error.to_string())?;
    } else {
        image
            .save_with_format(output, image::ImageFormat::Png)
            .map_err(|error| error.to_string())?;
    }
    if output
        .extension()
        .is_some_and(|extension| extension == "webp")
    {
        let check = image::open(output)
            .map_err(|error| error.to_string())?
            .into_rgb8();
        if check != image {
            return Err("encoded lightmap did not round-trip losslessly".into());
        }
    }
    Ok(format!(
        "input: {}\noutput: {}\nterrain: 512×512 RGB, five-bit channels",
        input.display(),
        output.display()
    ))
}

/// Prints every asset with its citation and the chain of datablocks it was reached through.
fn list(out: &mut impl Write, resolved: &Resolved) -> io::Result<ExitCode> {
    for asset in &resolved.plan.assets {
        writeln!(
            out,
            "{} {} <- {} via {}",
            asset.kind.label(),
            asset.source.as_deref().unwrap_or(&asset.install_path),
            asset.cites.first().map_or_default(Citation::render),
            asset.via.join(" > ")
        )?;
    }
    writeln!(
        out,
        "PASS asset-pack: listed {} assets",
        resolved.plan.assets.len()
    )?;
    Ok(ExitCode::SUCCESS)
}

/// Copies the HUD's images and prints one line per image and the verdict.
fn hud(out: &mut impl Write, layout: &Layout) -> io::Result<ExitCode> {
    match produce_hud(layout) {
        Ok(entries) => {
            for entry in &entries {
                writeln!(
                    out,
                    "- {} {}x{} <- {} <- {}",
                    entry.output, entry.width, entry.height, entry.source, entry.cite
                )?;
            }
            writeln!(
                out,
                "PASS asset-pack hud: {} images copied and decoded",
                entries.len()
            )?;
            Ok(ExitCode::SUCCESS)
        }
        Err(error) => {
            writeln!(out, "FAIL asset-pack hud: {error}")?;
            Ok(ExitCode::FAILURE)
        }
    }
}

/// Packs the icon atlases and the HUD's glyph atlas (T-424) and prints one line per atlas and the verdict.
// spec: docs/specs/ui/components.md#glyph-text
fn atlas(out: &mut impl Write, layout: &Layout) -> io::Result<ExitCode> {
    let produced = produce_atlases(layout)
        .and_then(|icons| produce_glyph_atlas(layout).map(|glyphs| (icons, glyphs)));
    match produced {
        Ok((entries, glyphs)) => {
            for entry in &entries {
                writeln!(
                    out,
                    "- {} {}x{} {} icons {} bytes",
                    entry.output, entry.width, entry.height, entry.members, entry.bytes
                )?;
            }
            writeln!(
                out,
                "- {} {}x{} {} glyphs of {} {} bytes",
                glyphs.output,
                glyphs.width,
                glyphs.height,
                glyphs.members,
                HUD_GLYPH_FONTS.join(", "),
                glyphs.bytes
            )?;
            writeln!(
                out,
                "PASS asset-pack atlas: {} icon atlases, {} icons, 1 glyph atlas, {} glyphs, every member decoded back identical",
                entries.len(),
                entries.iter().map(|e| e.members).sum::<usize>(),
                glyphs.members
            )?;
            Ok(ExitCode::SUCCESS)
        }
        Err(error) => {
            writeln!(out, "FAIL asset-pack atlas: {error}")?;
            Ok(ExitCode::FAILURE)
        }
    }
}

/// Produces and checks only the plan's sounds, and prints them with their citations and the verdict.
fn sounds(out: &mut impl Write, layout: &Layout, resolved: &Resolved) -> io::Result<ExitCode> {
    let tool = DtsToGltf {
        root: layout.root.clone(),
    };
    let movies = AssetHeaders {
        root: layout.root.clone(),
    };
    let interiors = DifToGltf {
        root: layout.root.clone(),
    };
    let sounds_tool = FfmpegSoundTool;
    let context = Context {
        root: &layout.root,
        assets: &layout.assets,
        out: &layout.out,
        shapes: &tool,
        movies: &movies,
        interiors: &interiors,
        sounds: &sounds_tool,
    };
    let plan = Plan {
        assets: resolved
            .plan
            .assets
            .iter()
            .filter(|asset| asset.kind == Kind::Sound)
            .cloned()
            .collect(),
    };
    match produce(&context, &plan) {
        Ok(entries) => {
            let mut failed = 0_usize;
            for entry in &entries {
                let verdict = match &entry.outcome {
                    Outcome::Copied { detail, .. } => format!("copied, {detail}"),
                    Outcome::Converted { output, detail } => {
                        format!("converted -> {output}, {detail}")
                    }
                    Outcome::Absent => "absent from the install".to_owned(),
                    other => {
                        failed += 1;
                        format!("FAILED {other:?}")
                    }
                };
                writeln!(
                    out,
                    "- {} ({}) <- {}",
                    entry
                        .asset
                        .source
                        .as_deref()
                        .unwrap_or(&entry.asset.install_path),
                    verdict,
                    entry.asset.cites.first().map_or_default(Citation::render)
                )?;
            }
            if failed == 0 {
                writeln!(out, "PASS asset-pack sounds: {} sounds", entries.len())?;
                Ok(ExitCode::SUCCESS)
            } else {
                writeln!(
                    out,
                    "FAIL asset-pack sounds: {failed} of {} failed",
                    entries.len()
                )?;
                Ok(ExitCode::FAILURE)
            }
        }
        Err(error) => {
            writeln!(out, "FAIL asset-pack sounds: {error}")?;
            Ok(ExitCode::from(2))
        }
    }
}

/// Prints the encoder comparison tables for the pack's images and sounds.
fn encoders(
    out: &mut impl Write,
    layout: &Layout,
    resolved: &Resolved,
    ktx: &Path,
) -> io::Result<ExitCode> {
    let scratch = layout.out.join(".asset-pack-encoder-scratch");
    std::fs::create_dir_all(&scratch)?;
    let entries: Vec<Entry> = resolved
        .plan
        .assets
        .iter()
        .map(|asset| Entry {
            asset: asset.clone(),
            outcome: Outcome::Absent,
        })
        .collect();
    writeln!(
        out,
        "## Images (bytes)\n\n{}",
        compare::images(&layout.assets, &scratch, &entries)
    )?;
    writeln!(out, "## KTX2 images (bytes)\n")?;
    for asset in resolved
        .plan
        .assets
        .iter()
        .filter(|asset| asset.kind == Kind::Image)
    {
        let Some(source) = asset.source.as_deref() else {
            continue;
        };
        let path = asset_pack::paths::os_path(&layout.assets, source);
        let bytes = std::fs::read(&path)?;
        let raw = encode_ktx2::is_raw_texture(source);
        let repeat = !source.to_ascii_lowercase().contains("/skies/");
        match encode_ktx2::encode(
            ktx,
            &bytes,
            encode_ktx2::Settings { raw, repeat },
            &scratch.join("ktx"),
        ) {
            Ok(Some((encoded, psnr))) => {
                writeln!(out, "{source}: {} bytes, PSNR {psnr:.2} dB", encoded.len())?;
            }
            Ok(None) => {
                let reason =
                    encode_ktx2::fallback_reason(&bytes).unwrap_or("source cannot be decoded");
                writeln!(out, "{source}: WebP fallback ({reason})")?;
            }
            Err(error) => {
                writeln!(out, "FAIL asset-pack: {source}: {error}")?;
                return Ok(ExitCode::FAILURE);
            }
        }
    }
    writeln!(
        out,
        "## Sounds (bytes)\n\n{}",
        compare::sounds(&layout.assets, &scratch, &entries)
    )?;
    std::fs::remove_dir_all(&scratch)?;
    writeln!(
        out,
        "PASS asset-pack: compared encoders on {} assets",
        entries.len()
    )?;
    Ok(ExitCode::SUCCESS)
}

/// Produces and checks every asset, prints the report, and maps the verdict to an exit code.
fn build(
    out: &mut impl Write,
    layout: &Layout,
    resolved: &Resolved,
    ktx: &Path,
) -> io::Result<ExitCode> {
    let tool = DtsToGltf {
        root: layout.root.clone(),
    };
    let movies = AssetHeaders {
        root: layout.root.clone(),
    };
    let interiors = DifToGltf {
        root: layout.root.clone(),
    };
    let sounds_tool = FfmpegSoundTool;
    let context = Context {
        root: &layout.root,
        assets: &layout.assets,
        out: &layout.out,
        shapes: &tool,
        movies: &movies,
        interiors: &interiors,
        sounds: &sounds_tool,
    };
    match produce(&context, &resolved.plan) {
        Ok(entries) => {
            let summary = Summary::of(&entries, resolved.statics, resolved.fixture_statics);
            let ktx_report = match ktx_pack::build(
                ktx,
                &layout.assets,
                &layout.out,
                &layout.out.join(".asset-pack-ktx-scratch"),
                &entries,
            ) {
                Ok(report) => report,
                Err(error) => {
                    writeln!(out, "FAIL asset-pack: KTX2: {error}")?;
                    return Ok(ExitCode::FAILURE);
                }
            };
            writeln!(out, "## KTX2: {} image bytes\n", ktx_report.bytes)?;
            for line in ktx_report.lines {
                writeln!(out, "- {line}")?;
            }
            if layout.lang.is_dir() {
                match produce_hud(layout) {
                    Ok(images) => {
                        writeln!(out, "PASS asset-pack hud: {} images", images.len())?;
                    }
                    Err(error) => {
                        writeln!(out, "FAIL asset-pack hud: {error}")?;
                        return Ok(ExitCode::FAILURE);
                    }
                }
            }
            write!(out, "{}", render(&entries, &summary))?;
            logger::info(
                "asset-pack",
                if summary.passed() { "passed" } else { "failed" },
                &[],
            );
            Ok(if summary.passed() {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
            })
        }
        Err(error) => {
            logger::error(
                "asset-pack",
                "run failed",
                &[error.to_string().as_str().into()],
            );
            writeln!(out, "FAIL asset-pack: {error}")?;
            Ok(ExitCode::from(2))
        }
    }
}

/// Runs the command line: maps a failure to write the report onto exit code 2.
pub(crate) fn main() -> ExitCode {
    run().unwrap_or(ExitCode::from(2))
}
