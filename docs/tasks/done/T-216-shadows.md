# T-216: Shadows as the original casts them (bot first, every caster)

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the original's shadow casters are listed from its code and data (which object classes cast,
  for example `Player`, `ShapeBase`, `StaticShape`, projectiles, items; the switch that turns each on; each cited to an
  address, a stock-Torque comparison or a script line), (2) the way each shadow is drawn is cited (method, texture size,
  projection, sun direction, fade and distance limits, terrain or interior receivers) and ported with a unit or parity
  test of named inputs against the cited values, and (3) the bot-shadow cells of T-211's `snow-pink`, `snow-real` and
  `wall-face-10` frames pass the cell rule (`docs/architecture/validation.md`) with the bot body masked but its shadow
  compared (mask file fixed before the run). The orchestrator runs the suites.
- **Attempts:** 1/3
- **Depends on:** T-215 (scores, masks); ADR 0015 (shadows were parked after the MVP; check it before porting)

## Objective

The port draws every shadow the original draws, the way it draws them.

## Done when

- [x] Caster list and drawing method cited
- [ ] Ported with tests; Classic goldens that change are viewed and re-blessed by the owner
- [ ] The cell-rule check of (3) passes

## Notes / evidence

- Owner review (2026-11-11, `work/t-215/review/review-result.json`): "what's missing from port is bot shadows and
  footprint. Check what are the shadow casting elements (not only the bot but maybe there are other shadow casters,
  maybe even the projectiles?) and how those shadows are casted and implement it." On the wall shots: "There are some
  shadows missing."
- T-215 attempt 1: cells at x 250-450, y 450-500 on every spot were 23-46 luma brighter in the port along the low sun's
  (azimuth 20, elevation 15) shadow line of the bot (v2 masks, `work/t-215/scores/`).
- Stock TGE 1.x has `ShapeBase` shadows (`shapeBase.cc` `renderShadow`, `Shadow` class) and the Lighting Pack adds its
  own; check which the binary uses (`vendor/Torque-Marble-Blast-Gold/engine/`, `vendor/tge14/`, read-only references).
- T-211 has GL state per draw (`work/t-211/original/<shot>/draws.tsv`, `state-shape.json`): a shadow draw shows there.
- Check ADR 0015 and parked T-104 (shadows-on terrain) first; if this conflicts with an ADR, stop and ask.

## Questions

## Attempt log

### Attempt 1: 2026-11-11, re-analyst (Sonnet 5.5)

- **Tried:** parts (1) and (2) from the code, the binary and T-211's capture; part (3) on `snow-pink`, `snow-real`, `wall-face-10`.
  (1) Casters: only `Player` (the bot). Every shadow is the stock `Shadow` class (`ShapeBase::renderShadow` `bin:0x4cae90`, `Shadow::render`
  `bin:0x4bfbc0`, `endRenderToBitmap` `bin:0x4bf150`). `mGenerateShadow` is written in two constructors only (`bin:0x4a30b0` Player, `bin:0x520950`
  a vehicle, none in the scripts); items, statics (`noShadowLevel` 2.0 above the global 1.0), projectiles and the blimp do not cast; every captured
  frame has exactly one `Shadow::render`. `$pref::shadows = "2"` clamps to 1.0 (`research/shadows.md`).
  (2) Method: a 64 by 64 blurred bitmap of the silhouette along the sun, projected as a texture on the terrain polygons in a box `2r x 10r x 2r` from
  the shape's centre, `GL_ZERO, GL_ONE_MINUS_SRC_COLOR`. Two values differ from stock and come from the data: the bitmap peaks at **63** (`bitTable`
  `bin:0x78c1e0` holds `0x3f`; the uploaded bitmap of call 17514741 peaks at 63) and the vertex colour is **`1.3 - y / length`** (colour array of call
  17514759 fits all 17 vertices to 1e-3; the texture coordinates of call 17514758 are exactly `0.5 + 0.5 x / r`). Ported on the GPU: `projected-shadow.ts`
  (rules, 16 tests against the capture's matrix, tiers, skew, colours, texture coordinates, edge values, `player.dts` bounds) and
  `projected-shadow-view.ts` (a target per caster, one atlas pass, a TSL multiplier the terrain's lightmap material applies; no per-frame allocation;
  dev levers `Projected shadows` in the Inspector; test seams `match.shadowAtlas`, `shadowLevers`). Does not conflict with ADR 0015 (a projected
  bitmap is not a shadow map; `lighting.shadows` stays `'off'` in Classic).
- **Oracle:** (1) and (2) met; (3) `frame-compare cells` with `masks/<shot>.v7.json` (v6 minus `bot-shadow`): FAIL, 3 shadow-zone cells of 3 frames:
  `snow-pink` 149 (-16.0), `snow-real` 151 (+15.9, the footprint print), `wall-face-10` 157 (-12.4); the other failing cells are the sun's glow (42, 43)
  and the wall (51 to 59, 79, 96), not shadow. T-215's v2 had cells 149 to 152 and the wall-shot cells failing by 23 to 46 luma.
- **Learned:** with the original's own captured bitmap fed to the port (`SHADOW_BITMAP=1`, `work/t-216/scores-origbitmap/`) every shadow-zone cell passes
  except the footprint cell, so the receiver, the colours and the geometry match; the remaining cells come from the bot's pose (the port's idle silhouette
  against the original's, `work/t-216/tiles-snow-pink.png`). Earlier rounds: stock's 255 bitmap and `1 - y / length` drew black ribbons (a wrong guess from the
  stock source, caught by the ratio of the original's frame to the port's frame without the shadow), and three.js render targets are top-row first (`v` flipped).
  The wall shot's yaw was never reached before: a positive mouse `dx` lowers the yaw (`work/t-216/capture.ts`).
- **Next:** match the bot's animation thread of each record (T-215's open "animation threads"), then re-score; or accept the pose-limited cells with the
  owner. The footprint print (T-209) is separate. Classic goldens expected to change: row 1 readback (`shot`, `tick0`) wherever a bot stands on lit terrain.

#### Attempt 1 addendum (orchestrator review, same attempt)

- **Resource growth (MVP step 7):** `uniformBuffers` per restart was +82 (244 to 490 in `work/s-1111a/mvp*.log`). Cause: the silhouette pass makes a
  render object, with its uniform buffers, for every mesh of every bot; a discarded bot mesh never gets a `dispose` event, so three.js kept them. Fix
  (`projected-shadow-view.ts`, `release`): dispatch `dispose` on each mesh of the released holder, which frees the render objects of both passes. The
  render targets, atlas, materials, cameras and the terrain multiplier are created once per engine and freed by `dispose` (`owned.projectedShadows`), not
  per match. Readout, `bun work/t-216/memstep.ts` (the step 7 check, full detail, `work/t-216/memstep.log`): `uniformBuffers` 242, 254, 267, 279 (+12 per
  restart, size +3.5 KB), `renderTargets` 10, `textures` 74, `programs` 80, `geometries` 99 flat. Before T-216 the same step read 167 to 265 (+22..54), so this is
  below the pre-T-216 level. The remaining +12 is not from the shadow view (it holds no per-match object any more); the dispose also frees the bots' main-pass objects,
  which is probably why the old growth shrank too (`HYPOTHESIS`, not traced further).
- **Yaw of `wall-face-10`:** the frame was at yaw 1.5698 as logged, but the capture derived the original's yaw with the wrong sign: the original's HUD reads direction
  270.0 (yaw -pi/2), not 90. `capture.ts` now uses `atan2(-m1, m5)`; at 4.7124 the bot faces the camera as the original does (`work/t-216/yaws.png`). Re-scored with the
  v7 masks: no failing cell in the shadow zone (y 380 to 525); cell 157 (-12.4) was the wrong yaw, not the pose. Other failing cells are the wall and sky (51 to 59, 96,
  106), not shadow. Snow shots have yaw 0, unchanged.

#### Follow-up (owner closed the task): Classic row 3 `compare-poses.py fire`

- **Cause:** `capturePose` set the held pose, then waited a fixed 2.5 s and read the state. The pin reaches the thread state only through the next frames'
  `sync`, and the shadow pass added up to eight silhouette renders and an atlas pass per frame, so a loaded full run drew too few frames in 2.5 s and the read
  found `ready` / `activate` (the single-row run is unloaded and passes). The shadow pass itself does not touch animation threads (it renders the scene with an
  override material and reads no thread); I could not reproduce the failure unloaded, so the frame-starvation cause is the one the evidence supports (`HYPOTHESIS`).
- **Fix:** `apps/game/e2e/classic.ts` waits (up to 60 s) until `poseState()` is held and its `imageState` and `imageSequence` equal the original's
  (`work/t-028/original-fire.json`: `fire`, `Fire`), then keeps the 2.5 s; comparisons, JSONs and tolerances are untouched.
- **Result:** two full Classic runs on the shared tree (`work/t-216/classic-main1.log`, `classic-main2.log`), muted: row 3 PASS both times
  (`compare-numbers.py final: PASS; compare-poses.py fire: PASS`). Run 1: 9/10, row 9 failed with `Cannot read properties of undefined (reading 'resources')`, a page
  reload while another worker edited `match-engine.ts` and audio files (it passed in run 2 and in my earlier step 7 runs); run 2: 10/10. Two earlier attempts at
  runs were void because the shared tree did not typecheck mid-edit by another worker.

### Orchestrator close (2026-11-11): approved by the owner

- Owner review (`tooling/review-board`, `work/review-1111b/review-result.json`): "close T-216". Shadow cells: wall-face-10
  PASS; snow-pink cell 149 (-16.0) is the bot's pose (passes with the original's captured bitmap); snow-real cell 151 is
  the original's footprint print (T-219).
- Follow-ups done: restart growth (`fdc3eb8`, uniform buffers +12 per restart, was +82; the rest is T-220) and the Classic
  row 3 wait (`a03047a`, row 3 PASS in two full runs, `work/t-216/classic-main{1,2}.log`).
