# T-310: Under-fluid views on the real GPU match the original's colour

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when world_3 `ship-bubbles` and world_4 `under-lava` captured with `apps/game/e2e/map-capture.ts` on the
  RTX 3070 (adapter `nvidia/ampere`, run records) score no worse than the same frames on SwiftShader at the same tree
  (today world_3 10/189 failing, `under-lava` 0/153: `work/runs/a161dbf-2b9dc2ac5b9b4c3d/t309-head-swift-world_3`,
  `a161dbf-0a55cba0c0aabc44/t309-head-swift-world_4`), the cause is cited (which stage differs between the adapters and
  why: texture or render-target format, sRGB conversion, blend precision, a float path such as the underwater filter
  `bin:0x4841d0` or the fog under it), the port follows the original's colour path on both adapters, and no other map
  frame (T-306 records) or Classic row gets worse on either adapter.
- **Attempts:** 1/3
- **Depends on:** T-311 (captures in sRGB), T-306, T-309

## Objective

T-309 found that world_3's and world_4 `under-lava`'s failures are not a regression in source but the adapter: on the
real GPU the under-fluid views are red-heavy (world_3 red mean 78.9 against the original's 60.3; G and B within a few
levels), on SwiftShader they match. Make the real-GPU render right.

## Done when

- [x] Stage that differs between adapters found and cited: the canvas presentation, not a render stage (`docs/research/webgpu-canvas-colour-p3.md`)
- [x] Port fixed, with a test (`apps/game/src/renderer/webgpu.test.ts`)
- [ ] Both frames no worse on the real GPU than on SwiftShader (done, below); no other map frame worse (done); Classic rows NOT run yet (T-274 holds Classic)

## Notes / evidence

- T-307 (Classic rows 4 and 7 blue-high on the real GPU only) may share the cause: check the colour path both use first
  and say whether one fix covers both. If it does, report it in both tasks.
- Captures: `bun run --cwd apps/game e2e/map-capture.ts ...` (T-306), `--swiftshader` for the other adapter; narrow
  `--input` dirs only.
- Write paths: the renderer files the cause points to (granted per attempt; `match-engine.ts` only when T-274 has
  reported), `work/t-310/`.

## Questions

- **Owner, 2026-11-14:** "if possible try to capture in srgb directly without conversion to a different colour range,
  or, make sure that proton also converts, the idea is that it should be 1-to-1 so both should be in it or both shouldn't
  be in it." Captures of the port and of the original go through the same colour path: preferably both raw sRGB with no
  display colour management, otherwise both converted. Attempt 1's canvas `display-p3` tag changes what players see and
  is not this; it stays out unless a separate decision keeps it.

## Attempt log

### Attempt 1: cause found and fixed; Classic clause still to check (2026-11-14)

Bisect on a `git archive` copy (`work/t-309/head`, `pipeline.ts` exposing the stage list, `work/t-310/mkprobe.py` adding variants to a copy of
`map-capture.ts`; shared tree not edited for probes). Results, real GPU unless noted:

- `underwaterFilter` is on and exact: on SwiftShader `after = 0.4 * before + 0.6 * (0.2, 0.6, 0.6)` fits with error 0.34
  (`work/t-310/fit.py`, `out/probe3-swift`); on the real GPU the G and B terms fit and R is +17 (probe3-real). So the stage is not the
  difference; something after it changes the colours.
- A constant stage writing (0.2, 0.6, 0.6) reads back (82, 151, 152) on the real GPU (grey 0.5 reads 127; (0.2, 0, 0) reads (46, 4, 2)),
  DOM rgb(51, 153, 153) and a 2D canvas read exactly: the WebGPU canvas is converted. The sRGB to Display-P3 matrix gives
  (81.7, 150.9, 151.9), (45.9, 3.6, 1.9): exact. `canvas.configure({colorSpace: 'display-p3'})` reads (51, 153, 153). Records:
  `work/runs/67d795a-*/t310-probe{3..7}-*`; details in `docs/research/webgpu-canvas-colour-p3.md`.
- `--force-color-profile=srgb` did not change it (probe8).
- Fix: `webgpu.ts` `tagCanvasColorSpace` wraps `configure` (three.js configures again on the first frame, probe12) and tags `display-p3` when
  `(color-gamut: p3)` holds. Unit test: 4 pass.

Oracle (all real GPU, `rtx3070`, key prefix `34b3644-`): world_3 `ship-bubbles` 189 to 5 failing (SwiftShader unchanged 10:
`34b3644-8d9a3e66e3386974/t310-fix4-real-world_3`, `t310-fix4-swift-world_3`); `under-lava` 153 to 0
(`34b3644-618b4d20d73f1a51/t310-fix4-real-world_4`, swift 0 too). Other maps against T-306's real-GPU records, every shot equal or better
(swamp `34b3644-87a970e2504e1505`, metalworld_2 `...e3b24ea5a557bda6`, deadcolony `...dae340f0acab0686`; e.g. `inside-acid` 118 to 40, `under-fog`
41 to 0). SwiftShader unaffected (the media query is false on Xvfb).

NOT done: Classic rows (T-274 holds Classic, `run.ts` also). Warning: Classic's real-GPU goldens (`classic-golden-rtx3070-*`, blessed with the
shifted canvas) will move; re-bless needs the owner's approval. T-307's blue excess is `HYPOTHESIS` the same cause (sRGB to P3 raises blue in
dark blue-grey): check `--rows 4,7` once Classic is free.

### Validation (partial: map frames and the fix's correctness) (2026-11-14, Opus re-architect) - FAIL

- **Citations.** three.js r186 `WebGPUBackend.js:330-371` (`get context`): the only `configure` call, with no `colorSpace`,
  so the default `srgb` applies and the wrap does not fight three.js. Readback path: `map-capture.ts:578` takes an
  agent-browser `screenshot` (the composited page), so a compositor-stage conversion is visible in it; the stage is
  found correctly. But the raw screenshots carry an embedded ICC profile, which the attempt did not read
  (Pillow `ImageCms`): `work/t-310/out/probe7-real/v.c02.png` and the fixed frame
  `work/t-310/out/fix4-real-world_3/ship-bubbles.800.png` are tagged "Display P3 Gamut with sRGB Transfer"; SwiftShader's
  `fix4-swift-world_3/ship-bubbles.800.png` has none. Converting by that profile to sRGB: unfixed (82, 151, 152) -> (51, 153, 153),
  exactly what was written; fixed `v.p3.png` (51, 153, 153) -> (0, 156, 154). So before the fix Chrome colour-managed the
  canvas _correctly_ (sRGB content encoded in the P3 output space and labelled so); the mismatch came from
  `map-capture.ts` (`encodePng`, the `.png` it scores has no ICC) and frame-compare reading P3-encoded numbers as sRGB.
- **The fix's correctness (question 2): not the original's behaviour.** "The original's framebuffer reaches the screen
  as raw device values" is uncited and platform-dependent. Wherever the display path colour-manages (macOS always treats
  Wine's untagged output as sRGB; KWin with colour management likewise), the original looks like sRGB and the tagged port
  is over-saturated (cyan (51, 153, 153) shown as sRGB (0, 156, 154)). It matches the original only on an unmanaged
  wide-gamut path (Windows without ACM), and `(color-gamut: p3)` is also true on displays wider than P3, where
  `display-p3` is not identity. It is a capture fix in the renderer that changes what players see on every wide-gamut
  display. sRGB displays are untouched (query false), as claimed.
- **Oracle (question 3).** Records `34b3644-8d9a3e66e3386974/t310-fix4-real-world_3` (5/189), `34b3644-618b4d20d73f1a51/t310-fix4-real-world_4`
  (0/153), swamp, metalworld_2, deadcolony: all `nvidia/ampere`, numbers as reported and none worse than T-306's
  records shot for shot. Not valid for the current tree: the key is now `34b3644-391395e1c15302e0` (T-274's uncommitted
  `match-engine.ts`/`inspector.ts` moved it), the three whole-map records have an empty summary line, and world_3
  `ruins-columns`/`ruin-high` and world_4 `crater-rim`/`masked-rect`/`bridges-lava` were never re-scored (`--shot` limited to
  one). Not re-run: the verdict does not depend on them.
- **Frames.** Viewed fixed `fix4-real-world_3/ship-bubbles.png` beside `work/t-306/control/world_3/ship-bubbles.png`: raw
  numbers now agree (means 61/128/143 vs 59/129/143).
- **Diff.** `webgpu.ts` and the test are clean (no suppressions, no per-frame work). The objection is behavioural, above.
- **Verdict.** FAIL. Next attempt: keep the canvas `srgb`; the capture side converts each screenshot from its embedded
  ICC profile to sRGB before scoring (or makes Chrome's output sRGB; find out why probe8's `--force-color-profile=srgb`
  had no effect, e.g. whether the flag reached the browser). That changes the oracle harness (`map-capture.ts`,
  `classic.ts`, frame-compare), so the orchestrator files it as a separate harness task with its own validator, not this
  worker. Real-GPU goldens blessed from P3-encoded screenshots (`classic-golden-rtx3070-*`) move either way; owner re-bless.
  Classic pass must check rows 4 and 7 (T-307) and every row on both adapters after the harness conversion.

### Attempt 1 closing note (2026-11-14, after the validator's FAIL)

The cause is the capture, not the port: the real-GPU screenshots embed a Display P3 ICC profile that `map-capture.ts` drops, and
`frame-compare` reads P3 numbers as sRGB. `tagCanvasColorSpace` and its test were removed (`webgpu.ts` equals HEAD); the oracle runs
above measured that rejected tag and do not count. Capture fix: T-311. See `docs/research/webgpu-canvas-colour-p3.md` (corrected).

#### Validation addendum (2026-11-14, same validator, after the owner's direction: same colour path both sides)

- **Where the conversion enters (Q1).** Only the composited screenshot: `map-capture.ts:578` `browser.run(['screenshot', ...])`
  (and Classic rows 4 and 7, `classic.ts:605`, `:764`). The renderer readback is untouched by it. Within the screenshot the
  conversion is not uniform: the WebGPU canvas is converted sRGB -> P3, while a 2D canvas on the same page keeps its raw
  numbers (`probe7-real/v.canvas2d.png` reads (51, 153, 153) under the same P3 profile). So converting the whole screenshot
  back by its ICC profile would fix the 3D view and shift the DOM HUD; that route is second best.
- **(a) Raw sRGB port capture: yes.** `match-engine.ts` `readFrame` (HEAD line 2850 region) renders the pipeline into an
  8-bit `NoColorSpace` `RenderTarget` (the `output` stage encodes sRGB in the shader, ADR 0015) and reads it with
  `renderer.readRenderTargetPixelsAsync`: a GPU copy before canvas presentation, so no Chrome colour management on any
  display. It is exposed as `window.botzin.match.capture(seconds)` (HEAD `match-engine.ts:3044`; used by `e2e/readback.ts`,
  `presets.ts:151`, and T-274's `inspector.ts`). map-capture would call it in place of `screenshot` and encode the RGBA
  bytes (no ICC, like the original's). It holds the WebGPU view and nameplate `plates`, not the DOM HUD; the map masks
  already cover the HUD (`work/t-232/masks/ruins-near.json`: `hud-top`, `player-list`, `radar`, `speed`, ...); the harness
  task must confirm every DOM HUD region is masked in each map's mask set. T-274 is changing `capture` (renders inside
  the animation loop), so the harness change waits for T-274 to land.
- **(b) The original's capture is raw.** It is not XWayland: `work/t-229/run.py:32,43-44` set `DISPLAY=:229` and drop
  `WAYLAND_DISPLAY`, `:200` starts `Xvfb :229 -screen 0 1024x768x24`, and `:95` shoots `import -display :229 -window root`
  (provenance lines 11, 34, 53, 89). Xvfb is a memory framebuffer with no colour management and no display profile, so
  the PNGs hold the bytes Wine's GL wrote. The frames carry no ICC profile, only ImageMagick's default sRGB `cHRM`
  (`work/t-229/world_3/frames/ship-bubbles.png`, `ruins-columns.png`, `world_4/frames/crater-rim.png`).
- **Correction to the entry above.** Classic row 1 (`classic-golden-rtx3070-*`) is a `match.capture` readback, so it never had
  the shift and does not move. Rows 4 and 7 take screenshots and compare against the original's captures, so they need
  the same raw path and no re-bless. T-307 (rows 4 and 7, blue on the real GPU only) fits this cause: `HYPOTHESIS` until
  those rows run on the raw path.
- **Q3 unchanged.** Records are stale for the current tree, and five world_3/world_4 shots were not re-scored.
