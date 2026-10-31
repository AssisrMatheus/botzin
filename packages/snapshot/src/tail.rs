//! The `MessagePack` tail: `{hud, events, cancelledEvents}`.

use botzin_codec_rs::Value;
use botzin_game_schema::snapshot::{EventView, HudView};
use rmpv::Value as Wire;
use serde::{Deserialize, Serialize};
use serde_json::Value as Json;

/// Borrowed tail, serialised by the writer.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TailRef<'a> {
    /// Heads-up display.
    pub(crate) hud: &'a HudView,
    /// Events since the last snapshot.
    pub(crate) events: &'a [EventView],
    /// Withdrawn event ids.
    pub(crate) cancelled_events: &'a [u32],
}

/// Owned tail, deserialised by the reader.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Tail {
    /// Heads-up display.
    pub(crate) hud: HudView,
    /// Events since the last snapshot.
    pub(crate) events: Vec<EventView>,
    /// Withdrawn event ids.
    pub(crate) cancelled_events: Vec<u32>,
}

/// Converts a JSON value to the codec's value: objects stay ordered maps with string keys, and scalars are
/// plain `MessagePack` values (the codec writes integral floats as integers, as JavaScript would).
fn to_value(value: &Json) -> Value {
    match value {
        Json::Null => Value::Plain(Wire::Nil),
        Json::Bool(flag) => Value::Plain(Wire::Boolean(*flag)),
        Json::Number(number) => Value::Plain(
            number
                .as_u64()
                .map(Wire::from)
                .or_else(|| number.as_i64().map(Wire::from))
                .or_else(|| number.as_f64().map(Wire::from))
                .unwrap_or(Wire::Nil),
        ),
        Json::String(text) => Value::Plain(Wire::from(text.as_str())),
        Json::Array(items) => Value::Array(items.iter().map(to_value).collect()),
        Json::Object(fields) => Value::Object(
            fields
                .iter()
                .map(|(key, field)| (Value::Plain(Wire::from(key.as_str())), to_value(field)))
                .collect(),
        ),
    }
}

/// Converts a decoded value back to JSON; `None` for binary, extensions, non-string keys and non-finite
/// floats, none of which the tail contains.
fn from_value(value: &Value) -> Option<Json> {
    Some(match value {
        Value::Plain(Wire::Nil) => Json::Null,
        Value::Plain(Wire::Boolean(flag)) => Json::Bool(*flag),
        Value::Plain(Wire::Integer(number)) => number
            .as_u64()
            .map(Json::from)
            .or_else(|| number.as_i64().map(Json::from))?,
        Value::Plain(Wire::F32(number)) => {
            Json::Number(serde_json::Number::from_f64(f64::from(*number))?)
        }
        Value::Plain(Wire::F64(number)) => Json::Number(serde_json::Number::from_f64(*number)?),
        Value::Plain(Wire::String(text)) => Json::String(text.as_str()?.to_owned()),
        Value::Array(items) => Json::Array(items.iter().map(from_value).collect::<Option<_>>()?),
        Value::Object(fields) => Json::Object(
            fields
                .iter()
                .map(|(key, field)| match key {
                    Value::Plain(Wire::String(name)) => {
                        Some((name.as_str()?.to_owned(), from_value(field)?))
                    }
                    _ => None,
                })
                .collect::<Option<_>>()?,
        ),
        _ => return None,
    })
}

/// Encodes the tail with the shared Rust codec (INV-NET-004: `MessagePack`, never JSON). Field names are the JSON
/// form's: structs become maps, unit enums strings.
pub(crate) fn encode(tail: &TailRef<'_>) -> Option<Vec<u8>> {
    let json = serde_json::to_value(tail).ok()?;
    botzin_codec_rs::encode(&to_value(&json)).ok()
}

/// Decodes a tail written by [`encode`].
pub(crate) fn decode(bytes: &[u8]) -> Option<Tail> {
    let value = botzin_codec_rs::decode(bytes).ok()?;
    serde_json::from_value(from_value(&value)?).ok()
}
