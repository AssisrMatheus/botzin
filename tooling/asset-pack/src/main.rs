//! Binary of `asset-pack`; see [`asset_pack`] for the logic.
//!
//! The command line needs the libwebp encoder and child processes, which do not exist on
//! `wasm32-unknown-unknown`; there the binary is empty so the workspace still checks on that target.

#[cfg(not(target_arch = "wasm32"))]
mod cli;

/// Entry point: the command line on native targets.
#[cfg(not(target_arch = "wasm32"))]
fn main() -> std::process::ExitCode {
    cli::main()
}

/// Entry point on WebAssembly: nothing to run.
#[cfg(target_arch = "wasm32")]
fn main() {}
