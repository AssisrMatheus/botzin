//! The render-snapshot bridge, Rust side (T-050, ADR 0011 Decision 3, schema v3).
//!
//! The simulation writes a snapshot after the ticks of a frame; the three.js shell reads it from linear memory
//! and never writes it back (INV-STRUCTURE-005, INV-PLATFORM-003). This crate owns the byte layout
//! ([`layout`]), a writer ([`write()`]) and a reference reader ([`read()`]) over the
//! [`botzin_game_schema::snapshot::RenderSnapshot`] types, plus a C-ABI test surface ([`ffi`]) that encodes
//! JSON documents so the TypeScript reader can be checked against bytes produced inside WebAssembly. The
//! simulation crate calls [`write()`] directly and exports its own pointer and length.
//!
//! Why a separate crate and not part of `botzin-game-schema`: the schema crate holds types only and builds as an
//! `rlib`; the writer adds the `MessagePack` codec, a `cdylib` target and a C ABI, none of which the types need.

pub mod error;
pub mod ffi;
pub mod index;
pub mod layout;
pub mod read;
mod tail;
pub mod write;

pub use error::{ReadError, WriteError};
pub use index::ContentIndex;
pub use read::read;
pub use write::{TailMode, write};

#[cfg(test)]
mod tests;
