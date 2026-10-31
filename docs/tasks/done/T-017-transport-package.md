# T-017: `Transport` interface and Trystero P2P implementation

- **Goal:** G4
- **Agent:** re-analyst
- **Oracle:** an automated test opens two headless Chromium pages on the same room URL, each using only the `Transport` interface from `@botzin/transport`; 1 000 codec-encoded frames pass on the unreliable unordered channel and 1 000 on the reliable one, with loss and RTT printed, and a second in-memory `Transport` implementation passes the same contract test suite unchanged
- **Attempts:** 1/3
- **Depends on:** T-016

## Objective

A `packages/transport` workspace: a `Transport` interface (reliable and unreliable channels, binary frames via `@botzin/codec`), a Trystero implementation per ADR 0004 (room secret in the URL fragment, encrypted SDP), and an in-memory implementation, so a relay or server mode can replace P2P without game-code changes (INV-PLATFORM-004).

## Notes / evidence

Spike: `work/t-007-spike/` (`node run.mjs`). ADR 0004, ADR 0006 (model still Proposed).

## Done when

- [x] `Transport` interface over `Uint8Array` frames (INV-STRUCTURE-005), reliable and unreliable channels, `broadcast`, errors as values
- [x] Trystero implementation: negotiated channels, `hello`/`ack` readiness, secret as Trystero `password`, URL-fragment credentials (`src/room-url.ts`)
- [x] In-memory implementation passing the same `runContract` suite unchanged
- [x] Oracle run: `pnpm --filter @botzin/transport test:e2e`
- [ ] Two-machine / NAT run is T-018, not this task

## Questions

- `docs/architecture/index.md` (Runtime) still says game messages are "MessagePack structures, never opaque bytes",
  which contradicts INV-STRUCTURE-005 (opaque WASM-produced bytes). Not touched: outside this task's write scope.
  See `docs/mail/orchestrator.md`.

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:** Built `packages/transport` from the T-007 spike. `Transport` carries opaque `Uint8Array` frames with a one-byte
  tag (control or game bytes); `@botzin/codec` encodes only the `hello`/`ack` handshake. `createTrysteroTransport` opens two
  negotiated channels on Trystero's `RTCPeerConnection` (id 8 ordered, id 7 `ordered:false, maxRetransmits:0`) and announces
  a peer only after the `hello`/`ack` exchange (a negotiated channel opens locally before the remote has created its end).
  `createMemoryHub` is the second implementation. `src/contract.ts` is one suite (lower `localId` drives, the other echoes)
  used by `memory.test.ts` and by `e2e/page.ts` in two separate headless Chromium processes on one URL
  (`#r=<id>&s=<secret>`).
- **Oracle:** `pnpm --filter @botzin/transport test:e2e` -> PASS
- **Output:** `PASS transport e2e (trystero/nostr, 2 headless chromium, one room URL): unreliable sent=1000 echoed=1000
loss(rt)=0.00% loss(a->b)=0.00% rtt_ms p50=0.20 p95=0.80 max=1.50; reliable sent=1000 echoed=1000 loss=0.00% rtt_ms p50=11.40
p95=12.00 max=12.20`. Memory: `pnpm --filter @botzin/transport test` -> 11 pass, 0 fail (same contract, 0% loss).
  Negative: `test:e2e:wrong-secret` -> `PASS ... peers with different secrets never join`.
- **Learned:** Reliable RTT (about 12 ms) is queueing from a 1 000-frame burst, not path latency; the unreliable channel at
  2 ms pacing matches the spike (RTT p50 0.2 ms). Both are loopback numbers (T-018 covers WAN/TURN). Trystero's own password
  handshake already proves the secret, so no second handshake was written. Needs Chromium: the runner finds `--browser`,
  `$BOTZIN_CHROMIUM`, the T-007 spike download under `work/`, else Playwright's default. The e2e needs public Nostr relays,
  so it is a separate script, not part of `pnpm test`.
- **Next:** Orchestrator review. Task-completion line: `@botzin/transport` lint, typecheck and test pass; the repo-wide
  run fails only in other workers' workspaces (`@botzin/codec` lint mid-rework, `@botzin/dts-to-gltf` typecheck and test).

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run: `pnpm --filter @botzin/transport test` → 11 pass, 0 fail (in-memory and contract suite);
  `test:e2e` → `PASS transport e2e (trystero/nostr, 2 headless chromium, one room URL): unreliable sent=1000
echoed=1000 loss(rt)=0.00% ... reliable sent=1000 echoed=1000 loss=0.00%`; `test:e2e:wrong-secret` → PASS.
  Oracle line unchanged. The e2e needs public Nostr relays, so it is not in `pnpm test`.
