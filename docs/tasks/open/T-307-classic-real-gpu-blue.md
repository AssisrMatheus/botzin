# T-307: Classic rows 4 and 7 pass on the real GPU

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when Classic rows 4 and 7 (`apps/game/e2e/classic.ts`, shape and terrain shading against the stored
  original, the ±10% band unchanged) pass on the RTX 3070 three times on one key (`--rows 4,7`, adapter
  `nvidia/ampere`, run records), still pass on SwiftShader (`--swiftshader --rows 4,7`), and the cause of the real-GPU
  blue excess is cited (the colour path that differs between the adapters: canvas or texture format, sRGB conversion,
  dithering, blend precision, or a band tuned on one adapter), with the port following the original's colour path.
- **Attempts:** 0/3
- **Depends on:** T-282

## Objective

On the real GPU, rows 4 and 7 fail with the blue channel high: cannon 1.157 (pose1) and 1.098 (fire), terrain 1.125 to
1.151; SwiftShader passes both (`work/orch-1112/classic-rtx.out`, record `t282-classic-rtx3070`; T-282 entry
"real-GPU goldens blessed"). Find why and make the port right on both adapters. Never widen the band.

## Done when

- [ ] Cause cited
- [ ] Rows 4 and 7 pass 3 in a row on the RTX 3070
- [ ] Rows 4 and 7 still pass on SwiftShader

## Notes / evidence

- Row 4: T-107 silhouette means (`classic.ts:692`). Row 7: terrain shading ratios.
- Row 1's real-GPU golden against the SwiftShader one differs only on edges (3,155 of 921,600 pixels over 8 levels;
  `work/orch-1112/golden-rtx3070-shot.png`), so a global colour shift is not visible in row 1: look at what rows 4 and 7
  sample (shape and terrain materials, lighting) rather than the presentation path alone.
- Write paths: `apps/game/src/renderer/` files the cause points to (granted per attempt), `work/t-307/`. Classic's bands
  and stored originals are this task's oracle: not editable.

## Questions

## Attempt log

### 2026-11-14 orchestrator: a red sibling on the real GPU

T-309 found under-fluid map views red-heavy on the real GPU only (T-310). Look for one colour-path cause shared by both
before fixing either.
