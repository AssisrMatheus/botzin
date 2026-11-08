# T-154: Draw SingleCannon's projectile as the original does (additive lenz, self-lit sphere)

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. The materials of `projectile.dts` are read from the shape and cited: per-material flags (Translucent, Additive, Subtractive, SelfIlluminating, NeverEnvMap), textures (`lenz.png`, `blue.png`), and any billboard node flag or IFL. `docs/research/singlecannon-effects.md` is corrected to match.
  2. The renderer applies those flags. `lenz` blends additively with its texture, writes no depth, and is a billboard if the shape says so; the sphere is self-lit with `blue.png`. A Bun test asserts each material's blending, transparency, `depthWrite`, map and colour against the cited flags. Wherever `dts-to-gltf` drops these flags, it is fixed and its verify passes.
  3. A frame with the projectile in flight is saved as PNG under `work/t-154/`, beside the original's Fire-frame evidence (`docs/research/bot-weapon-rendering.md:189`, or a fresh Proton capture if none exists). The look comparison passes at 95% for the projectile region. The orchestrator inspects both images.
  4. Classic row 1 is re-blessed from the fixed tree (the `shot` frame was blessed with the bug in T-150), and `test:classic` passes 10/10 twice. T-150's e2e effects check is extended to assert the projectile materials' blending, and `test:e2e` passes.
  5. The completion line passes.
- **Attempts:** 1/3
- **Depends on:** T-150

## Objective

The owner's screenshot (2026-11-07) shows the projectile as an opaque white square with a pale-blue disc. In the original, `lenz` is an additive translucent quad and the sphere is a small self-lit blue sphere (`docs/research/singlecannon-effects.md:47`).

## Done when

- [ ] Oracle items 1-5

## Notes / evidence

- **Why it slipped through:** the T-150 effects check counted the projectile's meshes (2) and its light, but not how they draw, and the orchestrator did not inspect the re-blessed `shot` frame.
- **Approved oracle change (orchestrator, 2026-11-07):** item 4's extension of `apps/game/e2e/effects.ts` and the re-bless of Classic row 1. The evidence moved: the owner's screenshot shows a defect the old check could not see.

- **Orchestrator review (2026-11-07), partial landing.**
  - **Items 1, 2, 4 and 5 pass:** 427 game tests; `work/t-154/e2e.log` 137 ok, 0 fail; `classic-1.log` and `classic-2.log` 10/10.
  - **Inspected frames:** `before-shot.png` shows the opaque white square, `after-shot.png` a blue additive flare. Cause: `effect-shapes.ts` copied the map only from a basic material, and GLTFLoader gives `lenz` a standard material. The converter was correct.
  - **Item 3 is open:** the only original frame (`work/t-028/compare-fire-full.png`) is the red muzzle flash, with no readable projectile. A Proton capture of the original with a projectile in flight is needed for the 95% comparison. The fix is committed; the task stays open for item 3.

## Questions

## Attempt log

### Attempt 1 (re-analyst, Sonnet, 2026-11-07)

- **Cause:** the converter was right: `projectile.glb` extras give `blue` flags 99 (SelfIlluminating|SWrap|TWrap) and `lenz` flags 79 (Additive|Translucent|SWrap|TWrap), no Subtractive/NeverEnvMap/IFL, no billboard (standard meshes, detail2, no `BB::` names). The renderer (`effect-shapes.ts`) copied `map` only when the source was a `MeshBasicMaterial`; GLTFLoader makes `lenz` (no unlit extension) a `MeshStandardMaterial`, so it lost its texture and drew as a white additive quad.
- **Fix layer:** renderer material setup: exported `unlitEffectMaterial` reads map and colour from any source. Converter and its verify untouched (tests pass 18/18; whole-tree verify not rerun).
- **Items:** 1 PASS (research doc corrected). 2 PASS (`effect-shapes.test.ts`, 2 tests; billboard: none per shape). 3 PARTIAL: port frames saved (`work/t-154/before-shot.png`, `after-shot.png`, `after-tick0.png`); the only original Fire frame (`work/t-028/compare-fire-full.png`) is a red-flash frame with no readable projectile, so the 95% comparison was not made and no Proton capture was taken; the orchestrator needs to decide. 4 PASS (e2e check added, `test:e2e` exit 0; Classic row 1 re-blessed, `bless.log`; `classic-1.log`, `classic-2.log` 10/10 each). 5 PASS (lint, format:check, typecheck, test).
- Logs: `work/t-154/e2e.log`, `bless.log`, `classic-1.log`, `classic-2.log`.
