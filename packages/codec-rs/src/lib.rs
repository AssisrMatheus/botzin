//! `MessagePack` values with odinlite's four extension types.

use rmpv::Value as Wire;
pub mod ffi;

use std::io::Cursor;

/// A JavaScript value with distinct object, map, set and buffer representations.
#[derive(Clone, Debug, PartialEq)]
pub enum Value {
    /// Any ordinary `MessagePack` value (without extensions).
    Plain(Wire),
    /// A decimal integer of arbitrary size.
    BigInt(String),
    /// Ordered map entries.
    Map(Vec<(Self, Self)>),
    /// Ordered set values.
    Set(Vec<Self>),
    /// Bytes of an `ArrayBuffer`.
    ArrayBuffer(Vec<u8>),
    /// Ordered object properties.
    Object(Vec<(Self, Self)>),
    /// An array of values.
    Array(Vec<Self>),
    /// A JavaScript Date, expressed in milliseconds since the Unix epoch.
    Date(i64),
}

/// Errors in encoding or decoding a message.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    /// The value cannot be represented or the message is malformed.
    #[error("invalid MessagePack value")]
    Invalid,
}

/// Converts a value to odinlite-compatible bytes.
///
/// # Errors
/// Returns an error for invalid bigint text or an unsupported plain extension.
pub fn encode(value: &Value) -> Result<Vec<u8>, Error> {
    rmp_serde::to_vec(&to_wire(value)?).map_err(|_| Error::Invalid)
}

/// Decodes exactly one odinlite-compatible value.
///
/// # Errors
/// Returns an error for invalid, incomplete, or trailing data.
pub fn decode(bytes: &[u8]) -> Result<Value, Error> {
    if bytes.len() > 1024 * 1024 {
        return Err(Error::Invalid);
    }
    decode_nested(bytes, 0)
}

/// Decodes an embedded value while preserving the nesting budget.
fn decode_nested(bytes: &[u8], depth: usize) -> Result<Value, Error> {
    if depth > 100 {
        return Err(Error::Invalid);
    }
    let mut scan = bytes;
    scan_value(&mut scan, depth)?;
    if !scan.is_empty() {
        return Err(Error::Invalid);
    }
    let mut cursor = Cursor::new(bytes);
    let wire =
        rmpv::decode::read_value_with_max_depth(&mut cursor, 204).map_err(|_| Error::Invalid)?;
    if cursor.position() != u64::try_from(bytes.len()).map_err(|_| Error::Invalid)? {
        return Err(Error::Invalid);
    }
    from_wire(wire, depth)
}

/// Consumes bytes without allocating, rejecting impossible lengths.
fn take<'a>(input: &mut &'a [u8], count: usize) -> Result<&'a [u8], Error> {
    let (head, tail) = input.split_at_checked(count).ok_or(Error::Invalid)?;
    *input = tail;
    Ok(head)
}

/// Reads a big-endian `MessagePack` length.
fn length(input: &mut &[u8], width: usize) -> Result<usize, Error> {
    let mut value = 0_usize;
    for byte in take(input, width)? {
        value = value
            .checked_mul(256)
            .and_then(|v| v.checked_add(usize::from(*byte)))
            .ok_or(Error::Invalid)?;
    }
    Ok(value)
}

/// Checks the complete wire structure before the library decodes it.
fn scan_value(input: &mut &[u8], depth: usize) -> Result<(), Error> {
    if depth > 100 {
        return Err(Error::Invalid);
    }
    let marker = *take(input, 1)?.first().ok_or(Error::Invalid)?;
    let (children, payload) = match marker {
        0x00..=0x7f | 0xe0..=0xff | 0xc0 | 0xc2 | 0xc3 => (0, 0),
        0xc1 => return Err(Error::Invalid),
        0x80..=0x8f => (usize::from(marker & 15) * 2, 0),
        0x90..=0x9f => (usize::from(marker & 15), 0),
        0xa0..=0xbf => (0, usize::from(marker & 31)),
        0xc4 | 0xd9 => (0, length(input, 1)?),
        0xc5 | 0xda => (0, length(input, 2)?),
        0xc6 | 0xdb => (0, length(input, 4)?),
        0xc7 => (0, length(input, 1)?.checked_add(1).ok_or(Error::Invalid)?),
        0xc8 => (0, length(input, 2)?.checked_add(1).ok_or(Error::Invalid)?),
        0xc9 => (0, length(input, 4)?.checked_add(1).ok_or(Error::Invalid)?),
        0xca | 0xce | 0xd2 => (0, 4),
        0xcb | 0xcf | 0xd3 => (0, 8),
        0xcc | 0xd0 => (0, 1),
        0xcd | 0xd1 | 0xd4 => (0, 2),
        0xd5 => (0, 3),
        0xd6 => (0, 5),
        0xd7 => (0, 9),
        0xd8 => (0, 17),
        0xdc => (length(input, 2)?, 0),
        0xdd => (length(input, 4)?, 0),
        0xde => (length(input, 2)?.checked_mul(2).ok_or(Error::Invalid)?, 0),
        0xdf => (length(input, 4)?.checked_mul(2).ok_or(Error::Invalid)?, 0),
    };
    let _payload = take(input, payload)?;
    if children > input.len() {
        return Err(Error::Invalid);
    }
    for _ in 0..children {
        scan_value(input, depth + 1)?;
    }
    Ok(())
}

/// Transforms an application value into the wire representation.
fn to_wire(value: &Value) -> Result<Wire, Error> {
    Ok(match value {
        Value::Date(ms) => {
            if ms.unsigned_abs() > 8_640_000_000_000_000 {
                return Err(Error::Invalid);
            }
            let seconds = ms.div_euclid(1000);
            let nanos = u32::try_from(ms.rem_euclid(1000)).map_err(|_| Error::Invalid)? * 1_000_000;
            let payload = if nanos == 0 && u32::try_from(seconds).is_ok() {
                u32::try_from(seconds)
                    .map_err(|_| Error::Invalid)?
                    .to_be_bytes()
                    .to_vec()
            } else if (0..(1_i64 << 34)).contains(&seconds) {
                ((u64::from(nanos) << 34) | u64::try_from(seconds).map_err(|_| Error::Invalid)?)
                    .to_be_bytes()
                    .to_vec()
            } else {
                [
                    nanos.to_be_bytes().as_slice(),
                    seconds.to_be_bytes().as_slice(),
                ]
                .concat()
            };
            Wire::Ext(-1, payload)
        }
        Value::Plain(v) => {
            if contains_ext(v) {
                return Err(Error::Invalid);
            }
            normalize_number(v)
        }
        Value::BigInt(v) => {
            if !valid_bigint(v) {
                return Err(Error::Invalid);
            }
            Wire::Ext(1, v.as_bytes().to_vec())
        }
        Value::Map(entries) => {
            let pairs = entries
                .iter()
                .map(|(k, v)| Ok(Wire::Array(vec![to_wire(k)?, to_wire(v)?])))
                .collect::<Result<Vec<_>, Error>>()?;
            Wire::Ext(2, encode_wire(&Wire::Array(pairs))?)
        }
        Value::Set(values) => Wire::Ext(
            3,
            encode_wire(&Wire::Array(
                values.iter().map(to_wire).collect::<Result<Vec<_>, _>>()?,
            ))?,
        ),
        Value::ArrayBuffer(bytes) => Wire::Ext(4, bytes.clone()),
        Value::Object(entries) => Wire::Map(
            entries
                .iter()
                .map(|(k, v)| Ok((to_wire(k)?, to_wire(v)?)))
                .collect::<Result<Vec<_>, Error>>()?,
        ),
        Value::Array(values) => {
            Wire::Array(values.iter().map(to_wire).collect::<Result<Vec<_>, _>>()?)
        }
    })
}

/// Writes JavaScript integral numbers using the smallest integer representation.
fn normalize_number(value: &Wire) -> Wire {
    match value {
        Wire::F32(number) => normalize_number(&Wire::F64(f64::from(*number))),
        Wire::F64(number)
            if number.is_finite()
                && number.fract() == 0.0
                && number.abs() <= 9_007_199_254_740_991.0 =>
        {
            let decimal = format!("{number:.0}");
            decimal
                .parse::<i64>()
                .map_or_else(|_| value.clone(), Wire::from)
        }
        Wire::Array(values) => Wire::Array(values.iter().map(normalize_number).collect()),
        Wire::Map(entries) => Wire::Map(
            entries
                .iter()
                .map(|(key, value)| (normalize_number(key), normalize_number(value)))
                .collect(),
        ),
        _ => value.clone(),
    }
}

/// Writes an embedded `MessagePack` value.
fn encode_wire(value: &Wire) -> Result<Vec<u8>, Error> {
    let mut bytes = Vec::new();
    rmpv::encode::write_value(&mut bytes, value).map_err(|_| Error::Invalid)?;
    Ok(bytes)
}

/// Rejects extensions hidden in plain values.
fn contains_ext(value: &Wire) -> bool {
    match value {
        Wire::Ext(..) => true,
        Wire::Array(a) => a.iter().any(contains_ext),
        Wire::Map(m) => m.iter().any(|(k, v)| contains_ext(k) || contains_ext(v)),
        _ => false,
    }
}

/// Checks canonical signed decimal text.
fn valid_bigint(text: &str) -> bool {
    let digits = text.strip_prefix('-').unwrap_or(text);
    !digits.is_empty()
        && digits.bytes().all(|b| b.is_ascii_digit())
        && (digits == "0" || !digits.starts_with('0'))
        && text != "-0"
}

/// Recovers the application representation from a wire value.
fn from_wire(value: Wire, depth: usize) -> Result<Value, Error> {
    if depth > 100 {
        return Err(Error::Invalid);
    }
    Ok(match value {
        Wire::Ext(-1, bytes) => {
            let (seconds, nanos) = match bytes.len() {
                4 => (
                    i64::from(u32::from_be_bytes(
                        bytes.as_slice().try_into().map_err(|_| Error::Invalid)?,
                    )),
                    0,
                ),
                8 => {
                    let packed = u64::from_be_bytes(
                        bytes.as_slice().try_into().map_err(|_| Error::Invalid)?,
                    );
                    (
                        i64::try_from(packed & ((1_u64 << 34) - 1)).map_err(|_| Error::Invalid)?,
                        u32::try_from(packed >> 34).map_err(|_| Error::Invalid)?,
                    )
                }
                12 => {
                    let (ns, secs) = bytes.split_at(4);
                    (
                        i64::from_be_bytes(secs.try_into().map_err(|_| Error::Invalid)?),
                        u32::from_be_bytes(ns.try_into().map_err(|_| Error::Invalid)?),
                    )
                }
                _ => return Err(Error::Invalid),
            };
            if nanos >= 1_000_000_000 {
                return Err(Error::Invalid);
            }
            let ms = seconds
                .checked_mul(1000)
                .and_then(|v| v.checked_add(i64::from(nanos / 1_000_000)))
                .ok_or(Error::Invalid)?;
            if ms.unsigned_abs() > 8_640_000_000_000_000 {
                return Err(Error::Invalid);
            }
            Value::Date(ms)
        }
        Wire::Ext(1, bytes) => {
            let text = String::from_utf8(bytes).map_err(|_| Error::Invalid)?;
            if !valid_bigint(&text) {
                return Err(Error::Invalid);
            }
            Value::BigInt(text)
        }
        Wire::Ext(2, bytes) => {
            let Value::Array(pairs) = decode_nested(&bytes, depth + 1)? else {
                return Err(Error::Invalid);
            };
            let entries = pairs
                .into_iter()
                .map(|pair| {
                    let Value::Array(pair) = pair else {
                        return Err(Error::Invalid);
                    };
                    let mut it = pair.into_iter();
                    let k = it.next().ok_or(Error::Invalid)?;
                    let v = it.next().ok_or(Error::Invalid)?;
                    if it.next().is_some() {
                        return Err(Error::Invalid);
                    }
                    Ok((k, v))
                })
                .collect::<Result<Vec<_>, Error>>()?;
            Value::Map(entries)
        }
        Wire::Ext(3, bytes) => {
            let Value::Array(values) = decode_nested(&bytes, depth + 1)? else {
                return Err(Error::Invalid);
            };
            Value::Set(values)
        }
        Wire::Ext(4, bytes) => Value::ArrayBuffer(bytes),
        Wire::Ext(..) => return Err(Error::Invalid),
        Wire::Array(values) => Value::Array(
            values
                .into_iter()
                .map(|value| from_wire(value, depth + 1))
                .collect::<Result<Vec<_>, _>>()?,
        ),
        Wire::Map(entries) => Value::Object(
            entries
                .into_iter()
                .map(|(k, v)| Ok((from_wire(k, depth + 1)?, from_wire(v, depth + 1)?)))
                .collect::<Result<Vec<_>, Error>>()?,
        ),
        other => Value::Plain(other),
    })
}

#[cfg(test)]
mod tests {
    //! Shared fixture tests run on the host and in WebAssembly.
    use super::{Value, decode, encode};
    use rmpv::Value as Wire;

    /// Wraps a primitive `MessagePack` value.
    fn p(value: impl Into<Wire>) -> Value {
        Value::Plain(value.into())
    }
    /// Creates the independent application value named by a fixture entry.
    fn fixture_value(name: &str) -> Option<Value> {
        Some(match name {
            "null" => Value::Plain(Wire::Nil),
            "primitives" => Value::Object(vec![
                (p("ok"), p(true)),
                (p("text"), p("olá")),
                (p("count"), p(-33)),
                (p("fraction"), p(1.5_f64)),
            ]),
            "bigint-zero" => Value::BigInt("0".into()),
            "bigint-large" => Value::BigInt("123456789012345678901234567890".into()),
            "bigint-negative" => Value::BigInt("-987654321098765432109876543210".into()),
            "empty-map" => Value::Map(vec![]),
            "empty-set" => Value::Set(vec![]),
            "empty-buffer" => Value::ArrayBuffer(vec![]),
            "buffer" => Value::ArrayBuffer(vec![0, 1, 128, 255]),
            "nested" => Value::Map(vec![
                (
                    p("items"),
                    Value::Set(vec![Value::BigInt("1".into()), p("x")]),
                ),
                (
                    p(7),
                    Value::Map(vec![(p("data"), Value::ArrayBuffer(vec![9, 8]))]),
                ),
            ]),
            _ => return None,
        })
    }
    /// Encodes and decodes every shared fixture vector byte-for-byte.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn shared_fixture() -> Result<(), Box<dyn std::error::Error>> {
        let fixture: Vec<serde_json::Value> =
            serde_json::from_str(include_str!("../../codec/fixtures/odinlite.json"))?;
        for entry in fixture {
            let name = entry
                .get("name")
                .and_then(serde_json::Value::as_str)
                .ok_or("missing name")?;
            let hex = entry
                .get("hex")
                .and_then(serde_json::Value::as_str)
                .ok_or("missing hex")?;
            let bytes = hex
                .as_bytes()
                .as_chunks::<2>()
                .0
                .iter()
                .map(|pair| {
                    std::str::from_utf8(pair)
                        .ok()
                        .and_then(|s| u8::from_str_radix(s, 16).ok())
                        .ok_or("invalid hex")
                })
                .collect::<Result<Vec<_>, _>>()?;
            let value = fixture_value(name).ok_or("unknown fixture")?;
            if encode(&value)? != bytes {
                return Err(format!("encode {name}").into());
            }
            if decode(&bytes)? != value {
                return Err(format!("decode {name}").into());
            }
        }
        Ok(())
    }
    /// Exercises date wire widths and malformed frames on both targets.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn dates_and_limits() -> Result<(), Box<dyn std::error::Error>> {
        for (number, expected) in [
            (4_294_967_296.0, vec![0xcf, 0, 0, 0, 1, 0, 0, 0, 0]),
            (
                -2_147_483_649.0,
                vec![0xd3, 0xff, 0xff, 0xff, 0xff, 0x7f, 0xff, 0xff, 0xff],
            ),
            (
                1e20,
                vec![0xcb, 0x44, 0x15, 0xaf, 0x1d, 0x78, 0xb5, 0x8c, 0x40],
            ),
        ] {
            if encode(&p(number))? != expected {
                return Err("number vector".into());
            }
        }
        for date in [0, 1_700_000_000_000, 1_700_000_000_001, -1] {
            let value = Value::Date(date);
            if decode(&encode(&value)?)? != value {
                return Err("date round trip".into());
            }
        }
        if encode(&Value::Date(1_700_000_000_000))? != [0xd6, 0xff, 0x65, 0x53, 0xf1, 0x00] {
            return Err("timestamp vector".into());
        }
        for bytes in [
            vec![0xc1],
            vec![0xd4, 42, 0],
            vec![0xd4, 0xff, 0],
            vec![0xdd, 255, 255, 255, 255],
            vec![0; 1_048_577],
            vec![0x91; 150],
        ] {
            if decode(&bytes).is_ok() {
                return Err("accepted invalid frame".into());
            }
        }
        Ok(())
    }
}
