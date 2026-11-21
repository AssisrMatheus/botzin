# T-459: Modern reflections (T-450 wave B)

- **Goal:** G1
- **Agent:** re-architect (phase worker); a separate re-architect validator judges
- **Oracle:** PASS when all of these hold, on one tree:
  1. `cd apps/game && bun test src/render-kit/stack/reflections.test.ts`: 0 fail. It pins the setup and plan of every
     Reflection quality level from the resolver (Classic builds nothing; the pre-pass and pyramid it derives), what is
     live and what rebuilds, Schlick at F0 0.02, and on a ray-cast CPU scene (`reflection-march.ts`, the GPU pass's
     twin): reflections.md oracle 1 (a shore pole's point is hit from its analytic mirror texel within 1.5 texels by the
     256-step linear march and the pyramid walk, and within 2 x 4 texels by the 12-step `medium` march; no water texel
     whose ray passes over the pole hits it), oracle 2 (looking straight down, no reflected ray hits), oracle 3 (the
     pyramid walk agrees with a 128-step linear march on hit or miss for at least 95 % of the water texels), the
     pyramid's conservative bounds, and the reflective-material table (classes from names and DTS flags; no class above
     a third of the sky at a grazing Fresnel; `materialAmount` 0 turns them off).
  2. `cd apps/game && bun test src/render-kit src/scenes/match/world.test.ts src/scenes/match/validation`: 0 fail
     (the errors of `work/t-183/botzin.patch.exe` missing from the worktree's `work/` are not failures).
  3. `pnpm --filter @botzin/doc-links start check`: `PASS ... 0 broken`.
  4. One narrow real-GPU smoke, adapter not `swiftshader`, frames viewed by the worker:
     `cd apps/game && bun run e2e/modern.ts --scenes feature:reflect --poses low,edges --size 2560x1440 --port 4337 --perf-frames 240 --no-triggers --mixes 'classic={}|low={"reflectionQuality":"low"}|medium={"reflectionQuality":"medium"}|high={"reflectionQuality":"high"}|ultra={"reflectionQuality":"ultra"}'`
     ends `PASS modern summary: 10/10`: per level the feature's frame check passes (`check.<level>.json`: the pole's
     mirror at the analytic row within 8 rows at `medium`, `high`, `ultra` and absent at `classic` and `low`; no black
     pixel and no row step above 6 levels at the water's bottom and side edges; the metal sphere and the glass pane
     brighter with their reflections than without at every level above `classic`, unchanged at `classic`) and the
     frames are drawn with a complete perf snapshot.
- **Attempts:** 2/3
- **Depends on:** T-453

## Objective

Every Reflection quality level reaches the frame through one reflection hook on every liquid surface (the Liquids phase
keeps it) and a reflective-material term on the shapes and interiors: the sky cube at `low`, the linear march at
`medium`, the depth-pyramid march at `high`, the march with a planar fallback at `ultra`; `classic` is the original's
water and shapes exactly.

## Done when

- [x] `world/liquid-reflection.ts` (the hook), `water.ts` (`reflection.setReflection`, Classic node kept), the
      environment's `reflections` parts, `world.ts` attaching them.
- [x] `features/reflection-params.ts` (setup, plan, levers, class tuning), `features/reflection-march.ts` (CPU twins),
      `features/reflections.ts` (sky cube source, march pass, planar fallback, driver, controller), pipeline
      `setReflections` / `reflections.attach`, the graphics settings' `reflections` step.
- [x] Reflective materials: `features/reflective-materials.ts` (authored table), `stack/material-reflection.ts`
      (term, program key, pre-pass marker), `ShapeMaterial` and `LightmappedMaterial` hooked.
- [x] Feature scene `?feature=reflect` with its frame check; `e2e/modern.ts --mixes` records a feature's check per mix.
- [x] Docs: `reflections.md` (status, "Reflective materials", "Reflections as built", r187 corrections, Covers),
      `quality-tiers.md`, `specs/game/scenes/validation.md`, `reflectionQuality.json` (`built`, measured cites).
- [ ] Validator verdict.

## Notes / evidence

- Runs: the oracle record is `work/t-459/run3.log` (final tree), frames, `check.<level>.json` and `perf.<level>.json`
  under `work/t-459/run3/feature-reflect/` (worktree `work/wt/modern-reflect`). Timings: `run2` (+0.02, +0.17, +0.38,
  +0.98 ms on minus classic, classic 0.358 ms) and `run3` on a busier desktop (+0.06, +0.27, +0.49, +1.26 ms, classic
  0.500 ms); the docs and the level file carry `run2`'s; the orchestrator's real-GPU timing settles it.
- Reflection data in the original: 136 of 138 converted DTS materials set `NeverEnvMap` (bit 64); the scan's script
  ran over `work/converted/data/shapes/**/*.glb` `extras.dts.dtsFlags`. Interiors: no environment-map field.
- three.js r187 behaviour found here: `PassTextureNode.clone()` builds `new PassTextureNode( passNode, value )`, dropping
  the uv, level and sampler flag, so `passTextureNode.load( coord ).level( l )` reads the wrong texel; the pass reads
  the pyramid through `textureLoad( texture, coord, level )` and keeps the pass node in the graph through its `size()`.
  The frame view's pyramid level (`features/frame-view.ts`) uses the same chain: worth a check by T-453's validator.
- TSL variables (`toVar`, `addAssign`) outside a `Fn` have no stack and are silently dropped (console: "No stack defined
  for assign operation"); hook code built at material-build time wraps them in `Fn`.
- The `e2e` dev config does not watch the worktree's files: restart the server after an edit when debugging ad hoc.

## Questions

- 2026-11-20, for the orchestrator: the reflective-material classes are this port's Modern look values (owner
  correction, 2026-11-20); the owner may want to review the table in `reflections.md` "Reflective materials".
- 2026-11-20: the march uses the first reflecting surface's height as its plane; a map with liquid at two heights
  reflects screen-space only on that one (the other falls back to its sky or planar fetch). A per-surface plane needs
  a water mask or a second pass.

## Attempt log

### Attempt 1 (re-architect, 2026-11-20)

- **Did:** see "Done when", plus the owner's addition of the same day (reflective materials, with the correction that
  the original's missing data must not leave them matte). Shared files touched (small, additive): `pipeline.ts`
  (`setReflections`, `reflections.attach/describe/tuning`, describe and resources entries, dispose),
  `graphics-settings.ts` (`setReflections?` on the target, the `reflections` step after `frame`), `graphics-levers.ts`
  (the `reflections` group), `features/pre-pass.ts` (normal target alpha = the reflective marker), `world/water.ts`
  (Classic node kept, `reflection` surface), `world/environment.ts` (`reflections` parts), `world/interior-materials.ts`
  and `shapes/node-materials.ts` (the material term and program key, registration), `scenes/match/world.ts` (one
  attach line), `world.test.ts` (fake), `validation/features/registry.ts` (one line), `e2e/modern.ts` (a feature's
  check per mix), `quality-tiers.md`, `specs/game/scenes/validation.md`, `reflectionQuality.json`.
- **Result:** oracle 1 PASS (`work/t-459/oracle1.log`, 13 tests); oracle 2 PASS (`work/t-459/oracle2.log`, 630 pass, 0
  fail; 2 errors from the missing `work/t-183` exe); oracle 3 PASS (`work/t-459/doc-links.log`); oracle 4 PASS
  (`work/t-459/run3.log`, `PASS modern summary: 10/10`, adapter `nvidia/ampere`). Frames viewed (`low.<level>.png`,
  `edges.<level>.png`): mirror images under the pole, box, sphere and pane at `medium` to `ultra`, the sky alone at
  `low`, no edge band, `medium`'s 12-step dither along the shore line.
- **Measured (2560x1440, RTX 3070, `?feature=reflect` pose `low`, GPU frame p50 on minus classic):** low +0.02 ms,
  medium +0.17 ms, high +0.38 ms, ultra +0.98 ms (reflections.md "Reflections as built"); in the level file's cites.
- **Bugs found on the way (fixed):** r187 `PassTextureNode.clone` drops uv/level/sampler (the pyramid read through
  `load().level()` returned the wrong texel and stretched reflections); TSL variables outside `Fn` dropped silently;
  the driver must run only inside the scene pass (the pre-pass builds the same materials); the 12-step linear march
  skipped the pole until a hit counts the depth the ray moved since the last sample.
- **Decisions to check:** screen-space on materials at `ultra` only (the page's `ssr()` row); lava does not reflect;
  the march's plane is the first reflecting surface's; the planar pass renders the whole scene but the water (no
  reduced layer); the sky cube refreshes every 30 frames by default; the reflective-material classes and amounts are
  authored look values (owner may review); the material term is added before the fog (shapes) or faded by the
  per-vertex haze (interiors).
- **Unverified (for the batch run):** the sinks (world_1, swamp, world_4, metalworld_2) at every level: the Classic sky
  box in the cube, acid on metalworld_2, lava kept plain on world_4, the interiors' plated metal and windows, bots in a
  match; the Classic suite and e2e (Classic paths keep their nodes and keys, not run); a level change back to Classic on
  the GPU and `renderer.info` back to baseline (only the Bun lifecycle and the GPU check at `classic` after other
  levels in one page); the allocation profile (the once-a-frame update allocates nothing by construction); temporal AA
  with the march (the reprojection uses the jittered projection); a map with liquids at two heights.
- **Next:** the validator.

### Attempt 2 (re-architect, 2026-11-20)

- **Did:** resolved the merge of `modern/ambient` into `modern/reflect` (10 hunks in `graphics-levers.ts`,
  `graphics-settings.ts`, `pipeline.ts`, `validation/features/registry.ts`, `world.test.ts`, `T-450`), keeping both
  sides; the `reflections` step now runs after `clouds` and `ambient` (features, frame, shadows, clouds, ambient,
  reflections, fog, resolve, lens). The reflections sample T-460's `skyCube` while Clouds quality is above `classic`
  (`skySource: 'modern'`, `publishedSkyCube`), the painted-sky cube otherwise; a Clouds change rebuilds them. Review
  points: `worn-metal` down to a faint rough sky tint (amount 0.02, roughness 0.95); lava's exclusion reasoned in
  reflections.md; `ultra` re-measured from per-pass timestamps and cut to scale 0.75, 96 iterations, planar 0.25
  (0.59 ms, from 1.13 to 1.35 ms); `frame-view.ts`'s pyramid view fixed for the r187 `PassTextureNode.clone` bug (the
  only other `.load().level()` reader; the rest read plain `texture()` nodes). The feature scene's dome steps aside for
  the Modern sky, and the mirror check reads red over green and blue (clouds beside the pole fooled the old measure).
- **Result:** tsc clean but for paraglide; Bun `src/render-kit src/scenes/match` 0 fail, `packages/graphics-presets` 0
  fail; doc-links PASS; smoke `work/t-459/run8.log` `PASS modern summary: 4/4` (ultra with Clouds high, and Clouds high
  alone), frame viewed: the clouds mirrored in the water, the pole and objects mirrored, the sphere showing the sky's
  horizon band (clouds too blurred at its size and roughness to read on it).
- **Unverified:** the five-level run on the merged tree (only `ultra` and the Clouds-high base ran), the sinks, the
  Classic suite.

### Wave-B fix (re-architect fix agent, 2026-11-20, worktree `work/wt/modern-fix-a`, base `2a2f85e`)

- **Black scene at `ultra` + TRAA or Ultra DoF: FIXED.** Reproduced on the world_1 sink (`work/t-450/fix-a/repro1-before`,
  `r+traa` luma 2.3); the new harness console showed 560 `Destroyed texture [2560x1440 RGBA16Float] used in a submit`
  errors. Cause: r187's reflector rendered the mirrored scene from its `updateBefore`, nested in the scene pass; once the
  temporal resolve rebuilt the scene pass's attachments the nested render kept submitting the destroyed colour texture.
  The planar render now runs at the top level in `beforeFrame` (reflector `updateBeforeType` none, every liquid surface
  hidden through `ReflectiveSurface.object`). That exposed a second fault: the screen-anchored HUD materials' MRT
  override compiled to an empty WGSL output struct in the reflector's target; they are hidden in the planar render
  (`hud-velocity.ts` `withoutScreenAnchored`). After: world_1, swamp, metalworld_2 at `r+traa`, `r+dof`, `r+traa+dof`
  drawn, console clean (`repro1-after3`, `repro1b-after`, `item1-before-after.png`). Every setting at `ultra` on world_1,
  swamp, metalworld_2 and iceland: `PASS modern summary 12/12` (`allultra2`, `allultra2-sheet.png`); iceland needed the
  probe GI sky fix (T-464 entry). Swamp at all-`ultra` is washed white: the clouds/fog defect another agent owns.
- **`medium` mirror 9 rows short: FIXED.** Cause: 12 equal steps put about one step in 24 rows; near the pole's top the
  step in front of the pole and the next one over the sky behind its top both miss. Added the silhouette-edge test (a
  step past the depth of the surface under the last step, over something farther, tests the one point where the ray met
  that depth) to `marchLinear` and the GPU march; CPU test "oracle 1 at `medium`" failed first (4 of 108 rows short for
  every jitter) and passes now. Feature check: `medium` run end 283 to 290 (predicted 292); all five levels and the CPU
  oracles 1 to 3 pass (`reflect-before`, `reflect-after`, `item2-medium-pole.png`).
- **Depth pyramid:** chain stops at a larger side of 8 (`pyramid-size.ts`): sum p50 0.287 to 0.268 ms (metalworld_2),
  0.282 to 0.268 ms (swamp) at the validator's max mix; the 0.24-0.85 ms level-11 spike does not occur on `2a2f85e`
  (0.006 ms), so it was not the 1x1 level.
- **Unverified:** the Classic suite and all-`classic` frame on this tree (Classic draws no reflections; the planar code
  only runs at `ultra`); a match; frame timing beyond the narrow runs.
