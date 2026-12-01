//! Log e-mail adapter for local development and tests (`T-513`).
//!
//! Writes the recipient and the action link to the worker log on `wasm32`.
//! spec: docs/specs/networking/accounts.md#e-mail-adapters

use crate::email::adapter::{EmailAdapter, EmailError, OutgoingEmail};
use crate::store::BoxFuture;

/// E-mail adapter that logs the recipient and action link to the worker log.
// spec: docs/specs/networking/accounts.md#e-mail-adapters
#[derive(Debug, Default, Clone, Copy)]
pub struct LogEmailAdapter;

/// Extracts the first `http://` or `https://` action link from a plain-text e-mail body.
#[must_use]
pub fn extract_action_link(text: &str) -> Option<&str> {
    text.split_whitespace()
        .find(|token| token.starts_with("https://") || token.starts_with("http://"))
}

/// Formats the single-line worker log entry carrying the recipient and action link.
// spec: docs/specs/networking/accounts.md#e-mail-adapters
#[must_use]
pub fn format_log_entry(message: &OutgoingEmail) -> String {
    let link = extract_action_link(&message.text).unwrap_or("(no link)");
    // One log line, whatever the values hold: no raw CR, LF or other control character reaches the log.
    let entry = format!("[accounts/email:log] to={} link={link}", message.to);
    entry
        .chars()
        .map(|c| if c.is_control() { '?' } else { c })
        .collect()
}

impl EmailAdapter for LogEmailAdapter {
    fn send<'a>(&'a self, message: &'a OutgoingEmail) -> BoxFuture<'a, Result<(), EmailError>> {
        let entry = format_log_entry(message);
        Box::pin(async move {
            #[cfg(target_arch = "wasm32")]
            worker::console_log!("{entry}");
            #[cfg(not(target_arch = "wasm32"))]
            let _ = entry;
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Verifies a CR or LF in a recipient never splits the log line.
    // spec: docs/specs/networking/accounts.md#e-mail-verification
    #[test]
    fn log_entry_never_holds_control_characters() {
        let msg = OutgoingEmail {
            to: "a@b.co\r\nforged: line".to_owned(),
            subject: "x".to_owned(),
            html: String::new(),
            text: "https://botzin.example/en/#verify=abc\n".to_owned(),
        };
        let entry = format_log_entry(&msg);
        assert!(!entry.contains('\r') && !entry.contains('\n'));
    }

    /// Verifies the log adapter formats the recipient and reset link from the message text.
    // spec: docs/specs/networking/accounts.md#e-mail-adapters
    #[test]
    fn formats_recipient_and_action_link() {
        let msg = OutgoingEmail {
            to: "player@example.com".to_owned(),
            subject: "Reset".to_owned(),
            html: "<p>hi</p>".to_owned(),
            text: "Reset here: https://botzin.example/en/#reset=abc123\nValid for 30 min."
                .to_owned(),
        };
        assert_eq!(
            format_log_entry(&msg),
            "[accounts/email:log] to=player@example.com link=https://botzin.example/en/#reset=abc123"
        );
    }
}
