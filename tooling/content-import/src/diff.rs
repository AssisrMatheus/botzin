//! Comparing the generated content with the committed fixture, as JSON values.

use serde_json::Value;

use crate::error::ImportError;
use botzin_game_schema::content::ContentPack;

/// Every place where `generated` and `committed` differ, as `pointer: generated vs committed` lines.
/// Numbers compare by value (`100` equals `100.0`), so the fixture's formatting does not matter.
///
/// # Errors
///
/// If the committed text is not JSON or `generated` cannot be serialised.
pub fn against_fixture(
    generated: &ContentPack,
    committed: &str,
) -> Result<Vec<String>, ImportError> {
    // Through text, not `to_value`: an `f32` prints as its shortest decimal (`0.3`), not widened to `f64`.
    let generated: Value = serde_json::from_str(&serde_json::to_string(generated)?)?;
    let committed: Value = serde_json::from_str(committed)?;
    let mut differences = Vec::new();
    compare("", &generated, &committed, &mut differences);
    Ok(differences)
}

/// The fixture text for `content`: pretty JSON in which a whole-valued float is written as an integer
/// (`100`, not `100.0`), the style the fixture has always had. Run `pnpm format` on the result.
///
/// # Errors
///
/// If `content` cannot be serialised.
pub fn fixture_text(content: &ContentPack) -> Result<String, ImportError> {
    let value: Value = serde_json::from_str(&serde_json::to_string(content)?)?;
    let mut text = serde_json::to_string_pretty(&whole_numbers(value))?;
    text.push('\n');
    Ok(text)
}

/// `value` with every float that holds a whole number below 2^53 replaced by the integer.
#[expect(
    clippy::cast_possible_truncation,
    reason = "the float is checked to be whole and below 2^53 first"
)]
fn whole_numbers(value: Value) -> Value {
    match value {
        Value::Number(n) => match n.as_f64() {
            Some(f) if n.is_f64() && f.fract() == 0.0 && f.abs() < 9.0e15 => Value::from(f as i64),
            _ => Value::Number(n),
        },
        Value::Array(items) => Value::Array(items.into_iter().map(whole_numbers).collect()),
        Value::Object(map) => Value::Object(
            map.into_iter()
                .map(|(k, v)| (k, whole_numbers(v)))
                .collect(),
        ),
        other => other,
    }
}

/// Appends the differences between `a` (generated) and `b` (committed) under `pointer`.
fn compare(pointer: &str, a: &Value, b: &Value, out: &mut Vec<String>) {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) if x.as_f64() == y.as_f64() => {}
        (Value::Array(x), Value::Array(y)) => {
            if x.len() != y.len() {
                out.push(format!("{pointer}: {} items vs {}", x.len(), y.len()));
            }
            for (index, (x, y)) in x.iter().zip(y).enumerate() {
                compare(&format!("{pointer}/{index}"), x, y, out);
            }
        }
        (Value::Object(x), Value::Object(y)) => {
            for (key, value) in x {
                match y.get(key) {
                    Some(other) => compare(&format!("{pointer}/{key}"), value, other, out),
                    None => out.push(format!("{pointer}/{key}: only in the generated content")),
                }
            }
            for key in y.keys().filter(|key| !x.contains_key(*key)) {
                out.push(format!("{pointer}/{key}: only in the committed fixture"));
            }
        }
        _ if a == b => {}
        _ => out.push(format!("{pointer}: {a} vs {b}")),
    }
}

#[cfg(test)]
mod tests {
    //! The comparison reports every kind of difference.

    use serde_json::json;

    use super::compare;

    /// Different values, lengths and keys are each reported once; equal numbers in different forms are not.
    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn reports_value_length_and_key_differences() {
        let generated = json!({"a": 1, "b": [1, 2], "c": 5.0, "d": "x", "only": 1});
        let committed = json!({"a": 2, "b": [1], "c": 5, "d": "x", "gone": 1});
        let mut out = Vec::new();
        compare("", &generated, &committed, &mut out);
        assert_eq!(
            out,
            [
                "/a: 1 vs 2",
                "/b: 2 items vs 1",
                "/only: only in the generated content",
                "/gone: only in the committed fixture",
            ]
        );
    }
}
