//! Native reference output for the WebAssembly parity test (`src/terrain-wasm.test.ts`).
//!
//! `cargo run --example digest -- <file.ter>...` prints one tab-separated line per file: the path, the raw height
//! minimum and maximum, the comma-joined material paths, then the FNV-1a 32-bit hash of the height bytes (little
//! endian), of the material/flag map, and of each alpha map (comma-joined). The shell hashes the same arrays out of
//! WebAssembly memory with the same function, so equality proves the module returns what native Rust parses.

use std::{env, error::Error, fs};

/// FNV-1a, 32 bit: small enough to reimplement identically in the shell.
fn fnv1a(bytes: impl IntoIterator<Item = u8>) -> u32 {
    bytes.into_iter().fold(0x811c_9dc5, |hash, byte| {
        (hash ^ u32::from(byte)).wrapping_mul(0x0100_0193)
    })
}

/// Prints the digest line of every path on the command line.
#[expect(
    clippy::print_stdout,
    reason = "this example's output is the reference the parity test reads"
)]
fn main() -> Result<(), Box<dyn Error>> {
    for path in env::args().skip(1) {
        let terrain = botzin_terrain::parse(&fs::read(&path)?)?;
        let (low, high) = terrain.height_range();
        let alphas = terrain
            .alpha_maps
            .iter()
            .map(|map| fnv1a(map.iter().copied()).to_string())
            .collect::<Vec<_>>()
            .join(",");
        println!(
            "{path}\t{low}\t{high}\t{}\t{}\t{}\t{alphas}",
            terrain.material_names.join(","),
            fnv1a(
                terrain
                    .heights
                    .iter()
                    .flat_map(|height| height.to_le_bytes())
            ),
            fnv1a(terrain.material_flags.iter().copied()),
        );
    }
    Ok(())
}
