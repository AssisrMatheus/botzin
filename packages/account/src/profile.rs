//! Profile field naming, size limits, and device-only sync rules (`T-508`).
//!
//! spec: docs/specs/networking/accounts.md#profile

use std::collections::BTreeMap;

use thiserror::Error;

/// Maximum profile field name length in ASCII bytes (`1 + 63`).
pub const MAX_FIELD_NAME_LEN: usize = 64;

/// Maximum UTF-8 byte length of a single profile field value (`64 KiB`).
pub const MAX_FIELD_VALUE_BYTES: usize = 65_536;

/// Maximum number of synced fields in one account profile.
pub const MAX_PROFILE_FIELDS: usize = 64;

/// Maximum total UTF-8 byte size across all synced field values in one profile (`512 KiB`).
pub const MAX_PROFILE_TOTAL_BYTES: usize = 524_288;

/// Device-only storage fields that stay local to the browser and never sync to an account.
// spec: docs/specs/networking/accounts.md#profile
pub const DEVICE_ONLY_FIELDS: &[&str] = &["room", "avatar.recovery"];

/// Errors produced when validating profile field names, values, or aggregate profile limits.
// spec: docs/specs/networking/accounts.md#profile
#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
pub enum ProfileError {
    /// Field name does not match `^[a-z0-9][a-z0-9._-]{0,63}$`.
    #[error("field name must match ^[a-z0-9][a-z0-9._-]{{0,63}}$")]
    InvalidFieldName,
    /// Field is device-only (`room` or `avatar.recovery`) and must not be synced.
    #[error("device-only field cannot be synced to an account")]
    DeviceOnlyField,
    /// Field value exceeds [`MAX_FIELD_VALUE_BYTES`] bytes.
    #[error("field value exceeds {MAX_FIELD_VALUE_BYTES} bytes")]
    ValueTooLarge,
    /// Profile contains more than [`MAX_PROFILE_FIELDS`] fields.
    #[error("profile exceeds {MAX_PROFILE_FIELDS} fields")]
    TooManyFields,
    /// Combined size of all profile field values exceeds [`MAX_PROFILE_TOTAL_BYTES`] bytes.
    #[error("profile total size exceeds {MAX_PROFILE_TOTAL_BYTES} bytes")]
    ProfileTooLarge,
}

/// Returns `true` when `name` is a device-only field that must never sync (`room`, `avatar.recovery`).
// spec: docs/specs/networking/accounts.md#profile
#[must_use]
pub fn is_device_only_field(name: &str) -> bool {
    DEVICE_ONLY_FIELDS.contains(&name)
}

/// Validates a profile field name against `^[a-z0-9][a-z0-9._-]{0,63}$`.
///
/// # Errors
/// Returns [`ProfileError::InvalidFieldName`] if empty, longer than 64 bytes, or containing
/// disallowed characters.
// spec: docs/specs/networking/accounts.md#profile
pub fn validate_field_name(name: &str) -> Result<(), ProfileError> {
    let bytes = name.as_bytes();
    let Some((&first, rest)) = bytes.split_first() else {
        return Err(ProfileError::InvalidFieldName);
    };
    if bytes.len() > MAX_FIELD_NAME_LEN {
        return Err(ProfileError::InvalidFieldName);
    }
    if !(first.is_ascii_lowercase() || first.is_ascii_digit()) {
        return Err(ProfileError::InvalidFieldName);
    }
    if !rest
        .iter()
        .all(|&b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'_' | b'-'))
    {
        return Err(ProfileError::InvalidFieldName);
    }
    Ok(())
}

/// Returns `true` when `name` is a valid profile field name and is not device-only.
// spec: docs/specs/networking/accounts.md#profile
#[must_use]
pub fn is_synced_field(name: &str) -> bool {
    validate_field_name(name).is_ok() && !is_device_only_field(name)
}

/// Validates a single profile field value against the 64 KiB byte limit.
///
/// # Errors
/// Returns [`ProfileError::ValueTooLarge`] when `value.len() > MAX_FIELD_VALUE_BYTES`.
// spec: docs/specs/networking/accounts.md#profile
pub const fn validate_field_value(value: &str) -> Result<(), ProfileError> {
    if value.len() > MAX_FIELD_VALUE_BYTES {
        return Err(ProfileError::ValueTooLarge);
    }
    Ok(())
}

/// Validates a full synced profile map: every key is a valid non-device-only field name, every
/// value is at most 64 KiB, at most 64 fields total, and combined value size is at most 512 KiB.
///
/// # Errors
/// Returns [`ProfileError`] on the first violated limit or disallowed field name.
// spec: docs/specs/networking/accounts.md#profile
pub fn validate_profile_fields(fields: &BTreeMap<String, String>) -> Result<(), ProfileError> {
    if fields.len() > MAX_PROFILE_FIELDS {
        return Err(ProfileError::TooManyFields);
    }
    let mut total_bytes: usize = 0;
    for (name, value) in fields {
        validate_field_name(name)?;
        if is_device_only_field(name) {
            return Err(ProfileError::DeviceOnlyField);
        }
        validate_field_value(value)?;
        total_bytes = total_bytes
            .checked_add(value.len())
            .ok_or(ProfileError::ProfileTooLarge)?;
        if total_bytes > MAX_PROFILE_TOTAL_BYTES {
            return Err(ProfileError::ProfileTooLarge);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Verifies the field name regex `^[a-z0-9][a-z0-9._-]{0,63}$` and device-only exclusions.
    // spec: docs/specs/networking/accounts.md#profile
    #[test]
    fn field_name_and_device_only_rules() {
        assert_eq!(validate_field_name("avatar"), Ok(()));
        assert_eq!(validate_field_name("0_a.b-c"), Ok(()));
        assert_eq!(validate_field_name(&"a".repeat(64)), Ok(()));
        assert_eq!(
            validate_field_name(&"a".repeat(65)),
            Err(ProfileError::InvalidFieldName)
        );
        assert_eq!(validate_field_name(""), Err(ProfileError::InvalidFieldName));
        assert_eq!(
            validate_field_name(".hidden"),
            Err(ProfileError::InvalidFieldName)
        );
        assert_eq!(
            validate_field_name("_leading"),
            Err(ProfileError::InvalidFieldName)
        );
        assert_eq!(
            validate_field_name("Upper"),
            Err(ProfileError::InvalidFieldName)
        );

        assert!(is_device_only_field("room"));
        assert!(is_device_only_field("avatar.recovery"));
        assert!(!is_synced_field("room"));
        assert!(!is_synced_field("avatar.recovery"));
        assert!(is_synced_field("avatar"));
        assert!(is_synced_field("settings.audio"));
    }

    /// Verifies per-value (64 KiB), field-count (64), and total-size (512 KiB) profile bounds.
    // spec: docs/specs/networking/accounts.md#profile
    #[test]
    fn profile_size_and_count_limits() {
        let mut fields = BTreeMap::new();
        let _ = fields.insert("a".to_owned(), "x".repeat(MAX_FIELD_VALUE_BYTES));
        assert_eq!(validate_profile_fields(&fields), Ok(()));

        let _ = fields.insert("b".to_owned(), "x".repeat(MAX_FIELD_VALUE_BYTES + 1));
        assert_eq!(
            validate_profile_fields(&fields),
            Err(ProfileError::ValueTooLarge)
        );

        // Device-only field rejected in synced profile.
        let mut with_device = BTreeMap::new();
        let _ = with_device.insert("room".to_owned(), "seat-token".to_owned());
        assert_eq!(
            validate_profile_fields(&with_device),
            Err(ProfileError::DeviceOnlyField)
        );

        // 65 fields rejected.
        let mut too_many = BTreeMap::new();
        for i in 0..=MAX_PROFILE_FIELDS {
            let _ = too_many.insert(format!("f{i}"), "v".to_owned());
        }
        assert_eq!(
            validate_profile_fields(&too_many),
            Err(ProfileError::TooManyFields)
        );

        // 9 x 64 KiB = 576 KiB > 512 KiB rejected.
        let mut too_big = BTreeMap::new();
        for i in 0..9 {
            let _ = too_big.insert(format!("f{i}"), "x".repeat(MAX_FIELD_VALUE_BYTES));
        }
        assert_eq!(
            validate_profile_fields(&too_big),
            Err(ProfileError::ProfileTooLarge)
        );
    }
}
