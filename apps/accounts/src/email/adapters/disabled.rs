//! Disabled e-mail adapter used when `EMAIL_ADAPTER` is unset or unknown (`T-513`).
//!
//! Refuses every send with [`EmailError::Disabled`] and reports unavailable so `POST forgot`
//! answers `503 email_unavailable`.
//! spec: docs/specs/networking/accounts.md#e-mail-adapters

use crate::email::adapter::{EmailAdapter, EmailError, OutgoingEmail};
use crate::store::BoxFuture;

/// E-mail adapter that refuses every send.
// spec: docs/specs/networking/accounts.md#e-mail-adapters
#[derive(Debug, Default, Clone, Copy)]
pub struct DisabledEmailAdapter;

impl EmailAdapter for DisabledEmailAdapter {
    fn is_available(&self) -> bool {
        false
    }

    fn send<'a>(&'a self, _message: &'a OutgoingEmail) -> BoxFuture<'a, Result<(), EmailError>> {
        Box::pin(async { Err(EmailError::Disabled) })
    }
}
