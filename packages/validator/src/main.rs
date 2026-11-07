//! Command-line front end of `botzin-validate` (T-135): runs [`botzin_validator::cli::run`] from the directory
//! the user invoked it in.

/// Entry point: maps a failure to write the report onto exit code 2.
#[cfg(not(target_arch = "wasm32"))]
fn main() -> std::process::ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    // Relative paths are resolved against the working directory: under `pnpm --filter` that is the package
    // directory, so write them relative to it (`../../work/...`).
    let Some(cwd) = std::env::current_dir().ok() else {
        return std::process::ExitCode::from(2);
    };

    botzin_validator::cli::run(&args, &cwd, &mut std::io::stdout().lock())
        .unwrap_or(std::process::ExitCode::from(2))
}

/// The command line does nothing on WebAssembly; the entry is [`botzin_validator::entry`].
#[cfg(target_arch = "wasm32")]
fn main() {}
