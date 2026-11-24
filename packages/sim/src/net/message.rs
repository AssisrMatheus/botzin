//! The message peers exchange each step: the sender's own inputs plus what the delay controller and the
//! desync check need (ADR 0006, ADR 0010 "Consequences").
//!
//! The envelope is one `MessagePack` object written with `botzin-codec-rs`, so its bytes follow INV-NET-004.
//! Each input frame inside it is a `TickInputs` produced by `botzin-input-codec` and carried as an
//! `ArrayBuffer`, so the input encoding stays in one place and the shell never looks inside either layer.
//!
//! ```text
//! { seq, sent, echo: { sent, hold } | nil, delay, rise, fall, ack, hashes: [[tick, hash] ...], frames: [bytes ...],
//!   cmds?: [[tick, bytes] ...] }
//! ```
//!
//! `cmds` exists only in a sandbox match, and only when the message carries a command: each entry is a
//! `DebugCommand` stamped on one of the message's frame ticks, encoded as its own `MessagePack` map and carried as an
//! `ArrayBuffer`. Every command of a carried tick travels with that tick's frame, so the receiver holds a tick's
//! commands exactly when it holds its input.

use botzin_codec_rs::{Value, decode, encode};
use botzin_game_schema::input::{DebugCommand, TickInputs};
use botzin_input_codec::{decode_tick_inputs, encode_tick_inputs};
use rmpv::Value as Wire;

use super::error::NetError;

/// The most frames one message may carry (the unreliable channel caps a frame at 16 KiB, about 65 B each).
pub const MAX_FRAMES: usize = 100;
/// The most checkpoint hashes one message may carry.
pub const MAX_HASHES: usize = 8;

/// The most sandbox commands one message may carry.
pub const MAX_COMMANDS: usize = 32;
/// The most bytes one encoded sandbox command may take.
pub const MAX_COMMAND_BYTES: usize = 512;

/// Placeholder for fields that were not seen, replaced before any value is read.
static NIL: Value = Value::Plain(Wire::Nil);

/// What the sender last heard from the receiver, so the receiver can measure the round trip.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Echo {
    /// The `sent` of the newest message the sender received from the receiver.
    pub sent: u32,
    /// Milliseconds the sender held that message before this reply.
    pub hold: u32,
}

/// One peer-to-peer message.
#[derive(Clone, Debug, PartialEq)]
pub struct NetMessage {
    /// Sender's message counter; the channel is unordered, so newer means larger.
    pub seq: u32,
    /// Sender's monotonic milliseconds when it wrote the message.
    pub sent: u32,
    /// The newest message the sender received, for the receiver's round-trip estimate.
    pub echo: Option<Echo>,
    /// The sender's current input delay, for diagnostics and time sync.
    pub delay: u8,
    /// The sender's own rise target (ADR 0010).
    pub rise: u8,
    /// The sender's own fall target (ADR 0010).
    pub fall: u8,
    /// The highest tick up to which the sender holds every input of the receiver, so it can stop repeating them.
    pub ack: u32,
    /// Checkpoint hashes `(tick, hash)` of confirmed ticks, repeated until they age out.
    pub hashes: Vec<(u32, u64)>,
    /// The sender's own inputs, one `TickInputs` per tick, oldest first.
    pub frames: Vec<TickInputs>,
    /// The sender's sandbox commands `(tick, command)`, ascending by tick, each on a tick of [`Self::frames`]. Empty
    /// outside a sandbox match, and then absent from the bytes.
    pub commands: Vec<(u32, DebugCommand)>,
}

/// An unsigned integer value.
pub(super) fn uint(number: u64) -> Value {
    Value::Plain(Wire::from(number))
}

/// A map key.
pub(super) fn key(name: &str) -> Value {
    Value::Plain(Wire::from(name))
}

/// Encodes a message to odinlite `MessagePack` bytes.
///
/// # Errors
///
/// [`NetError::Message`] when an input frame cannot be encoded or the message carries too many frames.
pub fn encode_message(message: &NetMessage) -> Result<Vec<u8>, NetError> {
    if message.frames.len() > MAX_FRAMES
        || message.hashes.len() > MAX_HASHES
        || message.commands.len() > MAX_COMMANDS
    {
        return Err(NetError::Message("too many frames, hashes or commands"));
    }
    let frames = message
        .frames
        .iter()
        .map(|frame| {
            encode_tick_inputs(frame)
                .map(Value::ArrayBuffer)
                .map_err(|_| NetError::Message("input frame does not encode"))
        })
        .collect::<Result<Vec<_>, _>>()?;
    let echo = message.echo.map_or(Value::Plain(Wire::Nil), |echo| {
        Value::Object(vec![
            (key("sent"), uint(u64::from(echo.sent))),
            (key("hold"), uint(u64::from(echo.hold))),
        ])
    });
    let hashes = message
        .hashes
        .iter()
        .map(|(tick, hash)| Value::Array(vec![uint(u64::from(*tick)), uint(*hash)]))
        .collect();
    let mut root = vec![
        (key("seq"), uint(u64::from(message.seq))),
        (key("sent"), uint(u64::from(message.sent))),
        (key("echo"), echo),
        (key("delay"), uint(u64::from(message.delay))),
        (key("rise"), uint(u64::from(message.rise))),
        (key("fall"), uint(u64::from(message.fall))),
        (key("ack"), uint(u64::from(message.ack))),
        (key("hashes"), Value::Array(hashes)),
        (key("frames"), Value::Array(frames)),
    ];

    if !message.commands.is_empty() {
        let commands = message
            .commands
            .iter()
            .map(|(tick, command)| {
                Ok(Value::Array(vec![
                    uint(u64::from(*tick)),
                    Value::ArrayBuffer(encode_command(command)?),
                ]))
            })
            .collect::<Result<Vec<_>, NetError>>()?;

        root.push((key("cmds"), Value::Array(commands)));
    }

    encode(&Value::Object(root)).map_err(|_| NetError::Message("message does not encode"))
}

/// Matches an object's entries against the exact field list `names`, in any order.
pub(super) fn fields<'a, const N: usize>(
    value: &'a Value,
    names: [&'static str; N],
) -> Result<[&'a Value; N], NetError> {
    fields_with(value, names, [false; N])
}

/// Like [`fields`], except that a field whose `optional` flag is set may be missing; it then reads as nil.
pub(super) fn fields_with<'a, const N: usize>(
    value: &'a Value,
    names: [&'static str; N],
    optional: [bool; N],
) -> Result<[&'a Value; N], NetError> {
    let Value::Object(entries) = value else {
        return Err(NetError::Message("not an object"));
    };
    let mut found = [&NIL; N];
    let mut seen = [false; N];

    for (entry_key, entry_value) in entries {
        let Value::Plain(Wire::String(text)) = entry_key else {
            return Err(NetError::Message("key is not text"));
        };
        let index = names
            .iter()
            .position(|name| Some(*name) == text.as_str())
            .ok_or(NetError::Message("unknown field"))?;
        let (Some(flag), Some(slot)) = (seen.get_mut(index), found.get_mut(index)) else {
            return Err(NetError::Message("field index"));
        };

        if *flag {
            return Err(NetError::Message("duplicate field"));
        }
        *flag = true;
        *slot = entry_value;
    }
    if seen
        .iter()
        .zip(optional)
        .any(|(seen, optional)| !seen && !optional)
    {
        return Err(NetError::Message("missing field"));
    }

    Ok(found)
}

/// An unsigned integer of type `T`.
pub(super) fn uint_of<T: TryFrom<u64>>(value: &Value) -> Result<T, NetError> {
    match value {
        Value::Plain(Wire::Integer(number)) => number
            .as_u64()
            .and_then(|n| T::try_from(n).ok())
            .ok_or(NetError::Message("integer out of range")),
        _ => Err(NetError::Message("expected an integer")),
    }
}

/// An array's items.
pub(super) fn array_of(value: &Value) -> Result<&[Value], NetError> {
    match value {
        Value::Array(items) => Ok(items),
        _ => Err(NetError::Message("expected an array")),
    }
}

/// Decodes a message, rejecting anything the schema does not describe.
///
/// # Errors
///
/// [`NetError::Message`] for malformed `MessagePack`, a shape or range violation, or an input frame the
/// `TickInputs` decoder rejects.
pub fn decode_message(bytes: &[u8]) -> Result<NetMessage, NetError> {
    let root = decode(bytes).map_err(|_| NetError::Message("not MessagePack"))?;
    let [
        seq,
        sent,
        echo,
        delay,
        rise,
        fall,
        ack,
        hashes,
        frames,
        cmds,
    ] = fields_with(
        &root,
        [
            "seq", "sent", "echo", "delay", "rise", "fall", "ack", "hashes", "frames", "cmds",
        ],
        [
            false, false, false, false, false, false, false, false, false, true,
        ],
    )?;
    let echo = match echo {
        Value::Plain(Wire::Nil) => None,
        other => {
            let [echo_sent, hold] = fields(other, ["sent", "hold"])?;

            Some(Echo {
                sent: uint_of(echo_sent)?,
                hold: uint_of(hold)?,
            })
        }
    };
    let hash_items = array_of(hashes)?;
    let frame_items = array_of(frames)?;

    if hash_items.len() > MAX_HASHES || frame_items.len() > MAX_FRAMES {
        return Err(NetError::Message("too many frames or hashes"));
    }
    let hashes = hash_items
        .iter()
        .map(|pair| match array_of(pair)? {
            [tick, hash] => Ok((uint_of(tick)?, uint_of(hash)?)),
            _ => Err(NetError::Message("hash entry is not a pair")),
        })
        .collect::<Result<Vec<_>, NetError>>()?;
    let frames = frame_items
        .iter()
        .map(|frame| match frame {
            Value::ArrayBuffer(bytes) => decode_tick_inputs(bytes)
                .map_err(|_| NetError::Message("input frame does not decode")),
            _ => Err(NetError::Message("frame is not bytes")),
        })
        .collect::<Result<Vec<_>, NetError>>()?;
    let commands = match cmds {
        Value::Plain(Wire::Nil) => Vec::new(),
        present => {
            let items = array_of(present)?;

            if items.is_empty() || items.len() > MAX_COMMANDS {
                return Err(NetError::Message("command count out of range"));
            }
            items
                .iter()
                .map(|pair| match array_of(pair)? {
                    [tick, Value::ArrayBuffer(bytes)] => {
                        Ok((uint_of(tick)?, decode_command(bytes)?))
                    }
                    _ => Err(NetError::Message("command entry is not [tick, bytes]")),
                })
                .collect::<Result<Vec<_>, NetError>>()?
        }
    };

    Ok(NetMessage {
        seq: uint_of(seq)?,
        sent: uint_of(sent)?,
        echo,
        delay: uint_of(delay)?,
        rise: uint_of(rise)?,
        fall: uint_of(fall)?,
        ack: uint_of(ack)?,
        hashes,
        frames,
        commands,
    })
}

/// A JSON value of a command as a plain `MessagePack` value: maps with text keys, arrays, text, booleans, integers
/// and `f64` numbers (an `f32` field widens exactly, so it narrows back to the same bits).
fn json_to_wire(value: &serde_json::Value) -> Wire {
    match value {
        serde_json::Value::Null => Wire::Nil,
        serde_json::Value::Bool(flag) => Wire::Boolean(*flag),
        serde_json::Value::Number(number) => number.as_u64().map_or_else(
            || {
                number
                    .as_i64()
                    .map_or_else(|| Wire::F64(number.as_f64().unwrap_or(0.0)), Wire::from)
            },
            Wire::from,
        ),
        serde_json::Value::String(text) => Wire::from(text.as_str()),
        serde_json::Value::Array(items) => Wire::Array(items.iter().map(json_to_wire).collect()),
        serde_json::Value::Object(entries) => Wire::Map(
            entries
                .iter()
                .map(|(name, item)| (Wire::from(name.as_str()), json_to_wire(item)))
                .collect(),
        ),
    }
}

/// The inverse of [`json_to_wire`]; anything a command cannot hold (binary, extensions, non-text keys) is refused.
fn wire_to_json(value: &Wire) -> Result<serde_json::Value, NetError> {
    Ok(match value {
        Wire::Nil => serde_json::Value::Null,
        Wire::Boolean(flag) => serde_json::Value::Bool(*flag),
        Wire::Integer(number) => number
            .as_u64()
            .map(serde_json::Value::from)
            .or_else(|| number.as_i64().map(serde_json::Value::from))
            .ok_or(NetError::Message("command integer out of range"))?,
        Wire::F32(number) => serde_json::Number::from_f64(f64::from(*number))
            .map(serde_json::Value::Number)
            .ok_or(NetError::Message("command number is not finite"))?,
        Wire::F64(number) => serde_json::Number::from_f64(*number)
            .map(serde_json::Value::Number)
            .ok_or(NetError::Message("command number is not finite"))?,
        Wire::String(text) => serde_json::Value::String(
            text.as_str()
                .ok_or(NetError::Message("command text is not UTF-8"))?
                .to_owned(),
        ),
        Wire::Array(items) => {
            serde_json::Value::Array(items.iter().map(wire_to_json).collect::<Result<_, _>>()?)
        }
        Wire::Map(entries) => serde_json::Value::Object(
            entries
                .iter()
                .map(|(name, item)| match name {
                    Wire::String(text) => Ok((
                        text.as_str()
                            .ok_or(NetError::Message("command key is not UTF-8"))?
                            .to_owned(),
                        wire_to_json(item)?,
                    )),
                    _ => Err(NetError::Message("command key is not text")),
                })
                .collect::<Result<_, _>>()?,
        ),
        Wire::Binary(_) | Wire::Ext(..) => {
            return Err(NetError::Message("command holds bytes or an extension"));
        }
    })
}

/// Encodes one sandbox command as a `MessagePack` map of its schema fields.
///
/// # Errors
///
/// [`NetError::Message`] when the command does not serialise or takes more than [`MAX_COMMAND_BYTES`].
pub fn encode_command(command: &DebugCommand) -> Result<Vec<u8>, NetError> {
    let json = serde_json::to_value(command)
        .map_err(|_| NetError::Message("command does not serialise"))?;
    let mut bytes = Vec::new();

    rmpv::encode::write_value(&mut bytes, &json_to_wire(&json))
        .map_err(|_| NetError::Message("command does not encode"))?;
    if bytes.len() > MAX_COMMAND_BYTES {
        return Err(NetError::Message("command too large"));
    }
    Ok(bytes)
}

/// Decodes one sandbox command written by [`encode_command`], refusing trailing bytes and anything the schema does
/// not describe.
///
/// # Errors
///
/// [`NetError::Message`] for oversized or malformed bytes, or a value that is not a `DebugCommand`.
pub fn decode_command(bytes: &[u8]) -> Result<DebugCommand, NetError> {
    if bytes.len() > MAX_COMMAND_BYTES {
        return Err(NetError::Message("command too large"));
    }
    let mut reader = bytes;
    let wire = rmpv::decode::read_value(&mut reader)
        .map_err(|_| NetError::Message("command is not MessagePack"))?;

    if !reader.is_empty() {
        return Err(NetError::Message("command has trailing bytes"));
    }
    serde_json::from_value(wire_to_json(&wire)?)
        .map_err(|_| NetError::Message("command is not a DebugCommand"))
}
