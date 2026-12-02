//! Room relay for the browser transport (T-085, ADR 0013).
//!
//! A relay is the second `Transport` implementation: peers connect over `WebSocket`, join a room named by a hash of
//! the room id, and the relay forwards each frame to the peer it is addressed to. It never sees a room secret or a
//! plaintext frame: the payload is opaque bytes that the clients encrypt end to end (INV-NET-003), and the control
//! messages around it are `MessagePack` with odinlite's codec (INV-NET-004). The protocol is specified in
//! `docs/specs/networking/relay-protocol.md`.

pub mod hub;
pub mod protocol;
pub mod server;
pub mod webtransport;
