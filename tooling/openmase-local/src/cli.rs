//! Command-line argument parsing and markdown help text for `openmase-local`.

use std::ffi::OsString;
use std::path::PathBuf;

use crate::Error;
use crate::launch::{DEFAULT_LOCK_WAIT_SECS, LaunchMode, LaunchOptions};
use crate::stage::StageOptions;

/// Markdown `--help` output matching `docs/best-practices/tooling-scripts.md`.
pub const HELP: &str = "\
# openmase-local

Reproducible local staging, building, database initialization, server lifecycle and optional client launcher for
`Botzin.OpenMASE` under `work/openmase-local/` (leaving `vendor/` untouched and preserving `-mase none` offline launches).

## Synopsis

```text
pnpm --filter @botzin/openmase-local start <subcommand> [options]
```

## Subcommands

| Subcommand | Meaning |
| --- | --- |
| `stage` | Stage game copy, `base/prefs-openmase.cs`, `server/.env`, `botzin.db` and build `bin/openmase` under `work/` |
| `build` | Build `vendor/Botzin.OpenMASE/src` into `<out>/bin/openmase[.exe]` without modifying `vendor/` |
| `init-db` | Idempotently create tables, load `items.sql` and seed `tester`/`tester2` (use `--force` to reset) |
| `status` | Read-only status of vendor inputs, staged runtime artifacts, DB counts and OpenMASE ports |
| `server <start\\|stop\\|run>` | Start (background), stop, or run (foreground) the local OpenMASE server |
| `launch` | Launch staged `botzin.patch.exe` in `--mode openmase` (optional) or `--mode offline` (`-mase none`) |

## Common options

| Option | Default | Meaning |
| --- | --- | --- |
| `--root <dir>` | nearest `pnpm-workspace.yaml` ancestor | Repository root |
| `--out <dir>` | `work/openmase-local` | Output directory (must stay inside `<root>/work/`) |

## Subcommand options

| Option | Applies to | Default | Meaning |
| --- | --- | --- | --- |
| `--force` | `stage`, `init-db` | off | Overwrite staged files / reset `botzin.db` |
| `--rebuild` | `stage` | off | Rebuild OpenMASE binary even when it already exists |
| `--skip-build` | `stage` | off | Stage files and DB without running `go build` |
| `--wait <secs>` | `server start` | `10` | Seconds to wait for TCP 33600/33650/27999 and UDP 28002 |
| `--mode <openmase\\|offline>` | `launch` | `openmase` | Optional local OpenMASE vs. preserved offline (`-mase none`) |
| `--mase <ip>` | `stage`, `launch` | `127.0.0.1` | MASE server IP address |
| `--lang <code>` | `launch` | `en-us` | Client `-lang` flag |
| `--prefs <relpath>` | `launch` | `base/prefs-openmase.cs` (openmase) / none (offline) | Client `-prefs` script |
| `--display <disp>` | `launch` | `$DISPLAY` | X11 display on Linux |
| `--prefix <dir>` | `launch` | `$WINEPREFIX` or `<out>/proton-prefix` | Proton/Wine prefix on Linux/macOS |
| `--proton <dir>` | `launch` | `$PROTONPATH` or newest Steam `GE-Proton*` | Proton directory on Linux |
| `--lock-wait <secs>` | `launch` | `3600` | Max seconds to wait for `work/.proton.lock` |
| `--dry-run` | `launch` | off | Print the resolved platform command without launching |

## Example

```text
pnpm --filter @botzin/openmase-local start status
pnpm --filter @botzin/openmase-local start stage
pnpm --filter @botzin/openmase-local start launch --mode offline --dry-run
```
";

/// Common flags shared across subcommands.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct CommonArgs {
    /// Explicit repository root override.
    pub root: Option<PathBuf>,
    /// Explicit output directory override (must be inside `<root>/work/`).
    pub out: Option<PathBuf>,
}

/// Server sub-action.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ServerAction {
    /// Start in background and wait for ports.
    Start {
        /// Maximum seconds to wait for all 4 ports to bind.
        wait_secs: u64,
    },
    /// Stop background server and clear PID file.
    Stop,
    /// Run in foreground.
    Run,
}

/// Parsed CLI command.
#[derive(Clone, Debug)]
pub enum Request {
    /// Print help text.
    Help,
    /// Stage runtime under `work/`.
    Stage {
        /// Shared path flags.
        common: CommonArgs,
        /// Stage options.
        options: StageOptions,
    },
    /// Build Go `OpenMASE` binary into `work/`.
    Build {
        /// Shared path flags.
        common: CommonArgs,
    },
    /// Initialize SQLite DB.
    InitDb {
        /// Shared path flags.
        common: CommonArgs,
        /// Reset existing database before initializing.
        force: bool,
    },
    /// Read-only status check.
    Status {
        /// Shared path flags.
        common: CommonArgs,
    },
    /// Manage the local `OpenMASE` server.
    Server {
        /// Shared path flags.
        common: CommonArgs,
        /// Start, stop or run.
        action: ServerAction,
    },
    /// Launch the staged v1.17 client.
    Launch {
        /// Shared path flags.
        common: CommonArgs,
        /// Launch options.
        options: LaunchOptions,
    },
}

/// Reads the next CLI argument or returns a missing-value usage error.
fn next_val(iter: &mut impl Iterator<Item = String>, flag: &str) -> Result<String, Error> {
    iter.next()
        .ok_or_else(|| Error::Usage(format!("missing value for `{flag}`")))
}

/// Parses a `u64` flag value.
fn parse_u64(raw: &str, flag: &str) -> Result<u64, Error> {
    raw.parse::<u64>()
        .map_err(|_| Error::Usage(format!("invalid integer `{raw}` for `{flag}`")))
}

/// Parses `--root` or `--out` when matched, returning `Ok(true)` if consumed.
fn try_parse_common(
    flag: &str,
    iter: &mut impl Iterator<Item = String>,
    common: &mut CommonArgs,
) -> Result<bool, Error> {
    match flag {
        "--root" => {
            common.root = Some(PathBuf::from(next_val(iter, flag)?));
            Ok(true)
        }
        "--out" => {
            common.out = Some(PathBuf::from(next_val(iter, flag)?));
            Ok(true)
        }
        _ => Ok(false),
    }
}

/// Parses options for `stage`.
fn parse_stage(iter: &mut impl Iterator<Item = String>) -> Result<Request, Error> {
    let mut common = CommonArgs::default();
    let mut options = StageOptions::default();
    while let Some(arg) = iter.next() {
        if try_parse_common(&arg, iter, &mut common)? {
            continue;
        }
        match arg.as_str() {
            "--force" => options.force = true,
            "--rebuild" => options.rebuild = true,
            "--skip-build" => options.skip_build = true,
            "--mase" => options.mase_ip = next_val(iter, "--mase")?,
            "--login" => options.login = next_val(iter, "--login")?,
            "--password" => options.password = next_val(iter, "--password")?,
            "-h" | "--help" => return Ok(Request::Help),
            other => return Err(Error::Usage(format!("unknown `stage` option `{other}`"))),
        }
    }
    Ok(Request::Stage { common, options })
}

/// Parses options for `build`.
fn parse_build(iter: &mut impl Iterator<Item = String>) -> Result<Request, Error> {
    let mut common = CommonArgs::default();
    while let Some(arg) = iter.next() {
        if try_parse_common(&arg, iter, &mut common)? {
            continue;
        }
        match arg.as_str() {
            "-h" | "--help" => return Ok(Request::Help),
            other => return Err(Error::Usage(format!("unknown `build` option `{other}`"))),
        }
    }
    Ok(Request::Build { common })
}

/// Parses options for `init-db`.
fn parse_init_db(iter: &mut impl Iterator<Item = String>) -> Result<Request, Error> {
    let mut common = CommonArgs::default();
    let mut force = false;
    while let Some(arg) = iter.next() {
        if try_parse_common(&arg, iter, &mut common)? {
            continue;
        }
        match arg.as_str() {
            "--force" => force = true,
            "-h" | "--help" => return Ok(Request::Help),
            other => return Err(Error::Usage(format!("unknown `init-db` option `{other}`"))),
        }
    }
    Ok(Request::InitDb { common, force })
}

/// Parses options for `status`.
fn parse_status(iter: &mut impl Iterator<Item = String>) -> Result<Request, Error> {
    let mut common = CommonArgs::default();
    while let Some(arg) = iter.next() {
        if try_parse_common(&arg, iter, &mut common)? {
            continue;
        }
        match arg.as_str() {
            "-h" | "--help" => return Ok(Request::Help),
            other => return Err(Error::Usage(format!("unknown `status` option `{other}`"))),
        }
    }
    Ok(Request::Status { common })
}

/// Parses options for `server <start|stop|run>`.
fn parse_server(iter: &mut impl Iterator<Item = String>) -> Result<Request, Error> {
    let mut common = CommonArgs::default();
    let sub = iter
        .next()
        .ok_or_else(|| Error::Usage("expected `server <start|stop|run>`".to_owned()))?;
    if sub == "-h" || sub == "--help" {
        return Ok(Request::Help);
    }
    let mut wait_secs = 10u64;
    while let Some(arg) = iter.next() {
        if try_parse_common(&arg, iter, &mut common)? {
            continue;
        }
        match arg.as_str() {
            "--wait" if sub == "start" => {
                wait_secs = parse_u64(&next_val(iter, "--wait")?, "--wait")?;
            }
            "-h" | "--help" => return Ok(Request::Help),
            other => {
                return Err(Error::Usage(format!(
                    "unknown `server {sub}` option `{other}`"
                )));
            }
        }
    }
    let action = match sub.as_str() {
        "start" => ServerAction::Start { wait_secs },
        "stop" => ServerAction::Stop,
        "run" => ServerAction::Run,
        other => {
            return Err(Error::Usage(format!(
                "unknown `server` subcommand `{other}` (expected `start`, `stop` or `run`)"
            )));
        }
    };
    Ok(Request::Server { common, action })
}

/// Parses options for `launch`.
fn parse_launch(iter: &mut impl Iterator<Item = String>) -> Result<Request, Error> {
    let mut common = CommonArgs::default();
    let mut options = LaunchOptions {
        lock_wait_secs: DEFAULT_LOCK_WAIT_SECS,
        ..LaunchOptions::default()
    };
    while let Some(arg) = iter.next() {
        if try_parse_common(&arg, iter, &mut common)? {
            continue;
        }
        match arg.as_str() {
            "--mode" => options.mode = LaunchMode::parse(&next_val(iter, "--mode")?)?,
            "--mase" => options.mase_ip = next_val(iter, "--mase")?,
            "--lang" => options.lang = next_val(iter, "--lang")?,
            "--prefs" => options.prefs = Some(next_val(iter, "--prefs")?),
            "--display" => options.display = Some(next_val(iter, "--display")?),
            "--prefix" => options.prefix = Some(PathBuf::from(next_val(iter, "--prefix")?)),
            "--proton" => options.proton = Some(PathBuf::from(next_val(iter, "--proton")?)),
            "--umu-run" => options.umu_run = OsString::from(next_val(iter, "--umu-run")?),
            "--wine" => options.wine = OsString::from(next_val(iter, "--wine")?),
            "--lock-wait" => {
                options.lock_wait_secs = parse_u64(&next_val(iter, "--lock-wait")?, "--lock-wait")?;
            }
            "--dry-run" => options.dry_run = true,
            "-h" | "--help" => return Ok(Request::Help),
            other => return Err(Error::Usage(format!("unknown `launch` option `{other}`"))),
        }
    }
    Ok(Request::Launch { common, options })
}

/// Parses CLI arguments (excluding `argv[0]`).
///
/// # Errors
///
/// Returns [`Error::Usage`] on unknown subcommands, unknown flags or invalid values.
pub fn parse_args<I>(args: I) -> Result<Request, Error>
where
    I: IntoIterator<Item = String>,
{
    let mut iter = args.into_iter();
    let Some(first) = iter.next() else {
        return Ok(Request::Help);
    };
    match first.as_str() {
        "-h" | "--help" | "help" => Ok(Request::Help),
        "stage" => parse_stage(&mut iter),
        "build" => parse_build(&mut iter),
        "init-db" => parse_init_db(&mut iter),
        "status" => parse_status(&mut iter),
        "server" => parse_server(&mut iter),
        "launch" => parse_launch(&mut iter),
        other => Err(Error::Usage(format!(
            "unknown subcommand `{other}` (run with `--help` for usage)"
        ))),
    }
}

#[cfg(test)]
mod tests {
    use crate::launch::LaunchMode;

    use super::{Request, ServerAction, parse_args};

    /// Parses launch flags for both `openmase` and `offline` modes.
    #[test]
    fn parses_launch_modes_and_dry_run() {
        let parsed = parse_args(
            [
                "launch",
                "--mode",
                "offline",
                "--dry-run",
                "--lang",
                "pt-br",
            ]
            .into_iter()
            .map(str::to_owned),
        );
        let Ok(Request::Launch { options, .. }) = parsed else {
            return;
        };
        assert_eq!(options.mode, LaunchMode::Offline);
        assert!(options.dry_run);
        assert_eq!(options.lang, "pt-br");
    }

    /// Parses server start with custom `--wait`.
    #[test]
    fn parses_server_start_wait() {
        let parsed = parse_args(
            ["server", "start", "--wait", "25"]
                .into_iter()
                .map(str::to_owned),
        );
        assert!(matches!(
            parsed,
            Ok(Request::Server {
                action: ServerAction::Start { wait_secs: 25 },
                ..
            })
        ));
    }
}
