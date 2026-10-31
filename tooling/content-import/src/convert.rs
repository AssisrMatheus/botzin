//! Number conversions from the `f64` the script literals parse to, to the schema's narrower types.

use crate::error::ImportError;
use crate::script::Found;

/// A literal narrowed to the schema's `f32`: every shipped value was written to be read as a float.
#[must_use]
#[expect(
    clippy::cast_possible_truncation,
    reason = "the schema stores f32, as the original's F32 fields do"
)]
pub const fn to_f32(value: f64) -> f32 {
    value as f32
}

/// The integer a whole-number `f64` holds, or `None` when it has a fraction or is out of range.
#[expect(
    clippy::cast_possible_truncation,
    reason = "the value is checked to be whole and below 2^53 first"
)]
fn whole(value: f64) -> Option<i64> {
    (value.fract() == 0.0 && value.abs() < 9.0e15).then_some(value as i64)
}

/// A whole number of type `T` read at `found`.
///
/// # Errors
///
/// If the value has a fraction or does not fit `T`.
pub fn int<T: TryFrom<i64>>(found: &Found<f64>) -> Result<T, ImportError> {
    whole(found.value)
        .and_then(|n| T::try_from(n).ok())
        .ok_or_else(|| ImportError::BadValue {
            path: found.path.clone(),
            line: found.line,
            expected: format!("a whole number in range, not {}", found.value),
        })
}

/// Milliseconds from a time in seconds, rounded to the nearest whole millisecond.
///
/// # Errors
///
/// If the result does not fit `u32`.
pub fn seconds_to_ms(found: &Found<f64>) -> Result<u32, ImportError> {
    int(&Found {
        value: (found.value * 1000.0).round(),
        path: found.path.clone(),
        line: found.line,
    })
}

/// A script flag (`"1"`, `"0"`) as a boolean.
#[must_use]
pub fn flag(value: f64) -> bool {
    value != 0.0
}

/// A name in the original's `PascalCase` as the schema's `camelCase` variant (`DeathMatch` to `deathMatch`).
#[must_use]
pub fn camel(name: &str) -> String {
    let mut chars = name.chars();
    chars
        .next()
        .map(|first| first.to_lowercase().chain(chars).collect())
        .unwrap_or_default()
}
