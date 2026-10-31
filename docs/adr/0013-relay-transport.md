# 0013. Relay transport: a Rust WebSocket relay of end-to-end encrypted frames

- **Status:** Accepted 2026-10-30, independent review (T-085 oracle review; see [Review](#review)).
- **Date:** 2026-10-30

## Context

INV-PLATFORM-004 says gameplay is peer-to-peer and any server-side piece is serverless or managed, and
`packages/transport/src/transport.ts` claims that a relay or an authoritative server can replace peer-to-peer
without game-code changes. Until T-085 only one `Transport` existed (Trystero over WebRTC, ADR 0008), so the claim
was untested. A relay is also the fallback for networks where WebRTC cannot connect, and the shape a later
authoritative server takes. Constraints: INV-NET-003 (encrypted connections; the room secret only in the URL
fragment; peers prove they know it), INV-NET-004 (every message is MessagePack with odinlite's codec),
INV-STRUCTURE-005/006 (new server code is Rust, or a serverless function), INV-PLATFORM-005 (Windows, Linux, macOS).

## Decision

1. **A second `Transport` over one WebSocket per peer.** `packages/relay-transport` (TypeScript, the I/O shell)
   implements `@botzin/transport/transport`'s `Transport` and passes the same contract (`contract.ts`) the P2P and
   in-memory ones pass. `apps/relay` (Rust, crate `botzin-relay`) is the server. Protocol:
   [`../specs/networking/relay-protocol.md`](../specs/networking/relay-protocol.md).
2. **The relay forwards opaque bytes.** The clients seal every frame with AES-256-GCM under keys derived (HKDF-SHA-256)
   from the room secret, one key per sender id, so the relay never sees a secret or a plaintext frame. The relay only
   learns a hash of the room id, an auth token derived from the secret, peer ids, sizes and timing. Control messages
   between client and relay are MessagePack through `packages/codec` (TypeScript) and `botzin-codec-rs` (Rust).
3. **Proof of the secret in two places.** The relay admits a joiner only if its auth token equals the one the room's
   first member set; and a peer is announced to the game only after its encrypted `hello` opens under the secret.
4. **Selection is configuration.** `apps/game/src/net/select-transport.ts` reads `?relay=<url>` or
   `PUBLIC_BOTZIN_RELAY_URL`; the renderer receives a connect function and never names an implementation.
   `wss://` is required except to loopback (INV-NET-003).
5. **Peer-to-peer stays the default.** A relay is opt-in; nothing requires a server we operate to play.

## Why

Candidates compared (versions from the crates.io index on 2026-10-30; the rest are descriptions from the projects'
documentation as remembered, `HYPOTHESIS` until a task needs them):

| Candidate                                                      | Fit                                                                                                                                                                                                                                                                                                                |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Own relay on `tokio` + `tokio-tungstenite` 0.30.0** (chosen) | About 400 lines of Rust. Rooms, queues and backpressure are ours, so the protocol stays MessagePack (INV-NET-004) and the server is stateless about secrets. Runs everywhere Rust does (INV-PLATFORM-005).                                                                                                         |
| Same relay on `axum` with its WebSocket upgrade                | Same code plus an HTTP framework this server does not use (no routes, no TLS here); more dependencies to audit for no feature.                                                                                                                                                                                     |
| Cloudflare Durable Object (or PartyServer, which wraps it)     | The best match for "serverless" hosting: one object per room, free fan-out. JavaScript, deployed by the owner, not runnable by the agent loop; PartyServer adds a framework protocol. **Kept as the production backend candidate:** the protocol is small enough to port, and `relay-protocol.md` is the contract. |
| Socket.IO, Colyseus, Nakama                                    | Long-running Node or Go servers with their own framing (breaks INV-NET-004 unless wrapped) and state models we do not use.                                                                                                                                                                                         |
| TURN (coturn or a managed TURN)                                | Already supported by the P2P transport (`relay-only`), but it relays WebRTC datagrams: the connection is still WebRTC, so it does not prove a different `Transport` replaces P2P.                                                                                                                                  |
| libp2p circuit relay                                           | Relays libp2p streams between libp2p peers; adopting it replaces the whole stack.                                                                                                                                                                                                                                  |

## Consequences

- **Easier:** INV-PLATFORM-004's claim is now tested: `apps/game/e2e/relay.ts` runs the T-066 two-browser match over
  the relay with no change under `packages/sim` or `apps/game/src/match/`. A server-authoritative mode can reuse the
  socket, the keys and the room admission.
- **Harder:** the relay runs over TCP, so `unreliable` frames inherit head-of-line blocking; the contract allows a
  stricter channel, and the game's rollback tolerates latency, but a lossy network feels worse than WebRTC's
  unordered channel. A relay is a long-running process wherever it runs (INV-PLATFORM-004 allows it only as an
  optional, managed piece: production hosting is a deployment decision, `HYPOTHESIS` a container platform or the
  Durable Object port above).
- **A relay learns metadata** (who is in which room, when, how much), which the P2P transport also leaks to its Nostr
  relays and STUN servers; it cannot read or forge a frame.
- **Not done here:** reconnection (a dropped socket reports every peer as left), a rate limit per connection, TLS
  termination in the server (a reverse proxy or the platform does it), and rotating keys within a long match.
- **Gates:** the crate's lint runs `cargo machete`, `rust-gate licences`, `cargo deny` and Clippy on the host only. It
  does not run Clippy, `cargo check` or tests for `wasm32-unknown-unknown`, because a socket server cannot target it;
  `rust-gate lint` and `rust-gate test` would fail, so `apps/relay/package.json` calls `rust-gate cargo` directly.
  `rust-gate`'s output buffer was raised (`tooling/rust-gate/src/run.ts`) because `cargo metadata` outgrew Node's
  1 MiB default once `tokio` joined the workspace.

## Review

**2026-10-30, re-architect (T-085 oracle review; did not write this ADR or the code).** Accepted, with the scope
notes below binding on later work.

- **Evidence re-run:** `bun test src` in `packages/relay-transport`: 5 pass (contract: `unreliable loss=0`,
  `reliable loss=0`). `pnpm test` in `apps/relay`: 7 unit and 3 socket tests pass.
  `pnpm --filter @botzin/game test:e2e:relay`: `PASS game e2e`, 8 `ok [relay]` lines, ticks 1..716 hash-equal on
  both pages, `transport: "relay"`, `rejected: 0`, console clean.
- **Code checked against Decision 2 and 3:** `apps/relay/src/hub.rs` `forward` re-wraps `payload` as a MessagePack
  `bin` without decoding it; `apps/relay/src/protocol.rs` parses only the envelope. `packages/relay-transport/src/relay.ts`
  passes `options.secret` only to `deriveRoom` (HKDF import); nothing sends it. Nonces are unique per key (sender key
  is per connection; counter per channel across all recipients; channel code in byte 0); the AD binds recipient and
  channel; replays are rejected per (sender, channel). The secret has at least 128 bits
  (`packages/transport/src/room-url.ts`), so the relay cannot brute-force it from the auth token.
- **Alternatives:** compared fairly for the test goal. One omission, recorded here instead of a rewrite:
  **WebTransport** (QUIC datagrams) would remove the head-of-line consequence above. It is a later option for the
  same `relay-protocol.md` contract, not a reason to change this decision.
- **Workspace deviation (worker's question):** allowed. `apps/relay` is a native server that no shell loads, and
  tokio's `net` feature does not build for `wasm32-unknown-unknown`, so WebAssembly gates have nothing to check.
  INV-STRUCTURE-005 governs the code that runs in the app; the relay is Rust either way. Conditions: the deviation is
  listed under "Deviations" in `docs/architecture/workspaces.md` (still "None yet"); and the hand-written gate list
  in `apps/relay/package.json` should become a host-only mode of `rust-gate` so `rust-gate negative` covers it
  (follow-up, not blocking). The inline `RUSTDOCFLAGS=...` is portable: pnpm runs scripts with `shellEmulator: true`.
- **INV-PLATFORM-004 (worker's question):** compatible as built. The relay is opt-in, peer-to-peer stays the default,
  and no one needs it to play. The invariant does say any relay is "serverless or managed", so `botzin-relay` is the
  reference and development server: it is never deployed as a process on a host we operate. A production relay runs
  on a managed platform or is ported to a serverless runtime (a Durable Object, preferably in Rust via Workers WASM to
  keep INV-STRUCTURE-005's spirit). That choice is deferred to G5 hosting, and `relay-protocol.md` is the contract
  the port must meet.
- **Follow-up (not blocking):** `?relay=<url>` lets a crafted link route a match through any `wss://` relay. Frames
  stay sealed, but the relay learns both players' IP addresses and timing. Before G5, either limit the query override
  to development builds or show the relay host to the player.
