# T-091: Renderer pipeline ready for shadows, god rays, bloom/HDR and volumetrics

- **Goal:** G1
- **Agent:** re-architect (ADR), then re-analyst (seam changes)
- **Oracle:** PASS when (1) an ADR, accepted by an independent `re-architect` review, defines the renderer pipeline
  seams that let real-time shadows, god rays, bloom with HDR, and fog/volumetrics be added after the MVP without
  rewriting existing passes (for example: an HDR-capable linear render target with explicit tone mapping and output
  colour space, a TSL post-processing chain with ordered, toggleable passes, a light/shadow abstraction that the
  original's lighting maps onto, and fog expressed as a replaceable TSL node), citing the three.js WebGPU/TSL APIs it
  relies on; (2) the current renderer is checked against the ADR, and any seam it lacks is added with the original
  look unchanged: the T-084 material audit still passes, the T-087/T-089 reviewers' comparison is unaffected, and a
  test asserts the pipeline exposes the seams (pass list, HDR target, tone-mapping stage, fog node hook) with no
  effect enabled; (3) `pnpm --filter @botzin/game test` and `test:e2e` pass.
- **Attempts:** 2/3
- **Depends on:** T-084 (done), T-087, T-089 (open, renderer files).

## Objective

Owner, 2026-10-30: the MVP renders the original's look (not necessarily its implementation), built so real-time
shadows, god rays, bloom and HDR, and fog and volumetrics can be added after the MVP.

## Done when

- [x] ADR accepted by independent review (ADR 0015, 2026-10-30)
- [ ] Seams present and tested with no effect enabled; look unchanged; tests pass

## Notes / evidence

`docs/requirements.md` G1; ADR 0002; `docs/specs/game/shell.md`; `docs/research/sky-water.md`.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-architect (part 1, ADR)

- **Tried:** Read G1, ADR 0002, the shell spec, `research/sky-water.md` and the renderer. Checked the three r186 APIs
  against `apps/game/node_modules/three` (0.186.1). Wrote [ADR 0015](../../adr/0015-renderer-pipeline-seams.md)
  (Proposed): one `RenderPipeline` (not the deprecated `PostProcessing`), `pass()` as the linear half-float HDR
  target, ordered stages in fixed slots (`scene`, `volumetrics`, `godrays`, `bloom`, `output`, `display`) with
  `outputColorTransform = false` and an explicit `renderOutput`, identity tone mapping for the MVP, one scene-lighting
  object with a single sun and a `setShadows` seam, and one `FogModel` shared by the scene, water and sky.
- **Oracle:** (1) PENDING: needs an independent `re-architect` review of ADR 0015. (2), (3) not started.
- **Learned:** r186 ignores `Material.toneMapped`, so tone mapping is whole-frame and the `toneMapped = false` on sky
  and water does nothing. Godrays need shadows on. Today's lights don't come from the mission's `Sun`
  (`world_1.mis:49-58`), and the water reads a second sun direction.
- **Next (part 2, re-analyst; start after ADR 0015 is Accepted and after T-087/T-089 stop editing `water.ts`,
  `sky.ts`, `world-fog.ts`, or coordinate paths). Gaps, by file and function:**
  1. `match-engine.ts` `draw` and `readFrame`: call `renderer.render(scene, camera)` directly. Add
     `renderer/pipeline.ts` (`createMatchPipeline(renderer, scene, camera, lighting)` → `render`, `setStage`,
     `describe`, `dispose`) and call it from both. `readFrame` renders the pipeline into the readback target; check
     the `SRGBColorSpace` target is not encoded twice.
  2. `webgpu.ts` `createWebGpuRenderer`: tone mapping, exposure, output colour space and `outputBufferType` are
     implicit defaults. Set them explicitly (`NoToneMapping`, 1, `SRGBColorSpace`, `HalfFloatType`).
  3. No stage list and no explicit output stage. `pipeline.ts` holds the fixed slot order, toggling, and rebuilds
     `outputNode` with `needsUpdate`. No effect is implemented; every optional stage is absent or disabled.
  4. `match-engine.ts` scene setup (around lines 289 and 310): a hard-coded `DirectionalLight` and `HemisphereLight`.
     Move them into `renderer/scene-lighting.ts` (`createSceneLighting`), keeping today's values so the look
     doesn't change. Expose `sun`, `register` and `setShadows(false)`. Water keeps `WORLD_1_SUN.direction` for now
     (aligning the two suns changes the look; see the follow-up).
  5. No caster or receiver registration: terrain mesh, `match-statics.ts`, `match-model.ts` (bots, weapons) and
     projectiles. Register through the lighting object with shadows off.
  6. `world-fog.ts` `createWorldFog` returns a finished `fog()` node; `water.ts` pass 6 duplicates the haze. Export a
     `FogModel` (`factor(distance)`, colour, parameters) plus `installFog(scene, model)`; have water pass 6 call
     `factor` (same formula, so the pixels stay the same). Sky bans keep their own alpha for now; note it.
  7. `match-engine.ts` debug object (beside `materialAudit`): add `pipeline()` → `describe()`.
  8. Tests: a Bun unit test of the slot order and toggling in `pipeline.ts`, kept free of three where possible, and an
     e2e check (`apps/game/e2e/`) that `describe()` reports every stage disabled, `HalfFloatType`, `NoToneMapping`,
     `srgb`, fog installed and shadows off.
  - **How to show the look is unchanged (mechanical):** before the change, read back `?match` at a fixed tick with
    the camera and manual clock fixed (`readFrame`) and save it under `work/t-091/`. Repeat after the change. PASS
    when the two are identical or differ by at most 1 LSB per channel. With the T-084 audit unchanged, this carries
    the T-087/T-089 verdicts over. Record the diff stats.
  - **Out of scope (follow-up task to create):** light from the mission's `Sun` (colour, ambient, direction), one
    sun for the water too, and decide whether to port the baked terrain lightmap `world_1_sl.png`, checked by a
    comparison against the original.

### Review note: 2026-10-30, independent re-architect (oracle part 1)

- **Oracle (1): PASS.** ADR 0015 is Accepted. Every cited r186 API was checked against `apps/game/node_modules/three`
  0.186.1. Details are in the ADR's "Review, 2026-10-30" section.
- **Required change to part 2's look check (replaces "How to show the look is unchanged" above).** Today's
  `readFrame` renders into an 8-bit sRGB target without MSAA, so it never read the half-float MSAA path that `draw`
  displays. A before/after diff of it would fail at MSAA edges and blends even when the screen is unchanged.
  - **Baseline:** read the displayed path with `renderer.setOutputRenderTarget(t)` + `setRenderTarget(null)` +
    `render(scene, camera)`, where `t` is an 8-bit `NoColorSpace` target.
  - **After:** `readFrame` renders the pipeline into an 8-bit target that is **not** `SRGBColorSpace`. Otherwise the
    frame is encoded twice.
  - **PASS:** at most 1 LSB per channel on every pixel, with no edge mask. Record the max, the mean and the count of
    differing pixels under `work/t-091/`.
  - **Re-run** `e2e/match.ts` `inspect()` after the change, and do not edit its thresholds.
- **Cost:** no extra pass on mobile. Today's path already uses a half-float MSAA target plus an output quad.
- **Shadows:** whoever enables shadows later sets `material.needsUpdate` when `setShadows` flips `shadowMap.enabled`.
- Part 2 is unblocked once T-087/T-089 stop editing `water.ts`, `sky.ts` and `world-fog.ts`. Use the oracle above.

### Attempt 2: 2026-10-30, re-analyst (part 2, seams)

- **Tried:** Read the ADR (incl. the readback amendment), the gap list and the review note. Captured the baseline first
  (old renderer, plus one temporary debug seam `match.capture(seconds)` that renders through
  `setOutputRenderTarget(t)` + `setRenderTarget(null)` + `renderer.render` into an 8-bit `NoColorSpace` target), then
  added the seams: `renderer/pipeline-stages.ts` (pure ordered stage list), `pipeline.ts` (`createMatchPipeline`:
  `RenderPipeline`, `pass()`, `outputColorTransform = false`, `renderOutput`, `addStage`/`setStage`/`describe`/`dispose`),
  `scene-lighting.ts` (one sun + ambient, `register`, `setShadows`, today's values as `MATCH_LIGHTING`),
  `world-fog.ts` (`createWorldFogModel`, `installFog`; `worldFogFactor` kept), `webgpu.ts` (`OUTPUT_SETTINGS` set in code,
  `outputBufferType` explicit). `water.ts` pass 6 calls `fog.factor` (duplicate formula removed); `environment.ts` takes the
  model. `match-engine.ts`: `draw` and `readFrame` call `pipeline.render()`, `readFrame` targets an 8-bit non-sRGB
  texture, bots, projectiles, terrain and statics are registered, debug seams `pipeline()`, `pipelineProbe()`, `capture()`.
  Tests: `pipeline-stages.test.ts`, `pipeline-seams.test.ts` (source scan), and `e2e/materials.ts` checks 6 (live
  `describe()` with every optional stage off, half-float MSAA target, `NoToneMapping`, `srgb`, fog, one sun, shadows off,
  and a probe stage toggled on/off on the real renderer). Harness: `e2e/readback.ts`. Spec: `docs/specs/game/shell.md`
  "Render pipeline".
- **Oracle:** (1) PASS (Attempt 1 review). (2) readback PASS, both views, 1280x720, bit-identical baselines across two
  sessions: `shot` (tick 234) max 1 LSB, mean 8.4e-5, 309 channels (all by 1) in 309 pixels of 921,600 differ, 0 pixels over 1;
  `tick0` (river in view) max 1, mean 1.0e-4, 367 pixels differ, 0 over 1. First-draw frames also within 1 LSB
  (`baseline-1` against `after-1`: max 1). Files and provenance under `work/t-091/` (`provenance.md`, `diff-*.json`).
  The T-084 material audit checks all pass in `test:e2e` and in `loaded-world.test.ts`; `e2e/match.ts` `inspect()`
  passes unedited (bots drawn: `changed` 3477). (3) `pnpm --filter @botzin/game test`: 121 pass. `test:e2e` (two runs, `work/t-091/e2e-after*.log`): 65 checks ok, 1 FAIL in both, the load-bound real-time check below, so (3) is NOT yet PASS: it needs a rerun on a quiet machine or a real GPU.
- **Learned:**
  1. `PassNode.updateBeforeType` is `FRAME`: three renders a pass once per animation frame (`nodeFrame.frameId` moves
     in the animation loop). A readback in the same animation frame as a screen draw showed the screen's stale scene (the
     first capture showed the previous tick's camera). Fixed in `pipeline.ts` with `NodeUpdateType.RENDER`. Without it,
     `inspect()`'s second `readFrame` could have been stale too.
  2. In both paths the first draw after a state change shows the skinned bots one animation frame late (3235 pixels around
     the bot); frames 2 and 3 are bit-identical. The look check therefore uses the third draw (documented in the spec).
  3. The water camera view is not in the `shot` view; a second `tick0` view covers the river and the water's fog change.
  4. The scene fog used `visibleDistance` and the water `visibleDistance * visibleDistanceMod`; the mod is 1, so the model
     takes the unmodded value and the pixels are the same. A future change of the mod must be made in the model.
  5. Timing check `e2e/match.ts` "real time drives the fixed 32 ms loop" is load-bound: the loop caps a frame at 250 ms, so
     it needs more than 8 fps. The machine had load average 40 to 80 (other agents' Chrome sessions) with a software GPU:
     measured with `?legacy` (a temporary direct `renderer.render` switch, removed) 0.85 to 0.98 fps against 0.61 to 0.73
     with the pipeline, back to back. Both are far below 8 fps, so the failure is the environment (`HYPOTHESIS`: it passes
     on a real GPU). The pipeline costs about a quarter more per frame on this software path; no GPU number was taken.
- **Next:** T-087/T-089 reviewers may rely on the look being unchanged (max 1 LSB). Follow-up (orchestrator to create, from
  the ADR): T-093 light from the mission's `Sun`; one sun for the water; the sky bans calling the fog model.

## Closed (2026-10-30, orchestrator)

PASS. (1) ADR 0015 Accepted by independent review. (2) Seams present with no effect enabled; readback max 1 LSB, 0
pixels over (`work/t-091/`). (3) `pnpm --filter @botzin/game test` 121 pass; `test:e2e` `PASS game e2e` on the
orchestrator's re-run once stale agent-browser Chrome sessions (load average ~60) were killed; the attempt's single
timing failure was host load, as the worker suspected.
