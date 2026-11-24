//! The offline stage tool's command-line entry point.
use std::io::Write;
use std::process::ExitCode;

/// Runs the command and reports its result.
fn main() -> ExitCode {
    // `pnpm --filter` runs a package script in the package's own folder; a relative `--root` names a path from the
    // repository root, as the other tools' paths do.
    if let Ok(cwd) = std::env::current_dir()
        && let Some(root) = cwd
            .ancestors()
            .find(|p| p.join("pnpm-workspace.yaml").is_file())
        && let Err(error) = std::env::set_current_dir(root)
    {
        let _ = std::io::stderr().write_all(format!("FAIL pwa-stage: {error}\n").as_bytes());
        return ExitCode::FAILURE;
    }
    match pwa_stage::run(&std::env::args().skip(1).collect::<Vec<_>>()) {
        Ok(message) => {
            let _ = std::io::stdout().write_all(format!("{message}\n").as_bytes());
            ExitCode::SUCCESS
        }
        Err(error) => {
            let _ = std::io::stderr().write_all(format!("FAIL pwa-stage: {error}\n").as_bytes());
            ExitCode::FAILURE
        }
    }
}
