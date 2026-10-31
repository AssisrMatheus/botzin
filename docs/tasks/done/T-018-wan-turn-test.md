# T-018: Two browsers on different networks join one match (NAT, optional TURN)

- **Goal:** G4
- **Agent:** re-analyst (part A), owner plus re-analyst (part B)
- **Oracle:** (rescoped 2026-10-30 by re-architect triage; previous text in Triage) PASS when parts A and B both pass. Each run prints the selected ICE candidate pair types (host, srflx, relay), RTT p50/p95 and loss, and passes T-066's full-turn check: both peers' state hashes are equal at every confirmed tick, the HUDs agree, and the console is empty. **A (this host, repeatable):** a rootless network-namespace topology under `work/t-018/` puts two agent-browser Chrome sessions in two "home" namespaces, each behind its own NAT router namespace, joined by a "public" segment that holds a local STUN/TURN server and the signaling relay (`wss://`, INV-NET-003). Run A1, cone NAT on both sides, `direct`, no TURN configured: PASS. Run A2, symmetric NAT on both sides (randomised source ports), `relay-only` TURN: PASS, with relay candidates only. Run A3, symmetric NAT on both sides with no TURN: the page shows a connection-failed message within its timeout and does not hang. **B (real networks):** one `direct` run with public signaling between this host and a browser on a different network that the owner provides. The remote peer's confirmed-tick hash log is returned and compared with the host's.
- **Attempts:** 1/3
- **Depends on:** T-066 (done), T-017 (done)

## Objective

Show that the MVP's "two browsers join one match by URL" holds across NAT: without TURN where the NAT allows a
direct path, and with `relay-only` TURN where it does not (INV-NET-003: TURN is optional, and `relay-only` is the
default when TURN is configured). Measure RTT and loss for each case.

## Done when

- [ ] A1, A2 and A3 run from one command each, with logs under `work/t-018/`
- [ ] B run with the owner; both peers' hash logs compared
- [ ] Findings (NAT cases that need TURN, measured RTT and loss) recorded in ADR 0008's research trail
      (`research/netcode-models.md` or a new note)

## Notes / evidence

T-007 spike was loopback only. Helium browser offers only a public-address ICE candidate, so two Helium peers on one machine need TURN.

Probe on this host (2026-10-30, re-architect): `unshare -rn` creates veth pairs, and `nft` installs a `masquerade`
rule inside the namespace without sudo. `sudo` needs a password, and Docker, Podman, slirp4netns, pasta and
coturn are not installed. The namespaces therefore have no internet. Part A needs a local signaling relay (a
Nostr relay, or Trystero pointed at one) and a local TURN server, both built under `binaries/`. The alternative is
building `pasta` there to reach the public relays. nftables `masquerade` keeps ports where it can, which gives cone
behaviour (A1). `masquerade fully-random` gives symmetric mappings (A2, A3). Self-signed certificates may be
trusted only in the test Chrome profiles.

## Questions

- 2026-10-30, owner: part A uses Linux network namespaces. Should this stay a scratch procedure under `work/t-018/`
  (a verification run, like a captured observation), or does it have to become a `tooling/` workspace? A
  `tooling/` workspace falls under INV-PLATFORM-005, and no Windows or macOS equivalent exists without a container
  runtime.
- 2026-10-30, owner: part B needs (1) a browser with WebGPU on another network, such as a second machine or a phone
  on mobile data; (2) the build served over HTTPS where that browser can reach it (agents never deploy); (3) the
  remote side's console or hash log sent back.

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Codex), part A

- **Tried:** rootless two-home/two-router namespace harness with local HTTPS, WSS signaling and STUN/TURN; NAT
  mapping probes and two agent-browser Chrome sessions, configured via T-090 variables. A1's UDP high-port
  forwarding approximates endpoint-independent filtering and admits even unmapped ports; it is not a complete NAT
  implementation. `work/t-018/topology.sh a1|a2|a3` runs one case. Scratch output is under `work/t-018/`.
- **A1:** PASS full-turn checks, tick 719, all 719 hashes and HUDs equal, console clean; sampled pairs srflx–srflx
  and srflx–prflx, RTT p50/p95 0/3 ms. Apparent frame loss 0/1550 and 0/1542 (asynchronously sampled).
  The UDP mapping probe observed the same public source port for two destinations on both homes.
- **A2:** PASS full-turn checks, tick 744, all 744 hashes and HUDs equal, console clean; gathered only relay
  candidates and selected relay–relay; RTT p50/p95 27/89 ms. Apparent frame loss 5/1592 and 0/1588
  (asynchronously sampled). The mapping probe observed different public source ports for two destinations.
- **A3:** FAIL: after 59.4 seconds both ICE connections were closed, neither selected a pair, and both pages still
  displayed `waiting`, with no connection-failed message. RTT, loss and full-turn check are unavailable. Trystero's
  15-second handshake timeout does not surface a failed attempt through the `Transport` contract, and the renderer
  owns the network HUD status; fixing that correctly requires changes outside the allowed `apps/game/src/net/` scope.
- **Limits:** RTT is sampled from ICE stats, and loss compares asynchronously sampled frame counters while frames may
  still be in flight; those numbers are estimates, not exact packet loss. See `docs/specs/networking/nat-test.md`.
- **Completion line:** `pnpm lint && pnpm format && pnpm typecheck && pnpm test` stopped at lint: concurrent game
  `e2e/readback.ts`, `src/renderer/match-engine.ts` and `src/renderer/pipeline.ts` have eight ESLint errors; format,
  typecheck and test were not reached. The oracle line was not changed.
- **Next:** after T-091, authorize the transport/renderer/shell status path needed to report a failed attempt without
  misclassifying a host that is simply waiting for an opponent; then rerun A3. Part B remains deferred until after MVP.

### Attempt 1 continued: 2026-10-30, re-analyst (Codex)

- **Fix:** forwarded Trystero's failed join callback through the transport and match link to the network HUD. This
  reacts to an attempted connection failure rather than timing out an empty room. A successful later join still
  changes the status to playing. Added transport, match-link and HUD unit tests.
- **A3:** PASS: both pages showed `Connection failed` after 16.6 s; neither had a selected ICE pair, so RTT and
  loss are unavailable and a full turn is not applicable. A first rerun failed before networking because one page
  could not load a Vite development module; the subsequent run reached both pages and passed.
- **A1:** PASS after the fix: srflx–srflx, RTT p50/p95 0/2 ms; tick 717 with all hashes equal, HUDs equal and
  consoles empty. Snapshot frame-loss estimates were 0/1453 and 1/1454.
- **A2:** PASS after the fix: relay–relay, relay-only gathered candidates, RTT p50/p95 1/14 ms; tick 710 with all
  hashes equal, HUDs equal and consoles empty. Snapshot frame-loss estimates were 0/1439 and 1/1438. Loss estimates
  remain subject to in-flight frames and asynchronous sampling, as documented in the NAT test note.
- **Checks:** `pnpm lint && pnpm format && pnpm typecheck && pnpm test` PASS. The harness closed both browser
  sessions in every run. Part B remains deferred until after the MVP; the task stays open.

## Triage (2026-10-30, re-architect)

**Decision: rescope (keep for the MVP).** The Objective, Oracle, Agent, Depends on and Done when were rewritten
here.

- **Previous Oracle:** "two peers on different networks (one behind NAT, e.g. a phone hotspot) connect through
  `@botzin/transport`, with and without `relay-only` TURN; loss and RTT printed for each run". Previous Objective:
  "Prove ADR 0008 (supersedes 0004) outside loopback, and choose a TURN provider (compare at least 2)."
- **Why.** T-066 proved the match on one host, but only on loopback with public relays. The MVP's "two browsers
  join one match" has to hold across NAT. The old oracle checked only the connection. The new one plays the match
  (T-066's check) on each network path. It also adds a repeatable on-host part, so a regression is caught without
  the owner.
- **Deferred out of this task:** choosing a TURN provider (compare at least 2). That needs provider accounts and
  ties to hosting. Trigger: the G5 hosting task that configures TURN credentials (ADR 0008: short-lived credentials
  minted by a serverless function). Part A2 uses a local TURN server and proves the `relay-only` path without a
  provider.

## Owner answers (2026-10-30)

- Part A: Linux only is fine for now; the harness stays a scratch procedure under `work/t-018/` and runs. Make it
  cross-platform later.
- Part B (real second network): deferred until after the MVP. Until then the task can PASS part A only and stays open
  for part B.
- Signaling, TURN and relay hosting are undecided (public or self-hosted): the app must take them from configuration.

## Closed (2026-10-30, orchestrator)

Part A PASS (worker run, logs in `work/t-018/`): A1 cone NAT direct, srflx–srflx, RTT p50/p95 0/2 ms; A2 symmetric NAT
relay-only, relay–relay, RTT 1/14 ms; A3 symmetric NAT without TURN shows "Connection failed" after 16.6 s on both
pages. Orchestrator re-run: `@botzin/game` tests 129 pass, `@botzin/transport` 12 pass. Part B moved to T-098 (owner:
after the MVP); this task closes on part A by that owner decision.
