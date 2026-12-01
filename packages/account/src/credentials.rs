//! Username, password, and client-side Argon2id key derivation rules (`T-508`, `ADR 0060`).
//!
//! spec: docs/specs/networking/accounts.md#credentials

use argon2::{Algorithm, Argon2, Params, Version};
use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use sha2::{Digest as _, Sha256};
use thiserror::Error;

/// Minimum allowed username length in ASCII characters.
pub const MIN_USERNAME_LEN: usize = 3;

/// Maximum allowed username length in ASCII characters (`base/client/ui/loginGui.gui`, `txtLoginNick`).
pub const MAX_USERNAME_LEN: usize = 12;

/// Minimum allowed password length in Unicode scalar values.
pub const MIN_PASSWORD_CHARS: usize = 8;

/// Maximum allowed password length in Unicode scalar values.
pub const MAX_PASSWORD_CHARS: usize = 128;

/// Maximum allowed e-mail address length in characters.
// spec: docs/specs/networking/accounts.md#password-reset
pub const MAX_EMAIL_LEN: usize = 254;

/// Argon2id memory cost in KiB (`19 MiB`).
pub const ARGON2_MEMORY_KIB: u32 = 19_456;

/// Argon2id iteration count.
pub const ARGON2_TIME_COST: u32 = 2;

/// Argon2id parallelism degree.
pub const ARGON2_PARALLELISM: u32 = 1;

/// Derived client key length in bytes.
pub const ARGON2_OUTPUT_LEN: usize = 32;

/// Unpadded base64url length of a 32-byte client key (`ceil(32 * 4 / 3) = 43`).
pub const CLIENT_KEY_BASE64URL_LEN: usize = 43;

/// Domain separation prefix hashed with the canonical username to form the Argon2id salt.
pub const CLIENT_KEY_SALT_PREFIX: &str = "botzin-account-v1:";

/// Validated username carrying both the player's typed display form and its lowercase canonical key.
// spec: docs/specs/networking/accounts.md#credentials
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidatedUsername {
    /// Display form exactly as typed by the player.
    pub display: String,
    /// Lowercase ASCII canonical form used for case-insensitive uniqueness and salt derivation.
    pub canonical: String,
}

/// Errors produced when validating a username.
// spec: docs/specs/networking/accounts.md#credentials
#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
pub enum UsernameError {
    /// Username has fewer than [`MIN_USERNAME_LEN`] characters.
    #[error("username must be at least {MIN_USERNAME_LEN} characters")]
    TooShort,
    /// Username has more than [`MAX_USERNAME_LEN`] characters.
    #[error("username must be at most {MAX_USERNAME_LEN} characters")]
    TooLong,
    /// Username contains a character outside ASCII letters, digits, `_`, and `-`.
    #[error("username may only contain ASCII letters, digits, '_' and '-'")]
    InvalidCharacter,
}

/// Errors produced when validating a password.
// spec: docs/specs/networking/accounts.md#credentials
#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
pub enum PasswordError {
    /// Password has fewer than [`MIN_PASSWORD_CHARS`] Unicode scalar values.
    #[error("password must be at least {MIN_PASSWORD_CHARS} characters")]
    TooShort,
    /// Password has more than [`MAX_PASSWORD_CHARS`] Unicode scalar values.
    #[error("password must be at most {MAX_PASSWORD_CHARS} characters")]
    TooLong,
}

/// Errors produced when validating an e-mail address.
// spec: docs/specs/networking/accounts.md#password-reset
#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
pub enum EmailError {
    /// E-mail address has more than [`MAX_EMAIL_LEN`] characters.
    #[error("e-mail must be at most {MAX_EMAIL_LEN} characters")]
    TooLong,
    /// E-mail address does not match `local@domain` with no spaces and a dot in the domain.
    #[error("e-mail must be local@domain with no spaces and a dot in the domain")]
    InvalidFormat,
}

/// Errors produced when deriving or decoding a client key.
// spec: docs/specs/networking/accounts.md#credentials
#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
pub enum ClientKeyError {
    /// Username failed validation before salt derivation.
    #[error(transparent)]
    InvalidUsername(#[from] UsernameError),
    /// Password failed validation before key derivation.
    #[error(transparent)]
    InvalidPassword(#[from] PasswordError),
    /// Argon2id parameter or hashing failure.
    #[error("key derivation failed")]
    DeriveFailed,
    /// Base64url string was malformed or did not decode to exactly 32 bytes.
    #[error("client key must be 32 bytes encoded as unpadded base64url")]
    InvalidEncoding,
}

/// Validates a username against the 3..=12 ASCII `[A-Za-z0-9_-]` rule and returns its display and
/// lowercase canonical forms.
///
/// # Errors
/// Returns [`UsernameError`] when the length or character set violates the account contract.
// spec: docs/specs/networking/accounts.md#credentials
pub fn validate_username(raw: &str) -> Result<ValidatedUsername, UsernameError> {
    let char_count = raw.chars().count();
    if char_count < MIN_USERNAME_LEN {
        return Err(UsernameError::TooShort);
    }
    if char_count > MAX_USERNAME_LEN {
        return Err(UsernameError::TooLong);
    }
    if !raw
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err(UsernameError::InvalidCharacter);
    }
    Ok(ValidatedUsername {
        display: raw.to_owned(),
        canonical: raw.to_ascii_lowercase(),
    })
}

/// Validates a password against the 8..=128 Unicode scalar value rule.
///
/// # Errors
/// Returns [`PasswordError`] when the scalar count is outside `8..=128`.
// spec: docs/specs/networking/accounts.md#credentials
pub fn validate_password(raw: &str) -> Result<(), PasswordError> {
    let count = raw.chars().count();
    if count < MIN_PASSWORD_CHARS {
        return Err(PasswordError::TooShort);
    }
    if count > MAX_PASSWORD_CHARS {
        return Err(PasswordError::TooLong);
    }
    Ok(())
}

/// Validates an e-mail address against the password-reset contract (at most 254 characters,
/// `local@domain`, no spaces, with a dot in the domain) and returns its lowercase canonical form.
///
/// # Errors
/// Returns [`EmailError`] when the length or format violates the contract.
// spec: docs/specs/networking/accounts.md#password-reset
pub fn validate_email(raw: &str) -> Result<String, EmailError> {
    if raw.chars().count() > MAX_EMAIL_LEN {
        return Err(EmailError::TooLong);
    }
    // No control character (CR and LF would split a message header), space, comma, angle bracket or quote.
    if raw
        .chars()
        .any(|c| c.is_whitespace() || c.is_control() || matches!(c, ',' | '<' | '>' | '"'))
    {
        return Err(EmailError::InvalidFormat);
    }
    let Some((local, domain)) = raw.split_once('@') else {
        return Err(EmailError::InvalidFormat);
    };
    if local.is_empty()
        || domain.is_empty()
        || domain.contains('@')
        || !domain.contains('.')
        || domain.starts_with('.')
        || domain.ends_with('.')
        || domain.contains("..")
    {
        return Err(EmailError::InvalidFormat);
    }
    Ok(raw.to_lowercase())
}

/// Computes the deterministic 32-byte Argon2id salt `SHA-256("botzin-account-v1:" + canonical)`.
// spec: docs/specs/networking/accounts.md#credentials
#[must_use]
pub fn client_key_salt(canonical_username: &str) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(CLIENT_KEY_SALT_PREFIX.as_bytes());
    hasher.update(canonical_username.as_bytes());
    hasher.finalize().into()
}

/// Derives the 32-byte client key using Argon2id (`m = 19456 KiB`, `t = 2`, `p = 1`) and the
/// per-username deterministic salt.
///
/// # Errors
/// Returns [`ClientKeyError`] if the username or password is invalid or Argon2id fails.
// spec: docs/specs/networking/accounts.md#credentials
pub fn derive_client_key(
    username: &str,
    password: &str,
) -> Result<[u8; ARGON2_OUTPUT_LEN], ClientKeyError> {
    let validated = validate_username(username)?;
    validate_password(password)?;
    let salt = client_key_salt(&validated.canonical);
    let params = Params::new(
        ARGON2_MEMORY_KIB,
        ARGON2_TIME_COST,
        ARGON2_PARALLELISM,
        Some(ARGON2_OUTPUT_LEN),
    )
    .map_err(|_| ClientKeyError::DeriveFailed)?;
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut out = [0u8; ARGON2_OUTPUT_LEN];
    argon2
        .hash_password_into(password.as_bytes(), &salt, &mut out)
        .map_err(|_| ClientKeyError::DeriveFailed)?;
    Ok(out)
}

/// Encodes a 32-byte client key as unpadded base64url (43 ASCII characters).
// spec: docs/specs/networking/accounts.md#credentials
#[must_use]
pub fn encode_client_key(key: &[u8; ARGON2_OUTPUT_LEN]) -> String {
    URL_SAFE_NO_PAD.encode(key)
}

/// Decodes and validates an unpadded base64url 32-byte client key.
///
/// # Errors
/// Returns [`ClientKeyError::InvalidEncoding`] when the input is not valid unpadded base64url for
/// exactly 32 bytes.
// spec: docs/specs/networking/accounts.md#credentials
pub fn decode_client_key(encoded: &str) -> Result<[u8; ARGON2_OUTPUT_LEN], ClientKeyError> {
    if encoded.len() != CLIENT_KEY_BASE64URL_LEN {
        return Err(ClientKeyError::InvalidEncoding);
    }
    let decoded = URL_SAFE_NO_PAD
        .decode(encoded.as_bytes())
        .map_err(|_| ClientKeyError::InvalidEncoding)?;
    decoded
        .try_into()
        .map_err(|_| ClientKeyError::InvalidEncoding)
}

/// Derives the client key and encodes it as unpadded base64url for the wire API.
///
/// # Errors
/// Returns [`ClientKeyError`] if validation or Argon2id derivation fails.
// spec: docs/specs/networking/accounts.md#credentials
pub fn derive_client_key_base64url(
    username: &str,
    password: &str,
) -> Result<String, ClientKeyError> {
    let key = derive_client_key(username, password)?;
    Ok(encode_client_key(&key))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Verifies username length bounds, allowed characters, and case-insensitive canonicalisation.
    // spec: docs/specs/networking/accounts.md#credentials
    #[test]
    fn username_validation_and_canonical_form() {
        let ok = validate_username("Bot_01-X").unwrap();
        assert_eq!(ok.display, "Bot_01-X");
        assert_eq!(ok.canonical, "bot_01-x");

        assert_eq!(validate_username("ab"), Err(UsernameError::TooShort));
        assert_eq!(
            validate_username("twelve_chars"),
            Ok(ValidatedUsername {
                display: "twelve_chars".to_owned(),
                canonical: "twelve_chars".to_owned(),
            })
        );
        assert_eq!(
            validate_username("thirteen_char"),
            Err(UsernameError::TooLong)
        );
        assert_eq!(
            validate_username("bad name"),
            Err(UsernameError::InvalidCharacter)
        );
        assert_eq!(
            validate_username("bad.name"),
            Err(UsernameError::InvalidCharacter)
        );
        assert_eq!(
            validate_username("ação"),
            Err(UsernameError::InvalidCharacter)
        );
    }

    /// Verifies password Unicode scalar bounds (8..=128).
    // spec: docs/specs/networking/accounts.md#credentials
    #[test]
    fn password_validation_unicode_bounds() {
        assert_eq!(validate_password("1234567"), Err(PasswordError::TooShort));
        assert_eq!(validate_password("12345678"), Ok(()));
        // 8 multi-byte Unicode scalar values pass even though byte length > 8.
        assert_eq!(validate_password("áéíóúãõç"), Ok(()));
        // 7 multi-byte Unicode scalar values fail even though byte length > 8.
        assert_eq!(validate_password("áéíóúãõ"), Err(PasswordError::TooShort));
        assert_eq!(validate_password(&"x".repeat(128)), Ok(()));
        assert_eq!(
            validate_password(&"x".repeat(129)),
            Err(PasswordError::TooLong)
        );
    }

    /// Pins one known Argon2id (`m=19456, t=2, p=1`) client key vector and verifies case-insensitivity.
    // spec: docs/specs/networking/accounts.md#credentials
    #[test]
    fn argon2id_client_key_pinned_vector() {
        let key_lower =
            derive_client_key_base64url("player_1", "correct horse battery staple").unwrap();
        let key_mixed =
            derive_client_key_base64url("Player_1", "correct horse battery staple").unwrap();
        assert_eq!(key_lower, key_mixed);
        assert_eq!(key_lower.len(), CLIENT_KEY_BASE64URL_LEN);

        // Round-trip base64url decode.
        let raw = decode_client_key(&key_lower).unwrap();
        assert_eq!(encode_client_key(&raw), key_lower);

        // Pinned Argon2id(m=19456, t=2, p=1, salt=SHA-256("botzin-account-v1:player_1")) vector.
        assert_eq!(key_lower, "He2hXTgaZtA9MyhF6H8CYN8KouTaNWBhKM0erIIXaM0");
    }

    /// Verifies e-mail length, `local@domain` structure, whitespace rejection, domain dot, and lowercase canonicalisation.
    // spec: docs/specs/networking/accounts.md#password-reset
    // spec: docs/specs/networking/accounts.md#e-mail-verification
    #[test]
    fn email_rejects_header_injection_and_list_characters() {
        for bad in [
            "a@b.co\r\nBcc: x@y.z",
            "a@b.co\nx",
            "a\u{0}@b.co",
            "a\u{7f}@b.co",
            "a b@c.de",
            "a,b@c.de",
            "<a>@c.de",
            "a@c.de>",
            "\"a\"@c.de",
            "a@b@c.de",
        ] {
            assert_eq!(
                validate_email(bad),
                Err(EmailError::InvalidFormat),
                "{bad:?}"
            );
        }
    }

    #[test]
    fn email_validation_and_canonical_form() {
        assert_eq!(
            validate_email("Player.One+tag@Example.COM"),
            Ok("player.one+tag@example.com".to_owned())
        );
        assert_eq!(validate_email("a@b.c"), Ok("a@b.c".to_owned()));
        assert_eq!(validate_email(""), Err(EmailError::InvalidFormat));
        assert_eq!(
            validate_email("no-at-sign.com"),
            Err(EmailError::InvalidFormat)
        );
        assert_eq!(
            validate_email("@example.com"),
            Err(EmailError::InvalidFormat)
        );
        assert_eq!(validate_email("user@"), Err(EmailError::InvalidFormat));
        assert_eq!(
            validate_email("user@localhost"),
            Err(EmailError::InvalidFormat)
        );
        assert_eq!(
            validate_email("user@.example.com"),
            Err(EmailError::InvalidFormat)
        );
        assert_eq!(
            validate_email("user@example.com."),
            Err(EmailError::InvalidFormat)
        );
        assert_eq!(
            validate_email("user@example..com"),
            Err(EmailError::InvalidFormat)
        );
        assert_eq!(
            validate_email("user@a@b.com"),
            Err(EmailError::InvalidFormat)
        );
        assert_eq!(
            validate_email("bad user@example.com"),
            Err(EmailError::InvalidFormat)
        );
        assert_eq!(
            validate_email(" user@example.com"),
            Err(EmailError::InvalidFormat)
        );

        let max_local = "a".repeat(MAX_EMAIL_LEN - "@b.co".len());
        let max_email = format!("{max_local}@b.co");
        assert_eq!(max_email.chars().count(), MAX_EMAIL_LEN);
        assert_eq!(validate_email(&max_email), Ok(max_email));

        let too_long = format!("{}@b.co", "a".repeat(MAX_EMAIL_LEN - "@b.co".len() + 1));
        assert_eq!(validate_email(&too_long), Err(EmailError::TooLong));
    }

    /// Verifies invalid base64url keys are rejected.
    // spec: docs/specs/networking/accounts.md#credentials
    #[test]
    fn decode_client_key_rejects_bad_inputs() {
        assert_eq!(
            decode_client_key("too-short"),
            Err(ClientKeyError::InvalidEncoding)
        );
        assert_eq!(
            decode_client_key(&"!".repeat(CLIENT_KEY_BASE64URL_LEN)),
            Err(ClientKeyError::InvalidEncoding)
        );
    }
}
