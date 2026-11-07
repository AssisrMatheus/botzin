# T-126: Smoke trail repack on the GPU

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the per-frame CPU repack loop in `apps/game/src/renderer/smoke-trail.ts` (lines 279-303 at
  T-118) is replaced by TSL storage reads or a compute node per `docs/best-practices/threejs.md` "GPU compute and
  timing"; (2) a fixed-seed capture of the trail before and after differs by no pixel (or the diff is explained as
  within float rounding with a count); (3) the Inspector or `test:perf` shows CPU frame time for the trail no worse
  and records GPU time; (4) the restart baseline check (`window.botzin.resources()`, MVP oracle step 7) still passes;
  (5) the completion line exits 0.
- **Attempts:** 0/3
- **Depends on:** T-118

## Objective

Apply the GPU-first rule to the smoke trail, found by T-118: no per-frame JavaScript loop rewriting buffers.
After the MVP; Classic look unchanged.

## Done when

- [ ] Oracle items 1-5

## Notes / evidence

## Questions

## Attempt log
