# T-257: The restart gate's first start counts every body detail level

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when Classic row 9 (restart memory, `e2e/mvp.ts` `measureRestarts`) passes 10 runs in a row with the cause
  of the first-start step found and fixed (not a looser gate), and the planted-leak control still FAILs.
- **Attempts:** 0/3
- **Depends on:** none

## Objective

In 2 of 5 Classic runs (T-247 validation runs, `work/t-247/val/classic-1.log`, `classic-2.log`, 2026-11-12) row 9 failed
on a one-time step after the first start: `renderObjects.playerdts/bodymesh-Detail12:MeshBasicNodeMaterial 1 -> 2`,
`bodymesh-Detail18 2 -> 3`, `uniformBuffers 381 -> 385`, `programsSize 331404 -> 331423`, then flat over restarts 2 and 3.
Not a leak: the first reading misses render objects of body detail levels not yet drawn (`HYPOTHESIS`: which detail
levels the bots' distances select before the first reading). Find why and make the first start comparable (for example
warm every body detail level at boot as T-220 did for the statics).

## Done when

- [ ] Cause found
- [ ] Fixed; row 9 10/10; planted control FAILs

## Notes / evidence

- T-242 (`tasks/done/T-242-restart-item-respawn-timing.md`), T-220 (statics warmed at boot).

## Questions

## Attempt log
