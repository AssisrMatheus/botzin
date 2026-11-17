# T-364: Asset runtime and scene asset scope

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `bun test apps/game/src/engine/assets/` PASS with a fake fetch: de-duplication, `high` before `low`, one retry on a transient failure and none after abort, reference counts with dependencies, 5 s grace eviction and its cancellation, a failed load leaves no entry, readiness outcomes for every ending, `acquireOne` released by dispose, double `releaseOne` ignored, nothing leased after dispose; manifests validated before use
- **Attempts:** 0/3
- **Depends on:** T-361, T-363
- **Parent:** T-360

## Objective

The client loads bundles through one engine-level runtime and per-scene scopes with blocking and deferred lanes, leases and readiness values.

## Done when

- [ ] `createAssetRuntime` (fetch queue, decode pool, bundle cache)
- [ ] `createAssetScope` (`load`, `get`, `whenReady`, `acquireOne`, `releaseOne`, `dispose`)
- [ ] Monotonic byte progress of the blocking lane published to the shell bus
- [ ] The GPU content cache keyed by integer content id, retained across scenes
- [ ] The governing spec gains its `## Covers` entry for the new code, and the code cites it (`// spec: …`)

## Notes / evidence

- Spec: [`asset-loading.md`](../../specs/game/engine/asset-loading.md), [`asset-bundles.md`](../../specs/game/engine/asset-bundles.md). Decisions: ADR 0031, ADR 0032. Rules: INV-STRUCTURE-005, INV-RELEASE-001 to 003 where versions are involved.
- Writes only: `apps/game/src/engine/assets/`.
- Principles: [`principles.md`](../../specs/game/engine/principles.md): performance first, purely functional, decouple for reuse.

## Questions

## Attempt log
