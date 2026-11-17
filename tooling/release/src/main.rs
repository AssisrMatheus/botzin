//! The release tool's command-line entry point.
use std::process::ExitCode;

/// Runs the command and reports its result.
fn main() -> ExitCode {
    if let Ok(cwd) = std::env::current_dir()
        && let Some(root) = cwd
            .ancestors()
            .find(|p| p.join("pnpm-workspace.yaml").is_file())
        && let Err(error) = std::env::set_current_dir(root)
    {
        let _ = std::io::Write::write_all(
            &mut std::io::stderr(),
            format!("FAIL release: {error}\n").as_bytes(),
        );
        return ExitCode::FAILURE;
    }
    match release::run(&std::env::args().skip(1).collect::<Vec<_>>()) {
        Ok(message) => {
            let _ = std::io::Write::write_all(
                &mut std::io::stdout(),
                format!("{message}\n").as_bytes(),
            );
            ExitCode::SUCCESS
        }
        Err(error) => {
            let _ = std::io::Write::write_all(
                &mut std::io::stderr(),
                format!("FAIL release: {error}\n").as_bytes(),
            );
            ExitCode::FAILURE
        }
    }
}
