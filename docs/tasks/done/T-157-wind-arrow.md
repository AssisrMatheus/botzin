# T-157: Wind arrow as the original's GuiWindHud draws it

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. `GuiWindHud` (`bz-rtti.txt:139`) is decompiled with REA. Its render and update code is cited in `docs/research/play-gui.md`: how `windarrow.dts` is posed (wind vector, camera or control-object yaw, `cameraRot "0.76 0 0"`, `cameraZRot`, `client/ui/playGui.gui:312-326`), where the wind direction comes from on the client (HYPOTHESIS today: `Sky.windVelocity` ghosted under `WindMask`), and when it updates. This answers whether the arrow is world-fixed or turns with the camera.
  2. The Classic HUD draws the converted `windarrow.dts` (dev-only asset, INV-ORIGINALS-002) at 707,389, 81x81, with the original's tilted view and the recovered rotation formula, replacing T-141's SVG stand-in. GPU resources are owned and disposed, nothing is allocated per frame, and the values are levers.
  3. A Bun test checks the arrow's rotation for several wind and camera headings against the recovered formula. The speed text keeps `mCeil(ST*3.6*2)` KM/H (`client/game.cs:44-52`).
  4. Frames at two camera headings are saved as PNG under `work/t-157/` for orchestrator inspection. `test:e2e`, `test:classic` 10/10 (re-bless only with a stated reason) and the completion line all pass.
- **Attempts:** 1/3
- **Depends on:** T-141, T-151

## Objective

The owner reports (2026-11-07) that the wind arrow does not follow the camera, and asks how the original did it. The port's arrow is a screen-space SVG stand-in fed only the world wind vector (`PureClassicHud.tsx:63-64`, `:170-180`). The original renders a 3D arrow model whose rotation code has not been recovered.

## Done when

- [x] Oracle items 1-3, and the frames of item 4 (`work/t-157/frame-{north,east,south,west}.png`, `arrow-crops.png`)
- [ ] Item 4's checks green: `test`, `typecheck`, `format:check` and the game lint pass; `test:e2e` and `test:classic` fail only in rows that T-154's uncommitted trajectory aid breaks (evidence in the attempt log). Rerun when it lands

## Notes / evidence

The orchestrator's lookup, 2026-11-07: no script feeds camera or player yaw to the arrow, which points to a world-fixed arrow. The binary decides.

## Questions

## Attempt log

### Attempt 1: 2026-11-08, re-analyst (Sonnet)

- **Tried:** decompiled `GuiWindHud` (REA/Ghidra on `work/unpacked/botzin.patch.exe`, vtable `bin:0x72c7cc` diffed against `GuiTSCtrl`'s
  `bin:0x73afec`: overrides `onWake` `0x4e9610`, `processCameraQuery` `0x4e8dd0`, `renderWorld` `0x4e8f60`; `renderWorld` is not a Ghidra function,
  so it was read from the disassembly, and its callees `0x40690b`, `0x40db8e`, `0x40cf68`, `0x40f975`, `0x488180` with REA). Ported the pose rule and the
  draw into the Classic HUD; recorded everything in `docs/research/play-gui.md` "The wind arrow (T-157)".
- **Finding:** the arrow **turns with the camera**. `V = (x . w, y . w, 0)` normalised, with `x`, `y` the control camera's columns
  (`getControlCameraTransform`, inverse of its rotation) and `w` the client `Sky::windVelocity` (`Sky + 0xed8`); matrix = `createOrientFromDir(V)`; the
  view itself is a fixed camera (`Rz(0) Rx(0.76)`, eye `-0.23` along its Y, FOV 0.8975714, near 0.01, far 100). A wind shorter than 0.01 keeps the last
  direction (function-static, starts `(0, 1, 0)`). `GuiWindHud` is Botzin's own class (not in `vendor/tge14` or MBG); `createOrientFromDir`,
  `mulV`, `m_point3F_normalize` are stock.
- **Changed:** `renderer/wind-arrow-pose.ts` (+ `.test.ts`, 8 tests), `renderer/wind-arrow-params.ts` (lever group `windArrow`, bound in `debug/levers.ts`),
  `renderer/wind-arrow.ts` (GPU: glb, 81x81-rect MSAA target, composite after the nameplates), `match-engine.ts` (create, draw, warm, dispose, debug
  `windArrowPose()`), `shell/hud/classic-layout.ts` (`WIND_ARROW_RECT`, `windArrowRect`, test), `shell/hud/classic-text.ts` (`windSpeedText`, test:
  `mCeil(ST*3.6*2)`), `PureClassicHud.tsx` (SVG removed, transparent `hud-wind-arrow` kept), `astro.config.mjs` (dev route `/__dev/windarrow.glb`, not in
  the brief's write list but the only way to serve the shape). The shape is `dts-to-gltf convert work/assets/data/shapes/markers/windarrow.dts`
  (byte-identical to the file already in `work/converted`), so no new converter entry was needed.
- **Frames:** `work/t-157/frame-{north,east,south,west}.png` (1024x768, one eye, camera turned to each bearing, wind `(-0.400, 0.917, 0)` speed 5) and
  `arrow-crops.png`; the arrow points up-left, left, down-right and up-right as the formula says (`work/t-157/capture.ts` prints `windArrowPose()`).
  A first capture showed the arrow upside down (render-target V flipped in the composite); fixed with `1 - v`.
- **Checks:** `pnpm --filter @botzin/game test`: 456 pass (`work/t-157/game-test.log`, run before the last two test files were added; rerun below).
  `typecheck`, `eslint` of the touched dirs and `prettier --check src` clean. Root `pnpm lint` fails at `@botzin/rollback-gate` clippy (T-159's Rust files, not
  touched here; `work/t-157/lint.log`) and `src/effects/particle-layer.ts` (T-154, uncommitted by another worker; `work/t-157/game-lint.log`).
  `test:e2e` (`work/t-157/e2e.log`, `e2e-dev2.log`): the dev rerun has 116 ok and 3 FAIL, all outside the arrow: `materials` x2 name
  `owner: "trajectoryAid"` (T-154/T-156 effect, unfogged custom material) and `follow: 100 px right` (`cameraTurn: 0`; no camera change here). The first full
  run also failed `[dev] page ran after 3 attempts` with a `mapAsync ... WebGPUBackend.dispose` abort and `[bots]` timed out; neither repeated and the
  files other workers were editing (`sim-wasm.ts`, `match-setup.ts`, `Game.tsx`) changed under it. `test:classic` (`classic1.log` 8/10, `classic2.log` 9/10: row 2 passed on the second run);
  row 1 `shot` max delta 109 LSB in both runs, row 2 `trajectoryAid` in the first. The diff of row 1 is in x 595..737, y 314..477 at 1280x720, and has 0 pixels in the
  arrow rectangle (x 1008..1104, y 466..563): `readFrame` does not draw the arrow, so the golden is not re-blessed.
- **Learned:** a `QuadMesh` composite draws without MSAA (r186 `fullscreenPass`), which is why the arrow renders into its own MSAA target first. The
  light frame (world of the arrow view, not object space) is a `HYPOTHESIS`, as is `RGB_SCALE 2` for this shape; a flat face is lit the same either way.
- **Next:** rerun `test:e2e` and `test:classic` once T-154's trajectory aid is committed or fixed; no arrow work remains.

- **Orchestrator review (2026-11-08): PASS.** Inspected `work/t-157/arrow-crops.png` and `frame-north.png`: the 3D arrow sits in its ring and points a different way at each camera heading, as `GuiWindHud::renderWorld` (`bin:0x4e8f60`) turns it with the control camera. On the combined tree with T-154 and T-156: `work/t-154/a4/classic-1.log` and `classic-2.log` 10/10, `a4/e2e.log` and `work/t-156/test-e2e.log` 159 ok, 0 fail; the orchestrator ran the completion line (lint, format check, typecheck, test all exit 0) after fixing a table row in `play-gui.md` that prettier had split on `|w|`. The worker's own 8/10 and 9/10 runs failed only rows other tasks were changing (row 1 by T-154's blending, row 2 by T-156's aid material before its audit entry).
