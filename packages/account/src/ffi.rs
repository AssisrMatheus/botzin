//! C-ABI exports read by the TypeScript shell (`account-wasm.ts`, `ADR 0007`, `T-508`).
//!
//! Every export is a plain `extern "C"` function with scalar arguments prefixed `botzin_account_`
//! so it links cleanly into both standalone `wasm32-unknown-unknown` and shared Emscripten modules.
//! spec: docs/specs/networking/accounts.md#credentials

use std::cell::{Cell, RefCell};

use crate::credentials::{
    ClientKeyError, EmailError, PasswordError, UsernameError, derive_client_key_base64url,
    validate_email, validate_password, validate_username,
};
use crate::profile::{is_device_only_field, is_synced_field, validate_field_name};

/// Status code: operation succeeded.
pub const STATUS_OK: u32 = 0;

/// Status code: value is shorter than the allowed minimum.
pub const STATUS_TOO_SHORT: u32 = 1;

/// Status code: value is longer than the allowed maximum.
pub const STATUS_TOO_LONG: u32 = 2;

/// Status code: value contains a disallowed character.
pub const STATUS_INVALID_CHAR: u32 = 3;

/// Status code: staged input bytes were not valid UTF-8 or exceeded the transfer buffer.
pub const STATUS_INVALID_INPUT: u32 = 4;

/// Status code: key derivation failed internally.
pub const STATUS_DERIVE_FAILED: u32 = 5;

/// Status code: value does not match the expected structure (e.g. e-mail format).
pub const STATUS_INVALID_FORMAT: u32 = 6;

/// Capacity of the synchronous input transfer buffer (username + max 128-char UTF-8 password or 254-char e-mail).
const INPUT_BUFFER_CAPACITY: usize = 1024;

/// Capacity of the synchronous output transfer buffer (43-byte base64url key, canonical username, or canonical e-mail).
const OUTPUT_BUFFER_CAPACITY: usize = 1024;

thread_local! {
    /// Shared input transfer buffer staged by the TypeScript shell before calling an export.
    static INPUT_BUFFER: RefCell<[u8; INPUT_BUFFER_CAPACITY]> = const { RefCell::new([0; INPUT_BUFFER_CAPACITY]) };
    /// Shared output transfer buffer populated by Rust for the shell to read after an export.
    static OUTPUT_BUFFER: RefCell<[u8; OUTPUT_BUFFER_CAPACITY]> = const { RefCell::new([0; OUTPUT_BUFFER_CAPACITY]) };
    /// Byte length of the last value written to [`OUTPUT_BUFFER`].
    static OUTPUT_LEN: Cell<usize> = const { Cell::new(0) };
}

/// Copies `text` into [`OUTPUT_BUFFER`] and records its length in [`OUTPUT_LEN`].
fn write_output(text: &str) -> bool {
    let bytes = text.as_bytes();
    OUTPUT_BUFFER.with_borrow_mut(|buf| {
        let Some(dst) = buf.get_mut(..bytes.len()) else {
            OUTPUT_LEN.set(0);
            return false;
        };
        dst.copy_from_slice(bytes);
        OUTPUT_LEN.set(bytes.len());
        true
    })
}

/// Returns a writable pointer to the input transfer buffer if `length` fits, or null otherwise.
#[expect(unsafe_code, reason = "stable export at the FFI boundary")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_account_input_buffer(length: usize) -> *mut u8 {
    INPUT_BUFFER.with_borrow_mut(|bytes| {
        if length > bytes.len() {
            core::ptr::null_mut()
        } else {
            bytes.as_mut_ptr()
        }
    })
}

/// Returns a read-only pointer to the output transfer buffer.
#[expect(unsafe_code, reason = "stable export at the FFI boundary")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_account_output_buffer() -> *const u8 {
    OUTPUT_BUFFER.with_borrow(|bytes| bytes.as_ptr())
}

/// Returns the byte length of the last string written to the output transfer buffer.
#[expect(unsafe_code, reason = "stable export at the FFI boundary")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_account_output_len() -> usize {
    OUTPUT_LEN.get()
}

/// Validates the UTF-8 username staged at `input[0..length]`.
///
/// On success (`0`), writes the lowercase canonical username into the output buffer.
// spec: docs/specs/networking/accounts.md#credentials
#[expect(unsafe_code, reason = "stable export at the FFI boundary")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_account_validate_username(length: usize) -> u32 {
    OUTPUT_LEN.set(0);
    INPUT_BUFFER.with_borrow(|bytes| {
        let Some(slice) = bytes.get(..length) else {
            return STATUS_INVALID_INPUT;
        };
        let Ok(raw) = core::str::from_utf8(slice) else {
            return STATUS_INVALID_INPUT;
        };
        match validate_username(raw) {
            Ok(validated) => {
                if write_output(&validated.canonical) {
                    STATUS_OK
                } else {
                    STATUS_INVALID_INPUT
                }
            }
            Err(UsernameError::TooShort) => STATUS_TOO_SHORT,
            Err(UsernameError::TooLong) => STATUS_TOO_LONG,
            Err(UsernameError::InvalidCharacter) => STATUS_INVALID_CHAR,
        }
    })
}

/// Validates the UTF-8 e-mail address staged at `input[0..length]`.
///
/// On success (`0`), writes the lowercase canonical e-mail into the output buffer.
// spec: docs/specs/networking/accounts.md#password-reset
#[expect(unsafe_code, reason = "stable export at the FFI boundary")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_account_validate_email(length: usize) -> u32 {
    OUTPUT_LEN.set(0);
    INPUT_BUFFER.with_borrow(|bytes| {
        let Some(slice) = bytes.get(..length) else {
            return STATUS_INVALID_INPUT;
        };
        let Ok(raw) = core::str::from_utf8(slice) else {
            return STATUS_INVALID_INPUT;
        };
        match validate_email(raw) {
            Ok(canonical) => {
                if write_output(&canonical) {
                    STATUS_OK
                } else {
                    STATUS_INVALID_INPUT
                }
            }
            Err(EmailError::TooLong) => STATUS_TOO_LONG,
            Err(EmailError::InvalidFormat) => STATUS_INVALID_FORMAT,
        }
    })
}

/// Validates the UTF-8 password staged at `input[0..length]`.
// spec: docs/specs/networking/accounts.md#credentials
#[expect(unsafe_code, reason = "stable export at the FFI boundary")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_account_validate_password(length: usize) -> u32 {
    INPUT_BUFFER.with_borrow(|bytes| {
        let Some(slice) = bytes.get(..length) else {
            return STATUS_INVALID_INPUT;
        };
        let Ok(raw) = core::str::from_utf8(slice) else {
            return STATUS_INVALID_INPUT;
        };
        match validate_password(raw) {
            Ok(()) => STATUS_OK,
            Err(PasswordError::TooShort) => STATUS_TOO_SHORT,
            Err(PasswordError::TooLong) => STATUS_TOO_LONG,
        }
    })
}

/// Derives the Argon2id client key from username at `input[0..username_len]` and password at
/// `input[username_len..username_len + password_len]`.
///
/// On success (`0`), writes the 43-byte unpadded base64url key into the output buffer.
// spec: docs/specs/networking/accounts.md#credentials
#[expect(unsafe_code, reason = "stable export at the FFI boundary")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_account_derive_key(username_len: usize, password_len: usize) -> u32 {
    OUTPUT_LEN.set(0);
    let Some(total) = username_len.checked_add(password_len) else {
        return STATUS_INVALID_INPUT;
    };
    INPUT_BUFFER.with_borrow(|bytes| {
        let Some(user_bytes) = bytes.get(..username_len) else {
            return STATUS_INVALID_INPUT;
        };
        let Some(pass_bytes) = bytes.get(username_len..total) else {
            return STATUS_INVALID_INPUT;
        };
        let (Ok(username), Ok(password)) = (
            core::str::from_utf8(user_bytes),
            core::str::from_utf8(pass_bytes),
        ) else {
            return STATUS_INVALID_INPUT;
        };
        match derive_client_key_base64url(username, password) {
            Ok(encoded) => {
                if write_output(&encoded) {
                    STATUS_OK
                } else {
                    STATUS_DERIVE_FAILED
                }
            }
            Err(
                ClientKeyError::InvalidUsername(UsernameError::TooShort)
                | ClientKeyError::InvalidPassword(PasswordError::TooShort),
            ) => STATUS_TOO_SHORT,
            Err(
                ClientKeyError::InvalidUsername(UsernameError::TooLong)
                | ClientKeyError::InvalidPassword(PasswordError::TooLong),
            ) => STATUS_TOO_LONG,
            Err(ClientKeyError::InvalidUsername(UsernameError::InvalidCharacter)) => {
                STATUS_INVALID_CHAR
            }
            Err(ClientKeyError::DeriveFailed | ClientKeyError::InvalidEncoding) => {
                STATUS_DERIVE_FAILED
            }
        }
    })
}

/// Returns `1` when the field name staged at `input[0..length]` is a valid profile field name.
// spec: docs/specs/networking/accounts.md#profile
#[expect(unsafe_code, reason = "stable export at the FFI boundary")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_account_validate_field_name(length: usize) -> u32 {
    INPUT_BUFFER.with_borrow(|bytes| {
        let Some(slice) = bytes.get(..length) else {
            return 0;
        };
        let Ok(name) = core::str::from_utf8(slice) else {
            return 0;
        };
        u32::from(validate_field_name(name).is_ok())
    })
}

/// Returns `1` when the field name staged at `input[0..length]` is device-only (`room`,
/// `avatar.recovery`), else `0`.
// spec: docs/specs/networking/accounts.md#profile
#[expect(unsafe_code, reason = "stable export at the FFI boundary")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_account_is_device_only_field(length: usize) -> u32 {
    INPUT_BUFFER.with_borrow(|bytes| {
        let Some(slice) = bytes.get(..length) else {
            return 0;
        };
        let Ok(name) = core::str::from_utf8(slice) else {
            return 0;
        };
        u32::from(is_device_only_field(name))
    })
}

/// Returns `1` when the field name staged at `input[0..length]` is valid and synced to accounts.
// spec: docs/specs/networking/accounts.md#profile
#[expect(unsafe_code, reason = "stable export at the FFI boundary")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_account_is_synced_field(length: usize) -> u32 {
    INPUT_BUFFER.with_borrow(|bytes| {
        let Some(slice) = bytes.get(..length) else {
            return 0;
        };
        let Ok(name) = core::str::from_utf8(slice) else {
            return 0;
        };
        u32::from(is_synced_field(name))
    })
}
