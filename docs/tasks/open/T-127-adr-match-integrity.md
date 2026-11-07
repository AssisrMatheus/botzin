# T-127: ADR 0020, match integrity, anti-cheat and replay validation

- **Goal:** G4
- **Agent:** re-architect
- **Oracle:** PASS when `docs/adr/0020-match-integrity.md` exists, is listed in `docs/adr/index.md`, answers every
  point below with citations (repo paths, invariants, ADRs, and for outside practice a named source per claim), a
  throwaway spike under `work/t-127/` re-simulates a recorded MVP match headless (no browser, no renderer) from its
  seed and input log and reproduces its per-tick state hashes faster than real time (state the speed-up), and the
  orchestrator's review against this list finds no gap; `pnpm lint && pnpm format` exit 0.
- **Attempts:** 0/3
- **Depends on:** T-117 (MVP oracle), T-121

## Objective

Design how the port keeps matches valid (owner direction, `docs/requirements.md` G4 "Match integrity and
anti-cheat", 2026-11-07) within INV-NET-002 (rollback P2P), INV-NET-003 (encryption, room secrets), INV-PLATFORM-004
(serverless) and ADRs 0006, 0010, 0013.

The ADR must answer:

1. **Threat model.** Today's trust: each peer runs the sim; the relay forwards opaque sealed bytes (ADR 0013); the
   host of a listen server (ADR 0006). What is accepted (own-view mods, host advantage without a hosted server, an
   inspectable browser) and what must be caught (forged or impossible inputs, a changed sim or content, a desync
   used to cheat, a doctored replay, a result reported for a match not played).
2. **Research.** Existing practice with sources, for example deterministic lockstep and rollback desync detection
   (GGPO-style checksums), replay validation by re-simulation (games that validate records server-side), signed
   input logs, commit-reveal for shared randomness, WASM/code integrity in browsers and what it cannot prevent.
   Say which ideas fit and why the others don't.
3. **Live match validity over P2P and relay:** per-tick or periodic state-hash exchange and what happens on mismatch;
   input validation inside the sim (legal ranges, rate, turn ownership); per-player input signatures so neither the
   relay nor the host can forge another player's inputs; how this stays allocation-free and inside the rollback
   budget (ADR 0010).
4. **Ranked replays and the validation service:** the replay format (sim build hash, content hash, seed, signed input
   log, periodic state hashes; MessagePack per INV-NET-001/004), upload, headless re-simulation of the same
   Rust/WASM sim on a serverless runtime (INV-PLATFORM-004), the verdict, and limits (time, size, abuse).
5. **Every topology:** how the same sim, transport interface and replay format serve P2P, relay, player-hosted and
   dedicated servers (ours or self-hosted, INV-PLATFORM-004), including what a dedicated server can verify live that
   peers cannot, without changing game code.
6. **What stays out:** client obfuscation or anti-tamper that only slows attackers; state what we deliberately do
   not do.
7. **Follow-up tasks with oracles** (proposals; the orchestrator creates the files), at least: the replay recorder,
   the headless re-simulator, live hash exchange with a desync verdict, input signatures.
8. **Invariant proposals:** any rule the owner should fix as an invariant (for example "a ranked result counts only
   after re-simulation"), written as a proposal for the owner to confirm; never added by the worker.

## Done when

- [ ] ADR 0020 answers 1-8 with citations; spike result recorded; index updated

## Notes / evidence

The sim is already deterministic across peers: `GOLDEN_HASH_10000` and MVP oracle step 6 (equal per-tick hashes on
both pages over the relay).

Owner, 2026-11-07: the multiplayer need not be server-authoritative; keep the current peer-to-peer rollback strategy
(INV-NET-002). Amended the same day (INV-NET-002 and INV-PLATFORM-004 rewritten): peer-to-peer is only a transport. Dedicated
servers (ours or self-hosted by players) and player-hosted private matches may coexist, all behind the `Transport`
interface. Point 5 therefore covers every topology, and the design must hold on each: P2P, relay, player host,
dedicated server.

## Questions

## Attempt log
