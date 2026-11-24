//! `TickInputs` as odinlite `MessagePack`: what rollback peers exchange each tick (T-051, ADR 0006, ADR 0011).
//!
//! The wire form is a plain `MessagePack` map, written through [`botzin_codec_rs`] so its bytes equal what
//! `@botzin/codec` writes for the same JavaScript value (INV-NET-004). Keys keep the order of the Rust struct
//! fields, which is the insertion order of the JavaScript object a TypeScript peer builds:
//!
//! ```text
//! { tick, inputs: [ { clientId, axes: [x, y, z], yaw, pitch, fire, jump, equipSlot } ... ] }
//! ```
//!
//! Floats travel as `float64` holding the exact `f32` value; the codec writes an integral float as the smallest
//! integer, so a TypeScript peer must `Math.fround` every float before encoding. `-0` is written as `0` by both
//! codecs and decodes as `+0`. The decoder is strict: unknown, duplicate or missing keys, wrong types,
//! out-of-range integers, non-finite floats and more than [`MAX_CLIENTS`] inputs are all errors, and a rejected
//! frame is logged at `warn` in scope `net.input` (length and reason only, never the bytes).
//!
//! Range checks on the axes (`-1..=1`) are the simulation's business, not the codec's.

use botzin_codec_rs::{Error as CodecError, Value, decode, encode};
use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_log::Value as LogValue;
use rmpv::Value as Wire;

#[cfg(test)]
mod tests;

/// The most client inputs one message may carry: `clientId` is a `u8`, so more could only repeat ids.
pub const MAX_CLIENTS: usize = 256;

/// Placeholder for fields that were not seen, replaced before any value is read.
static NIL: Value = Value::Plain(Wire::Nil);

/// Missing optional button fields decode as released.
static FALSE: Value = Value::Plain(Wire::Boolean(false));

/// Why a `TickInputs` message could not be encoded or decoded.
#[derive(Debug, thiserror::Error)]
pub enum InputCodecError {
    /// The `MessagePack` layer rejected the bytes or the value.
    #[error("MessagePack: {0}")]
    Codec(#[from] CodecError),
    /// A field is missing, has the wrong type, or is out of range.
    #[error("field `{0}` is missing, mistyped or out of range")]
    Field(&'static str),
    /// A map carries a key the schema does not have.
    #[error("unknown field in `{0}`")]
    UnknownField(&'static str),
    /// A map carries the same key twice.
    #[error("duplicate field in `{0}`")]
    DuplicateField(&'static str),
    /// A float is NaN or infinite.
    #[error("field `{0}` is not finite")]
    NotFinite(&'static str),
    /// More than [`MAX_CLIENTS`] inputs.
    #[error("more than {MAX_CLIENTS} client inputs")]
    TooManyInputs,
}

/// Encodes one tick's inputs to odinlite-compatible bytes.
///
/// # Errors
/// Returns an error for a non-finite float, more than [`MAX_CLIENTS`] inputs, or a codec failure.
pub fn encode_tick_inputs(inputs: &TickInputs) -> Result<Vec<u8>, InputCodecError> {
    if inputs.inputs.len() > MAX_CLIENTS {
        return Err(InputCodecError::TooManyInputs);
    }
    let clients = inputs
        .inputs
        .iter()
        .map(client_to_value)
        .collect::<Result<Vec<_>, _>>()?;
    let root = Value::Object(vec![
        (key("tick"), uint(u64::from(inputs.tick))),
        (key("inputs"), Value::Array(clients)),
    ]);

    Ok(encode(&root)?)
}

/// Decodes one tick's inputs, rejecting anything the schema does not describe.
///
/// A rejected frame is logged at `warn` in scope `net.input` with its length and the reason.
///
/// # Errors
/// Returns an error for malformed `MessagePack`, a shape or range violation, or a non-finite float.
pub fn decode_tick_inputs(bytes: &[u8]) -> Result<TickInputs, InputCodecError> {
    let result = decode(bytes)
        .map_err(InputCodecError::from)
        .and_then(|root| root_from_value(&root));

    if let Err(error) = &result {
        botzin_log::logger::warn(
            "net.input",
            "rejected tick inputs",
            &[LogValue::Map(vec![
                (
                    "bytes".to_owned(),
                    LogValue::Int(i64::try_from(bytes.len()).unwrap_or(i64::MAX)),
                ),
                ("reason".to_owned(), LogValue::Str(error.to_string())),
            ])],
        );
    }

    result
}

/// A map key.
fn key(name: &str) -> Value {
    Value::Plain(Wire::from(name))
}

/// An unsigned integer value.
fn uint(number: u64) -> Value {
    Value::Plain(Wire::from(number))
}

/// A float32 as the float64 with the same value; rejects NaN and infinity.
fn float(name: &'static str, number: f32) -> Result<Value, InputCodecError> {
    if !number.is_finite() {
        return Err(InputCodecError::NotFinite(name));
    }

    Ok(Value::Plain(Wire::F64(f64::from(number))))
}

/// One client's input as a wire object.
fn client_to_value(input: &ClientInput) -> Result<Value, InputCodecError> {
    let [x, y, z] = input.axes;
    let equip = input
        .equip_slot
        .map_or(Value::Plain(Wire::Nil), |slot| uint(u64::from(slot)));

    let mut entries = vec![
        (key("clientId"), uint(u64::from(input.client_id))),
        (
            key("axes"),
            Value::Array(vec![
                float("axes", x)?,
                float("axes", y)?,
                float("axes", z)?,
            ]),
        ),
        (key("yaw"), float("yaw", input.yaw)?),
        (key("pitch"), float("pitch", input.pitch)?),
        (key("fire"), Value::Plain(Wire::Boolean(input.fire))),
        (key("jump"), Value::Plain(Wire::Boolean(input.jump))),
        (key("equipSlot"), equip),
    ];
    for (name, held) in [
        ("firstPerson", input.first_person),
        ("freeLook", input.free_look),
    ] {
        if held {
            entries.push((key(name), Value::Plain(Wire::Boolean(true))));
        }
    }
    Ok(Value::Object(entries))
}

/// Matches an object's entries against the exact field list `names`, in any order.
fn fields<'a, const N: usize>(
    owner: &'static str,
    value: &'a Value,
    names: [&'static str; N],
    required: usize,
) -> Result<[&'a Value; N], InputCodecError> {
    let Value::Object(entries) = value else {
        return Err(InputCodecError::Field(owner));
    };
    let mut found = [&NIL; N];
    for field in found.iter_mut().skip(required) {
        *field = &FALSE;
    }
    let mut seen = [false; N];

    for (entry_key, entry_value) in entries {
        let Value::Plain(Wire::String(text)) = entry_key else {
            return Err(InputCodecError::Field(owner));
        };
        let index = names
            .iter()
            .position(|name| Some(*name) == text.as_str())
            .ok_or(InputCodecError::UnknownField(owner))?;
        let (Some(flag), Some(slot)) = (seen.get_mut(index), found.get_mut(index)) else {
            return Err(InputCodecError::Field(owner));
        };

        if *flag {
            return Err(InputCodecError::DuplicateField(owner));
        }
        *flag = true;
        *slot = entry_value;
    }
    if seen.iter().take(required).any(|seen| !seen) {
        return Err(InputCodecError::Field(owner));
    }

    Ok(found)
}

/// An unsigned integer of type `T`.
fn uint_of<T: TryFrom<u64>>(name: &'static str, value: &Value) -> Result<T, InputCodecError> {
    match value {
        Value::Plain(Wire::Integer(number)) => number
            .as_u64()
            .and_then(|n| T::try_from(n).ok())
            .ok_or(InputCodecError::Field(name)),
        _ => Err(InputCodecError::Field(name)),
    }
}

/// A finite float32 from an integer or a float on the wire.
fn float_of(name: &'static str, value: &Value) -> Result<f32, InputCodecError> {
    let wide = match value {
        Value::Plain(Wire::Integer(number)) => {
            number.as_f64().ok_or(InputCodecError::Field(name))?
        }
        Value::Plain(Wire::F64(number)) => *number,
        Value::Plain(Wire::F32(number)) => f64::from(*number),
        _ => return Err(InputCodecError::Field(name)),
    };
    #[expect(
        clippy::cast_possible_truncation,
        reason = "peers send f32 values widened to f64, so the narrowing is exact; other values round the same way on every peer"
    )]
    let narrow = wide as f32;

    if narrow.is_finite() {
        Ok(narrow)
    } else {
        Err(InputCodecError::NotFinite(name))
    }
}

/// A boolean.
fn bool_of(name: &'static str, value: &Value) -> Result<bool, InputCodecError> {
    match value {
        Value::Plain(Wire::Boolean(flag)) => Ok(*flag),
        _ => Err(InputCodecError::Field(name)),
    }
}

/// The decoded root map as `TickInputs`.
fn root_from_value(root: &Value) -> Result<TickInputs, InputCodecError> {
    let [tick, inputs] = fields("tickInputs", root, ["tick", "inputs"], 2)?;
    let Value::Array(clients) = inputs else {
        return Err(InputCodecError::Field("inputs"));
    };

    if clients.len() > MAX_CLIENTS {
        return Err(InputCodecError::TooManyInputs);
    }

    Ok(TickInputs {
        tick: uint_of("tick", tick)?,
        inputs: clients
            .iter()
            .map(client_from_value)
            .collect::<Result<Vec<_>, _>>()?,
    })
}

/// One decoded wire object as a `ClientInput`.
fn client_from_value(value: &Value) -> Result<ClientInput, InputCodecError> {
    let [
        client_id,
        axes,
        yaw,
        pitch,
        fire,
        jump,
        equip,
        first_person,
        free_look,
    ] = fields(
        "clientInput",
        value,
        [
            "clientId",
            "axes",
            "yaw",
            "pitch",
            "fire",
            "jump",
            "equipSlot",
            "firstPerson",
            "freeLook",
        ],
        7,
    )?;
    let Value::Array(axes) = axes else {
        return Err(InputCodecError::Field("axes"));
    };
    let [x, y, z] = axes.as_slice() else {
        return Err(InputCodecError::Field("axes"));
    };
    let equip_slot = match equip {
        Value::Plain(Wire::Nil) => None,
        other => Some(uint_of("equipSlot", other)?),
    };

    Ok(ClientInput {
        client_id: uint_of("clientId", client_id)?,
        axes: [
            float_of("axes", x)?,
            float_of("axes", y)?,
            float_of("axes", z)?,
        ],
        yaw: float_of("yaw", yaw)?,
        pitch: float_of("pitch", pitch)?,
        fire: bool_of("fire", fire)?,
        jump: bool_of("jump", jump)?,
        first_person: bool_of("firstPerson", first_person)?,
        free_look: bool_of("freeLook", free_look)?,
        equip_slot,
    })
}
