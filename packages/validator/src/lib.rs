//! The headless re-simulator (T-135; ADR 0020, Decision 4 and Decision 7 row C).
//!
//! A ranked match's replay ([`replay`], written by `botzin_sim::net::replay`) holds each client's input runs and
//! a checkpoint every 30 ticks: the state hash and each client's running inputs digest. [`validate::validate`]
//! re-runs the match on an [`engine::Engine`], the same sim the clients ran, and returns a [`verdict::Verdict`]:
//! valid with the result, or invalid with the first failing tick and the reason. Nothing is trusted from the
//! replay except its inputs; the result comes from the validator's own final state (INV-NET-006).
//!
//! - [`engine::NativeEngine`] links the sim; the `.wasm` entry ([`entry`]) is that build.
//! - `host::WasmEngine` runs the shipped sim `.wasm` itself, named by its hash (host builds).
//! - [`docs`]: the derived documents (terrain heights, collision hulls, content) and the manifest that maps the
//!   hashes a replay names to them. The validator never holds an original or converted file (INV-NET-010).
//!
//! - [`content_image`]: the content pack as a binary image the staged documents hold, decoded faster than its JSON
//!   (T-530).
//! - [`evidence`] and [`recovery`]: the directory's absence evidence and the rules that keep a ranked match valid
//!   through a seat's absence and return (T-555).
//! - [`sha`]: a SHA-256 context that can be persisted, so a stepped validation resumes on a fresh instance (T-530).
//!
//! Findings: `docs/research/headless-resimulator.md`.

#[cfg(not(target_arch = "wasm32"))]
pub mod cli;
pub mod content_image;
pub mod docs;
pub mod engine;
pub mod entry;
pub mod evidence;
#[cfg(not(target_arch = "wasm32"))]
pub mod host;
#[cfg(test)]
mod migration_tests;
pub mod recovery;
#[cfg(test)]
mod recovery_tests;
pub mod releases;
pub mod replay;
pub mod sha;
#[cfg(test)]
mod signed_tests;
pub mod validate;
pub mod verdict;
