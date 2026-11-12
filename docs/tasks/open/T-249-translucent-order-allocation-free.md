# T-249: The world emitters' translucent order allocates nothing per frame

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when `watersBefore` (`apps/game/src/renderer/translucent-order.ts`) creates no closure or object per call
  (the `count` helper moves to module scope), with a test that sees a closure (GC-trace bytes per call against an inlined
  control, as in `work/t-244-val/probe/`), and `translucent-order.test.ts` still passes.
- **Attempts:** 1/3
- **Depends on:** none

## Objective

The T-225 validator (2026-11-11) found a per-call function in `watersBefore`, called once per drawn emitter per frame on
maps with water; no map that plays today reaches it.

## Done when

- [x] No per-call allocation; allocation test
- [x] Unit tests pass

## Notes / evidence

- T-225 validation entry (`tasks/done/T-225-particle-emitter-nodes.md`).

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12)

- **Change:** `count` in `apps/game/src/renderer/translucent-order.ts` moved from inside `watersBefore` to module scope (it captured nothing; it only recurses on its argument).
  The module comment cites T-249.
- **Test:** `translucent-order-alloc.test.ts` + `translucent-order-alloc-probe.ts` (GC-trace pattern of `world-fog-alloc.test.ts`, T-244): a Node subprocess under
  `--trace-gc` runs 2,000,000 `watersBefore` walks over a three-plane tree and the test counts `Scavenge` lines between the markers for four loops: baseline, a
  module-scope control, the pre-T-249 closure shape, and the real function. Assertions: `closure > control * 3 + 10`, `real <= control + 10`, `real < closure / 3`.
- **Old code fails (shown, `work/t-249-254-243/t249.log`):** with the closure still in `translucent-order.ts`: `scavenges over 2e6 calls: baseline 0, control 0, closure 183, real 183`,
  `expect(real).toBeLessThanOrEqual(control + 10)` -> Expected `<= 10`, Received `183`, `(fail)`.
- **Fixed:** `baseline 0, control 0, closure 183, real 0`; `translucent-order-alloc.test.ts` and `translucent-order.test.ts` 10 pass, 0 fail.
- Also run: eslint `--max-warnings 0`, prettier and `pnpm --filter @botzin/game typecheck` clean on the touched files (`work/t-249-254-243/fix2.log`).
