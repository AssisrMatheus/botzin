//! The relay wire protocol: each `WebSocket` binary message is one `MessagePack` array whose first element is a
//! small integer kind. Parsing treats every byte as hostile: a bad shape is an error value, never a panic.

use botzin_codec_rs::{Value, decode, encode};
use rmpv::Value as Wire;

/// The protocol version a `join` must carry.
pub const VERSION: u64 = 1;
/// Bytes in a room key and in an auth token (SHA-256 and HMAC-SHA-256 outputs).
pub const DIGEST_BYTES: usize = 32;
/// Shortest and longest peer id, in ASCII characters.
pub const ID_LENGTH: std::ops::RangeInclusive<usize> = 16..=64;
/// Largest relayed payload: a 256 KiB frame, the 12-byte nonce and the 16-byte tag, plus slack.
pub const MAX_PAYLOAD_BYTES: usize = 256 * 1024 + 64;
/// Largest message the server accepts: the payload plus the envelope (kind, id, channel, headers).
pub const MAX_MESSAGE_BYTES: usize = MAX_PAYLOAD_BYTES + 256;

/// Delivery class of a frame; the relay runs over TCP, so it only decides what to do when a queue is full.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Channel {
    /// Never dropped: a receiver that cannot keep up is disconnected instead.
    Reliable,
    /// Dropped when the receiver's queue is full.
    Unreliable,
}

impl Channel {
    /// The code on the wire.
    #[must_use]
    pub const fn code(self) -> u8 {
        match self {
            Self::Reliable => 0,
            Self::Unreliable => 1,
        }
    }

    /// Reads a wire code.
    #[must_use]
    pub const fn from_code(code: u64) -> Option<Self> {
        match code {
            0 => Some(Self::Reliable),
            1 => Some(Self::Unreliable),
            _ => None,
        }
    }
}

/// What a client may send.
#[derive(Debug, Eq, PartialEq)]
pub enum ClientMessage {
    /// Enter a room. Must be the first message.
    Join {
        /// `SHA-256` of the room id, which names the room without revealing the id.
        room: [u8; DIGEST_BYTES],
        /// A token derived from the room secret; the first member sets it and later members must match it.
        auth: [u8; DIGEST_BYTES],
        /// The id this connection takes in the room.
        id: String,
    },
    /// Forward a payload to one peer of the room.
    Data {
        /// Recipient.
        to: String,
        /// Delivery class.
        channel: Channel,
        /// Opaque encrypted bytes.
        payload: Vec<u8>,
    },
}

/// What the relay sends.
#[derive(Debug, Eq, PartialEq)]
pub enum ServerMessage<'a> {
    /// The join succeeded; the peers already in the room.
    Welcome(&'a [String]),
    /// A peer entered the room.
    PeerJoin(&'a str),
    /// A peer left the room.
    PeerLeave(&'a str),
    /// A forwarded payload.
    Data {
        /// Sender.
        from: &'a str,
        /// Delivery class.
        channel: Channel,
        /// Opaque encrypted bytes.
        payload: &'a [u8],
    },
    /// The relay refuses the client and closes the connection.
    Error(ErrorCode),
}

/// Why the relay refused a client.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ErrorCode {
    /// The first message was not a valid `join`.
    BadJoin,
    /// The room exists with a different auth token: the client does not know the room secret.
    Auth,
    /// The room already has its maximum number of members.
    RoomFull,
    /// Another connection in the room already uses the id.
    IdTaken,
}

impl ErrorCode {
    /// The text on the wire.
    #[must_use]
    pub const fn text(self) -> &'static str {
        match self {
            Self::BadJoin => "bad-join",
            Self::Auth => "auth",
            Self::RoomFull => "room-full",
            Self::IdTaken => "id-taken",
        }
    }
}

/// Reports a message that is not part of the protocol.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Malformed;

impl core::fmt::Display for Malformed {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        f.write_str("malformed relay message")
    }
}

impl core::error::Error for Malformed {}

/// Reads an unsigned integer element.
fn unsigned(value: &Value) -> Option<u64> {
    match value {
        Value::Plain(Wire::Integer(number)) => number.as_u64(),
        _ => None,
    }
}

/// Reads a string element.
fn text(value: &Value) -> Option<&str> {
    match value {
        Value::Plain(Wire::String(string)) => string.as_str(),
        _ => None,
    }
}

/// Reads a binary element.
fn bytes(value: &Value) -> Option<&[u8]> {
    match value {
        Value::Plain(Wire::Binary(bytes)) => Some(bytes),
        _ => None,
    }
}

/// Reads a binary element of an exact length.
fn digest(value: &Value) -> Option<[u8; DIGEST_BYTES]> {
    bytes(value)?.try_into().ok()
}

/// Whether a peer id is acceptable: 16 to 64 characters of `A-Z a-z 0-9 _ -`.
#[must_use]
pub fn valid_id(id: &str) -> bool {
    ID_LENGTH.contains(&id.len())
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

/// Parses one client message.
///
/// # Errors
/// [`Malformed`] for any input that is not a well-formed `join` or `data` message, including an oversize payload.
pub fn parse_client(input: &[u8]) -> Result<ClientMessage, Malformed> {
    if input.len() > MAX_MESSAGE_BYTES {
        return Err(Malformed);
    }

    let Ok(Value::Array(items)) = decode(input) else {
        return Err(Malformed);
    };

    match items.as_slice() {
        [kind, version, room, auth, id] if unsigned(kind) == Some(0) => {
            let id = text(id).filter(|id| valid_id(id)).ok_or(Malformed)?;

            if unsigned(version) != Some(VERSION) {
                return Err(Malformed);
            }

            Ok(ClientMessage::Join {
                auth: digest(auth).ok_or(Malformed)?,
                id: id.to_owned(),
                room: digest(room).ok_or(Malformed)?,
            })
        }
        [kind, to, channel, payload] if unsigned(kind) == Some(1) => {
            let payload = bytes(payload).filter(|payload| payload.len() <= MAX_PAYLOAD_BYTES);

            Ok(ClientMessage::Data {
                channel: unsigned(channel)
                    .and_then(Channel::from_code)
                    .ok_or(Malformed)?,
                payload: payload.ok_or(Malformed)?.to_vec(),
                to: text(to).ok_or(Malformed)?.to_owned(),
            })
        }
        _ => Err(Malformed),
    }
}

/// Builds a plain integer element.
fn number(value: u8) -> Value {
    Value::Plain(Wire::from(value))
}

/// Builds a string element.
fn string(value: &str) -> Value {
    Value::Plain(Wire::from(value))
}

/// Encodes one server message, or `None` when the codec refuses it.
#[must_use]
pub fn encode_server(message: &ServerMessage<'_>) -> Option<Vec<u8>> {
    let items = match message {
        ServerMessage::Welcome(peers) => vec![
            number(0),
            Value::Array(peers.iter().map(|peer| string(peer)).collect()),
        ],
        ServerMessage::PeerJoin(peer) => vec![number(1), string(peer)],
        ServerMessage::PeerLeave(peer) => vec![number(2), string(peer)],
        ServerMessage::Data {
            from,
            channel,
            payload,
        } => vec![
            number(3),
            string(from),
            number(channel.code()),
            Value::Plain(Wire::Binary(payload.to_vec())),
        ],
        ServerMessage::Error(code) => vec![number(4), string(code.text())],
    };

    encode(&Value::Array(items)).ok()
}

#[cfg(test)]
mod tests {
    //! Shape tests for the parser: the happy paths and the rejections a hostile client would try.

    use super::*;

    /// Encodes a client message the way the TypeScript client does.
    fn client(items: Vec<Value>) -> Vec<u8> {
        encode(&Value::Array(items)).unwrap_or_default()
    }

    /// A valid join message for the given id.
    fn join(id: &str) -> Vec<u8> {
        client(vec![
            number(0),
            number(1),
            Value::Plain(Wire::Binary(vec![1; 32])),
            Value::Plain(Wire::Binary(vec![2; 32])),
            string(id),
        ])
    }

    #[test]
    fn parses_a_join() {
        let parsed = parse_client(&join("abcdefghijklmnop"));

        assert_eq!(
            parsed,
            Ok(ClientMessage::Join {
                auth: [2; 32],
                id: "abcdefghijklmnop".to_owned(),
                room: [1; 32],
            })
        );
    }

    #[test]
    fn rejects_bad_ids_and_shapes() {
        assert_eq!(parse_client(&join("short")), Err(Malformed));
        assert_eq!(parse_client(&join("has space in id!!")), Err(Malformed));
        assert_eq!(parse_client(&[]), Err(Malformed));
        assert_eq!(parse_client(&[0xc1]), Err(Malformed));
        assert_eq!(parse_client(&client(vec![number(9)])), Err(Malformed));
        assert_eq!(
            parse_client(&client(vec![
                number(0),
                number(2),
                Value::Plain(Wire::Binary(vec![1; 32])),
                Value::Plain(Wire::Binary(vec![2; 32])),
                string("abcdefghijklmnop"),
            ])),
            Err(Malformed)
        );
        assert_eq!(
            parse_client(&client(vec![
                number(0),
                number(1),
                Value::Plain(Wire::Binary(vec![1; 31])),
                Value::Plain(Wire::Binary(vec![2; 32])),
                string("abcdefghijklmnop"),
            ])),
            Err(Malformed)
        );
    }

    #[test]
    fn parses_data_and_refuses_oversize_payloads() {
        let data = |payload: Vec<u8>, channel: u8| {
            client(vec![
                number(1),
                string("abcdefghijklmnop"),
                number(channel),
                Value::Plain(Wire::Binary(payload)),
            ])
        };

        assert_eq!(
            parse_client(&data(vec![7, 8], 1)),
            Ok(ClientMessage::Data {
                channel: Channel::Unreliable,
                payload: vec![7, 8],
                to: "abcdefghijklmnop".to_owned(),
            })
        );
        assert_eq!(parse_client(&data(vec![7], 2)), Err(Malformed));
        assert_eq!(
            parse_client(&data(vec![0; MAX_PAYLOAD_BYTES + 1], 0)),
            Err(Malformed)
        );
    }

    #[test]
    fn server_messages_round_trip_through_the_codec() {
        let peers = ["abcdefghijklmnop".to_owned()];
        let bytes = encode_server(&ServerMessage::Welcome(&peers)).unwrap_or_default();

        assert_eq!(
            decode(&bytes).ok(),
            Some(Value::Array(vec![
                Value::Plain(Wire::from(0_u8)),
                Value::Array(vec![Value::Plain(Wire::from("abcdefghijklmnop"))]),
            ]))
        );
    }
}
