# T-007: Evaluate networking libraries

- **Goal:** G4
- **Agent:** re-architect
- **Oracle:** a spike passes unreliable, unordered messages between two browsers through the candidate, with measured loss and latency
- **Attempts:** 1/3

## Objective

Choose a browser P2P transport that can sit under Torque's NetConnection, and record the choice in an ADR.

## Done when

- [x] Candidates compared: Trystero, PeerJS, simple-peer, libp2p (WebRTC), geckos.io (server-based, as a baseline)
- [x] Criteria covered: unreliable/unordered data channels, binary payloads (`Uint8Array`) for the MessagePack codec (INV-NET-004), signaling requirements, TURN, license, maintenance
- [x] P2P model decided (listen-server peer vs lockstep) (Q8)
- [x] ADR written

## Questions

- Owner: once a TURN service exists, is `relay-only` (peers never see each other's IP) mandatory, or a per-match
  choice with `relay-only` as default? ADR 0004 assumes the latter.
- Owner: Torque packets are `BitStream` bytes. Wrapping each in a MessagePack frame (`bin` or ext 4) is our reading
  of INV-NET-004; confirm before the transport package is built.
- Owner: INV-NET-004 names `@msgpack/msgpack`; `msgpackr` is faster and more used. Kept `@msgpack/msgpack` (ADR 0005).

## Attempt log

### Attempt 1: 2026-10-30, re-architect (Opus)

- **Result:** oracle PASS. ADR 0004 (transport and security, Accepted) and ADR 0005 (MessagePack library per
  language, owner request mid-task, Accepted) written. Q8 is ADR 0006, **Proposed** (listen-server peer with
  Torque's move prediction and tick interpolation; lockstep rejected; rollback left open) at the orchestrator's
  request, until T-015 mails its recommendation here. The Q8 box stays open; next step: read T-015's mail, then
  accept, rewrite or replace ADR 0006.
- **Spike:** `work/t-007-spike/` (standalone npm project, not a workspace). `node run.mjs [--count N] [--interval MS]
[--burst N]` launches two separate headless Chromium processes (Playwright `chrome-headless-shell` in
  `.browsers/`), joins one Trystero 0.26.0 Nostr room over public relays, opens a negotiated channel
  (`ordered:false, maxRetransmits:0`) on Trystero's `RTCPeerConnection`, and ping-pongs MessagePack frames that
  carry all four INV-NET-004 ext types. PASS needs both channels unreliable/unordered, codec round-trip intact and
  round-trip loss <= 10%.
- **Oracle output (default run):**
  `PASS t-007-spike trystero@0.26.0/nostr two-headless-chromium ordered=false maxRetransmits=0 codec=ok frame=295B burst=1/2ms sent=1000 recvB=1000 echoed=1000 loss(a->b)=0.00% loss(rt)=0.00% outOfOrder=0 rtt_ms p50=0.20 p95=0.40 max=2.10 signaling_ms=476`
- **32 ms tick run:** `PASS ... burst=1/32ms sent=600 recvB=600 echoed=600 loss(rt)=0.00% rtt_ms p50=0.40 p95=0.60 max=2.60 signaling_ms=448`
- **Overload run** (shows the channel drops instead of retransmitting; FAIL is the spike's own loss threshold, expected):
  `FAIL ... burst=500/4ms sent=50000 recvB=15667 echoed=15664 loss(a->b)=68.67% rtt_ms p50=35.20 p95=45.00 max=1924.20`
- **Dead end:** Helium (`/opt/helium-browser-bin/helium`) gathers only a server-reflexive candidate, whatever the
  `--force-webrtc-ip-handling-policy` flag (`cand.mjs`); two Helium peers on one host fail ICE (Trystero
  `onJoinError`: "could not connect ... configure TURN"). Use stock Chromium, or TURN.
- **Limits:** loopback only. WAN latency, NAT traversal and TURN are untested; proposed as a follow-up in
  `docs/mail/orchestrator.md`. Prediction/interpolation claims about Botzin's build are `HYPOTHESIS` (stock TGE 1.4
  cited).

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run by the orchestrator: `PASS t-007-spike trystero@0.26.0/nostr two-headless-chromium
ordered=false maxRetransmits=0 codec=ok ... loss(a->b)=0.00% ... rtt_ms p50=0.20 p95=0.30 max=2.50`. Oracle line
  unchanged. Task stays open only for Q8 (ADR 0006, Proposed) until T-015 is reviewed. Follow-ups: T-016 codec,
  T-017 transport, T-018 WAN/TURN.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS. ADR 0006 is Accepted (with changes, conditional on gates T-026, T-027, T-029, T-030) after an
  independent `re-architect` review; it matches INV-NET-002 and states prediction, rollback/reconciliation and render
  interpolation with where each runs. ADRs 0004 and 0005 are superseded by 0008 and 0009. Q8 is decided.
