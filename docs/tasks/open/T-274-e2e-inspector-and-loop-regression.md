# T-274: The e2e inspector and real-time-loop checks pass again

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when `bun run e2e/run.ts` (default mode) passes 3 runs in a row on HEAD under the locks, with the cause of
  tonight's four failures found by bisecting the night's commits on exported trees and fixed (not masked): the inspector's
  frame reads back deterministically with the panel attached, restoring its controls gives the baseline frame bit for
  bit, the interpolation toggle check passes, and the real-time loop feeds time at the expected rate; Classic 10/10 and
  restart `--strict` unchanged.
- **Attempts:** 0/3
- **Depends on:** none

## Objective

The closing suites of 2026-11-12 (`work/s-1112x/e2e.log`, HEAD `16eeddc`) failed four e2e checks that passed on
2026-11-11 (`work/s-1111e/`): `[dev] match: real time drives the fixed 32 ms loop` (47 ticks from 1533 ms fed in 4043 ms
elapsed), and three `[dev] inspector` checks (frame not deterministic with the panel attached; restoring controls does not
give the baseline back; the interpolation toggle check). `HYPOTHESIS`: T-112's per-frame terrain LOD update (its pixel
error depends on the viewport, which the panel changes; its CPU cost in the browser is unmeasured) or another per-frame
change of the night (T-231 cloud scroll, T-261 emitter box, T-264 interiors).

## Done when

- [ ] Commit that broke each check found (bisect on exports)
- [ ] Fixed; e2e 3/3; Classic and restart unchanged

## Notes / evidence

- `work/s-1112x/` (closing suites), `work/rebless-1112b/` (export pattern: `git archive <sha> apps/game` plus symlinks).

## Questions

## Attempt log
