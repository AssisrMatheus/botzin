# T-154: Draw SingleCannon's projectile as the original does (additive lenz, self-lit sphere)

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. The materials of `projectile.dts` are read from the shape and cited: per-material flags (Translucent, Additive, Subtractive, SelfIlluminating, NeverEnvMap), textures (`lenz.png`, `blue.png`), and any billboard node flag or IFL. `docs/research/singlecannon-effects.md` is corrected to match.
  2. The renderer applies those flags. `lenz` blends additively with its texture, writes no depth, and is a billboard if the shape says so; the sphere is self-lit with `blue.png`. A Bun test asserts each material's blending, transparency, `depthWrite`, map and colour against the cited flags. Wherever `dts-to-gltf` drops these flags, it is fixed and its verify passes.
  3. A frame with the projectile in flight is saved as PNG under `work/t-154/`, beside the original's Fire-frame evidence (`docs/research/bot-weapon-rendering.md:189`, or a fresh Proton capture if none exists). The look comparison passes at 95% for the projectile region. The orchestrator inspects both images.
  4. Classic row 1 is re-blessed from the fixed tree (the `shot` frame was blessed with the bug in T-150), and `test:classic` passes 10/10 twice. T-150's e2e effects check is extended to assert the projectile materials' blending, and `test:e2e` passes.
  5. The completion line passes.
- **Attempts:** 0/3
- **Depends on:** T-150

## Objective

The owner's screenshot (2026-11-07) shows the projectile as an opaque white square with a pale-blue disc. In the original, `lenz` is an additive translucent quad and the sphere is a small self-lit blue sphere (`docs/research/singlecannon-effects.md:47`).

## Done when

- [ ] Oracle items 1-5

## Notes / evidence

- **Why it slipped through:** the T-150 effects check counted the projectile's meshes (2) and its light, but not how they draw, and the orchestrator did not inspect the re-blessed `shot` frame.
- **Approved oracle change (orchestrator, 2026-11-07):** item 4's extension of `apps/game/e2e/effects.ts` and the re-bless of Classic row 1. The evidence moved: the owner's screenshot shows a defect the old check could not see.

## Questions

## Attempt log
