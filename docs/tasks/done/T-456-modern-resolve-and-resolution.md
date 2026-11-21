# T-456: Modern resolve and resolution (T-450 wave A)

- **Goal:** G1
- **Agent:** re-architect (phase worker); a separate re-architect validator judges
- **Oracle:** PASS when all of these hold, on one tree:
  1. `cd apps/game && bun test src/render-kit/stack/resolve-setup.test.ts src/render-kit/stack/resolution-controller.test.ts src/render-kit/stack/dynamic-resolution.test.ts src/engine/frame-limiter.test.ts src/engine/loop.test.ts e2e/modern-frames.test.ts`:
     0 fail. They pin the setup of every Anti-aliasing level and all-classic (= Classic: four samples, no stage, scale 1,
     no cap), TRAA to TAAU below output size, which values rebuild the graph, the RCAS amount to stops; the controller
     (dynamic-resolution.md oracle addition 1: down once per window to the minimum at 1.2x, up after three quiet windows
     at 0.5x, no change inside the hysteresis band, one two-step panic, the reversal guard, CPU-bound frames, the
     fallback undo); `resolveRenderScale` (oracle addition 4's unit half); the modes, Auto to Fixed, `forceStep`, an
     injected load and the trace; the Inspector GPU sample; the frame cap (60 on 144 Hz is 598 to 602 frames in 10 s,
     equal-to-refresh drops none, the 32 ms tick count within one of the uncapped run, stall restart); the edge measure.
  2. `cd apps/game && bun test src/render-kit src/engine`: 0 fail besides the worktree's missing-file errors that exist
     before this task (`work/t-183/botzin.patch.exe` absent from a phase worktree).
  3. `pnpm --filter @botzin/doc-links start check`: `PASS ... 0 broken`.
  4. One narrow real-GPU smoke, adapter not `swiftshader`, frames viewed by the worker:
     `cd apps/game && bun run e2e/modern.ts --scenes feature:resolve --poses front,grille --perf-frames 240 --port 4333 --mixes '<the eight mixes in the Attempt log>'`
     ends `PASS modern summary: 8/8`, and on its frames: every Anti-aliasing level above `classic` has fewer full jumps
     (`edgeStats`, luma step above 150) than `classic` on both poses; the `trace` mix (TAAU, Dynamic resolution on,
     Target fps 75, `dynamicResolution.loadMs` 16) ends below scale 1 with its scene pass at that scale and the canvas at
     2560x1440; the `cap` mix (Limit fps, Target fps 30) runs 30 fps within 5 %; the temporal mixes draw the scene
     pass once per frame (Inspector `scene` calls 1.00).
- **Attempts:** 2/3
- **Depends on:** T-453

## Objective

The Anti-aliasing, Target resolution, Dynamic resolution, Resample sharpness, Limit fps and Target fps settings reach the
frame: MSAA, FSR 1 with RCAS, SMAA (FXAA accepted), TRAA and TAAU in the `resolve` slot with jitter only inside the
pipeline's render, the render scale and its controller, and the frame cap in the engine loop, with all-classic today's
frame and graph.

## Done when

- [x] `resolve-setup.ts`: the setup of a mix (kind, samples, upscale, RCAS amount, scale mode, cap), the render-side
      TRAA-to-TAAU adaptation, `resolveRenderScale`.
- [x] `features/resolve.ts`: the temporal family (TRAA, TAAU, RCAS) and the spatial family (FSR 1, SMAA, FXAA) in the
      `resolve` slot, before bloom and the HUD overlay composite, around a reversible tone map; live RCAS amount and
      render scale; history kept across unrelated graph rebuilds.
- [x] `pipeline.setResolve`: samples in place (scene and additive pass), the stage swap with the old one freed after a
      frame, the scale applied at a frame boundary (scene, additive, pre-pass, scaled targets), refusals as error
      values, the scene pass once per frame with the temporal family; `describe().resolve` only away from Classic.
- [x] `resolution-controller.ts`, `dynamic-resolution.ts`: the controller, modes, signals (Inspector timestamps or the
      frame interval), levers `dynamicResolution.*`, the 600-frame trace in the perf snapshot.
- [x] `engine/frame-limiter.ts` and `loop.setFrameCap`, attached by the match definition.
- [x] Levers `dynamicResolution.*`, `resolve.*`, `resolveScene.panDegreesPerSecond`; feature scene `?feature=resolve`.
- [x] `e2e/modern.ts --mixes`, `--port`; `modern-frames.ts` `edgeStats`.
- [x] Level files: `built: true` for the six settings; measured costs in the cites.
- [x] Docs: `temporal-aa.md`, `dynamic-resolution.md` ("As built (T-456)", r187 corrections, Covers), `quality-tiers.md`,
      `frame.md`, `specs/game/scenes/validation.md`, `specs/game/scenes/match.md`, `specs/game/engine/engine-and-scene.md`,
      `architecture/levers.md`, T-450 log.
- [ ] Validator verdict.

## Notes / evidence

- Run: `work/t-456/smoke2.log` (in this worktree, `work/wt/modern-resolve/work/t-456/`), frames and `perf.<mix>.json`
  under `work/t-456/smoke2/feature-resolve/`. Adapter `nvidia/ampere`, `DYNAMIC-RANGE high=false`.
- **Edge measure** (smoke2/smoke3, sharpness levels 0.2 to 0.4 then; follow-up 1 raised them to 0.87, not re-run on
  the GPU; full jumps, front / grille): classic 36908 / 47275; low 13881 / 16611; medium 7920 / 7772; high
  7749 / 4237; ultra 19637 / 20442. Classic is already MSAA 4, so "off" here is Classic, not an aliased frame; the
  grille's alpha-tested holes are stair-stepped in Classic and smooth at every other level (viewed).
  Ultra stays above high because its RCAS amount (0.4) steepens edges again.
- **On minus off** (p50 GPU frame against classic 0.236 ms; the light scene keeps the GPU at low clocks, so these are
  indicative and written into the level files' cites as such): low +1.34 ms, medium +1.21, high +0.32, ultra +0.82. Per
  pass: FSR 1 EASU 0.37 to 0.73, RCAS 0.07 to 0.22, SMAA 0.55, TAAU 0.28, TRAA 0.46; the scene pass without MSAA 0.06 to
  0.11 against 0.17 with it.
- **Controller trace** (`trace` mix): 223 frames, 1 to 0.87 to 0.77 to 0.67, three `down` decisions, scene pass
  1715x964 under a 2560x1440 canvas.
- **Frame cap**: 30.0 fps at Target fps 30 (`cap` mix).
- **Found and fixed during the smoke**: with the temporal family the scene drew twice per frame (Inspector `scene`
  1.95 to 2.00), because r187's TRAA/TAAU `setup` builds the scene pass's textures into the materials that read their
  result and the scene pass updates per render call (`RENDER`). The second draw also zeroed velocity (previous = current).
  The temporal family now sets the scene and additive passes to `FRAME`; Classic keeps `RENDER`.
- **Observed, not fixed**: with a 3 degree per second pan, TRAA leaves a faint trail of the grille and wires over the
  uniform sky (`grille.ultrapan.png`, viewed), the ghosting `three-issue-31892` describes; `resolve.maxVelocityPixels`
  is the lever to tune it.

## Questions

- 2026-11-20, for the orchestrator: TRAA with a Fixed Target resolution below 1. Answered 2026-11-20: moved into the
  resolver as `traa-with-render-scale` (follow-up below).
- 2026-11-20, for the owner: the Resample sharpness scale. Answered 2026-11-20 (orchestrator): the RCAS linear scale,
  0.87 at the levels that upscale like the reference, monotonic (follow-up below).
- 2026-11-20, for T-457: bloom's `BloomNode` reads the scene pass's `emissive` texture in its own quad renders, so the
  same `RENDER` double draw may apply with bloom on (not measured here). Answered 2026-11-20: passed to T-457.

## Attempt log

### Attempt 1 (re-architect, 2026-11-20)

- **Did:** the code and docs in "Done when". Smoke command (oracle 4), mixes:
  `classic={}`, `low|medium|high|ultra={"antiAliasing":L,"resampleSharpness":L,"targetResolution":L}`,
  `trace={"antiAliasing":"high","resampleSharpness":"high","dynamicResolution":true,"targetFps":75,"levers":{"dynamicResolution.loadMs":16}}`,
  `cap={"limitFps":true,"targetFps":30}`,
  `ultrapan={"antiAliasing":"ultra","resampleSharpness":"ultra","levers":{"resolveScene.panDegreesPerSecond":3}}`.
- **Result:** oracle 1 PASS (`work/t-456/oracle1-tests.log`: 40 pass); oracle 2 PASS (`work/t-456/unit-tests.log`: 772 pass, 0 fail, 2 pre-existing missing-file
  errors; oracle 3 PASS (`work/t-456/doc-links-check.log`: 0 broken); oracle 4 PASS (`work/t-456/smoke2.log`: 8/8, numbers in Notes; rerun on the final tree after lint and format, `work/t-456/smoke3.log`: 8/8, same edge counts within a few percent, its GPU means swing 2 to 10x between runs at these low clocks, so the timings stay smoke2's p50s and stay indicative). The first smoke
  (`smoke1`) found the double scene draw and a wrong edge threshold (48, which counts edge length, not aliasing).
- **Unverified (for the batch run):** the convergence oracle (temporal-aa.md 1) and the 16x supersampled reference of
  2; velocity coverage per moving kind (3: skinned bots, projectiles, water, never measured); oracle additions 2 (the
  `forceStep` sizes in a browser), 3 (no leak over the six steps) and 5 (CPU-bound guard with a CPU delay) of
  dynamic-resolution.md; the sinks and a match at every level; the HUD overlay layers under the temporal family in a
  match (code reading only); the pyramid and pre-pass at a render scale below 1 (T-453 left the pyramid's resize path
  unverified); Modern to Classic restart memory (`renderer.info` back to baseline); timings at representative load;
  the Classic suite (all-classic draws no stage and touches no target by construction and test, not by a frame
  compare in this phase); the allocation profile (the per-frame path reads typed arrays and the Inspector's array
  without allocating, not profiled).
- **Deferred (brief):** the first-run tier choice and timestamp queries in production (ADR D).
- **Next:** the validator.

### Attempt 1, follow-up (re-architect, 2026-11-20, orchestrator answers)

- **Did:** (1) Resample sharpness on the RCAS linear scale: 0.87 (the reference's 0.2 stops, capture note p96) at
  every level, monotonic; cites in `resampleSharpness.json`, the conversion in `temporal-aa.md` and `quality-tiers.md`.
  (2) `traa-with-render-scale` moved into the resolver (`packages/graphics-presets/src/rules.ts`, report entry, test in
  `resolve-settings.test.ts`, rule row in `quality-tiers.md`); the renderer-side switch and `ResolveSetup.adapted` are
  removed. (3) Bloom's possible double draw left to T-457.
- **Result:** `cd packages/graphics-presets && bun test src` and the resolve-setup test: see the reply. No GPU run
  (orchestrator): the smoke's edge counts and costs were taken at the old sharpness values (0.2 to 0.4), so the ultra
  and high frames would sharpen more now; unverified.

### Validation (2026-11-20, Opus re-architect, wave A batch) - FAIL

- **Citations.** `doc-links check` 0 broken.
- **Oracle.** Mixes re-run (`work/runs/a5e707b-6c213380d4a427fa/modern-wave-a-resolve.result`): `PASS 8/8`; every level
  fewer hard edges than classic on both poses (front 36895 -> 25895 / 17083 / 12325 / 29583); trace 1 -> 0.67, scene
  1715x964 on 2560x1440; cap 30.0 fps; scene once per frame in every mix. Memory: ad-hoc on the world_1 sink
  (`work/t-450/wave-a/cycle-max.out`, `cycle-bisect.out`).
- **Frames.** `work/t-450/wave-a/sheets/resolve.png`, `resolve-pan.png` (no trail at 3 deg/s), `hud-radar.png` (HUD not
  jittered, sharpened or lensed under TRAA and max).
- **Diff.** Scope clean; frame cap leaves the clock (and so the tick count) alone; no per-frame allocation found.
- **Verdict.** FAIL. TRAA leaks on every switch on and back to classic: +1 render target, +2 textures, +44.2 MB at
  2560x1440 per round trip (`cycle-bisect.out` `traa` and `rtTraa`: +2, +4, +88473600 over two trips; every other wave A
  setting returns to 0); three wave-A-max trips: textures 137 -> 182 -> 226 -> 270 MB. Next attempt: free what the
  temporal stage builds when it is replaced or removed, oracle a Bun lifecycle test plus the round-trip memory read
  returning to base. Minor: `ultrapan`'s perf carries the `trace` mix's stale trace.

### Attempt 2 (re-architect, 2026-11-20, validator FAIL: TRAA leak)

- **Cause:** the RCAS stage after TRAA/TAAU was `sharpen(encode(node))`; r187 `sharpen` wraps a non-texture input in an
  `RTTNode` through `convertToTexture` (`SharpenNode.js:284`), and `SharpenNode.dispose` frees its own target, not that
  input (`SharpenNode.js:260-268`). The `RTTNode`'s render target has a depth attachment by default: one render target,
  a half-float colour and a 32-bit depth texture, 29.5 + 14.7 = 44.2 MB at 2560x1440, the validator's number. The
  same pattern sat in the FXAA/SMAA path without FSR 1 (unbuilt by any level). TRAA/TAAU, FSR 1, SMAA and RCAS free
  their own targets on `dispose` (`TAAUNode.js:670-681`, `FSR1Node.js:455-465`, `SMAANode.js:676`).
- **Did:** `features/resolve.ts`: every texture a node in the stage reads is made by the stage (`ownedTexture`,
  colour only, no depth, freed with the stage), never by a three.js node's own `convertToTexture`.
  `features/resolve.test.ts` (new): for TRAA, TAAU, FSR 1, FSR 1 + SMAA, SMAA and FXAA, every `RTTNode` reachable from
  the stage's graph is disposed on a rebuild with a new input and on dispose (it fails on the old code for TRAA and
  TAAU). `graphics-settings.test.ts`: a refused third step (shadows) with every target method present puts the frame
  and the features back last-first, never runs fog, resolve or lens, and applies no frame cap.
  `dynamic-resolution.ts`: a mode change starts a new trace (the `ultrapan` stale-trace note). T-457's `markFresh`
  checked: it holds no resource (a flag over the scene pass's `updateBefore`).
- **Result:** Bun `features/resolve.test.ts`, `graphics-settings.test.ts`, `dynamic-resolution.test.ts`,
  `resolve-setup.test.ts`: 30 pass, 0 fail; tsc clean but for the known paraglide errors. Real GPU (`work/t-456/cycle.ts`
  in this tree, own dev server on 4333, `?feature=resolve`, 2560x1440, nvidia/ampere; log `work/t-456/cycle.out`):
  baseline 1 render target, 3 textures, 42.19 MB; TRAA on 5 / 9 / 196.88 MB; five classic -> TRAA -> classic round
  trips each back to 1 / 3 / 42.19 MB; three classic -> TAAU with Dynamic resolution, `forceStep` 1 then 4 (scene pass
  2227x1252) -> classic, on 6 / 11 / 215.08 MB, each back to 1 / 3 / 42.19 MB; the `resources()` record equal to the
  baseline every time (programs excluded: compiled once and cached). `PASS resolve cycle summary: 8 round trips back to
baseline`.
- **Unverified:** the wave-A-max round trip on a sink (the validator's `cycle-max.js`), left to the batch re-run.

### Validation (second pass) (2026-11-20, Opus re-architect, df026f6) - PASS

- **Oracle.** Ad-hoc, world_1 sink, real GPU (`work/t-450/wave-a/p2/cycle-max.out`): three wave-A-max round trips,
  renderTargets 14 -> 47 -> 14 and texturesSize 137.38 -> 783.6 -> 137.58 MB each time, programs 56 back to 56; the
  +4 small textures (0.19 MB) after the first switch, flat afterwards, are the base batch's known residue. The
  middle-step refusal test (`a refused middle step puts the earlier steps back last-first and never runs the later
  ones`) and `features/resolve.test.ts` pass; `tsc` clean. `p2-max.result` PASS 12/12 at TRAA.
- **Diff.** `features/resolve.ts` owns every texture its nodes read (`ownedTexture`, no depth), freed with the stage.
- **Verdict.** PASS.
