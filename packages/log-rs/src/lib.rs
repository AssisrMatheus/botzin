//! Structured, coloured logging with one line format across TypeScript, Rust and C++ (T-040).
//!
//! The format, redaction, colour and filter rules are specified in `docs/architecture/logging.md` and checked
//! byte for byte against the fixture shared with `@botzin/log`. Use [`logger::info`] and friends in tools, or
//! build a [`Logger`] with your own [`Sink`]. C++ in the same WebAssembly module logs through the C ABI in [`ffi`].

pub mod ffi;
mod filter;
mod level;
pub mod logger;
mod render;
mod text;
mod value;

pub use filter::Filter;
pub use level::Level;
pub use logger::{Logger, Sink, StderrSink};
pub use render::{ColorMode, Record, Rendered, format_timestamp, render, sanitise_scope};
pub use text::{dump, escape_control, redact_text};
pub use value::Value;

#[cfg(test)]
mod tests;
