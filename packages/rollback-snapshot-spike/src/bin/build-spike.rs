//! Builds the experiment and exports all mutable WebAssembly globals.

use std::{env, error::Error, fmt::Write, fs, path::PathBuf, process::Command};

/// Executes a build command and rejects unsuccessful exits.
fn run(command: &mut Command) -> Result<(), Box<dyn Error>> {
    if !command.status()?.success() {
        return Err(format!("build command failed: {command:?}").into());
    }
    Ok(())
}

/// Builds the mixed module and instruments its global exports.
fn main() -> Result<(), Box<dyn Error>> {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
    let package = root.join("packages/rollback-snapshot-spike");
    let dist = package.join("dist");
    fs::create_dir_all(&dist)?;
    let home = env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
        .ok_or("home directory unavailable")?;
    let sdk =
        env::var_os("EMSDK").map_or_else(|| PathBuf::from(home).join(".emsdk"), PathBuf::from);
    let python = env::var_os("EMSDK_PYTHON")
        .unwrap_or_else(|| if cfg!(windows) { "python" } else { "python3" }.into());
    let emcc = sdk.join("upstream/emscripten/emcc.py");
    let version = Command::new(&python).arg(&emcc).arg("--version").output()?;
    if !version.status.success() || !String::from_utf8_lossy(&version.stdout).contains(" 6.0.13 ") {
        return Err("emsdk 6.0.13 is required".into());
    }
    run(
        Command::new(env::var_os("CARGO").unwrap_or_else(|| "cargo".into()))
            .current_dir(&root)
            .args([
                "build",
                "--release",
                "--target",
                "wasm32-unknown-emscripten",
                "--lib",
                "-p",
                "botzin-rollback-snapshot-spike",
            ]),
    )?;
    run(Command::new(&python).arg(emcc).arg(package.join("src/workload.cpp")).arg(root.join("target/wasm32-unknown-emscripten/release/libbotzin_rollback_snapshot_spike.a")).args(["-O2", "-fno-exceptions", "-sMODULARIZE=1", "-sEXPORT_ES6=1", "-sENVIRONMENT=web", "-sALLOW_MEMORY_GROWTH=1", "-sEXPORTED_FUNCTIONS=[\"_botzin_snapshot_init\",\"_botzin_snapshot_tick\",\"_botzin_snapshot_hash\",\"_botzin_snapshot_break\",\"_botzin_snapshot_state_address\",\"_botzin_snapshot_ring_init\",\"_botzin_snapshot_ring_save\",\"_botzin_snapshot_ring_restore\",\"_botzin_snapshot_log_init\",\"_botzin_snapshot_log_seal\",\"_botzin_snapshot_log_undo_open\",\"_botzin_snapshot_log_undo\"]", "-o"]).arg(dist.join("spike.mjs")))?;
    let binaryen = sdk.join("upstream/bin");
    let executable = |name: &str| {
        binaryen.join(if cfg!(windows) {
            format!("{name}.exe")
        } else {
            name.to_owned()
        })
    };
    let wasm = dist.join("spike.wasm");
    let wat = dist.join("spike.wat");
    run(Command::new(executable("wasm-dis"))
        .arg(&wasm)
        .arg("-o")
        .arg(&wat))?;
    let source = fs::read_to_string(&wat)?;
    let mut exports = String::new();
    for line in source
        .lines()
        .filter(|line| line.trim_start().starts_with("(global ") && line.contains("(mut "))
    {
        let name = line
            .split_whitespace()
            .nth(1)
            .ok_or("unnamed mutable global")?;
        let index = exports.lines().count();
        writeln!(
            exports,
            " (export \"snapshot_global_{index}\" (global {name}))"
        )?;
    }
    if exports.is_empty()
        || source.contains("(import ")
            && source
                .lines()
                .any(|line| line.contains("(import ") && line.contains("(global "))
    {
        return Err("no mutable globals, or imported globals need inspection".into());
    }
    let marker = " (export \"memory\"";
    if !source.contains(marker) {
        return Err("memory export missing".into());
    }
    fs::write(&wat, source.replacen(marker, &(exports + marker), 1))?;
    run(Command::new(executable("wasm-as"))
        .arg(&wat)
        .arg("-o")
        .arg(&wasm)
        .args(["--all-features", "--disable-compact-imports"]))?;
    Ok(())
}
