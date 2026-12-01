//! Cloudflare Turnstile verification port and `wasm32` `siteverify` implementation (`T-513`).
//!
//! Guards `register`, `login`, and `forgot`. Only explicit development permits an absent secret.
//! spec: docs/specs/networking/accounts.md#bot-protection

use std::fmt::Write as _;

use thiserror::Error;

use crate::store::BoxFuture;

/// Expected Turnstile widget action name verified in the `siteverify` reply.
// spec: docs/specs/networking/accounts.md#bot-protection
pub const TURNSTILE_ACTION: &str = "botzin-account";

/// Cloudflare Turnstile `siteverify` endpoint URL.
// spec: docs/specs/networking/accounts.md#bot-protection
pub const TURNSTILE_SITEVERIFY_URL: &str =
    "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/// Errors returned when calling the Turnstile verification backend.
#[derive(Debug, Error)]
pub enum TurnstileError {
    /// Network or HTTP transport failure contacting `siteverify`.
    #[error("turnstile verification transport error: {0}")]
    Transport(String),
}

/// Port for verifying Cloudflare Turnstile tokens on `register`, `login`, and `forgot`.
// spec: docs/specs/networking/accounts.md#bot-protection
pub trait TurnstileVerifier {
    /// Verifies an optional Turnstile `token` for `remote_ip`.
    ///
    /// Returns `Ok(true)` when verification is disabled (no secret configured) or when Cloudflare
    /// accepts the token with action [`TURNSTILE_ACTION`]. Returns `Ok(false)` when a token is
    /// missing or rejected.
    fn verify<'a>(
        &'a self,
        token: Option<&'a str>,
        remote_ip: Option<&'a str>,
    ) -> BoxFuture<'a, Result<bool, TurnstileError>>;
}

/// No-op verifier used when `TURNSTILE_SECRET_KEY` is unset (local development and tests).
// spec: docs/specs/networking/accounts.md#bot-protection
#[derive(Debug, Default, Clone, Copy)]
pub struct DisabledTurnstileVerifier;

impl TurnstileVerifier for DisabledTurnstileVerifier {
    fn verify<'a>(
        &'a self,
        _token: Option<&'a str>,
        _remote_ip: Option<&'a str>,
    ) -> BoxFuture<'a, Result<bool, TurnstileError>> {
        Box::pin(async { Ok(true) })
    }
}

/// Percent-encodes one value for an `application/x-www-form-urlencoded` body.
fn form_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(char::from(byte));
            }
            b' ' => out.push('+'),
            other => {
                let _ = write!(out, "%{other:02X}");
            }
        }
    }
    out
}

/// Encodes the `siteverify` form body (`secret`, `response`, and optional `remoteip`).
// spec: docs/specs/networking/accounts.md#bot-protection
#[must_use]
pub fn encode_siteverify_form(secret: &str, token: &str, remote_ip: Option<&str>) -> String {
    let mut body = format!(
        "secret={}&response={}",
        form_encode(secret),
        form_encode(token)
    );
    if let Some(ip) = remote_ip
        && !ip.is_empty()
    {
        body.push_str("&remoteip=");
        body.push_str(&form_encode(ip));
    }
    body
}

/// Parses a Cloudflare `siteverify` JSON response and returns `true` only when `success == true`
/// and `action == "botzin-account"`.
// spec: docs/specs/networking/accounts.md#bot-protection
#[must_use]
pub fn is_valid_siteverify_reply(body: &[u8]) -> bool {
    let Ok(val) = serde_json::from_slice::<serde_json::Value>(body) else {
        return false;
    };
    val.get("success").and_then(serde_json::Value::as_bool) == Some(true)
        && val.get("action").and_then(serde_json::Value::as_str) == Some(TURNSTILE_ACTION)
}

/// Cloudflare Workers `siteverify` verifier backed by `worker::Fetch`.
// spec: docs/specs/networking/accounts.md#bot-protection
pub struct CloudflareTurnstileVerifier {
    /// Secret key from `TURNSTILE_SECRET_KEY`.
    secret: String,
}

impl CloudflareTurnstileVerifier {
    /// Creates a verifier with the configured `TURNSTILE_SECRET_KEY`.
    #[must_use]
    pub const fn new(secret: String) -> Self {
        Self { secret }
    }
}

#[cfg(target_arch = "wasm32")]
impl TurnstileVerifier for CloudflareTurnstileVerifier {
    fn verify<'a>(
        &'a self,
        token: Option<&'a str>,
        remote_ip: Option<&'a str>,
    ) -> BoxFuture<'a, Result<bool, TurnstileError>> {
        Box::pin(async move {
            let Some(raw_token) = token.filter(|t| !t.is_empty()) else {
                return Ok(false);
            };
            let form_body = encode_siteverify_form(&self.secret, raw_token, remote_ip);
            let headers = worker::Headers::new();
            headers
                .set("Content-Type", "application/x-www-form-urlencoded")
                .map_err(|e| TurnstileError::Transport(e.to_string()))?;

            let mut init = worker::RequestInit::new();
            let _ = init
                .with_method(worker::Method::Post)
                .with_headers(headers)
                .with_body(Some(worker::wasm_bindgen::JsValue::from_str(&form_body)));

            let req = worker::Request::new_with_init(TURNSTILE_SITEVERIFY_URL, &init)
                .map_err(|e| TurnstileError::Transport(e.to_string()))?;
            let mut resp = worker::Fetch::Request(req)
                .send()
                .await
                .map_err(|e| TurnstileError::Transport(e.to_string()))?;
            if resp.status_code() != 200 {
                return Ok(false);
            }
            let bytes = resp
                .bytes()
                .await
                .map_err(|e| TurnstileError::Transport(e.to_string()))?;
            Ok(is_valid_siteverify_reply(&bytes))
        })
    }
}

/// Runtime-selected Turnstile verifier for the Cloudflare Worker entry point.
pub enum WorkerTurnstile {
    /// Verification skipped because `TURNSTILE_SECRET_KEY` is unset or empty.
    Disabled(DisabledTurnstileVerifier),
    /// A deployed worker is missing its verification secret.
    Misconfigured,
    /// Verification active against Cloudflare `siteverify`.
    Cloudflare(CloudflareTurnstileVerifier),
}

impl WorkerTurnstile {
    /// Builds a [`WorkerTurnstile`] from the optional `TURNSTILE_SECRET_KEY` secret.
    #[must_use]
    pub fn from_secret(secret: Option<String>, environment: Option<&str>) -> Self {
        match secret.map(CloudflareTurnstileVerifier::new) {
            Some(verifier) if !verifier.secret.trim().is_empty() => Self::Cloudflare(verifier),
            _ if environment == Some(crate::crypto::DEV_ENVIRONMENT) => {
                Self::Disabled(DisabledTurnstileVerifier)
            }
            _ => Self::Misconfigured,
        }
    }
}

#[cfg(target_arch = "wasm32")]
impl TurnstileVerifier for WorkerTurnstile {
    fn verify<'a>(
        &'a self,
        token: Option<&'a str>,
        remote_ip: Option<&'a str>,
    ) -> BoxFuture<'a, Result<bool, TurnstileError>> {
        match self {
            Self::Disabled(inner) => inner.verify(token, remote_ip),
            Self::Misconfigured => Box::pin(async {
                Err(TurnstileError::Transport(
                    "missing Turnstile secret".to_owned(),
                ))
            }),
            Self::Cloudflare(inner) => inner.verify(token, remote_ip),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Only explicit development may skip a missing Turnstile secret.
    #[test]
    fn missing_secret_requires_development() {
        for environment in [None, Some("production")] {
            assert!(matches!(
                WorkerTurnstile::from_secret(None, environment),
                WorkerTurnstile::Misconfigured
            ));
        }
        assert!(matches!(
            WorkerTurnstile::from_secret(None, Some(crate::crypto::DEV_ENVIRONMENT)),
            WorkerTurnstile::Disabled(_)
        ));
    }

    /// Verifies `siteverify` form encoding includes `secret`, `response`, and optional `remoteip`.
    // spec: docs/specs/networking/accounts.md#bot-protection
    #[test]
    fn encodes_siteverify_form_fields() {
        assert_eq!(
            encode_siteverify_form("sec+1", "tok=2", Some("203.0.113.5")),
            "secret=sec%2B1&response=tok%3D2&remoteip=203.0.113.5"
        );
        assert_eq!(
            encode_siteverify_form("sec", "tok", None),
            "secret=sec&response=tok"
        );
    }

    /// Verifies `siteverify` reply checking enforces both `success: true` and `action == "botzin-account"`.
    // spec: docs/specs/networking/accounts.md#bot-protection
    #[test]
    fn validates_siteverify_reply_action() {
        assert!(is_valid_siteverify_reply(
            br#"{"success":true,"action":"botzin-account"}"#
        ));
        assert!(!is_valid_siteverify_reply(
            br#"{"success":true,"action":"other-action"}"#
        ));
        assert!(!is_valid_siteverify_reply(br#"{"success":true}"#));
        assert!(!is_valid_siteverify_reply(
            br#"{"success":false,"action":"botzin-account"}"#
        ));
        assert!(!is_valid_siteverify_reply(b"not-json"));
    }
}
