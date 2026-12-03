//! Serves a manifest of visual decisions as one web page and reports each answer on stdout.
//!
//! The agent that starts `review-board serve <manifest.json>` reads its stdout; the owner opens the page in a
//! browser (usually through an SSH tunnel), picks a choice per item and submits. The crate is split so that
//! everything but the socket loop is testable without a network:
//!
//! - [`manifest`] parses and validates the manifest (the schema is documented in `tooling/index.md`).
//! - [`board`] holds the answers and routes a request to a [`board::Response`] plus the stdout lines it causes.
//! - [`textures`] serves the albedo and original-model PBR texture workflows and saves their choices in `SQLite`.
//! - [`server`] binds the socket, prints the lines flushed, handles the timeout and writes the result file.

pub mod board;
pub mod manifest;
pub mod server;
pub mod textures;
