# Relay protocol

> **Status:** Built (T-085, ADR 0013)

How `packages/relay-transport` (client, TypeScript) and `apps/relay` (server, Rust) talk. A relay is an alternative
implementation of `@botzin/transport/transport`'s `Transport`: game code and `apps/game/src/match/` see the same
interface as with peer-to-peer. Frames the game sends are opaque bytes to the relay.

## Transport and encoding

- For an allowlisted `wss://` relay, a browser with WebTransport first connects to the same host, port and path over HTTPS. On the client-initiated bidirectional stream both sides exchange the byte 1 (MessagePack integer protocol version one), client first. No room credentials are sent during negotiation. If HTTP/3 is unavailable or negotiation exceeds 1.5 seconds, the browser opens the configured WebSocket. Development loopback `ws://` goes straight to WebSocket.
- Both listeners share one room hub. Control messages and reliable frames travel on the ordered stream with a four-byte big-endian envelope length. Each unreliable envelope that fits the negotiated datagram size travels in one datagram. Oversized frames use the stream. A WebSocket binary message carries exactly one envelope on either channel. Every envelope uses the same MessagePack arrays and end-to-end encryption.
- Limits: a payload is at most 262 208 B (a 256 KiB wire frame, 12 B nonce, 16 B tag, slack); a message at most 262 464 B.
  Bigger messages close the connection. A peer id is 16 to 64 characters of `A-Z a-z 0-9 _ -`.

## Client to relay

| Message | Array                                          | Meaning                                                                                                                                                                                                                         |
| ------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| join    | `[0, 1, roomKey: bin32, auth: bin32, id: str]` | First message, within 10 s of TCP accept (WebSocket upgrade included). `roomKey = SHA-256("botzin-relay-room\|" + roomId)`; `auth = HKDF-SHA-256(secret, salt "botzin-relay-v1", info "auth")`; `id` is 128 random bits in hex. |
| data    | `[1, to: str, channel: 0\|1, payload: bin]`    | Forward `payload` to peer `to` of the same room. Channel 0 is `reliable`, 1 is `unreliable`. An unknown `to` is dropped.                                                                                                        |

## Relay to client

| Message    | Array                         | Meaning                                                                                                              |
| ---------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| welcome    | `[0, [id...]]`                | The join succeeded; the peers already in the room. Always first.                                                     |
| peer-join  | `[1, id]`                     | A peer entered.                                                                                                      |
| peer-leave | `[2, id]`                     | A peer left (closed or dropped).                                                                                     |
| data       | `[3, from, channel, payload]` | A forwarded payload.                                                                                                 |
| error      | `[4, code]` then close        | `bad-join`, `auth` (the room's auth token differs: wrong secret), `room-full` (member or room capacity), `id-taken`. |

The relay keeps rooms in memory, keyed by `roomKey`; the first joiner sets the room's `auth`, later joiners must match
it (constant-time compare). An empty room is dropped. `--origin` (repeatable) pins the browser `Origin` header.

The native relay bounds admission and backpressure:

- Each listener admits up to 512 connections, including pending upgrades and joins; excess sockets are dropped before spawning
  a task. One 10 s deadline from TCP accept covers both the upgrade and the first join. Refusal writes and closes
  are bounded too.
- At most 256 occupied rooms, with 32 members per room including spectators; a full room table still admits members
  to an existing room with space.
- Each member queues at most 1 024 messages and retains at most 4 MiB of encoded outbound bytes, counting an
  in-progress write against that budget. Either limit drops an unreliable frame or kicks the receiver on a reliable
  frame. A kick interrupts a stalled write, releasing its reservation and the connection instead of holding the
  room and queued memory. Reliable delivery never silently drops an overflowing frame and continues the stream.

## End-to-end encryption (INV-NET-003)

- Keys: `HKDF-SHA-256(ikm = room secret, salt = "botzin-relay-v1", info = "frame|" + senderId)` gives an AES-256-GCM key
  per sender id. Sender ids are random per connection, so a counter nonce never repeats under one key.
- Payload: `nonce(12) ‖ ciphertext ‖ tag(16)`; nonce is the channel code, 3 zero bytes and a 64-bit big-endian counter
  per (sender, channel). Associated data: `recipientId "|" channelCode`. A relay that re-routes, re-labels or edits a
  payload makes it fail to open; a counter that does not increase (a replay) is rejected and counted in
  `stats().rejected`.
- Plaintext: the same wire frames as the other transports (`packages/transport/src/frame.ts`: tag byte, then game
  bytes or a codec-encoded control message). Game bytes are never inspected by the transport.
- Admission: on `welcome` and `peer-join` each side sends a sealed `hello` control frame to the peer. A peer is
  reported joined (`onPeerJoin`, `peers()`) only after its `hello` opens under the secret. A frame from a peer that is
  not yet announced is rejected.
- The `hello` carries the sender's sim, client and assets versions as opaque strings, sealed like every frame
  (`peerVersions(peer)` returns them once the peer has joined). What a match does with a peer whose versions differ is
  [versions.md](../release/versions.md#when-versions-do-not-fit), not this protocol's.
- The secret is never sent. The relay sees: a hash of the room id, the auth token, peer ids, sizes and timing.

## Operation

```sh
pnpm --filter @botzin/relay start -- --port 8787        # cargo run; prints "listening ws://127.0.0.1:8787"
pnpm --filter @botzin/game dev                          # then open  http://localhost:4321/?match&host&relay=ws://127.0.0.1:8787
pnpm --filter @botzin/game test:e2e:relay               # the two-browser match through a relay it starts itself
```

To enable HTTP/3 on the native relay, supply `--wt-cert CHAIN.pem --wt-key KEY.pem` and expose UDP on the configured port. Use a certificate trusted by the players’ browsers. The TCP listener continues serving WebSockets behind the deployment’s TLS ingress. Both routes must reach this relay instance to share rooms. A WebSocket-only deployment accepts fallback connections.

Configuration on the game side: `PUBLIC_BOTZIN_RELAY_URL` selects the default relay; empty selects peer-to-peer.
`PUBLIC_BOTZIN_RELAY_ALLOWLIST` is a comma-separated list of additional permitted URLs. Both are public build-time
variables (`apps/game/.env.example`). A nonempty `?relay=<url>` overrides the default only when it matches the default
or a list entry after URL normalization, including path and query; otherwise the match shows a refusal and does not
connect. Invalid entries do not grant access. Every selected URL must also meet the encryption rule above. To run the
manual example, set `PUBLIC_BOTZIN_RELAY_URL=ws://127.0.0.1:8787` before starting the dev server.

## Signaling and ICE configuration (T-090)

For P2P, `PUBLIC_BOTZIN_SIGNALING_URLS` is a comma-separated list of Nostr relays. Each must use `wss`, except
that `ws` is allowed on loopback. `PUBLIC_BOTZIN_STUN_URLS` is a comma-separated list of STUN URLs;
`PUBLIC_BOTZIN_TURN_SERVERS` is a JSON array of objects with `urls`, `username` and `credential` strings. These
are build-time public values: never put a private long-lived credential in the client. Trystero's built-in relay
and STUN lists are overridden, including when the ICE list is empty. The Astro development server supplies a same-origin signaling socket at `/classic-signaling` when signaling is unset. A published build requires explicit signaling configuration for P2P.
`PUBLIC_BOTZIN_ICE_MODE=direct` permits direct candidates; `relay-only` requires TURN. With the variable empty,
TURN enables relay-only by default (INV-NET-003), otherwise ICE is direct.

For a public setup, set `PUBLIC_BOTZIN_SIGNALING_URLS` to accessible public Nostr relays and
`PUBLIC_BOTZIN_STUN_URLS` to public STUN servers. Optionally supply managed TURN credentials; set
`PUBLIC_BOTZIN_RELAY_URL` to an allowed game relay to select that transport. No public game relay is currently
available, so the test starts `apps/relay` locally. Public e2e defaults use `wss://nos.lol` and
`stun:stun.l.google.com:19302`; override either using its environment variable.

For a self-hosted setup, point signaling at a Nostr relay and STUN/TURN at an authenticated TURN service. The game
relay still uses the exact allowlist above. The self-hosted e2e starts a loopback Nostr test relay, a pinned
`node-turn` service with test-only credentials and a local game relay as needed; the P2P match forces relay-only ICE.
The test relay implements only the event/subscription subset used by Trystero and is not a production Nostr server.

Run each transport against both configurations:

```sh
pnpm --filter @botzin/game exec bun run e2e/run.ts --mode net --configuration public
pnpm --filter @botzin/game exec bun run e2e/run.ts --mode relay --configuration public
pnpm --filter @botzin/game exec bun run e2e/run.ts --mode net --configuration self
pnpm --filter @botzin/game exec bun run e2e/run.ts --mode relay --configuration self
```

## Deviations from the workspace template (`architecture/workspaces.md`)

`apps/relay` is a native-only crate: its scripts call `rust-gate cargo ...` for the host target and skip the
`wasm32-unknown-unknown` steps of `rust-gate lint|typecheck|test`. ADR 0013 records why.

## Known limits

No reconnection (a dropped socket reports every peer as left), no per-connection rate limit, TCP TLS is terminated outside the server, and keys are not rotated within a match.

## Covers

- `apps/relay/src/` the relay server
- `packages/relay-transport/src/` the relay client
