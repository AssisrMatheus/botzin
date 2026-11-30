//! Server-side credential hashing, pepper resolution, and constant-time comparisons (`T-509`, `ADR 0060`).
//!
//! spec: docs/specs/networking/accounts.md#credentials

use sha2::{Digest as _, Sha256};
use subtle::ConstantTimeEq as _;
use thiserror::Error;

/// Length in bytes of the per-user random salt stored in `accounts.password_salt`.
pub const USER_SALT_LEN: usize = 16;

/// Length in bytes of the stored `HMAC-SHA256(pepper, user_salt || client_key)` digest.
pub const PASSWORD_HASH_LEN: usize = 32;

/// SHA-256 block size in bytes for RFC 2104 HMAC-SHA256.
const SHA256_BLOCK_SIZE: usize = 64;

/// Current client-side KDF version stored on newly registered accounts (`Argon2id m=19456 t=2 p=1`).
pub const CURRENT_KDF_VERSION: i64 = 1;

/// Fixed development pepper used ONLY when `ENVIRONMENT=development` and `ACCOUNT_PEPPER` is unset.
const DEV_PEPPER: &[u8] = b"botzin-dev-pepper-do-not-use-in-production";

/// Environment name that permits falling back to the fixed development pepper.
pub const DEV_ENVIRONMENT: &str = "development";

/// Errors returned when resolving server cryptographic configuration.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
pub enum CryptoError {
    /// `ACCOUNT_PEPPER` is missing or empty outside `ENVIRONMENT=development`.
    #[error("ACCOUNT_PEPPER secret is required outside development")]
    MissingPepper,
}

/// Resolves the HMAC pepper from `ACCOUNT_PEPPER`, falling back to the fixed development pepper
/// only when `ENVIRONMENT == "development"`.
///
/// # Errors
/// Returns [`CryptoError::MissingPepper`] when no pepper is configured in a non-development
/// environment.
// spec: docs/specs/networking/accounts.md#credentials
pub fn resolve_pepper(
    secret: Option<&str>,
    environment: Option<&str>,
) -> Result<Vec<u8>, CryptoError> {
    if let Some(value) = secret
        && !value.is_empty()
    {
        return Ok(value.as_bytes().to_vec());
    }
    if environment == Some(DEV_ENVIRONMENT) {
        return Ok(DEV_PEPPER.to_vec());
    }
    Err(CryptoError::MissingPepper)
}

/// Computes RFC 2104 `HMAC-SHA256(key, chunks...)` without any fallible key-length path.
fn hmac_sha256_parts(key: &[u8], parts: &[&[u8]]) -> [u8; PASSWORD_HASH_LEN] {
    let mut key_block = [0u8; SHA256_BLOCK_SIZE];
    if key.len() > SHA256_BLOCK_SIZE {
        let hashed = sha256(key);
        if let Some(dst) = key_block.get_mut(..hashed.len()) {
            dst.copy_from_slice(&hashed);
        }
    } else if let Some(dst) = key_block.get_mut(..key.len()) {
        dst.copy_from_slice(key);
    }

    let mut ipad = [0x36u8; SHA256_BLOCK_SIZE];
    let mut opad = [0x5cu8; SHA256_BLOCK_SIZE];
    for ((ip, op), kb) in ipad.iter_mut().zip(opad.iter_mut()).zip(key_block.iter()) {
        *ip ^= *kb;
        *op ^= *kb;
    }

    let mut inner = Sha256::new();
    inner.update(ipad);
    for part in parts {
        inner.update(part);
    }
    let inner_digest = inner.finalize();

    let mut outer = Sha256::new();
    outer.update(opad);
    outer.update(inner_digest);
    outer.finalize().into()
}

/// Computes RFC 2104 `HMAC-SHA256(key, parts...)` for the seat ticket and other server-signed values.
// spec: docs/specs/networking/accounts.md#progression
#[must_use]
pub fn hmac_sha256(key: &[u8], parts: &[&[u8]]) -> [u8; PASSWORD_HASH_LEN] {
    hmac_sha256_parts(key, parts)
}

/// Fixed development service secret used ONLY when `ENVIRONMENT=development` and `ACCOUNTS_SERVICE_SECRET` is unset.
const DEV_SERVICE_SECRET: &[u8] = b"botzin-dev-service-secret-do-not-use-in-production";

/// Resolves the secret that authorises internal progression routes and signs seat tickets
/// (`ACCOUNTS_SERVICE_SECRET`), with the same development fallback as [`resolve_pepper`].
///
/// Returns `None` when it is unset outside development; the internal routes then answer 503.
// spec: docs/specs/networking/accounts.md#progression
#[must_use]
pub fn resolve_service_secret(secret: Option<&str>, environment: Option<&str>) -> Option<Vec<u8>> {
    if let Some(value) = secret
        && !value.is_empty()
    {
        return Some(value.as_bytes().to_vec());
    }
    (environment == Some(DEV_ENVIRONMENT)).then(|| DEV_SERVICE_SECRET.to_vec())
}

/// Computes `HMAC-SHA256(pepper, user_salt || client_key)`.
// spec: docs/specs/networking/accounts.md#credentials
#[must_use]
pub fn hash_client_key(
    pepper: &[u8],
    user_salt: &[u8; USER_SALT_LEN],
    client_key: &[u8; 32],
) -> [u8; PASSWORD_HASH_LEN] {
    hmac_sha256_parts(pepper, &[user_salt, client_key])
}

/// Compares two byte slices in constant time (length check first, then `subtle::ConstantTimeEq`).
// spec: docs/specs/networking/accounts.md#credentials
#[must_use]
pub fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    if left.len() != right.len() {
        return false;
    }
    bool::from(left.ct_eq(right))
}

/// Verifies `client_key` against `user_salt` and `expected_hash` in constant time.
// spec: docs/specs/networking/accounts.md#credentials
#[must_use]
pub fn verify_client_key(
    pepper: &[u8],
    user_salt: &[u8; USER_SALT_LEN],
    client_key: &[u8; 32],
    expected_hash: &[u8],
) -> bool {
    let computed = hash_client_key(pepper, user_salt, client_key);
    constant_time_eq(&computed, expected_hash)
}

/// Computes `SHA-256(bytes)`.
// spec: docs/specs/networking/accounts.md#sessions
#[must_use]
pub fn sha256(bytes: &[u8]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hasher.finalize().into()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Pins RFC 4231 test case 1 (`HMAC-SHA256(0x0b * 20, "Hi There")`).
    // spec: docs/specs/networking/accounts.md#credentials
    #[test]
    fn hmac_sha256_matches_rfc4231_vector_1() {
        let digest = hmac_sha256_parts(&[0x0bu8; 20], &[b"Hi There"]);
        let expected: [u8; 32] = [
            0xb0, 0x34, 0x4c, 0x61, 0xd8, 0xdb, 0x38, 0x53, 0x5c, 0xa8, 0xaf, 0xce, 0xaf, 0x0b,
            0xf1, 0x2b, 0x88, 0x1d, 0xc2, 0x00, 0xc9, 0x83, 0x3d, 0xa7, 0x26, 0xe9, 0x37, 0x6c,
            0x2e, 0x32, 0xcf, 0xf7,
        ];
        assert_eq!(digest, expected);
    }
}
