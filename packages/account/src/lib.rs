//! Shared optional-account rules, client Argon2id key derivation, profile field limits, and wire
//! types (`INV-PLATFORM-004`, `INV-STRUCTURE-005`, `ADR 0060`, `T-508`).
//!
//! Used by both the browser shell (as `botzin_account.wasm`) and the Cloudflare Worker (`apps/accounts`).
//! spec: docs/specs/networking/accounts.md

pub mod credentials;
pub mod ffi;
pub mod profile;
pub mod wire;

pub use credentials::{
    ARGON2_MEMORY_KIB, ARGON2_OUTPUT_LEN, ARGON2_PARALLELISM, ARGON2_TIME_COST,
    CLIENT_KEY_BASE64URL_LEN, CLIENT_KEY_SALT_PREFIX, ClientKeyError, EmailError, MAX_EMAIL_LEN,
    MAX_PASSWORD_CHARS, MAX_USERNAME_LEN, MIN_PASSWORD_CHARS, MIN_USERNAME_LEN, PasswordError,
    UsernameError, ValidatedUsername, decode_client_key, derive_client_key,
    derive_client_key_base64url, encode_client_key, validate_email, validate_password,
    validate_username,
};
pub use profile::{
    DEVICE_ONLY_FIELDS, MAX_FIELD_NAME_LEN, MAX_FIELD_VALUE_BYTES, MAX_PROFILE_FIELDS,
    MAX_PROFILE_TOTAL_BYTES, ProfileError, is_device_only_field, is_synced_field,
    validate_field_name, validate_field_value, validate_profile_fields,
};
pub use wire::{
    ErrorResponse, ForgotPasswordRequest, HealthResponse, LoginRequest, LoginResponse,
    PatchProfileRequest, PatchProfileResponse, ProfileResponse, RateLimitResponse, RegisterRequest,
    RegisterResponse, ResetCheckRequest, ResetCheckResponse, ResetPasswordRequest, SessionResponse,
    UpdateEmailRequest,
};
