//! Serde JSON wire types for the `/api/account/` HTTP routes (`T-508`).
//!
//! spec: docs/specs/networking/accounts.md#routes

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

/// `GET /api/account/health` response body.
// spec: docs/specs/networking/accounts.md#routes
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HealthResponse {
    /// Always `true` when the service is reachable.
    pub ok: bool,
}

/// `GET /api/account/session` response body.
// spec: docs/specs/networking/accounts.md#routes
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionResponse {
    /// Player's display username as typed at registration.
    pub username: String,
}

/// `POST /api/account/register` request body.
// spec: docs/specs/networking/accounts.md#routes
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RegisterRequest {
    /// Desired display username (3..=12 ASCII letters, digits, `_`, `-`).
    pub username: String,
    /// Client-derived 32-byte Argon2id key encoded as unpadded base64url.
    pub key: String,
    /// Whether the session cookie carries a 400-day `Max-Age` (`REMEMBER ME`).
    #[serde(default)]
    pub remember: bool,
    /// Guest profile fields uploaded at registration.
    #[serde(default)]
    pub fields: BTreeMap<String, String>,
    /// E-mail address the verification link goes to, stored lowercase. The service refuses a registration
    /// without one (`invalid_email`); it stays optional here so that answer is not `invalid_json`.
    // spec: docs/specs/networking/accounts.md#e-mail-verification
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
    /// Optional Cloudflare Turnstile response token.
    // spec: docs/specs/networking/accounts.md#bot-protection
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turnstile: Option<String>,
}

/// `POST /api/account/register` response body (`202 Accepted`): the account waits for its e-mail link.
// spec: docs/specs/networking/accounts.md#e-mail-verification
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RegisterResponse {
    /// Player's display username.
    pub username: String,
}

/// `POST /api/account/login` request body.
// spec: docs/specs/networking/accounts.md#routes
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoginRequest {
    /// Username (matched case-insensitively).
    pub username: String,
    /// Client-derived 32-byte Argon2id key encoded as unpadded base64url.
    pub key: String,
    /// Whether the session cookie carries a 400-day `Max-Age` (`REMEMBER ME`).
    #[serde(default)]
    pub remember: bool,
    /// Optional Cloudflare Turnstile response token.
    // spec: docs/specs/networking/accounts.md#bot-protection
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turnstile: Option<String>,
}

/// `POST /api/account/login` response body (`200 OK`).
// spec: docs/specs/networking/accounts.md#routes
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoginResponse {
    /// Player's stored display username.
    pub username: String,
    /// All synced profile fields belonging to the account.
    pub fields: BTreeMap<String, String>,
    /// Current profile revision number.
    pub revision: u64,
}

/// `GET /api/account/profile` response body (`200 OK`).
// spec: docs/specs/networking/accounts.md#routes
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProfileResponse {
    /// All synced profile fields belonging to the account.
    pub fields: BTreeMap<String, String>,
    /// Current profile revision number.
    pub revision: u64,
}

/// `PATCH /api/account/profile` request body.
// spec: docs/specs/networking/accounts.md#routes
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PatchProfileRequest {
    /// Fields to create or overwrite (last write wins).
    #[serde(default)]
    pub set: BTreeMap<String, String>,
    /// Field names to delete from the account profile.
    #[serde(default)]
    pub remove: Vec<String>,
}

/// `PATCH /api/account/profile` response body (`200 OK`).
// spec: docs/specs/networking/accounts.md#routes
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PatchProfileResponse {
    /// New profile revision after applying the patch.
    pub revision: u64,
}

/// `POST /api/account/forgot` request body.
// spec: docs/specs/networking/accounts.md#password-reset
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ForgotPasswordRequest {
    /// Username to send a reset link for (matched case-insensitively).
    pub username: String,
    /// Preferred locale for the reset e-mail and link (`"en"` or `"pt-BR"`).
    #[serde(default)]
    pub locale: String,
    /// Optional Cloudflare Turnstile response token.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turnstile: Option<String>,
}

/// `POST /api/account/reset/check` request body.
// spec: docs/specs/networking/accounts.md#password-reset
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResetCheckRequest {
    /// Base64url password-reset token from the e-mail link fragment.
    pub token: String,
}

/// `POST /api/account/reset/check` response body (`200 OK`).
// spec: docs/specs/networking/accounts.md#password-reset
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResetCheckResponse {
    /// Display username of the account owning the reset token (needed for client salt derivation).
    pub username: String,
}

/// `POST /api/account/reset` request body.
// spec: docs/specs/networking/accounts.md#password-reset
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResetPasswordRequest {
    /// Base64url password-reset token from the e-mail link fragment.
    pub token: String,
    /// Newly derived 32-byte Argon2id client key encoded as unpadded base64url.
    pub key: String,
}

/// `PUT /api/account/email` request body.
// spec: docs/specs/networking/accounts.md#password-reset
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateEmailRequest {
    /// New e-mail address to store lowercase, or `null` to clear it.
    pub email: Option<String>,
}

/// Generic JSON error body returned by account routes (`{ "error": "<code>" }`).
// spec: docs/specs/networking/accounts.md#routes
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ErrorResponse {
    /// Machine-readable error code.
    pub error: String,
}

/// `429 Too Many Requests` body carrying the error code and wait time in seconds.
// spec: docs/specs/networking/accounts.md#routes
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RateLimitResponse {
    /// Machine-readable error code (`"rate_limited"`).
    pub error: String,
    /// Seconds the caller must wait before retrying login.
    #[serde(rename = "retryAfter")]
    pub retry_after: u64,
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Verifies JSON field names match the contract in `docs/specs/networking/accounts.md#routes`.
    // spec: docs/specs/networking/accounts.md#routes
    #[test]
    fn wire_types_roundtrip_json() {
        let health = serde_json::to_string(&HealthResponse { ok: true }).unwrap();
        assert_eq!(health, r#"{"ok":true}"#);

        let rl = serde_json::to_string(&RateLimitResponse {
            error: "rate_limited".to_owned(),
            retry_after: 60,
        })
        .unwrap();
        assert_eq!(rl, r#"{"error":"rate_limited","retryAfter":60}"#);

        let parsed: PatchProfileRequest =
            serde_json::from_str(r#"{"set":{"avatar":"{}"},"remove":["old"]}"#).unwrap();
        assert_eq!(parsed.set.get("avatar").map(String::as_str), Some("{}"));
        assert_eq!(parsed.remove, vec!["old".to_owned()]);

        let forgot: ForgotPasswordRequest =
            serde_json::from_str(r#"{"username":"Bot_One","locale":"pt-BR","turnstile":"tok"}"#)
                .unwrap();
        assert_eq!(forgot.username, "Bot_One");
        assert_eq!(forgot.locale, "pt-BR");
        assert_eq!(forgot.turnstile.as_deref(), Some("tok"));

        let check = serde_json::to_string(&ResetCheckResponse {
            username: "Bot_One".to_owned(),
        })
        .unwrap();
        assert_eq!(check, r#"{"username":"Bot_One"}"#);

        let clear_email = serde_json::to_string(&UpdateEmailRequest { email: None }).unwrap();
        assert_eq!(clear_email, r#"{"email":null}"#);

        let reg: RegisterRequest = serde_json::from_str(
            r#"{"username":"Bot_One","key":"k","email":"a@b.co","turnstile":"t"}"#,
        )
        .unwrap();
        assert_eq!(reg.email.as_deref(), Some("a@b.co"));
        assert_eq!(reg.turnstile.as_deref(), Some("t"));
    }
}
