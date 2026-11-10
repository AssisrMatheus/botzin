# T-199: Sun flare quad shows as a light rectangle at a low sun

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when, on `?map=iceland` (sun elevation 15), no hard-edged light rectangle from the sun flare is
  visible (frame beside `work/t-185/original/frames/snow-real.png`, viewed, 95%), the flare's size, fade and
  occlusion follow the original's flare code at every elevation (cited; T-110), world_1's flare is unchanged
  (Classic 10/10), and `test:e2e`, `test:e2e:mvp` 7/7 twice and the completion line pass (orchestrator runs the suites).
- **Attempts:** 1/3
- **Depends on:** T-193

## Objective

The sun flare draws without a visible quad outline at the snow map's low sun, as in the original.

## Done when

- [x] Cause found and cited (port `sun-flare.ts`, the original's flare code)
- [x] Fixed; frame viewed beside the original's
- [x] Suites pass (orchestrator)

## Notes / evidence

- Found by T-193 (2026-11-09): on `iceland` a lighter rectangle sits in the sky right of the mountain, about x 575-820,
  y 260-350 of `work/t-193/frames/iceland.png`. It is the sun flare's quad (`sun-flare.ts`, T-110): its projected
  outline matches the box and it moves with the camera. iceland's sun is at elevation 15 (world_1: 25); the flare code
  is unchanged (`docs/research/second-map.md`, "Renderer environment (T-193)").

## Questions

## Attempt log

### Attempt 1 (2026-11-09, re-analyst)

- **Cause.** Not the texture (`corona` edges are at most 4/255, checked in the PNG and the converted `.webp`), size, UVs,
  fog or depth. The flare used three's `AdditiveBlending`, whose alpha term is `One, One` (three r186
  `WebGPUPipelineUtils.js`, `_getBlending`), so it added 1 to the frame's alpha. The sky's fog bans blend alpha with
  `SrcAlpha, OneMinusSrcAlpha` (`sky.ts:161-163`, `blendSrcAlpha` unset), which leaves the alpha at `1 - a + a^2` over
  the hazed skybox; the canvas is composited premultiplied (`WebGPUBackend.js:354`). Inside the quad the haze turned
  opaque, around it the page still showed through: the box. At iceland's sun (elevation 15) the quad overlaps the hazed
  skybox mountains; at world_1's (25) it stays over open sky. The original's blend mode 0 is `GL_SRC_ALPHA, GL_ONE`
  (`fxSunLight.cc:1785`, binary `bin:0x5004e0`, T-110) and its back buffer reaches the screen opaque (no box in
  `work/t-185/original/frames/snow-real.png`), so only the colour term is the original's.
- **Proof of the mechanism.** `work/t-199/frames/iceland-whitebg.png` (same run, page set white): only the haze band
  lightens ((960, 300): 172 to 231); sky and terrain do not.
- **Fix.** `apps/game/src/renderer/sun-flare.ts`: `CustomBlending`, colour `SrcAlpha, One` (unchanged), alpha `Zero, One`
  (destination kept). Size, depth test, depth write, fog and the Rust rule untouched. New test
  `apps/game/src/renderer/sun-flare.test.ts` (blend factors, depth state, the size rule, no draw at size 0).
- **Frames.** `work/t-199/frames/iceland-before-after-original.png` (T-193 before, after, original): the box is gone,
  viewed. `iceland-cam-a.png`: the old left edge at x 396 (+12 to +23) is gone, inside and outside agree within 10.
  `world_1-cam-a.png` against T-193's: the sun region is identical; only the moving blimp and sign differ
  (`world_1-cam-a.diff.png`). Capture script `work/t-199/capture.ts`.
- **Checks.** `bun test src/renderer` 279 pass 0 fail (with agent-browser on PATH; without it `loaded-world.test.ts`
  fails as in T-193 and leaves its dev server running, two killed). `pnpm typecheck` (game) clean, eslint on both files
  clean, Prettier clean. `bun run e2e/classic.ts --rows 2`: 1/1 PASS (`work/t-199/classic-row2.txt`).
- **Open, outside this task's paths.** The haze band itself shows darker than its colour wherever the frame's alpha is
  below 1 (at (960, 300) the port is 172, the original 196), on both maps. Fix in the bans (`blendSrcAlpha Zero`,
  `blendDstAlpha One`) or an opaque canvas; it changes world_1's look, so it wants its own task and a Classic re-check.
- **Result:** READY FOR SUITES (orchestrator runs `test:e2e`, `test:e2e:mvp` twice, the completion line).

- **Orchestrator review (2026-11-09): PASS.** Suites (`work/s-0109n/`): Classic 10/10, e2e exit 0 (54 frames, 99.3 KB), MVP 7/7 twice, presets PASS, `waiting-camera` 6/6, lint and format exit 0; typecheck first failed on a T-198 rustdoc link to a private item, fixed, then typecheck and test exit 0 (`completion2-*.log`). Done.
