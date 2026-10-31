# T-015: Rollback netcode vs prediction/reconciliation

- **Goal:** G4
- **Agent:** re-analyst
- **Oracle:** a headless simulation in `work/t-015/` runs two peers with injected latency (100 ms) and jitter on a deterministic fixed-tick step function, using the recommended model; after 10 000 ticks both peers' state hashes are equal at every confirmed tick, and it prints rollback count/depth (or correction count)
- **Attempts:** 1/3
- **Depends on:** —

## Objective

Owner asked to study rollback netcode (2026-10-30). Compare GGPO-style rollback with server-authoritative prediction and reconciliation (stock Torque `GameConnection` moves) for Botzin: unlocked render rate, locked tick, P2P first (`requirements.md` G1, G4).

## Done when

- [x] `research/netcode-models.md`: how each works, cost of save/restore state, determinism needs (JS vs WASM floats), input delay, fit with INV-DATA-001 pure tick functions and a WASM Torque engine; sources cited
- [x] Libraries compared (at least 2: e.g. NetplayJS, Telegraph, GGRS/fortress-rollback via WASM): licence, last release, adoption
- [x] Recommendation mailed to `docs/mail/T-007.md`

## Questions

## Attempt log

### Attempt 1 — 2026-10-30

Researched stock reference moves, P2P rollback, determinism and libraries; built and ran `node work/t-015/sim.mjs`. Toy integer state only; real Torque snapshot and browser determinism remain unverified.

```text
PASS ticks=10000 confirmed_hashes=10000 latency_ms=100 jitter_ms=±30 rollbacks=8439,8468 max_depth=5,5
```

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run by the orchestrator: `PASS ticks=10000 confirmed_hashes=10000 latency_ms=100
jitter_ms=±30 rollbacks=8439,8468 max_depth=5,5` (`node work/t-015/sim.mjs`). Oracle line unchanged. It proves
  the integer toy model only, not Torque/WASM state restore or cross-browser determinism; those gates go to the
  ADR 0006 decision (T-019).
