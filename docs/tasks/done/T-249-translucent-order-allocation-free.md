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

### Validation (re-architect Opus, 2026-11-12)

- **Verdict: PASS.**
- **Re-run:** `bun test src/renderer/translucent-order-alloc.test.ts src/renderer/translucent-order.test.ts` (from `apps/game`): 10 pass, 0 fail;
  `baseline 0, control 0, closure 183, real 0` (`work/t-249-val/t249-current.log`).
- **Old code fails:** `git show d350112^:apps/game/src/renderer/translucent-order.ts` into `work/t-249-val/translucent-order.old.ts`, a scratch copy of
  the test passing it as the probe's module argument: `Expected: <= 10, Received: 183`, `(fail)` (`work/t-249-val/t249-old.log`). The same scratch harness on a
  copy of the current file passes (`t249-new-scratch.log`), so the difference is the module, not the harness.
- **Measures the real function:** in `real` mode the probe dynamically imports the module and calls its exported `watersBefore`; `control` and `closure` are
  inline copies only used as the floor and the detectability check. The diff is the one-line move of `count` to module scope; no logic change.
- **Findings:** (1) the GC trace measures V8 under Node, not Bun or the browser, the same accepted precedent as `world-fog-alloc.test.ts` (T-244);
  (2) `globalThis.gc?.()` in the probe is a no-op without `--expose-gc`. This does not matter here because the baseline reads 0.
