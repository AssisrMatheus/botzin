# T-019: Settle ADR 0006 (P2P model: listen-server vs rollback)

- **Goal:** G4
- **Agent:** re-architect
- **Oracle:** ADR 0006 is Accepted (or replaced by an Accepted ADR) after an independent agent review (`adr/index.md`), and matches INV-NET-002; it states how prediction, reconciliation and render interpolation work (`requirements.md` G1, G4), and each gate it depends on (state restore cost, cross-browser determinism) is either measured by a named spike task with a PASS/FAIL oracle or ruled out with evidence
- **Attempts:** 1/3
- **Depends on:** T-007, T-015

## Objective

Reconcile ADR 0006 (Proposed: one peer hosts, Torque move prediction) with T-015's recommendation (bounded rollback with input delay, listen-server as fallback), and decide Q8.

## Notes / evidence

`research/netcode-models.md`, `docs/mail/T-007.md`, ADR 0003 (WASM sim / JS render split), ADR 0004, INV-DATA-001.

## Questions

## Attempt log

### Owner decision: 2026-10-30

INV-NET-002: rollback netcode first, peer-to-peer, with prediction and render interpolation; if Torque cannot support
rollback, a player hosts (still P2P) with prediction and reconciliation. INV-NET-003: encryption and room secrets;
relay-only TURN is the default when configured, not mandatory, and the game must work without TURN. INV-NET-004:
`msgpackr` replaces `@msgpack/msgpack`. This task now rewrites ADR 0006 to rollback-first with the host fallback,
names the spike tasks that decide "if Torque allows" (state save/restore cost in the WASM engine, cross-browser
determinism), and amends ADRs 0004 and 0005 to cite INV-NET-003 and INV-NET-004.

- Also fix ADR 0004 point 2: the codec package is `@botzin/codec`, not `@botzin/msgpack` (T-017 report).
- ADR 0005 must record T-016's msgpackr caveats (task file in `done/`): per-case byte corrections, process-global
  extension table, `__proto__` key handling differing from odinlite.
- Gates are now named: T-026 (Rust + C++ one module) and T-027 (snapshot save/restore cost, 1 000 rollbacks). ADR 0007 (Proposed) chose one Emscripten module.

### Attempt 1: 2026-10-30, re-architect (Opus)

- **Did:** rewrote ADR 0006 (file name kept; the T-007 inbox links to it) as rollback first with the host-peer
  fallback; amended ADR 0004 (INV-NET-003, INV-NET-004, `@botzin/codec`, TURN optional, owner question closed) and
  ADR 0005 (`msgpackr` per INV-NET-004, T-016's caveats, Rust side T-024), each with a dated Amendments section
  and an amended Status line; updated the ADR index and Q8; ticked T-007's Q8 box (ready for owner review).
- **Oracle, clause by clause** (owner acceptance excluded, as briefed):
  - _ADR 0006 Accepted after the owner's review:_ not met. ADR 0006 stays **Proposed** until the owner accepts it.
  - _Matches INV-NET-002:_ Decision 1 is rollback first (local input at once, remote predicted, late input rolls
    back and re-simulates), P2P with no host; Decision 2 is the host-peer fallback, still P2P, with prediction and
    reconciliation; Decision 4 makes "if Torque allows" a measured decision; locked 32 ms tick, unlocked render.
  - _States how prediction, reconciliation and render interpolation work:_ Decision 1 (remote prediction by last
    input, input delay, ring-buffer rollback, stall and time sync, confirmed versus speculative effects, desync
    hash); Decision 2 (Torque move protocol: apply, keep unacked, replay on host state, warp smoothing; remote
    interpolation); Decision 3 (interpolation by `alpha` in three.js, correction offset decay, and a table of what
    runs in Rust/WebAssembly versus the TypeScript shell per INV-STRUCTURE-005 and ADR 0007).
  - _Each gate measured by a named spike with a PASS/FAIL oracle or ruled out:_ gate A T-026, gate B T-027 (with
    numeric pass thresholds in the ADR), gate C cross-browser determinism and gate D real-engine rollback have
    no task file yet: proposed with oracles in `docs/mail/orchestrator.md`. This clause passes once the
    orchestrator creates them.
- **Questions for the owner:** accept ADR 0006? Accept gate B thresholds (save ≤ 2 ms p95; restore plus 8 ticks
  ≤ 16 ms p95)? Defaults: input delay 2 ticks, rollback window 8 ticks, a leaving peer's input goes neutral and
  the match continues; in the fallback the match ends when the host leaves.
- 2026-10-30, orchestrator: gates C and D created as T-029 and T-030. Owner rule: ADR acceptance, gate thresholds
  and defaults are settled by an independent agent review, not the owner. The reviewer also checks whether amending
  Accepted ADRs 0004 and 0005 is allowed by `adr/index.md` ("write a new ADR that supersedes it").

### Review: 2026-10-30, re-architect (independent, Opus)

- **ADR 0006:** Accepted with changes, conditional on gates A–D = T-026, T-027, T-029, T-030. Changes: default
  input delay 2 → 0 ticks (INV-NET-002 "applied at once"; 1–2 for tests until the owner rules); gate B save
  2 → 1 ms p95, and the 16 ms p95 budget now means restore + 8 × (advance + save) (re-simulated ticks are re-saved,
  GGPO `Sync::IncrementFrame`, GGRS); 2 s departure timeout and an agreed departure tick for 3+ peers; a
  single-peer sync test; separate RNGs for simulation and presentation (`debris.cc:441-447`,
  `shapeImage.cc:1480-1481,1903-1905`); Sim event queue in the save (`simManager.cc:210-235`); gate failure = FAIL
  plus blocked after 3 attempts, outcome recorded in a new ADR. Kept: 8-tick window, stall instead of drop,
  neutral input for a departed peer, hash every 30 ticks. Every stock Torque citation was opened and matches.
- **ADRs 0004/0005:** in-place amendment of Accepted ADRs is not allowed by `adr/index.md`. Superseded by ADR 0008
  and 0009 (Accepted, review sections inside); 0009 drops `msgpack-cxx` for C++ (INV-STRUCTURE-005).
- **Oracle, clause by clause:** Accepted after independent review: met. Matches INV-NET-002: met, with the input
  delay reading sent to the owner. Prediction, reconciliation, interpolation stated: met (Decisions 1–3). Each gate
  measured by a named spike with a PASS/FAIL oracle: met (T-026, T-027, T-029, T-030); T-027 and T-030 oracle text
  needs the new gate B numbers (orchestrator mail).
- **Next:** orchestrator updates the T-027/T-030 oracles and the 0004/0005 links, then closes T-019.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS. ADR 0006 is Accepted (with changes, conditional on gates T-026, T-027, T-029, T-030) after an
  independent `re-architect` review; it matches INV-NET-002 and states prediction, rollback/reconciliation and render
  interpolation with where each runs. ADRs 0004 and 0005 are superseded by 0008 and 0009. Q8 is decided.
