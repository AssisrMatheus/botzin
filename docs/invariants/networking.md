# Invariants: networking

> **Status:** Built

## INV-NET-001: Network messages use odinlite's MessagePack encoding

> **Status:** Retired 2026-10-30, replaced by INV-NET-004 (owner: use the best MessagePack library per language) · **Decided:** 2026-10-30, owner rule

Every message the port sends over the network, whatever the transport (P2P, relay or a future server), is encoded
and decoded exactly as `../odinlite-game` encodes its tRPC envelopes: MessagePack through `@msgpack/msgpack`, with
the same extension codec.

| Ext type | Value         | Payload                                            |
| -------- | ------------- | -------------------------------------------------- |
| 1        | `bigint`      | Its decimal text, UTF-8; decoded with `BigInt`     |
| 2        | `Map`         | The entries array, MessagePack-encoded recursively |
| 3        | `Set`         | The values array, MessagePack-encoded recursively  |
| 4        | `ArrayBuffer` | The raw bytes                                      |

Reference: `../odinlite-game/packages/backend/src/msgpack.ts` and `docs/specs/backend/transport.md` there. The
transport under the codec may change; the encoding does not. It covers every message, server-to-client streams
included: the port does not use tRPC, so odinlite's SuperJSON subscription stream has no counterpart here.

## INV-NET-002: Rollback netcode first, over a swappable transport

> **Status:** Active · **Decided:** 2026-10-30, owner rule · **Amended:** 2026-11-07, owner: peer-to-peer is one
> transport, not the model

- The simulation runs at a locked fixed tick; rendering runs at an unlocked frame rate and interpolates between
  simulation states.
- Rollback with prediction is the netcode on every topology: local inputs are applied at once, remote inputs are
  predicted, and a late input rolls the simulation back and re-simulates.
- The topology is a transport choice behind the `Transport` interface: peer-to-peer, the relay, a player-hosted match,
  or a dedicated server, run by us or self-hosted by players. The client supports all of them, and several can exist
  at once (for example dedicated servers alongside private matches players host themselves). Game code never depends
  on which one is in use.
- Whether and how rollback works is decided from research and evidence on this game and engine, not assumed.

<details><summary>Wording before the 2026-11-07 amendment</summary>

> **Status:** Active · **Decided:** 2026-10-30, owner rule

- The simulation runs at a locked fixed tick; rendering runs at an unlocked frame rate and interpolates between
  simulation states.
- Multiplayer is peer-to-peer and uses rollback netcode first: local inputs are applied at once, remote inputs are
  predicted, and a late input rolls the simulation back and re-simulates. If Torque cannot support rollback, a
  player acts as the host, still peer-to-peer, with client-side prediction and reconciliation.
- Whether and how rollback works is decided from research and evidence on this game and engine, not assumed.

</details>

## INV-NET-003: Connections are encrypted and rooms are secret

> **Status:** Active · **Decided:** 2026-10-30, owner rule · **Amended:** 2026-12-04, owner: the device may keep its
> own match's link

- Every connection is encrypted: the page over HTTPS, signaling over `wss://`, data over DTLS.
- A room's secret travels only in the URL fragment (`#`), never to a server; signaling messages are encrypted with
  it, and a peer must prove it knows the secret before it joins.
- One device-local exception (owner, 2026-12-04): a device in a match may keep that match page's own link, secret
  included, in its local storage, so a later page can offer it to rejoin. It never leaves the device, and it is
  removed when the match ends or is left, or once the seat could no longer be reclaimed.
- Relay-only TURN, which hides each player's IP address from the others, is the default when a TURN service is
  configured, and is not mandatory. The game works with or without a TURN service.

## INV-NET-004: Network messages use MessagePack with odinlite's extension codec

> **Status:** Active · **Decided:** 2026-10-30, owner rule (replaces INV-NET-001)

Every message the port sends over the network, whatever the transport (P2P, relay or a future server), is
MessagePack with odinlite's extension codec, and is byte-compatible with what `../odinlite-game` produces for the
same values. Each language uses the best MessagePack library available for it (in JavaScript and TypeScript,
`msgpackr`); the library may change, the bytes do not.

| Ext type | Value         | Payload                                            |
| -------- | ------------- | -------------------------------------------------- |
| 1        | `bigint`      | Its decimal text, UTF-8; decoded with `BigInt`     |
| 2        | `Map`         | The entries array, MessagePack-encoded recursively |
| 3        | `Set`         | The values array, MessagePack-encoded recursively  |
| 4        | `ArrayBuffer` | The raw bytes                                      |

Reference: `../odinlite-game/packages/backend/src/msgpack.ts`. It covers every message, server-to-client streams
included. No tRPC and no SuperJSON.

## INV-NET-005: Input delay adapts to network health, starting at zero

> **Status:** Active · **Decided:** 2026-10-30, owner answer to Q14 (clarifies "applied at once" in INV-NET-002)

- While every peer's connection is healthy, input delay is zero: local inputs apply on the next tick.
- When latency or loss grows, input delay may rise within a bounded window to reduce rollbacks, and it falls back
  towards zero as the connection recovers.
- Input delay is never a fixed per-match setting.

## INV-NET-006: Ranked results come only from re-simulation

> **Status:** Active · **Decided:** 2026-11-07, owner, from ADR 0020 proposal P1

A ranked result counts only after the validation service, or one of our own dedicated servers acting as a live
re-simulator, has re-simulated the match's signed inputs with the same sim build and content. The result is the
re-simulation's, never a client's claim.

## INV-NET-007: Only a player can author that player's inputs

> **Status:** Active · **Decided:** 2026-11-07, owner, from ADR 0020 proposal P2

Every input a ranked match uses is signed by the player who sent it. No relay, host or server can submit or change
another player's inputs.

## INV-NET-008: The simulation never trusts input values

> **Status:** Active · **Decided:** 2026-11-07, owner, from ADR 0020 proposal P3

Every input is reduced to the original game's legal input range inside the simulation before it is used.

## INV-NET-009: No single party chooses a ranked match's randomness

> **Status:** Active · **Decided:** 2026-11-07, owner, from ADR 0020 proposal P4

A ranked match's seed comes from a commit-reveal between the players.

## INV-NET-010: Every released sim build and content set stays verifiable

> **Status:** Active · **Decided:** 2026-11-07, owner, from ADR 0020 proposal P5; owner answer the same day: the
> validator holds no original or converted game files ([release asset staging](../specs/release/versions.md#static-release-staging))

Each released sim build and content set is identified by its hash and kept available to the validator for as long as
its ranked replays can be challenged. The validator holds only data derived for the simulation (for example terrain
heights, collision hulls, and the content pack: the stateless JSON definitions the sim reads, such as weapon and
bot values), never original or converted game files. (Content pack added by the owner, 2026-11-07, T-135.)
