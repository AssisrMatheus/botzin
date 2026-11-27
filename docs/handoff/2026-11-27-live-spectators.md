# Live match spectators

Opening an invitation with a fresh browser starts a seatless local simulation. The viewer uses the same match transport, reconnect handover, rollback inputs and All chat as the players. C toggles free camera and T toggles the local trajectory preview, enabled by default. The Classic menu browser oracle exercises spectator joins with a local host and a multiplayer round. [Live spectators](../specs/networking/classic-directory.md#live-spectators)

Rust and WASM tests compare spectator state with player state. Independent browser sessions on the RTX 3070 verified local rendering, the round clock, All chat in both directions and team-chat isolation on solo and managed-relay matches.
