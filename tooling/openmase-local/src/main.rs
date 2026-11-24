//! Command-line front end of `openmase-local`: parses arguments, runs library operations and prints markdown reports.

use std::io::{self, Write};
use std::path::Path;
use std::process::ExitCode;

use openmase_local::cli::{CommonArgs, HELP, Request, ServerAction, parse_args};
use openmase_local::db::{default_accounts, init_database};
use openmase_local::launch::{LaunchOptions, execute_launch};
use openmase_local::server::{run_server_foreground, start_server, status, stop_server};
use openmase_local::stage::{StageOptions, build_openmase, stage_all};
use openmase_local::{Error, LOCK_TIMEOUT_EXIT, Layout, find_root};

/// Resolves the repository root and output directory inside `work/`.
///
/// Relative paths resolve from `INIT_CWD` (set by `pnpm --filter`) when present, otherwise from `current_dir`.
fn resolve_layout(common: &CommonArgs) -> Result<Layout, Error> {
    let cwd = std::env::var_os("INIT_CWD")
        .filter(|val| !val.is_empty())
        .map(std::path::PathBuf::from)
        .map_or_else(
            || std::env::current_dir().map_err(|e| Error::io(Path::new("."), e)),
            Ok,
        )?;
    let root = match &common.root {
        Some(path) => {
            if path.is_absolute() {
                path.clone()
            } else {
                cwd.join(path)
            }
        }
        None => find_root(&cwd)?,
    };
    match &common.out {
        Some(out) => {
            let resolved = if out.is_absolute() {
                out.clone()
            } else {
                cwd.join(out)
            };
            Layout::new(&root, &resolved)
        }
        None => Layout::default_for(&root),
    }
}

/// Formats a boolean as `yes` or `no`.
const fn yes_no(value: bool) -> &'static str {
    if value { "yes" } else { "no" }
}

/// Wraps a stdout write error.
fn out_err(err: io::Error) -> Error {
    Error::io(Path::new("stdout"), err)
}

/// Runs `stage` and writes its markdown report.
fn run_stage(
    common: &CommonArgs,
    options: &StageOptions,
    out: &mut impl Write,
) -> Result<ExitCode, Error> {
    let layout = resolve_layout(common)?;
    let summary = stage_all(&layout, options)?;
    writeln!(out, "# openmase-local stage: {}\n", layout.rel(&layout.out)).map_err(out_err)?;
    writeln!(out, "game_files_copied: {}", summary.game_files_copied).map_err(out_err)?;
    writeln!(out, "prefs_written: {}", yes_no(summary.prefs_written)).map_err(out_err)?;
    writeln!(out, "env_copied: {}", yes_no(summary.env_copied)).map_err(out_err)?;
    writeln!(out, "binary_built: {}", yes_no(summary.binary_built)).map_err(out_err)?;
    writeln!(
        out,
        "db: items={}, users={}, user_items={}",
        summary.db_counts.items, summary.db_counts.users, summary.db_counts.user_items
    )
    .map_err(out_err)?;
    writeln!(
        out,
        "seeded_users: {}",
        if summary.seeded_users.is_empty() {
            "none (already present)".to_owned()
        } else {
            summary.seeded_users.join(", ")
        }
    )
    .map_err(out_err)?;
    writeln!(
        out,
        "\nPASS openmase-local stage: {}",
        layout.rel(&layout.out)
    )
    .map_err(out_err)?;
    Ok(ExitCode::SUCCESS)
}

/// Runs `status` and writes its markdown report.
fn run_status(common: &CommonArgs, out: &mut impl Write) -> Result<ExitCode, Error> {
    let layout = resolve_layout(common)?;
    let snap = status(&layout);
    writeln!(
        out,
        "# openmase-local status: {}\n",
        layout.rel(&layout.out)
    )
    .map_err(out_err)?;
    writeln!(out, "staged: {}", yes_no(snap.runtime_staged())).map_err(out_err)?;
    writeln!(
        out,
        "server_listening: {}",
        yes_no(snap.all_ports_listening())
    )
    .map_err(out_err)?;
    if let Some(pid) = snap.recorded_pid {
        writeln!(out, "recorded_pid: {pid}").map_err(out_err)?;
    }
    if let Some(counts) = snap.db_counts {
        writeln!(
            out,
            "db_counts: items={}, users={}, user_items={}",
            counts.items, counts.users, counts.user_items
        )
        .map_err(out_err)?;
    }
    writeln!(
        out,
        "\n## Artifacts\n\n| Item | Path | Present |\n| --- | --- | --- |"
    )
    .map_err(out_err)?;
    let rows = [
        (
            "vendor OpenMASE",
            layout.rel(&layout.vendor_openmase_src()),
            snap.vendor_openmase,
        ),
        (
            "vendor game",
            layout.rel(&layout.vendor_game_install()),
            snap.vendor_game,
        ),
        (
            "server binary",
            layout.rel(&layout.server_bin()),
            snap.binary_present,
        ),
        (
            "server env",
            layout.rel(&layout.server_env()),
            snap.env_present,
        ),
        ("server db", layout.rel(&layout.db_path()), snap.db_present),
        (
            "staged game",
            layout.rel(&layout.game_exe()),
            snap.game_present,
        ),
        (
            "openmase prefs",
            layout.rel(&layout.prefs_openmase()),
            snap.prefs_present,
        ),
    ];
    for (label, path, presence) in rows {
        writeln!(out, "| {label} | `{path}` | {} |", presence.yes_no()).map_err(out_err)?;
    }
    writeln!(
        out,
        "\n## Ports\n\n| Service | Protocol | Port | Listening |\n| --- | --- | --- | --- |"
    )
    .map_err(out_err)?;
    for port in snap.ports {
        writeln!(
            out,
            "| {} | {} | {} | {} |",
            port.service,
            port.proto.as_str(),
            port.port,
            yes_no(port.listening)
        )
        .map_err(out_err)?;
    }
    writeln!(
        out,
        "\nPASS openmase-local status: staged={} listening={}",
        yes_no(snap.runtime_staged()),
        yes_no(snap.all_ports_listening())
    )
    .map_err(out_err)?;
    Ok(ExitCode::SUCCESS)
}

/// Runs `server <start|stop|run>` and writes its markdown report.
fn run_server(
    common: &CommonArgs,
    action: ServerAction,
    out: &mut impl Write,
) -> Result<ExitCode, Error> {
    let layout = resolve_layout(common)?;
    match action {
        ServerAction::Start { wait_secs } => {
            let outcome = start_server(&layout, wait_secs)?;
            writeln!(
                out,
                "# openmase-local server start: {}\n",
                layout.rel(&layout.server_dir())
            )
            .map_err(out_err)?;
            writeln!(out, "already_running: {}", yes_no(outcome.already_running))
                .map_err(out_err)?;
            if let Some(pid) = outcome.pid {
                writeln!(out, "pid: {pid}").map_err(out_err)?;
            }
            writeln!(out, "log: {}", layout.rel(&layout.log_path())).map_err(out_err)?;
            writeln!(
                out,
                "\nPASS openmase-local server start: TCP 33600/33650/27999, UDP 28002"
            )
            .map_err(out_err)?;
            Ok(ExitCode::SUCCESS)
        }
        ServerAction::Stop => {
            stop_server(&layout)?;
            writeln!(
                out,
                "# openmase-local server stop: {}\n\nPASS openmase-local server stop",
                layout.rel(&layout.server_dir())
            )
            .map_err(out_err)?;
            Ok(ExitCode::SUCCESS)
        }
        ServerAction::Run => {
            let code = run_server_foreground(&layout)?;
            Ok(ExitCode::from(
                u8::try_from(code.clamp(0, 255)).unwrap_or(1),
            ))
        }
    }
}

/// Runs `launch` and writes its markdown report.
fn run_launch(
    common: &CommonArgs,
    options: &LaunchOptions,
    out: &mut impl Write,
) -> Result<ExitCode, Error> {
    let layout = resolve_layout(common)?;
    let (plan, exit_code) = execute_launch(&layout, options)?;
    writeln!(
        out,
        "# openmase-local launch: {} ({})\n",
        options.mode.as_str(),
        plan.host_os.as_str()
    )
    .map_err(out_err)?;
    writeln!(out, "dry_run: {}", yes_no(options.dry_run)).map_err(out_err)?;
    writeln!(out, "cwd: {}", layout.rel(&plan.cwd)).map_err(out_err)?;
    if let Some(lock) = &plan.lock_file {
        writeln!(out, "lock: {}", layout.rel(lock)).map_err(out_err)?;
    }
    let rendered_args: Vec<String> = plan
        .args
        .iter()
        .map(|arg| arg.to_string_lossy().into_owned())
        .collect();
    writeln!(
        out,
        "command: {} {}",
        plan.program.to_string_lossy(),
        rendered_args.join(" ")
    )
    .map_err(out_err)?;
    if let Some(code) = exit_code {
        writeln!(out, "exit_code: {code}").map_err(out_err)?;
        return Ok(ExitCode::from(
            u8::try_from(code.clamp(0, 255)).unwrap_or(1),
        ));
    }
    writeln!(
        out,
        "\nPASS openmase-local launch (dry-run): {}",
        options.mode.as_str()
    )
    .map_err(out_err)?;
    Ok(ExitCode::SUCCESS)
}

/// Executes a parsed [`Request`] and writes the markdown report to `out`.
fn execute(request: Request, out: &mut impl Write) -> Result<ExitCode, Error> {
    match request {
        Request::Help => {
            write!(out, "{HELP}").map_err(out_err)?;
            Ok(ExitCode::SUCCESS)
        }
        Request::Stage { common, options } => run_stage(&common, &options, out),
        Request::Build { common } => {
            let layout = resolve_layout(&common)?;
            build_openmase(&layout)?;
            writeln!(
                out,
                "# openmase-local build: {}\n\nsource: {}\noutput: {}\n\nPASS openmase-local build: {}",
                layout.rel(&layout.server_bin()),
                layout.rel(&layout.vendor_openmase_src()),
                layout.rel(&layout.server_bin()),
                layout.rel(&layout.server_bin())
            )
            .map_err(out_err)?;
            Ok(ExitCode::SUCCESS)
        }
        Request::InitDb { common, force } => {
            let layout = resolve_layout(&common)?;
            let summary = init_database(&layout, &default_accounts(), force)?;
            writeln!(
                out,
                "# openmase-local init-db: {}\n\nreset: {}\nloaded_items: {}\ncounts: items={}, users={}, user_items={}\n\nPASS openmase-local init-db: {}",
                layout.rel(&layout.db_path()),
                yes_no(summary.reset),
                yes_no(summary.loaded_items),
                summary.counts.items,
                summary.counts.users,
                summary.counts.user_items,
                layout.rel(&layout.db_path())
            )
            .map_err(out_err)?;
            Ok(ExitCode::SUCCESS)
        }
        Request::Status { common } => run_status(&common, out),
        Request::Server { common, action } => run_server(&common, action, out),
        Request::Launch { common, options } => run_launch(&common, &options, out),
    }
}

/// Program entry point.
fn main() -> ExitCode {
    let mut stdout = io::stdout();
    let mut stderr = io::stderr();
    let result = parse_args(std::env::args().skip(1)).and_then(|req| execute(req, &mut stdout));
    match result {
        Ok(code) => code,
        Err(error @ Error::LockTimeout { .. }) => {
            let _ = writeln!(stderr, "## Error\n\n{error}");
            ExitCode::from(LOCK_TIMEOUT_EXIT)
        }
        Err(error @ Error::Usage(_)) => {
            let _ = writeln!(
                stderr,
                "## Error\n\n{error}\n\nRun with `--help` for usage."
            );
            ExitCode::from(2)
        }
        Err(error) => {
            let _ = writeln!(stderr, "## Error\n\n{error}");
            ExitCode::FAILURE
        }
    }
}
