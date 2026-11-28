//! Concrete e-mail provider adapters (one module per provider, `T-513`).
//!
//! Adding a new provider (such as Resend or Cloudflare Email Sending) adds one module here and one
//! branch in [`crate::email::source`].
//! spec: docs/specs/networking/accounts.md#e-mail-adapters

#[cfg(target_arch = "wasm32")]
pub mod cloudflare;
pub mod disabled;
pub mod log;
