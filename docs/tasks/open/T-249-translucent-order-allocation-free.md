# T-249: The world emitters' translucent order allocates nothing per frame

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when `watersBefore` (`apps/game/src/renderer/translucent-order.ts`) creates no closure or object per call
  (the `count` helper moves to module scope), with a test that sees a closure (GC-trace bytes per call against an inlined
  control, as in `work/t-244-val/probe/`), and `translucent-order.test.ts` still passes.
- **Attempts:** 0/3
- **Depends on:** none

## Objective

The T-225 validator (2026-11-11) found a per-call function in `watersBefore`, called once per drawn emitter per frame on
maps with water; no map that plays today reaches it.

## Done when

- [ ] No per-call allocation; allocation test
- [ ] Unit tests pass

## Notes / evidence

- T-225 validation entry (`tasks/done/T-225-particle-emitter-nodes.md`).

## Questions

## Attempt log
