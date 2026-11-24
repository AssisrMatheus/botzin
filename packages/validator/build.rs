//! Names the sim build this validator embeds: the `SHA-256` of the shipped `../sim/dist/botzin_sim.wasm`
//! (what `pnpm --filter @botzin/sim build` writes), exported to the crate as `BOTZIN_SIM_BUILD`. Without that
//! file the id is `unset`, which no replay names, so such a build validates nothing.

use std::fmt::Write as _;
use std::fs;
use std::path::Path;

use sha2::{Digest, Sha256};

/// Writes the two cargo directives.
fn main() {
    // Cargo runs the build script from the current package, including when several checkouts share its target directory.
    let path = Path::new("../sim/dist/botzin_sim.wasm");
    let id = fs::read(path).map_or_else(
        |_| "unset".to_owned(),
        |bytes| {
            Sha256::digest(bytes)
                .iter()
                .fold(String::new(), |mut text, byte| {
                    let _ = write!(text, "{byte:02x}");
                    text
                })
        },
    );

    println!("cargo:rerun-if-changed={}", path.display());
    println!("cargo:rustc-env=BOTZIN_SIM_BUILD={id}");
}
