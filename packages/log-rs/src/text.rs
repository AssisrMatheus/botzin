//! Redaction, escaping and the data dump (the rules of `docs/architecture/logging.md`).

use std::fmt::Write as _;

use crate::value::Value;

/// What replaces a secret.
const REDACTED: &str = "[redacted]";
/// Nesting depth at which containers collapse to `[…]` or `{…}`.
const MAX_DEPTH: usize = 4;
/// Key fragments that mark a value as secret, matched against the lower-cased key without `_`, `-` and `.`.
const SENSITIVE_KEYS: [&str; 10] = [
    "password",
    "passwd",
    "passphrase",
    "secret",
    "token",
    "apikey",
    "authorization",
    "cookie",
    "credential",
    "privatekey",
];

/// Reports whether a key names a secret.
pub(crate) fn is_sensitive_key(key: &str) -> bool {
    let normalised: String = key
        .chars()
        .filter(|character| !matches!(character, '_' | '-' | '.'))
        .flat_map(char::to_lowercase)
        .collect();

    SENSITIVE_KEYS.iter().any(|word| normalised.contains(word))
}

/// Space, tab, CR or LF.
const fn is_space(character: char) -> bool {
    matches!(character, ' ' | '\t' | '\r' | '\n')
}

/// Characters that end a secret value in key/value text.
const fn is_value_end(character: char) -> bool {
    matches!(
        character,
        ' ' | '\t' | '\r' | '\n' | '&' | ';' | ',' | '"' | '\'' | '#'
    )
}

/// Characters allowed in a text key.
const fn is_key_character(character: char) -> bool {
    character.is_ascii_alphanumeric() || matches!(character, '_' | '-')
}

/// Replaces `#run=with=equals` fragments (the room URL carries its secret there).
fn redact_fragments(characters: &[char]) -> Vec<char> {
    let mut output = Vec::with_capacity(characters.len());
    let mut index = 0;

    while let Some(&character) = characters.get(index) {
        if character == '#' {
            let mut end = index + 1;

            while characters
                .get(end)
                .is_some_and(|next| !is_space(*next) && *next != '#')
            {
                end += 1;
            }
            if characters
                .get(index + 1..end)
                .is_some_and(|run| run.contains(&'='))
            {
                output.extend(REDACTED_FRAGMENT.chars());
                index = end;
                continue;
            }
        }
        output.push(character);
        index += 1;
    }

    output
}

/// `#` followed by the redaction marker.
const REDACTED_FRAGMENT: &str = "#[redacted]";

/// Replaces the value of each `sensitive=value` pair.
fn redact_pairs(characters: &[char]) -> Vec<char> {
    let mut output: Vec<char> = Vec::with_capacity(characters.len());
    let mut index = 0;

    while let Some(&character) = characters.get(index) {
        output.push(character);
        index += 1;
        if character == '=' {
            let equals = output.len() - 1;
            let mut start = equals;

            while start > 0
                && output
                    .get(start - 1)
                    .is_some_and(|key| is_key_character(*key))
            {
                start -= 1;
            }
            let sensitive = start < equals
                && output
                    .get(start..equals)
                    .is_some_and(|key| is_sensitive_key(&key.iter().collect::<String>()));

            if sensitive {
                let mut end = index;

                while characters.get(end).is_some_and(|next| !is_value_end(*next)) {
                    end += 1;
                }
                if end > index {
                    output.extend(REDACTED.chars());
                    index = end;
                }
            }
        }
    }

    output
}

/// Applies the fragment and key/value redaction rules to free text.
#[must_use]
pub fn redact_text(text: &str) -> String {
    let characters: Vec<char> = text.chars().collect();

    redact_pairs(&redact_fragments(&characters))
        .into_iter()
        .collect()
}

/// Escapes one character the way a record needs: line breaks and control characters become text.
fn escape_character(character: char, output: &mut String) {
    match character {
        '\n' => output.push_str("\\n"),
        '\r' => output.push_str("\\r"),
        '\t' => output.push_str("\\t"),
        control if control < ' ' || control == '\u{7f}' => {
            let _ignored = write!(output, "\\u{:04x}", u32::from(control));
        }
        other => output.push(other),
    }
}

/// Escapes line breaks and control characters so a record stays on one line.
#[must_use]
pub fn escape_control(text: &str) -> String {
    let mut output = String::with_capacity(text.len());

    for character in text.chars() {
        escape_character(character, &mut output);
    }

    output
}

/// Quotes a nested string with JSON-style escapes (the caller redacts first).
fn quote(text: &str) -> String {
    let mut output = String::with_capacity(text.len() + 2);

    output.push('"');
    for character in text.chars() {
        match character {
            '"' => output.push_str("\\\""),
            '\\' => output.push_str("\\\\"),
            other => escape_character(other, &mut output),
        }
    }
    output.push('"');

    output
}

/// Formats a float: shortest round-trip decimal, exponent form outside `[1e-6, 1e21)`.
fn format_float(value: f64) -> String {
    if value.is_nan() {
        "NaN".to_owned()
    } else if value.is_infinite() {
        (if value > 0.0 { "Infinity" } else { "-Infinity" }).to_owned()
    } else if value == 0.0 {
        "0".to_owned()
    } else if value.abs() >= 1e21 || value.abs() < 1e-6 {
        format!("{value:e}")
    } else {
        format!("{value}")
    }
}

/// Reports whether a map key prints without quotes.
fn is_bare_key(key: &str) -> bool {
    let mut characters = key.chars();

    characters
        .next()
        .is_some_and(|first| first.is_ascii_alphabetic() || first == '_')
        && characters.all(|rest| rest.is_ascii_alphanumeric() || matches!(rest, '_' | '.' | '-'))
}

/// Renders one nested value.
fn dump_value(value: &Value, depth: usize) -> String {
    match value {
        Value::Null => "null".to_owned(),
        Value::Bool(flag) => flag.to_string(),
        Value::Int(number) => number.to_string(),
        Value::Float(number) => format_float(*number),
        Value::Str(text) => quote(&redact_text(text)),
        Value::Bytes(length) => format!("bytes({length})"),
        Value::List(_) if depth >= MAX_DEPTH => "[…]".to_owned(),
        Value::Map(_) if depth >= MAX_DEPTH => "{…}".to_owned(),
        Value::List(items) => {
            let rendered: Vec<String> = items
                .iter()
                .map(|item| dump_value(item, depth + 1))
                .collect();

            format!("[{}]", rendered.join(", "))
        }
        Value::Map(entries) => {
            let mut sorted: Vec<&(String, Value)> = entries.iter().collect();

            sorted.sort_by(|left, right| left.0.cmp(&right.0));
            let rendered: Vec<String> = sorted
                .into_iter()
                .map(|(key, item)| {
                    let name = if is_bare_key(key) {
                        key.clone()
                    } else {
                        quote(key)
                    };
                    let text = if is_sensitive_key(key) {
                        REDACTED.to_owned()
                    } else {
                        dump_value(item, depth + 1)
                    };

                    format!("{name}: {text}")
                })
                .collect();

            format!("{{{}}}", rendered.join(", "))
        }
    }
}

/// Renders one top-level data value: strings raw (redacted, escaped), everything else dumped.
#[must_use]
pub fn dump(value: &Value) -> String {
    match value {
        Value::Str(text) => escape_control(&redact_text(text)),
        other => dump_value(other, 0),
    }
}
