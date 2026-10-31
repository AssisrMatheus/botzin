//! The message peers exchange each step: the sender's own inputs plus what the delay controller and the
//! desync check need (ADR 0006, ADR 0010 "Consequences").
//!
//! The envelope is one `MessagePack` object written with `botzin-codec-rs`, so its bytes follow INV-NET-004.
//! Each input frame inside it is a `TickInputs` produced by `botzin-input-codec` and carried as an
//! `ArrayBuffer`, so the input encoding stays in one place and the shell never looks inside either layer.
//!
//! ```text
//! { seq, sent, echo: { sent, hold } | nil, delay, rise, fall, ack, hashes: [[tick, hash] ...], frames: [bytes ...] }
//! ```

use botzin_codec_rs::{Value, decode, encode};
use botzin_game_schema::input::TickInputs;
use botzin_input_codec::{decode_tick_inputs, encode_tick_inputs};
use rmpv::Value as Wire;

use super::error::NetError;

/// The most frames one message may carry (the unreliable channel caps a frame at 16 KiB, about 65 B each).
pub const MAX_FRAMES: usize = 100;
/// The most checkpoint hashes one message may carry.
pub const MAX_HASHES: usize = 8;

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
}

/// An unsigned integer value.
fn uint(number: u64) -> Value {
    Value::Plain(Wire::from(number))
}

/// A map key.
fn key(name: &str) -> Value {
    Value::Plain(Wire::from(name))
}

/// Encodes a message to odinlite `MessagePack` bytes.
///
/// # Errors
///
/// [`NetError::Message`] when an input frame cannot be encoded or the message carries too many frames.
pub fn encode_message(message: &NetMessage) -> Result<Vec<u8>, NetError> {
    if message.frames.len() > MAX_FRAMES || message.hashes.len() > MAX_HASHES {
        return Err(NetError::Message("too many frames or hashes"));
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
    let root = Value::Object(vec![
        (key("seq"), uint(u64::from(message.seq))),
        (key("sent"), uint(u64::from(message.sent))),
        (key("echo"), echo),
        (key("delay"), uint(u64::from(message.delay))),
        (key("rise"), uint(u64::from(message.rise))),
        (key("fall"), uint(u64::from(message.fall))),
        (key("ack"), uint(u64::from(message.ack))),
        (key("hashes"), Value::Array(hashes)),
        (key("frames"), Value::Array(frames)),
    ]);

    encode(&root).map_err(|_| NetError::Message("message does not encode"))
}

/// Matches an object's entries against the exact field list `names`, in any order.
fn fields<'a, const N: usize>(
    value: &'a Value,
    names: [&'static str; N],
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
    if seen.contains(&false) {
        return Err(NetError::Message("missing field"));
    }

    Ok(found)
}

/// An unsigned integer of type `T`.
fn uint_of<T: TryFrom<u64>>(value: &Value) -> Result<T, NetError> {
    match value {
        Value::Plain(Wire::Integer(number)) => number
            .as_u64()
            .and_then(|n| T::try_from(n).ok())
            .ok_or(NetError::Message("integer out of range")),
        _ => Err(NetError::Message("expected an integer")),
    }
}

/// An array's items.
fn array_of(value: &Value) -> Result<&[Value], NetError> {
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
    let [seq, sent, echo, delay, rise, fall, ack, hashes, frames] = fields(
        &root,
        [
            "seq", "sent", "echo", "delay", "rise", "fall", "ack", "hashes", "frames",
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
    })
}
