# T-319: The lighting rebake scheduler: change events, `LIGHTING_DEPENDENTS`, debounce, frame budget, blend

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. `docs/modern-rendering/lighting-rebakes.md` oracles 1 (scheduler, pure Bun tests with a fake clock and fake
     chunks, every listed case) and 2 (registry completeness, with a planted unregistered resource making it FAIL)
     pass.
  2. **Real GPU** (headed agent-browser on the RTX 3070, `?match&debug&preset=modern`), with two stand-in GPU entries
     that write a constant into a target texture:
     - oracle 5 (no pop) for a `SetSky` change, `blendMs` 600 against 0;
     - oracle 6: ten `SetSky` changes give zero allocation after the first, and `renderer.info.memory` after the
       tenth equals after load; three match restarts return to baseline.
  3. Oracle 7 (no simulation coupling): replay hashes are identical with Modern on and off and ten `SetSky` changes
     in the debug log.
  4. The `rebake` lever group is reachable through `window.botzin.levers` and absent from a production build
     (`rg -l 'rebake.debounceMs' apps/game/dist` finds only the source defaults module), INV-LEVERS-002.
- **Attempts:** 0/3
- **Depends on:** T-317 (ADR 0028 accepted); roadmap M-01 and M-19's sky block (not yet filed)

## Objective

One scheduler that turns every lighting change (the frame's sky block revision, a `rebake` lever, a bake-size
setting) into one debounced, amortised, blended rebake of exactly the entries that depend on it (ADR 0028).

## Done when

- [ ] Oracle items 1-4 pass on one run-record key

## Notes / evidence

- Spec: `docs/modern-rendering/lighting-rebakes.md` (record, table, state machine, budget, blend, levers).
- No allocation per event or per frame: the change record, the dispatch size arrays and the entry list are
  preallocated; uniforms are written in place (`best-practices/threejs.md`).
- The chunk budget is calibrated once at load from `queue.onSubmittedWorkDone` wall time (ADR 0017 item 5); no
  compute result is read back.
- Lever `apply: 'rebake'` extends `packages/levers` (ADR 0019, Proposed); keep the change to the schema and registry
  minimal and tested.
- Write paths: `apps/game/src/renderer/features/lighting-rebake.ts`, `lighting-rebake-params.ts`, their tests,
  `packages/levers/src/` (the `rebake` apply value), `work/t-319/`.

## Questions

## Attempt log

### T-458 (re-architect, 2026-11-20)

Built in T-458 (`lighting-rebake.ts`; entries 8 and 11 in `ambient.ts`), under ADR 0028's review (D1: no `rebake`
apply value, so no `packages/levers` change; D2: the change source is the lighting the `sky` levers move until the sim
sky block exists; D4: a forced start is not cancelled). Oracle item 1 passes (`lighting-rebake.test.ts`, every listed
case plus a planted unregistered resource); the real GPU drives it on the `ambient` feature scene. Left: items 2's
oracles 5 and 6 (no pop, zero allocation over ten changes), 3 (replay hashes; no sim coupling exists in the code) and
4 (production bundle grep): T-466's batch.
