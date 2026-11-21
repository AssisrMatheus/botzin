# T-453: Modern frame backbone (T-450 base phase 3)

- **Goal:** G1
- **Agent:** re-architect (phase worker); a separate re-architect validator judges
- **Oracle:** PASS when all of these hold, on one tree:
  1. `cd apps/game && bun test src/render-kit/stack/frame-setup.test.ts src/render-kit/stack/pipeline-frame.test.ts src/render-kit/shapes/node-materials.test.ts`:
     0 fail. They pin which pieces each resolved mix builds (all-classic: none; Shadow quality above `classic`: the
     real-time model; the pre-pass at its largest consumer's scale; the pyramid only for `screen-hiz`/`screen+planar`;
     velocity for temporal AA or motion blur; all-ultra: all), that all-classic leaves the pipeline's description,
     owned resources, scene lights and material versions untouched, that a full mix and back to classic three times
     restores the Classic description, resources, light order and intensities, the pre-pass and pyramid lifecycles, the
     debug-view refusals, and the shape program key (Classic's own while baked, `:realtime` once real-time).
  2. `cd apps/game && bun test src/render-kit src/scenes/match/shape-loaders.test.ts`: 0 fail (nothing around the
     changed materials, scene pass and lighting regressed).
  3. `pnpm --filter @botzin/doc-links start check`: `PASS ... 0 broken`.
  4. One narrow real-GPU smoke, `apps/game/e2e/modern.ts`, world_1 sink, pose `bot`, `--no-triggers --perf-frames 120`,
     2560x1440, adapter not `swiftshader`:
     - all-classic, ending `PASS modern summary`: its `bot.png` against the frame taken before this task (T-452's
       `work/runs/578ed60-c7810f4c64ab058a/modern/sink-world_1/bot.png`) with `frame-compare compare --tolerance 0`:
       every pixel outside the animated parts (the idle bot, the blimp and its exhaust, the water's waves, the radar
       frame, the Inspector FPS widget) identical, judged on the `--diff` image;
     - the mix `{"shadowQuality":"low","aoQuality":"medium","reflectionQuality":"high","motionBlur":0.5}` at the
       default sun and with `sky.azimuthOffset` 120, each ending `PASS modern summary`: the worker views both frames
       and the sun visibly relights the terrain, the shapes and the bot (`frame-compare region` means move on each);
     - the same mix with `frame.view` `pyramid`: `perf.json` lists the `pre-pass` render and one `depth-pyramid.<n>`
       compute per level, and `pipeline.frame.depthPyramid` has the pre-pass size and its full level count. The
       harness's "drawn" check does not apply to a debug view (most of a depth view is dark) and reads FAIL there.
- **Attempts:** 1/3
- **Depends on:** T-452

## Objective

The Modern frame's shared structure that every wave-A/B/C feature plugs into: the scene pass with its MRT attachment
sets, the depth and normal pre-pass, the min/max depth pyramid, a typed registry of those inputs, and the real-time
lighting model in every lit material, each built only when a resolved setting consumes it, so all-classic is today's
frame and graph.

## Done when

- [x] Scene pass: HDR half-float as before, named `scene`, MRT `output` plus `emissive` and/or `velocity`, one MRT node
      per set, a dropped set's render objects released after a frame (`features/scene-pass.ts`, `render-objects.ts`).
- [x] Pre-pass (`features/pre-pass.ts`) and depth pyramid (`features/depth-pyramid.ts`), from the resolver's
      `prePass.scale` and `depthPyramid`, published in `pipeline.frameInputs` (`frame-setup.ts`).
- [x] Real-time lighting model (`lighting.model: realtime`): terrain, shapes, bots and other dynamic shapes, interiors
      with and without atlases; sun from the `sky` levers; hemisphere ambient; baked terms off (`scene-lighting.ts`
      `setModel`, `realtime-lambert.ts`).
- [x] The graphics controller applies the frame with the features in one transaction (`graphics-settings.ts`).
- [x] `frame.view` / `frame.viewLevel` debug levers; `sky.groundShare` lever.
- [x] Docs: `frame.md` "The frame backbone as built" with `Covers`; `lighting-shadows.md`, `global-illumination.md`,
      `quality-tiers.md`, `specs/game/scenes/validation.md`, `architecture/levers.md`.
- [ ] Validator verdict.

## Notes / evidence

See the Attempt log; run outputs under `work/t-453/`.

## Questions

None.

## Attempt log

### Attempt 1 (re-architect, 2026-11-20)

- **Did:** `frame-setup.ts` (which pieces a resolved mix builds, from `lighting.model` and the derived `prePass.scale`,
  `depthPyramid`, `scenePass.velocity`; the typed frame inputs registry); `features/pre-pass.ts`,
  `features/depth-pyramid.ts` (a `Node` with `passTexture`, one TSL compute per level over a mip-levelled `rg32float`
  storage texture, read-only/write-only single-mip bindings as r187 `VXGIVolume.js`), `features/frame-view.ts`,
  `features/render-objects.ts` (the T-374 render-object release, shared); `scene-pass.ts` generalised from `emissive` to
  attachment sets (`velocity`), named `scene`; `pipeline.setFrame`, `frameInputs`, `setFrameView`, describe and
  resources listed only away from Classic; `graphics-settings.ts` applies the frame in the features' transaction (a
  refused frame puts the features back); `realtime-lambert.ts` and `scene-lighting.ts` `setModel` /
  `trackModelMaterial` (hemisphere ambient in the scene only while real-time, Classic `AmbientLight` kept at 0 so the
  Classic light order returns; sun and hemisphere at intensity pi); `ShapeMaterial` and `LightmappedMaterial` build the
  Lambert while real-time with a `:realtime` program key; levers `frame.view`, `frame.viewLevel` (bound with
  `graphics`) and `sky.groundShare`. Test fixtures of three suites gained the two lighting methods. Docs: `frame.md`
  ("The frame backbone as built", Covers, r186 line citations corrected to r187), `lighting-shadows.md`,
  `global-illumination.md`, `quality-tiers.md`, `specs/game/scenes/validation.md`, `architecture/levers.md`, T-450 log.
- **Result:** oracle 1 PASS (`work/t-453/oracle1-tests.log`: 17 pass); oracle 2 PASS (`work/t-453/unit-tests.log`: 516
  pass, 0 fail); oracle 3 PASS (doc-links `0 broken`); oracle 4 PASS, adapter `nvidia/ampere`, logs
  `work/t-453/{classic,lit,relit,pyramid}.log`, frames and `perf.json` under `work/t-453/<run>/sink-world_1/`:
  - all-classic: `PASS modern summary` (luma 130.1, as T-452's); against T-452's frame 98.32 % of pixels identical at
    tolerance 0, mean bias 0.0, every differing pixel on an animated part (`work/t-453/classic-vs-t452-diff.png`,
    viewed; `work/t-453/compare.log`). Classic GPU 0.36 ms (T-452: 0.40 ms); the scene pass's Inspector row is now `scene` (T-452: `Scene`).
  - real-time mix: `PASS` both; frames viewed: the terrain, the tusks, the rock dome, the canyon and the bot shade by the
    sun, and the 120 degree turn relights each (region luma, default to turned: bot 108.0 to 80.4, tusk 162.3 to 113.2,
    foreground terrain 47.8 to 54.6, dome 153.6 to 177.0, canyon 109.1 to 99.7; `work/t-453/compare.log`).
  - pyramid view: `pre-pass` 0.048 ms and `depth-pyramid.0` to `.10` (11 levels at 1280x720, scale 0.5 of 2560x1440)
    0.15 ms together in `perf.json` (`work/t-453/perf-summary.log`); frame viewed (min red, max green, dilated at the
    silhouettes as a conservative pyramid should be).
- **Unverified (for the batch run):** other sinks, poses, the feature scene and a match; the Classic suite and the e2e
  `materials`/`presets` checks (the render-object release is now shared and keyed by any stale MRT node, `presets.ts`
  (2) covers it); restart memory and `renderer.info` back to baseline after Modern to Classic on the GPU (only the Bun
  lifecycle tests ran); velocity values (never viewed; skinned bots); the `normal`, `depth` and `velocity` views on the
  GPU; interiors with lightmap atlases in the real-time model (compiled and in the sink, not inspected one by one);
  whether the pre-pass still compiles each material's lighting (frame.md `HYPOTHESIS`, left to T-454); the pyramid's
  resize path (dynamic resolution) and its cost at 1:1 scale; the real-time look values (intensity pi, `groundShare`
  0.5) against the reference frames; the allocation profile.
- **Decisions to check:** the pyramid is `rg32float`, not RG half-float (no `rg16float` storage format; far-depth
  precision); a setting whose feature is unbuilt (AO, reflections) still creates its pre-pass/pyramid, idle until read;
  Shadow quality above `classic` is applied (real-time model) while reported `not-built`; terrain in the real-time
  model uses its existing lit material and so loses the Classic projected shadows until T-454; particles, water,
  foliage and sky stay unlit; water specular still follows the mission sun, not the `sky` levers; a debug view keeps
  the frame in the graph (added times zero) so the scene pass is still timed; the scene pass is now named `scene` in the
  Inspector in Classic too (a label only).
- **Pre-existing, not this task:** `src/debug/dev-inspector.test.ts` fails on `scenes/match/validation/feature.ts`
  importing the inspector (T-452, commit 0f19a91); the paraglide typecheck errors of the sparse worktree.
- **Next:** the validator; then wave A (T-454 to T-457) reads `pipeline.frameInputs`.

### Validation (2026-11-20, Opus re-architect) - PASS

- **Citations.** r187 facts checked in the installed three 0.187.0: `VXGIVolume.js:28` `MipStorageTexture3DNode`,
  `GTAONode.js:304` `passTexture`, `TempNode.js:10` deprecated, `PhongLightingModel` diffuse path; WebGPU core storage
  formats have `rg32float`, not `rg16float`, so the `rg32float` pyramid is right. `doc-links check` `PASS ... 0 broken`;
  `refs .../depth-pyramid.ts` lists `frame.md` Covers.
- **Oracle.** Tests: `bun test src/render-kit src/scenes/match/shape-loaders.test.ts ...` all pass for this task's files
  (the 2 fails are T-452's). Batch runs: `work/runs/1bc0cc2-9820a485f10c6f9a/modern-batch-classic.result` (15/15) and
  `modern-batch-realtime.result` (`PASS modern summary: 3/3 checks`, world_1 sink, mix shadowQuality low, aoQuality
  medium, reflectionQuality high, motionBlur 0.5, nvidia/ampere), valid for the clean tree.
- **Frames.** Viewed the real-time `bot` and `overview` frames: terrain, tusks, dome, bot and interiors lit by the sun;
  nothing black. In that mix `perf.json` lists no `pre-pass` or `depth-pyramid` pass: unread pieces stay idle, and the
  live match shows `aoQuality`/`reflectionQuality` alone allocate nothing (`work/t-450/cycle2.out`).
- **Diff.** No per-frame allocation added to the canvas path (pyramid `updateBefore` iterates kernels, rebuilds only on
  resize; pre-pass, setFrame and setModel run at frame boundaries). `REALTIME_GROUND_SHARE` 0.5 is labelled a look value
  and `HYPOTHESIS`; intensity pi is derived (Lambert divides by pi). Switch away and back: programs, render targets and
  uniform buffers return to baseline over 3 cycles; +4 textures (0.19 MB) after the first real-time switch, flat after.
- **Verdict.** PASS. Classic frame vs 1ac58c6: no frame at 1ac58c6 exists and the Classic suite was out of this batch's
  brief; the closing Classic suite is the binding check.
