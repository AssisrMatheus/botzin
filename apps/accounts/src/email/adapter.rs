//! E-mail delivery port named after what accounts need (`T-513`).
//!
//! Adapters do not cache, retry, or render templates: they receive a finished [`OutgoingEmail`]
//! and return `Result<(), EmailError>`, never panicking.
//! spec: docs/specs/networking/accounts.md#e-mail-adapters

use thiserror::Error;

use crate::store::BoxFuture;

/// Rendered outgoing e-mail message passed to an [`EmailAdapter`].
// spec: docs/specs/networking/accounts.md#e-mail-adapters
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OutgoingEmail {
    /// Recipient e-mail address (lowercase canonical form).
    pub to: String,
    /// Single-line subject.
    pub subject: String,
    /// Rendered HTML body with placeholders HTML-escaped.
    pub html: String,
    /// Rendered plain-text body.
    pub text: String,
}


/// Errors returned by an [`EmailAdapter`] on failed delivery.
// spec: docs/specs/networking/accounts.md#e-mail-adapters
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum EmailError {
    /// No e-mail delivery adapter is configured.
    #[error("e-mail delivery is disabled")]
    Disabled,
    /// Provider rejected or failed to deliver the message.
    #[error("e-mail delivery failed: {0}")]
    SendFailed(String),
}

/// Port through which the account service delivers rendered e-mails.
// spec: docs/specs/networking/accounts.md#e-mail-adapters
pub trait EmailAdapter {
    /// Returns `true` when this adapter can deliver e-mail; `false` causes `POST forgot` to
    /// answer `503 email_unavailable`.
    fn is_available(&self) -> bool {
        true
    }

    /// Sends one rendered [`OutgoingEmail`] without caching, retrying, or panicking.
    fn send<'a>(&'a self, message: &'a OutgoingEmail) -> BoxFuture<'a, Result<(), EmailError>>;
}
