//! Optional account service for Botzin (`INV-PLATFORM-004`, `INV-DATA-002`, `ADR 0060`, `T-509`).
//!
//! All domain logic and SQL query construction live in target-neutral Rust behind the async
//! [`store::SqlExecutor`] trait. Native tests run against bundled `rusqlite` using the same
//! migrations in `migrations/`; the Cloudflare Worker target (`wasm32-unknown-unknown`) binds D1
//! and exposes the `#[event(fetch)]` handler.
//! spec: docs/specs/networking/accounts.md

#[cfg(target_arch = "wasm32")]
mod adapter_d1;
#[cfg(not(target_arch = "wasm32"))]
pub mod adapter_rusqlite;
pub mod crypto;
pub mod email;
pub mod ledger;
pub mod queries;
pub mod service;
pub mod session;
pub mod store;
pub mod ticket;
pub mod turnstile;
#[cfg(target_arch = "wasm32")]
pub mod worker_entry;
