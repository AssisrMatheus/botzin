//! Command-line front end of `review-board`: parses arguments, loads the manifest and runs the server.

use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::Duration;

use review_board::board::Board;
use review_board::manifest::Manifest;
use review_board::server::{Outcome, serve};

/// Usage text printed for `--help` and after an argument error.
const HELP: &str = "\
# review-board: the owner reviews visual decisions in a browser; the agent reads stdout

synopsis:
  review-board textures <export-manifest.json> [port=8791] [--converted DIR] [--originals DIR]
  review-board serve <manifest.json> [--host 127.0.0.1] [--port 8790] [--timeout-min 120]

stdout, one line each: READY <url> | OPEN <browser/os> | ANSWER <json> | RESULT <json> then DONE | TIMEOUT <json>
Exit 0 after DONE, 3 on timeout, 2 on a usage or manifest error. The final answers are also written to
review-result.json beside the manifest. Reach it from another machine with: ssh -L 8790:localhost:8790 <host>
";

/// Parsed `serve` arguments.
struct ServeArgs {
    /// Manifest file.
    manifest: PathBuf,
    /// Bind address.
    host: String,
    /// Bind port.
    port: u16,
    /// Minutes before giving up.
    timeout_min: u64,
}

/// Parses `serve` arguments, resolving the manifest from `cwd`.
fn parse(args: &[String], cwd: &Path) -> Result<ServeArgs, String> {
    let mut it = args.iter();
    if it.next().map(String::as_str) != Some("serve") {
        return Err("expected the command `serve`".into());
    }
    let mut parsed = ServeArgs {
        manifest: PathBuf::new(),
        host: "127.0.0.1".into(),
        port: 8790,
        timeout_min: 120,
    };
    let mut manifest = None;
    while let Some(arg) = it.next() {
        let mut value = |name: &str| it.next().ok_or_else(|| format!("{name} needs a value"));
        match arg.as_str() {
            "--host" => parsed.host.clone_from(value("--host")?),
            "--port" => {
                parsed.port = value("--port")?
                    .parse()
                    .map_err(|_| "bad --port".to_string())?;
            }
            "--timeout-min" => {
                parsed.timeout_min = value("--timeout-min")?
                    .parse()
                    .map_err(|_| "bad --timeout-min".to_string())?;
            }
            other if other.starts_with("--") => return Err(format!("unknown option {other}")),
            other => manifest = Some(cwd.join(other)),
        }
    }
    parsed.manifest = manifest.ok_or("serve needs <manifest.json>")?;
    Ok(parsed)
}

/// Loads the manifest and board, then serves; returns the exit code.
fn run(args: &[String], cwd: &Path, out: &mut impl Write) -> Result<ExitCode, String> {
    if args.first().is_some_and(|arg| arg == "textures") {
        let path = args
            .get(1)
            .ok_or("textures needs the export manifest path")?;
        let mut args = args.iter().skip(2).peekable();
        let port = if args.peek().is_some_and(|v| !v.starts_with("--")) {
            args.next()
                .ok_or("missing port")?
                .parse()
                .map_err(|_| "invalid port")?
        } else {
            8791
        };
        let mut converted = cwd.join("work/converted");
        let mut originals = cwd.join("originals");
        while let Some(flag) = args.next() {
            let value = cwd.join(args.next().ok_or("missing directory")?);
            match flag.as_str() {
                "--converted" => converted = value,
                "--originals" => originals = value,
                _ => return Err(format!("unknown textures option {flag}")),
            }
        }
        review_board::textures::serve(&cwd.join(path), port, converted, originals, out)
            .map_err(|e| e.to_string())?;
        return Ok(ExitCode::SUCCESS);
    }
    let parsed = parse(args, cwd)?;
    let text = fs::read_to_string(&parsed.manifest)
        .map_err(|e| format!("{}: {e}", parsed.manifest.display()))?;
    let manifest = Manifest::parse(&text).map_err(|e| e.to_string())?;
    let dir = parsed.manifest.parent().unwrap_or(Path::new("."));
    let board = Board::new(manifest, dir).map_err(|e| e.to_string())?;
    let timeout = Duration::from_secs(parsed.timeout_min.saturating_mul(60));
    let outcome = serve(
        board,
        &parsed.host,
        parsed.port,
        timeout,
        &dir.join("review-result.json"),
        out,
    )
    .map_err(|e| e.to_string())?;
    Ok(match outcome {
        Outcome::Done => ExitCode::SUCCESS,
        Outcome::Timeout => ExitCode::from(3),
    })
}

/// Entry point: maps any failure onto exit code 2 with a `FAIL` line.
fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mut out = io::stdout();
    if args.is_empty() || args.iter().any(|a| a == "--help" || a == "-h") {
        return if writeln!(out, "{HELP}").is_ok() {
            ExitCode::SUCCESS
        } else {
            ExitCode::from(2)
        };
    }
    // `pnpm --filter` runs in the package directory and records where it was invoked in `INIT_CWD`.
    let cwd = std::env::var_os("INIT_CWD")
        .map(PathBuf::from)
        .or_else(|| std::env::current_dir().ok())
        .unwrap_or_default();
    match run(&args, &cwd, &mut out) {
        Ok(code) => code,
        Err(message) => {
            let _ = writeln!(
                out,
                "FAIL review-board: {message}\n\nnext step: check the manifest and --help"
            );
            ExitCode::from(2)
        }
    }
}
