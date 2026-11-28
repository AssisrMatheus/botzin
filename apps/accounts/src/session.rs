//! Lucia `auth_session.ts` session tokens, cookies, and inactivity/refresh timing (`T-509`, `ADR 0060`).
//!
//! spec: docs/specs/networking/accounts.md#sessions

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;

use crate::crypto::sha256;

/// Session cookie name sent on `/api/account/` routes.
pub const SESSION_COOKIE_NAME: &str = "botzin_session";

/// Cookie path scoping the session cookie strictly to `/api/account`.
pub const SESSION_COOKIE_PATH: &str = "/api/account";

/// Session inactivity timeout in seconds (30 days).
pub const SESSION_EXPIRY_SECS: i64 = 30 * 24 * 60 * 60;

/// `Max-Age` of a remembered session's cookie: 400 days, the longest browsers keep. The cookie is never rewritten
/// when the session is used, so the server's [`SESSION_EXPIRY_SECS`] inactivity expiry is what ends it.
// spec: docs/specs/networking/accounts.md#sessions
pub const REMEMBERED_COOKIE_MAX_AGE_SECS: i64 = 400 * 24 * 60 * 60;

/// Minimum interval in seconds between `last_verified_at` database writes (1 hour).
pub const SESSION_REFRESH_INTERVAL_SECS: i64 = 3_600;

/// Number of random bytes used to generate an 80-bit lowercase base32 identifier (5 bits per byte).
pub const ID_RANDOM_LEN: usize = 16;

/// Number of random bytes in a session secret.
pub const SESSION_SECRET_LEN: usize = 32;

/// Lowercase base32 alphabet from Lucia `auth_session.ts` (omits `l`, `o`, `0`, `1`).
const BASE32_ALPHABET: &[u8; 32] = b"abcdefghijkmnpqrstuvwxyz23456789";

/// Newly generated session token paired with its public id and stored `SHA-256(secret)`.
// spec: docs/specs/networking/accounts.md#sessions
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GeneratedSession {
    /// 80-bit lowercase base32 session id (16 ASCII characters).
    pub id: String,
    /// Full bearer token `id.secret` returned in the `Set-Cookie` header.
    pub token: String,
    /// `SHA-256(secret)` stored in `sessions.secret_hash`.
    pub secret_hash: [u8; 32],
}

/// Parsed `id.secret` token extracted from a `botzin_session` cookie.
// spec: docs/specs/networking/accounts.md#sessions
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedSessionToken {
    /// 16-character lowercase base32 session id.
    pub id: String,
    /// Decoded 32-byte raw secret.
    pub secret: [u8; SESSION_SECRET_LEN],
}

/// Encodes 16 random bytes into an 80-bit lowercase base32 identifier (5 bits per byte, 16 chars),
/// matching Lucia's `generateSecureRandomString`.
// spec: docs/specs/networking/accounts.md#sessions
#[must_use]
pub fn encode_base32_id(random: &[u8; ID_RANDOM_LEN]) -> String {
    let mut out = String::with_capacity(ID_RANDOM_LEN);
    for &byte in random {
        let idx = usize::from(byte >> 3);
        if let Some(&ch) = BASE32_ALPHABET.get(idx) {
            out.push(char::from(ch));
        }
    }
    out
}

/// Generates a session id, `id.secret` token, and `SHA-256(secret)` hash from CSPRNG bytes.
// spec: docs/specs/networking/accounts.md#sessions
#[must_use]
pub fn generate_session_token(
    id_bytes: &[u8; ID_RANDOM_LEN],
    secret_bytes: &[u8; SESSION_SECRET_LEN],
) -> GeneratedSession {
    let id = encode_base32_id(id_bytes);
    let secret_encoded = URL_SAFE_NO_PAD.encode(secret_bytes);
    let token = format!("{id}.{secret_encoded}");
    let secret_hash = sha256(secret_bytes);
    GeneratedSession {
        id,
        token,
        secret_hash,
    }
}

/// Parses a `id.secret` session token, rejecting malformed structure, alphabet, or length.
// spec: docs/specs/networking/accounts.md#sessions
#[must_use]
pub fn parse_session_token(token: &str) -> Option<ParsedSessionToken> {
    let mut parts = token.split('.');
    let id = parts.next()?;
    let secret_b64 = parts.next()?;
    if parts.next().is_some() {
        return None;
    }
    if id.len() != ID_RANDOM_LEN || !id.bytes().all(|b| BASE32_ALPHABET.contains(&b)) {
        return None;
    }
    let decoded = URL_SAFE_NO_PAD.decode(secret_b64.as_bytes()).ok()?;
    let secret: [u8; SESSION_SECRET_LEN] = decoded.try_into().ok()?;
    Some(ParsedSessionToken {
        id: id.to_owned(),
        secret,
    })
}

/// Extracts the `botzin_session` cookie value from an HTTP `Cookie` header.
// spec: docs/specs/networking/accounts.md#sessions
#[must_use]
pub fn extract_session_cookie(cookie_header: &str) -> Option<&str> {
    for part in cookie_header.split(';') {
        let trimmed = part.trim();
        if let Some((name, value)) = trimmed.split_once('=')
            && name.trim() == SESSION_COOKIE_NAME
        {
            let value = value.trim();
            if !value.is_empty() {
                return Some(value);
            }
        }
    }
    None
}

/// Formats the `Set-Cookie` header for an active session (`Max-Age` set only when `remember` is true).
// spec: docs/specs/networking/accounts.md#sessions
#[must_use]
pub fn format_session_cookie(token: &str, remember: bool) -> String {
    if remember {
        format!(
            "{SESSION_COOKIE_NAME}={token}; HttpOnly; Secure; SameSite=Lax; Path={SESSION_COOKIE_PATH}; Max-Age={REMEMBERED_COOKIE_MAX_AGE_SECS}"
        )
    } else {
        format!(
            "{SESSION_COOKIE_NAME}={token}; HttpOnly; Secure; SameSite=Lax; Path={SESSION_COOKIE_PATH}"
        )
    }
}

/// Formats the `Set-Cookie` header that clears `botzin_session` on logout.
// spec: docs/specs/networking/accounts.md#sessions
#[must_use]
pub const fn format_clear_session_cookie() -> &'static str {
    "botzin_session=; HttpOnly; Secure; SameSite=Lax; Path=/api/account; Max-Age=0"
}
