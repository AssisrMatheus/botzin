//! Reading values out of decompiled `TorqueScript` by anchors.
//!
//! A [`Cursor`] walks one source text. [`Cursor::after`] moves it just past the next occurrence of an anchor,
//! so a chain of anchors names a place in the code without quoting the value it holds, and
//! [`Cursor::number`] or [`Cursor::quoted`] reads the literal there. Every read returns a [`Found`], which
//! remembers the file and line the value came from.

use crate::error::ImportError;

/// A value and the place in the sources it was read from.
#[derive(Clone, Debug, PartialEq)]
pub struct Found<T> {
    /// The value.
    pub value: T,
    /// Source path, relative to the scripts root.
    pub path: String,
    /// 1-based line in that file.
    pub line: usize,
}

impl<T> Found<T> {
    /// The same place with another value.
    pub fn map<U>(self, change: impl FnOnce(T) -> U) -> Found<U> {
        Found {
            value: change(self.value),
            path: self.path,
            line: self.line,
        }
    }
}

/// A position in one source text, limited to a window (a whole file or one function).
#[derive(Clone, Copy, Debug)]
pub struct Cursor<'a> {
    /// Source path, for messages and provenance.
    path: &'a str,
    /// The whole file.
    text: &'a str,
    /// Byte offset of the cursor.
    pos: usize,
    /// Byte offset where the window ends.
    end: usize,
}

impl<'a> Cursor<'a> {
    /// A cursor at the start of the whole file.
    #[must_use]
    pub const fn file(path: &'a str, text: &'a str) -> Self {
        Self {
            path,
            text,
            pos: 0,
            end: text.len(),
        }
    }

    /// A cursor at the start of `function <name>(`, limited to that function (it ends at the next `}` in
    /// column 0, which is how the decompiler closes every function).
    ///
    /// # Errors
    ///
    /// If the function is not defined in the file.
    pub fn function(path: &'a str, text: &'a str, name: &str) -> Result<Self, ImportError> {
        let header = format!("function {name}(");
        let start = if text.starts_with(&header) {
            Some(0)
        } else {
            text.find(&format!("\n{header}")).map(|at| at + 1)
        }
        .ok_or_else(|| ImportError::AnchorNotFound {
            path: path.to_owned(),
            anchor: header.clone(),
        })?;
        let end = text
            .get(start..)
            .and_then(|rest| rest.find("\n}"))
            .map_or(text.len(), |at| start + at + 2);
        Ok(Self {
            path,
            text,
            pos: start,
            end,
        })
    }

    /// The cursor moved just past the next `anchor` inside the window.
    ///
    /// # Errors
    ///
    /// If the anchor does not occur between the cursor and the end of the window.
    pub fn after(self, anchor: &str) -> Result<Self, ImportError> {
        let found = self
            .window()
            .find(anchor)
            .ok_or_else(|| ImportError::AnchorNotFound {
                path: self.path.to_owned(),
                anchor: anchor.to_owned(),
            })?;
        Ok(Self {
            pos: self.pos + found + anchor.len(),
            ..self
        })
    }

    /// The cursor moved past each anchor in turn.
    ///
    /// # Errors
    ///
    /// If any anchor is missing.
    pub fn after_all(self, anchors: &[&str]) -> Result<Self, ImportError> {
        anchors
            .iter()
            .try_fold(self, |cursor, anchor| cursor.after(anchor))
    }

    /// The text between the cursor and the end of the window.
    #[must_use]
    pub fn window(&self) -> &'a str {
        self.text.get(self.pos..self.end).unwrap_or_default()
    }

    /// 1-based line of the cursor.
    #[must_use]
    pub fn line(&self) -> usize {
        self.text
            .get(..self.pos)
            .map_or(1, |before| before.matches('\n').count() + 1)
    }

    /// The source path.
    #[must_use]
    pub const fn path(&self) -> &'a str {
        self.path
    }

    /// The error for a value that is not what was expected here.
    fn bad(&self, expected: &str) -> ImportError {
        ImportError::BadValue {
            path: self.path.to_owned(),
            line: self.line(),
            expected: expected.to_owned(),
        }
    }

    /// The place of the cursor, holding `value`.
    fn found<T>(&self, value: T) -> Found<T> {
        Found {
            value,
            path: self.path.to_owned(),
            line: self.line(),
        }
    }

    /// Reads the number at the cursor: an optional opening quote, then a decimal literal, then any
    /// `* literal` factors (`15.0 * 1000.0`).
    ///
    /// # Errors
    ///
    /// If no number starts here.
    pub fn number(&self) -> Result<Found<f64>, ImportError> {
        let window = self.window();
        let body = window.strip_prefix('"').unwrap_or(window);
        product(body)
            .map(|value| self.found(value))
            .ok_or_else(|| self.bad("a number"))
    }

    /// Reads the quoted string at the cursor, resolving `\"` and `\\`.
    ///
    /// # Errors
    ///
    /// If the cursor is not at an opening quote or the string never closes.
    pub fn quoted(&self) -> Result<Found<String>, ImportError> {
        let body = self
            .window()
            .strip_prefix('"')
            .ok_or_else(|| self.bad("a quoted string"))?;
        let mut text = String::new();
        let mut chars = body.chars();
        while let Some(c) = chars.next() {
            match c {
                '"' => return Ok(self.found(text)),
                '\\' => match chars.next() {
                    Some(escaped @ ('"' | '\\')) => text.push(escaped),
                    Some(other) => {
                        text.push('\\');
                        text.push(other);
                    }
                    None => break,
                },
                other => text.push(other),
            }
        }
        Err(self.bad("a closed quoted string"))
    }
}

/// Length of the decimal literal at the start of `text` (`-1.5e3`), or `None` when there is none.
fn literal_len(text: &str) -> Option<usize> {
    let bytes = text.as_bytes();
    let digits = |from: usize| {
        bytes.get(from..).map_or(0, |rest| {
            rest.iter().take_while(|b| b.is_ascii_digit()).count()
        })
    };
    let mut at = usize::from(bytes.first() == Some(&b'-'));
    let whole = digits(at);
    at += whole;
    let mut fraction = 0;
    if bytes.get(at) == Some(&b'.') {
        fraction = digits(at + 1);
        at += 1 + fraction;
    }
    if whole + fraction == 0 {
        return None;
    }
    if matches!(bytes.get(at), Some(b'e' | b'E')) {
        let sign = usize::from(matches!(bytes.get(at + 1), Some(b'+' | b'-')));
        let exponent = digits(at + 1 + sign);
        if exponent > 0 {
            at += 1 + sign + exponent;
        }
    }
    Some(at)
}

/// A decimal literal and the bytes it covers.
fn literal(text: &str) -> Option<(f64, usize)> {
    let len = literal_len(text)?;
    text.get(..len)?.parse().ok().map(|value| (value, len))
}

/// A literal followed by any `* literal` factors; the product.
fn product(text: &str) -> Option<f64> {
    let (mut value, mut used) = literal(text)?;
    loop {
        let rest = text.get(used..)?;
        let trimmed = rest.trim_start_matches(' ');
        let Some(after_star) = trimmed.strip_prefix('*') else {
            return Some(value);
        };
        let factor_text = after_star.trim_start_matches(' ');
        let Some((factor, len)) = literal(factor_text) else {
            return Some(value);
        };
        value *= factor;
        used = text.len() - factor_text.len() + len;
    }
}

/// Parses a space-separated list of any number of numbers (`"99744 443522"`), at least one.
#[must_use]
pub fn number_list(text: &str) -> Option<Vec<f64>> {
    let parsed: Vec<f64> = text
        .split_whitespace()
        .map(str::parse)
        .collect::<Result<_, _>>()
        .ok()?;
    (!parsed.is_empty()).then_some(parsed)
}

/// Parses a space-separated list of exactly `count` numbers (`"1 0 0 90"`).
#[must_use]
pub fn numbers(text: &str, count: usize) -> Option<Vec<f64>> {
    let parsed: Vec<f64> = text
        .split_whitespace()
        .map(str::parse)
        .collect::<Result<_, _>>()
        .ok()?;
    (parsed.len() == count).then_some(parsed)
}

#[cfg(test)]
mod tests {
    //! Anchors, literals and the product rule.

    use super::{Cursor, numbers, product};

    /// A sample with the shapes the importer meets.
    const SAMPLE: &str = "$A::X = 15.0 * 1000.0;\nfunction f(%a) {\n  if (%a == 2.0) %x = \"7\";\n  %s = \"a\\\"b\";\n}\nfunction g() {\n  %y = 9;\n}\n";

    /// Factors multiply; text after them is ignored.
    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn product_multiplies_factors() {
        assert_eq!(product("15.0 * 1000.0;"), Some(15000.0));
        assert_eq!(product("21.0 * 60.0 / (x)"), Some(1260.0));
        assert_eq!(product("-0.5)"), Some(-0.5));
        assert_eq!(product("x"), None);
    }

    /// An anchor chain finds a number and its line; the window of a function stops at its end.
    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn anchors_find_values_inside_a_function() {
        let global = Cursor::file("a.cs", SAMPLE)
            .after("$A::X = ")
            .and_then(|c| c.number())
            .unwrap();
        assert_eq!((global.value, global.line), (15000.0, 1));

        let f = Cursor::function("a.cs", SAMPLE, "f").unwrap();
        let quoted = f.after("== 2.0) %x = ").and_then(|c| c.number()).unwrap();
        assert_eq!((quoted.value, quoted.line), (7.0, 3));
        let text = f.after("%s = ").and_then(|c| c.quoted()).unwrap();
        assert_eq!(text.value, "a\"b");
        assert!(f.after("%y = ").is_err(), "function g is outside f");
        assert!(f.after("nothing").is_err());
    }

    /// A fixed count of numbers parses; any other count does not.
    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn numbers_need_the_exact_count() {
        assert_eq!(numbers("1 0 -0.5", 3), Some(vec![1.0, 0.0, -0.5]));
        assert_eq!(numbers("1 0", 3), None);
        assert_eq!(numbers("1 x 3", 3), None);
    }
}
