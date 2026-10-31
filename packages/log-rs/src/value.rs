//! The data a record carries.

/// A value in a record's data dump.
#[derive(Clone, Debug, PartialEq)]
pub enum Value {
    /// `null`.
    Null,
    /// `true` or `false`.
    Bool(bool),
    /// An integer, printed as decimal digits.
    Int(i64),
    /// A float, printed as the shortest round-trip decimal.
    Float(f64),
    /// Text; redacted and escaped when printed.
    Str(String),
    /// Binary data; only its length is printed.
    Bytes(usize),
    /// An ordered list.
    List(Vec<Self>),
    /// Key/value pairs; printed sorted by key.
    Map(Vec<(String, Self)>),
}

impl From<&str> for Value {
    /// Wraps text.
    fn from(text: &str) -> Self {
        Self::Str(text.to_owned())
    }
}

impl From<String> for Value {
    /// Wraps text.
    fn from(text: String) -> Self {
        Self::Str(text)
    }
}

impl From<bool> for Value {
    /// Wraps a boolean.
    fn from(flag: bool) -> Self {
        Self::Bool(flag)
    }
}

impl From<i64> for Value {
    /// Wraps an integer.
    fn from(number: i64) -> Self {
        Self::Int(number)
    }
}

impl From<i32> for Value {
    /// Wraps an integer.
    fn from(number: i32) -> Self {
        Self::Int(i64::from(number))
    }
}

impl From<u32> for Value {
    /// Wraps an integer.
    fn from(number: u32) -> Self {
        Self::Int(i64::from(number))
    }
}

impl From<f64> for Value {
    /// Wraps a float.
    fn from(number: f64) -> Self {
        Self::Float(number)
    }
}
