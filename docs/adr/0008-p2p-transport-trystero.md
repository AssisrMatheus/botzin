# 0008. P2P transport: Trystero for signaling, our own unreliable channel

- **Status:** Accepted 2026-10-30, independent review (T-019). Supersedes ADR 0004.
- **Date:** 2026-10-30

## Context

Goal G4 replaces Torque's UDP `NetConnection` transport with a browser transport and keeps Torque's net model
(ghosting, events, datablocks). INV-PLATFORM-004 rules out a game server we operate; INV-NET-004 (which replaced INV-NET-001) requires every
message to be MessagePack with odinlite's extension codec. INV-NET-003 fixes the security rules this ADR implements. The MVP is two browsers joining one match by URL, with no lobby. The owner
added three requirements during T-007: security comes first in a P2P design; a relay may or may not exist to mask
a player's address; HTTPS, encoding and encryption are wanted.

This ADR covers the wire only. Which peer simulates what (Q8) is ADR 0006: rollback first, a host peer as the
fallback (INV-NET-002). The transport carries either, since it connects every pair of peers in a room.

What Torque expects from the wire (stock TGE 1.4, `vendor/tge14/$HWNDPARENT/engine/`):

- `NetConnection::sendPacket` hands a `BitStream` buffer to `Net::sendto` (`sim/netConnection.cc:650`), which is a
  plain UDP send per platform (`platformWin32/winNet.cc`). Botzin imports `WSOCK32`
  ([`../research/binary-survey.md`](../research/binary-survey.md)).
- Reliability is Torque's own: `ConnectionProtocol` acknowledges the last 32 packets with a bitmask and notifies the
  layers above of loss (`core/dnet.h:25-60`). Ghosts and events re-send what they need. So the transport must be
  **unreliable and unordered**, like UDP; a reliable channel would add head-of-line blocking under Torque's own
  recovery.

### Candidates (checked 2026-10-30: npm registry, npm downloads API, package source)

| Candidate     | Licence           | Latest release     | Weekly downloads | Unreliable + unordered                                                                                                                                                                           | Binary                                       | Signaling                                                                                                     | TURN                                                               |
| ------------- | ----------------- | ------------------ | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Trystero      | MIT               | 0.26.0, 2026-10-04 | 32k              | Its own channel is reliable/ordered (`createDataChannel("data")`, `core/dist/peer.mjs:209`); `room.getPeers()` exposes each `RTCPeerConnection`, so we add a negotiated channel with any options | `ArrayBuffer`/views                          | Serverless: public Nostr (default), MQTT, BitTorrent trackers, IPFS; or Supabase/Firebase/own WebSocket relay | `turnConfig`/`rtcConfig`; STUN by Google and Cloudflare by default |
| PeerJS        | MIT               | 1.5.5, 2025-06-07  | 125k             | `reliable:false` only sets `ordered:false` (`dist/bundler.mjs:742`); still retransmits                                                                                                           | Yes, with its own BinaryPack/msgpack framing | PeerServer: a long-running Node server, or the shared public cloud                                            | `config.iceServers`                                                |
| simple-peer   | MIT               | 9.11.1, 2022-02-17 | 566k             | `channelConfig` passes through (`index.js:44`)                                                                                                                                                   | Yes (Node `Buffer` polyfill)                 | Bring your own                                                                                                | `config`                                                           |
| libp2p WebRTC | Apache-2.0 OR MIT | 7.0.2, 2026-10-19  | 28k              | Streams over data channels, reliable by design                                                                                                                                                   | Yes                                          | Browser-to-browser needs a circuit-relay node we run                                                          | Via its relay                                                      |
| Raw WebRTC    | —                 | Browser API        | —                | Full control                                                                                                                                                                                     | Yes                                          | Bring your own                                                                                                | Bring your own                                                     |
| geckos.io     | BSD-3-Clause      | 3.1.0, 2026-03-27  | 2k               | Yes (designed for it)                                                                                                                                                                            | Yes                                          | Client-to-server only: needs a Node server                                                                    | n/a                                                                |

## Decision

1. **Trystero (Nostr strategy) does discovery, signaling and the `RTCPeerConnection`.** The game never uses
   Trystero's actions. On `onPeerJoin`, the transport opens its own channel on `room.getPeers()[peerId]`:
   `createDataChannel('game', { negotiated: true, id: 7, ordered: false, maxRetransmits: 0 })` with
   `binaryType` set to `'arraybuffer'`. A second negotiated channel (`ordered: true`, reliable) is available for bulk data that Torque
   sends reliably anyway (datablock and file transfer), if profiling shows it helps.
2. **A `Transport` interface in its own package** (`@botzin/transport`) is the only thing game code and the WASM
   bridge see: join a session, list peers, `send(peer, bytes)`, receive `(peer, bytes)`, peer join/leave. The codec
   package (`@botzin/codec`, ADR 0009) sits below it and is shared by every implementation. Implementations:
   `trystero-webrtc` now; a WebSocket relay or serverless-authoritative mode later, swapped by configuration with no
   game-code change.
3. **Joining by URL:** the URL fragment (`#…`, never sent to the CDN or in `Referer`) carries a random room id and a
   room secret, at least 128 bits each from `crypto.getRandomValues`.
4. **Security** (INV-NET-003; sources at the end):
   - **Transport encryption is always on.** WebRTC data channels are SCTP over DTLS; signaling runs over `wss://`;
     the client is served over HTTPS. Nothing is ever sent in clear text.
   - **Signaling is encrypted end to end.** Trystero encrypts every SDP with AES-GCM using `password`; we pass the
     room secret, so Nostr relays see only an ephemeral key, a topic hash and timing. Because the DTLS fingerprint
     travels inside that encrypted SDP, a relay cannot substitute its own fingerprint (the MitM case RFC 8827
     warns about).
   - **Peer admission:** `onPeerHandshake` runs a challenge-response that proves knowledge of the room secret
     before a peer becomes active; failures are dropped and counted.
   - **IP privacy has two modes, chosen per match:** `direct` (host, server-reflexive and relay candidates; peers
     learn each other's public IP) and `relay-only` (`iceTransportPolicy: 'relay'`; peers see only the TURN
     server's address). In `relay-only`, DTLS still runs end to end, so the TURN operator sees addresses and
     traffic volume but not content. TURN is a managed service with short-lived per-session credentials minted by
     a serverless function (for example Cloudflare Realtime TURN); the TURN key never reaches the client.
     `relay-only` becomes the default as soon as a TURN service is configured, and is never mandatory: a player
     may choose `direct`, and the game works with no TURN service at all (INV-NET-003). Without TURN, the game
     says that peers see each other's IP.
   - **A non-WebRTC relay (WebSocket mode) must not see plaintext:** frames are sealed with AES-GCM under a key
     derived from the room secret before they reach the relay.
   - **Input is hostile:** every received frame is size-checked against the channel's limit before decoding, the
     decoder rejects unknown extension types and over-long strings, arrays and maps, and no received value is
     ever evaluated. Torque's own packet parsing runs only on bytes that passed this layer.
   - **Any peer can cheat locally, and a host peer can cheat on everyone** (the P2P model is ADR 0006); relays and encryption do not
     prevent it. Accepted for the MVP (players share a private URL). Ranked or economy features need the
     serverless-authoritative mode first.

## Why

- **Trystero over PeerJS:** PeerJS needs a PeerServer (a long-running server, INV-PLATFORM-004, or a shared
  third-party one), and its `reliable:false` still retransmits. Trystero needs no server and leaves the
  connection to us.
- **Trystero over simple-peer:** simple-peer has had no release since 2022 and still needs signaling written by us.
- **Trystero over raw WebRTC:** the same `RTCPeerConnection` underneath, but signaling, ICE trickle, glare
  handling and SDP encryption are already written and maintained. If Trystero is ever dropped, only the
  `trystero-webrtc` implementation changes.
- **Not libp2p:** browser-to-browser needs a relay node we run, its streams are reliable, and it is heavy.
- **Not geckos.io:** client-server only; it is the baseline for a future authoritative mode, not for P2P.

## Consequences

- **Measured** (spike `work/t-007-spike/`, two separate headless Chromium processes on one machine, public Nostr
  relays, 2026-10-30): signaling 440-480 ms; 1,000 MessagePack frames of 295 B at 2 ms intervals and 600 at the 32 ms
  tick, 0% loss, RTT p50 0.2-0.4 ms, p95 0.4-0.6 ms. Under deliberate overload (500 frames every 4 ms) the channel
  dropped 68.7% instead of retransmitting, which shows it is really unreliable. Loopback numbers say nothing about
  WAN latency or NAT traversal; those need a two-machine test (T-007 follow-up).
- A privacy-hardened Chromium (Helium) gathered only server-reflexive candidates and two peers on one machine
  could not connect without TURN. Players behind symmetric NAT, or on browsers with such policies, need TURN.
- Trystero frames on its own reliable channel are capped at 16,515 bytes (`core/dist/peer.mjs`); our channels set
  their own cap from `RTCSctpTransport.maxMessageSize`. Torque packets are well below either (`HYPOTHESIS`: check
  Botzin's packet size settings).
- Public Nostr relays are third parties: they can be down or rate-limit. The relay list is configuration; a
  serverless WebSocket relay strategy is the fallback (Q10).
- Answered by the owner (INV-NET-003): `relay-only` is the default when TURN is configured, and not mandatory.

## Supersedes

ADR 0004 (Accepted) was amended in place on 2026-10-30 by T-019 attempt 1. `adr/index.md` does not allow that
("to change one, write a new ADR that supersedes it"), so the T-019 review moved the amended text here and marked
0004 Superseded. What changed against 0004 as first accepted:

- INV-NET-003 (encryption, room secret in the fragment, relay-only TURN optional) and INV-NET-004 (MessagePack
  with odinlite's codec, `msgpackr` in TypeScript; replaces INV-NET-001) are cited.
- The codec package is `@botzin/codec`, as built in T-016, not `@botzin/msgpack` (T-017 report).
- `relay-only` is the default when a TURN service is configured and is never mandatory; the game works without
  TURN. This closes 0004's open owner question.
- The P2P model reference points to ADR 0006 (rollback first, host peer as the fallback).

The decision itself (Trystero for signaling, our own negotiated channels, the `Transport` interface, the security
design) is unchanged.

Sources: [MDN RTCIceCandidate.address](https://developer.mozilla.org/docs/Web/API/RTCIceCandidate/address),
[RFC 8828](https://www.rfc-editor.org/rfc/rfc8828), [Mozilla WebRTC privacy](https://wiki.mozilla.org/Media/WebRTC/Privacy),
[Nabto, baseline WebRTC security](https://docs.nabto.com/developer/webrtc/guides/security/baseline.html),
[Cloudflare TURN credentials](https://developers.cloudflare.com/realtime/turn/generate-credentials/),
[Edgegap, cheaters and P2P](https://edgegap.com/blog/cheaters-peer-to-peer-hosting-an-beginners-guide),
Trystero 0.26.0 README (`joinRoom`, `password`, `onPeerHandshake`, `turnConfig`).

## Review

Independent review, 2026-10-30, T-019 (`re-architect`, not the author of 0004 or of its amendment). Checked against
INV-NET-003, INV-NET-004, INV-PLATFORM-004, INV-PLATFORM-005, ADR 0006 and T-017's attempt log and orchestrator
re-run.

| #   | Finding                                                                                                                                                                                  | Resolution                                                                                                                  |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| R1  | ADR 0004 was Accepted and then changed in place; `adr/index.md` requires a superseding ADR                                                                                               | This ADR carries the change; 0004 is marked Superseded by 0008                                                              |
| R2  | INV-NET-003 (HTTPS, `wss://`, DTLS; secret only in the fragment, encrypted signaling, proof before joining; relay-only TURN default, optional) is met point by point by Decision 3 and 4 | None needed                                                                                                                 |
| R3  | Context still says G4 "keeps Torque's net model"; under ADR 0006 that holds only in the host-peer fallback                                                                               | Left as the goal's wording; ADR 0006 Consequences says G4's clause yields to INV-NET-002. The transport carries either mode |
| R4  | `@botzin/codec` (not `@botzin/msgpack`) matches `packages/codec` and T-017                                                                                                               | None needed                                                                                                                 |

Verdict: **Accepted**, unchanged from 0004 as amended.
