# T-542: HTTP/3 match relay

- **Goal:** G4
- **Agent:** Main loop
- **Oracle:** Run the relay transport contract, blocked-writer regression and mixed Chromium session against the Rust TLS listener.
- **Attempts:** 1/3

## Objective

Keep the existing encrypted room hub interoperable across WebTransport and WebSocket. [Contract](../../specs/networking/relay-protocol.md).

## Attempt log

### 2026-12-02

Two HTTP/3 peers and one WebSocket peer joined the same room. Both recipients received reliable and unreliable frames. A suspended stream writer left datagrams available and drained within the shutdown deadline.

Independent Codex validation passed. [Integration evidence](../../handoff/2026-12-02-skate-techniques.md).
