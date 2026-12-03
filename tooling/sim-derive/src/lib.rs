//! Derives the data the validator holds from the original files, and proves it equivalent (T-135; ADR 0020;
//! INV-NET-010, spec: docs/specs/release/versions.md#static-release-staging).
//!
//! The re-simulating validator runs on a service that holds no original or converted game file. The sim needs two
//! things from them: the terrain's height samples and the statics' collision hulls. This crate reduces each to
//! exactly that and nothing else:
//!
//! - [`terrain::derive_terrain`]: a `.ter` v3 with the heights and everything else empty;
//! - [`dts::derive_shape`]: a DTS file of the same version with only the `Collision-N` meshes (visual meshes are
//!   null meshes, texture data, normals and materials are zeroed, the material list is dropped);
//! - [`interior::derive_interior`] (T-228): a compact document of an interior's BSP tree, convex hulls with their
//!   poly-list strings and coordinate bins, and nothing a renderer could draw from;
//! - [`docs::derive`]: the whole set plus the manifest that maps the `SHA-256` of the originals (which replays
//!   name) to the derived documents;
//! - [`verify`]: the derived documents read, through the sim's own readers, as the originals do: same heights,
//!   same hull planes bit for bit, same casts.
//!
//! [`record`], [`tamper`] and [`synthetic`] build the replays and the tamper set row C is checked with.
//! Findings: `docs/research/headless-resimulator.md`.

#[cfg(not(target_arch = "wasm32"))]
pub mod cli;
pub mod docs;
pub mod dts;
pub mod interior;
pub mod record;
pub mod synthetic;
pub mod tamper;
pub mod terrain;
pub mod verify;
#[cfg(not(target_arch = "wasm32"))]
pub mod wasm_peer;

#[cfg(test)]
mod interior_tests;
#[cfg(test)]
mod tests;
