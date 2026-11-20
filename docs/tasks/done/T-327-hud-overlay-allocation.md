# T-327: No per-frame allocation in 3D HUD overlays: wind arrow, radar, nameplates and labels (T-314 child)

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when all of these hold:
  1. T-214's per-site gate (`bun run e2e/run.ts --mode allocation` from `apps/game`, through `tooling/run-record`, real
     GPU) lists no unaccepted site whose port frame is in this task's write paths, on both clocks, in 2 runs on one key
     (real-clock sampling varies between runs: T-214 validation, 24 of about 310 sites).
  2. A site kept on purpose is listed under "Accepted sites (proposed)" below with a cited reason (allocated once per
     turn, or only on a change), never to get green; the orchestrator moves validated entries into
     `apps/game/e2e/allocation-sites.ts`. The gate's output for this task's files is read with those entries set aside.
  3. The module's own unit and parity tests, Classic 10/10 with no re-bless, MVP 7/7 and the restart suite (pools back
     to baseline, planted control still FAILs) pass. Logic, values and drawn frames unchanged.
- **Attempts:** 2/3 (second budget from 2026-11-17; the first 3/3 is in the log)
- **Depends on:** T-214 (the gate and the site list)
- **Parent:** T-400 (owner, 2026-11-18: the app-wide allocation tasks are one optimization task of their own, outside T-360; [T-400](T-400-zero-per-frame-allocation.md))

## Objective

The 3D HUD overlays (wind arrow, radar, nameplates and labels) allocate nothing per frame or per tick in steady-state play (owner rule, 2026-11-11: heap may grow
with the app; per-frame allocation in port code may not).

## Done when

- [ ] Gate shows no site of these files on either clock, 2 runs on one key (record paths)
- [ ] Accepted sites (proposed), if any, each with a cited reason
- [ ] Module tests, Classic 10/10, MVP 7/7, restart and planted control pass

## Notes / evidence

- **Superseded in part by T-413 (2026-11-19).** The DOM side of the HUD moved to `@botzin/ui` elements on HUD events
  (ADR 0040, [`../../specs/ui/hud.md`](../../specs/ui/hud.md)); the canvas overlays this task covers (wind arrow, radar,
  nameplates, labels) are unchanged and keep drawing in the 4:3 box. T-415 closes what this note makes obsolete.

- Write paths (this task only; other T-314 children hold the rest of `apps/game/src`):
  - `apps/game/src/scenes/match/hud/wind-arrow.ts`
  - `apps/game/src/scenes/match/hud/wind-arrow-pose.ts`
  - `apps/game/src/scenes/match/hud/radar.ts`
  - `apps/game/src/scenes/match/hud/nameplate.ts`
  - `apps/game/src/scenes/match/hud/nameplate-rules.ts`
  - `apps/game/src/scenes/match/hud/world-labels.ts`
  - `apps/game/src/scenes/match/hud/gui-font.ts`
  - `apps/game/src/scenes/match/hud/trajectory-aid.ts`
  - Tests beside those files, `work/t-327/`, this file, `docs/mail/T-327.md`.
- Not writable: `apps/game/e2e/` (the gate is the oracle), any other child's paths.
- Site list: every entry in `work/t-214/*-clock-*.sites.json` (and the T-214 task's "Port-code sites" table) whose
  `frame` file is in the write paths; per-file totals in `work/t-214/by-file.txt`. wind-arrow.ts 8.8, radar.ts 8.7, nameplate.ts 7.9 KB/frame (real clock) lead the whole list; most are allocations inside three.js reached from these overlays, so look for per-frame object, material or render-target churn and extra render calls first. T-313 (labels, on hold) holds no files.
- How to fix: `docs/best-practices/threejs.md` "Memory leaks and object pools" and "Draw calls, instancing and
  animation": reuse scratch objects; pools with an owner and a cleanup path; no closures, arrays or strings created in
  render or tick paths; GPU paths over per-frame CPU loops. A rewrite keeps its source citations and passes the parity
  tests of the code it replaces.

- **Allocation investigation (T-360, 2026-11-17, [`work/t-360/alloc/report.md`](../../../work/t-360/alloc/report.md)):** E1 the three overlays (radar, wind arrow, nameplates) make six `renderer.render()` calls a frame, ~24 KB/frame of three.js work the gate waives: composite as TSL samples in `render-kit/stack/features/output.ts`, re-render only on change.

## Accepted sites (proposed)

None. The "cold-tier boxing" acceptances proposed in attempt 1 were rejected by the coordinator ruling
(`work/t-314-gate/proposal.md` section 6: boxed doubles in optimised or Maglev code are per-frame allocation, removed, not
accepted) and are dropped.

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-16): FAIL, partial progress

- Finding: the three `render => _renderScene` sites that led the list (radar 8.7, wind arrow 8.8, nameplate 7.9 KB/frame)
  are already engine-attributed by `ENGINE_ENTRYPOINTS` in the gate (accepted lines in `work/t-327/base.out`), not port
  sites. The port sites for these files were 0.1 to 0.3 KB/frame each (baseline `work/t-327/base.out`, key
  `3de24ab-a7b21410133c3281`). A node micro-benchmark (`work/t-327/bench/bench2.mjs`) shows pure double math in
  `poseWindArrow` allocating 345 B/call at call 0-2000, 85 B/call at 8000, 26 B/call at 24000: the residue is V8 tier-up
  boxing, so it falls with fewer per-frame operations, not with different code shape.
- Changed (tests beside them pass, 38/38 in apps/game): `wind-arrow.ts` (camera, projection and light rebuilt only when a
  lever moves; pose rebuilt only when the camera rotation elements or wind change; no array destructuring),
  `wind-arrow-pose.ts` (no `Math.hypot`, no destructuring), `radar.ts` (layout, quad placement and box rebuilt only on a
  stage, drawing-size or scale change; indexed entity loop), `nameplate.ts` (plate array instead of Map iterators;
  `setFromMatrixPosition` and `setFromMatrixColumn` instead of `getWorldPosition`/`getWorldDirection`, which re-updated
  the matrix; anchor written into a scratch), `nameplate-rules.ts` (`plateAnchorScaledInto`, cached `classicBox`),
  `world-labels.ts` (label array instead of Map iterator).
- Gate after (`work/t-327/a3.out`, run record suite `t327-allocation-a3`): gone: setBasis, toScene, orientFromDir,
  plateAnchorScaled, getWorldPosition, updateProjectionMatrix, multiplyScalar, world-labels update. Still listed:
  `nameplate.ts update` 0.2 KB/frame (both clocks), `radar.ts render` 0.1 (both), `wind-arrow.ts pose3d` 0.2 (real clock
  only: the camera moves there, so the cached pose is rebuilt). Next: skip `nameplate.update` and the radar point loop
  when camera, plate eyes and entity positions are unchanged; avoid `Camera.updateMatrixWorld` (its `decompose`).
- Not run: Classic rows, MVP, restart, second run on one key. Load-time sites (create*, load*, parseGuiFontMetrics,
  0 KB/frame) still list as UNACCEPTED; proposed under "Accepted sites" once the per-frame ones are gone.

### Attempt 1, continuation (same attempt, coordinator message): residue not cleared

- Added: `nameplate.update` skipped when camera fields, viewport and each plate's eye position, opacity and shown flag
  equal the last frame's (`sameFrame`, `dirty` set by set/remove/setVisible/warm); `projectPoint` (the arithmetic of
  `Vector3.project`, same order); bounds in a `Float64Array`; radar `changed`/`build` split with a `Float64Array`
  signature; `trajectory-aid.upload` copies by loop (the old `set(subarray(...))` made a view per call);
  `glyphLayout` walks code points without the string iterator. Unit tests in `apps/game/src/renderer` pass (615 of 616;
  the one failure, `loaded-world.test.ts`, needs `agent-browser` on PATH and is unrelated).
- Load-time sites (create*, load*, font parse): they showed in the first baseline and in `c1.out` (a run whose profile
  window caught page load) and are absent from `c2.out` and `d1/d2.out`, so they are not per-frame; they run once per
  match at creation.
- Gate runs with the absolute `BOTZIN_ALLOCATION_DIR` (`apps/game/work` removed): suites `t327-alloc-b1/b2`
  (key `3de24ab-638d067fd4031bf7`, same key twice), `t327-alloc-c1/c2`, `t327-alloc-d1/d2` (keys differ: other workers'
  edits moved the key). Result lines in `work/t-327/{b,c,d}{1,2}.out`; no `.result` file was written for the first
  baseline (it ran from the wrong cwd) and `d`/`c` runs exit 1 on other workers' sites, so the records are FAIL.
- Still listed for my files, both runs of `d`: real clock `nameplate.update` 0.2 to 0.3 KB/frame (the camera and bots
  move each real-clock frame, so the full path runs and boxes doubles in `update`, `projectPoint` and three's
  `Camera.updateMatrixWorld` `decompose`, which cannot be skipped bit-identically: the matrix's decomposed scale is not
  exactly 1); `radar.build`, `wind-arrow.pose3d` 0 to 0.2 KB/frame on both clocks; `glyphLayout`, `trajectory-aid.upload`
  0 KB/frame. Blocker: these are V8 tier-up boxing of double arithmetic in functions that legitimately run on change; code
  shape (typed arrays, no escapes, change guards) cut them from 0.3 to 0.1-0.2 KB/frame but not to zero within the gate's
  10 s window. Needs a decision: accept on-change sites whose only allocation is cold-tier boxing, or have the gate warm
  the functions before its window. Classic rows and the second same-key gate run were not run (the gate still FAILs).

### Attempt 2 (re-analyst, 2026-11-16): partial, one site family left

- Method: reproducible allocation harnesses in `work/t-327/bench/` (`np.mjs` nameplates, `rd.mjs` radar, `wa.mjs` wind
  arrow, `mm.mjs` Math builtins, `sq*.mjs` sqrt, `cmp.mjs` old-against-new nameplate comparison, `np-chrome.ts` for headless
  Chrome 156). Run `node --expose-gc --experimental-transform-types [--no-turbofan] <file>`; the Maglev-only mode
  (`--no-turbofan`) reproduces what Chrome shows, TurboFan hides most of it.
- Findings (all measured, `work/t-327/bench/mm.mjs`, Maglev): `Math.sqrt`, `Math.max`, `Math.min`, `Math.fround`,
  `Math.trunc`, `Math.atan2` and `Math.hypot` each allocate 16 to 32 B per call; `abs`, `floor`, `ceil`, `round`, `sin`,
  `cos`, `tan`, `atan` do not. `for...of` over an array allocates an iterator and result objects per step. A double
  passed to or returned from a call that is not inlined is boxed. Writing `UniformNode.value = <double>` boxes
  (`nodes/core/InputNode.js:42`, one tagged field for every uniform type).
- Changed: `scalar-uniform.ts` (float uniform as a `Vector2` field, used by the wind arrow's light, the radar's alpha and
  point sizes, the nameplates' scale and opacity); `sqrt-slot.ts` (`Math.sqrt` bit for bit without the call: Newton, exact
  residual, exact midpoint test; 80 million inputs equal in V8, near-perfect-square inputs included, test
  `sqrt-slot.test.ts`); `camera-view.ts` (the view inverse `Camera.updateMatrixWorld` leaves, bit for bit over 4000 cameras,
  `camera-view.test.ts`, without its `decompose` allocation); `radar-rule.ts` (frame-array forms, `Math.fround` as
  `Float32Array` stores, sqrt slot); `nameplate-rules.ts` (visibility and anchor into arrays, terrain march without
  `Math.max` and without double arguments or results); `radar.ts` (compass matrix written as `Matrix4.compose` would
  without the Euler callbacks, indexed entity loops, typed scratch); `nameplate.ts` (typed viewport, inline distance and
  forward, indexed loops with the cited disable comment); `trajectory-aid.ts`, `gui-font.ts`, `world-labels.ts` as in
  attempt 1. Unit tests in `apps/game/src/renderer` and `src/shell/hud` pass (the one failure, `loaded-world.test.ts`,
  needs `agent-browser` on PATH).
- Node harness, Maglev-only, bytes per frame above the harness floor: nameplates 200 to about 0, radar 190 to 0, wind arrow
  about 0; TurboFan about 0 for all. Headless Chrome 156, nameplates: 0 above the floor.
- Real game gate (`work/t-327/f1.out`, `f2.out`, profiles under `work/t-327/allocation/`, `sites.py` classes): manual clock
  leaves only `radar-rule.ts placeFrame` 0.02 KB/frame; real clock leaves `nameplate.ts update` (0.36 KB/frame, flat, 516 B
  samples), `radar.ts build` (0.13, partial window) and a decaying `wind-arrow.ts pose3d`. Bisect of the real game
  (`bA.out`, `bB.out`, `bC.out`): an `update` that returns before the plate loop leaves 0.04 KB/frame; one that stops after the
  eye position leaves 0.15, with or without `eye.updateWorldMatrix`; the rest of the loop adds about 0.2. No harness
  (node or Chrome) reproduces it, so the cause is something the real match feeds `update` that the harness does not
  (real bot hierarchy and animation, real `occluded`, field representations of three.js vectors after the whole app has
  run). `HYPOTHESIS`: per-frame stores into three.js `Vector3`/`Vector4` fields whose representation went tagged; next step is
  to read the representation in the real page (`%DebugPrint` through a `--allow-natives-syntax` browser run) or replace
  the nameplate's `Vector3`/`Vector4` scratch with typed arrays and accessor-backed uniform vectors.
- Classic: row 1 FAILed in the coordinator's run because the bisect experiments (an `update` that returned early) were in
  the tree while it ran; with the real `nameplate.ts` restored, row 1 passes at 0 LSB (`work/t-327/classic1.out`, run
  record suite `t327-classic-r1`). `cmp.mjs` compares the old and new nameplates over 14400 randomised plate placements
  (visibility, opacity, position, rectangle writes): 0 differences.

### Attempt 3 (re-analyst, 2026-11-16): BLOCKED, real-clock residue in four functions

- Done: the nameplate per-plate loop keeps its numbers in typed-array cells and locals (`n`, `visibility`, `viewportSize`;
  `projectSlots`, `plateVisibilityOf`, `plateAnchorScaledSlots`; the quad's position is written into its matrix with
  `matrixAutoUpdate` off). `work/t-327/bench/cmp.mjs` compares the HEAD nameplates with these over 14400 randomised
  placements, 2176 with text on screen (visibility, opacity, quad position, every glyph rectangle and the text box):
  0 differences.
- Tried and removed: `Vector2`/`Vector4` uniforms whose components are accessors over a `Float64Array`. The writes stop
  allocating but three.js's reads call the getters, and each returned double is boxed: `packed-vector.ts get` 217 B/frame
  on both clocks (`work/t-327/g1.out`, `g2.out`). The vector fields are not the cause of the nameplate residue
  (`nameplate.update` stayed at 364 B/frame with them packed).
- Gate v2, final tree, two runs on one key `f87d1c8-6997c393fda92d30` (`work/t-327/h1.out`, `h2.out`, records
  `work/runs/f87d1c8-6997c393fda92d30/t327-alloc-h1.result`, `t327-alloc-h2.result`; both exit 1 on other workers' sites):
  manual clock lists no site of these files; real clock lists `nameplate.ts update` 330 to 340 B/frame (RECURRING, flat),
  `radar.ts build` 135 to 142 (RECURRING, frames 865 to 1860), `wind-arrow.ts pose3d` 44 to 47 (RECURRING/DECAYING),
  `radar-rule.ts placeFrame` 27 to 33 and `radarAngleFrame` 17 (LATE), `nameplate.ts sameFrame` 12 to 14, all 516 B samples
  (one boxed double). The same code allocates 0 above the floor in node (TurboFan and `--no-turbofan` Maglev) and in
  headless Chrome 156 (`np-chrome.ts`, plates up to 8 levels deep, fractional viewport).
- Classic rows 1, 2, 3, 4, 8: 5/5 PASS, no re-bless (`work/runs/f87d1c8-db36ddf4d09eed27/t327-classic-final.result`).
- Blocker and next step: the cause is something only the real match does to these functions, `HYPOTHESIS`: they run in
  Ignition or Sparkplug for the whole window because V8 stopped optimising them (repeated deopts disable a function), so
  every double result is boxed in proportion to its arithmetic (nameplate update > radar build > pose3d > placeFrame, as
  measured). Check: run the real match with `--js-flags=--trace-deopt --trace-opt` (or `%GetOptimizationStatus` through
  `--allow-natives-syntax`) and read the status of `update`, `build`, `pose3d`. `apps/game/e2e/browser.ts` overwrites
  `AGENT_BROWSER_ARGS`, so the flag needs a harness option (outside this task's write paths) or a copy of the tree with
  its own server. Do not file these as accepted sites.
- `radar-rule.ts` (granted) now carries the frame-array forms; `sqrt-slot.ts`, `camera-view.ts`, `scalar-uniform.ts` are new
  files with tests (`sqrt-slot.test.ts`, `camera-view.test.ts`); no experimental state is left in the tree and `apps/game/work`
  does not exist.

### 2026-11-16 orchestrator: blocked at 3/3, to the re-architect

Moved to `blocked/` after attempt 3 (gate h1/h2 on `f87d1c8-6997c393fda92d30`: real clock `nameplate.update`
330-340 B/frame flat, `radar.build` 135-142, `pose3d` 44-47 decaying, `placeFrame`, `sameFrame`; manual clock clean;
Classic rows 1-4, 8 pass). The same code allocates nothing in node or headless Chrome; open question is whether V8
deoptimises these functions in the real match (or the sampling profiler changes optimisation). Re-architect owns it
now, with the T-327 write paths plus a harness option for V8 flags in `apps/game/e2e/browser.ts`.

### Attempt 4 (re-architect, 2026-11-16): cause found, partial fix, stopped at handoff (owner)

- **Not the profiler (hypothesis b refuted).** Tier logs with no heap profiler running (`work/t-327/exp/out/n3.json`,
  `t3.json`, `t4.json`) show the same deopt waves as with it (`p1.json`). Method: opt-in `BOTZIN_JS_FLAGS`
  (`apps/game/e2e/browser.ts`), `%GetOptimizationStatus` polled every 20 ms on functions found by
  `Runtime.queryObjects(Function.prototype)` (`work/t-327/exp/opt.ts`, decoder `dec.mjs`; Chrome 156 bits 8 opt,
  16 Maglev, 32 TurboFan, 16384 Sparkplug).
- **Cause 1, warm-up in the window (a + c).** The gate's settle fires no shot, so the window holds the match's first
  `shotFired`, `damaged` and `explosion`. Each first event deopts `nameplate.update`, `radar.build`, `radarAngleFrame`,
  `sameFrame`, `pose3d` (and T-330's `place`, `stepEntity`, `prepareShadow`, `prepareSlot`) at the same moment:
  wrong map, insufficient feedback, "dependent prototype chain changed", "dependent field representation changed"
  (`work/t-327/exp/out/t4-deopt-bursts.txt`, `deopt-t1.log`). They then run in Sparkplug for 200 to 1000 frames, where
  every double is a HeapNumber, and never reach TurboFan in the window. Chrome 156 thresholds read from the browser:
  Maglev 400, TurboFan 3000 invocations.
- **With 120 s of shooting before the window** (`L1.json`, `L2.json`, `L2.heapprofile`; frame bins by `bins.mjs`):
  every function is TurboFan; `radar.build`, `radarAngleFrame`, `changed`, `sameFrame` are absent; `pose3d` shows only
  as a burst after a first `windChanged` (warm-up). Steady and flat: `nameplate.update` 65 B/frame (was 333) and
  `placeFrame` 26 B/frame.
- **Cause 2, steady state.** In-page probe (`P1.json`, `P3.json`): a double stored into a Vector3 `x`/`y` or into a
  plain `{ x, y }` object allocates 12 B per store in TurboFan; Vector2, Vector4, Color, Quaternion,
  `Material.opacity` and typed arrays allocate 0. Vector3's `x` and `y` go Tagged at the first frame
  (`--trace-generalization` captured through `--renderer-cmd-prefix`, `work/t-327/exp/out/rend/renderer-2713845.log:10682`;
  map log `M1-vector3-maps.txt`). The exact store that does it is not found yet (`HYPOTHESIS`: a three.js `Vector3.set`
  right after `_renderScene` generalises `width`/`height`).
- **Changed:** `shell/hud/radar-rule.ts` and `renderer/radar.ts`. The marker offset is written to `RadarFrame` cells 6
  and 7 (`createRadarFrame` is now 8 long), not to a `{ x, y }` object; `botMarker`/`targetMarker` copy into `out`. The
  values are the same doubles. `radar-rule.test.ts` 15/15 and the T-327 tests 55/55 pass. No gate run after this edit.
  Docs: `docs/best-practices/threejs.md` "Diagnosing a site".
- **Next:** (1) the gate change (settle fires shots), proposed below and to go to `docs/mail/T-314.md`; owner or
  validator decision; T-327 cannot pass the current gate. (2) A worker bisects the 65 B/frame of `nameplate.update`
  in TurboFan with `opt.ts` (`SETTLE_SHOOT=1 SETTLE_MS=120000 PROFILE=1`) on a copy of the tree under
  `work/t-327/`. (3) Find the Vector3 Tagged store: an init script that wraps `Vector3.prototype.set` when
  `Vector3.prototype.isVector3 = true` runs (`three/src/math/Vector3.js:40`) and logs the stack for a non-number
  argument. (4) Then run the gate twice on one key, plus Classic rows 1, 2, 3, 4, 8.
- **Proposed gate change (T-314):** start the 2 s trigger at READY, so the settle holds at least one full shot cycle
  (shot, damage, explosion, turn change), and open the window only after N shot events as well as 3000 frames.
  It applies to every site alike. A flat steady residue still shows (L2 above).

### Attempt 5 (re-architect, 2026-11-17): technique step, Vector3 store found (Attempts not bumped)

- **Found the store that makes `Vector3` `x`/`y` Tagged.** It is three.js r186, not our code: `CanvasTarget` makes an
  unsized `new DepthTexture()` (`three/src/renderers/common/CanvasTarget.js:92`, image `{ width: undefined, height:
undefined, depth: 1 }`, `DepthTexture.js:36`); the first `getDepthBuffer` reads `depthTexture.width`
  (`WebGPUTextureUtils.js:582`), which is `source.getSize(_tempVec3).x` (`Texture.js:387`), and `TextureSource.getSize`
  calls `target.set(undefined, undefined, 1)` (`TextureSource.js:97`). Probe `work/t-327/exp/v3probe.ts` (init script
  through `AGENT_BROWSER_INIT_SCRIPTS`, traps `Vector3.prototype.isVector3`, wraps every method): one site in 3.6 million
  calls over a 25 s shooting match, stack `getSize <- get width <- getDepthBuffer <- beginRender <- _renderScene <-
pipeline.ts:144 <- match-engine.ts draw` at the first frame (`work/t-327/exp/out/V2.json`, real GPU `nvidia/ampere`).
- **Fix verified by simulation.** `work/t-327/exp/out/fixtrap.js` gives every unsized `DepthTexture` a `-1 x -1` image at
  construction; with it (`P5.json`) every `Vector3` map group in the page stores at 0 B (was 11.6 to 12.2 B/store in
  `P3.json`), fresh `Vector3` 0 (was 5.9). The fix to land, in `apps/game/src/renderer/webgpu.ts` `createWebGpuRenderer`
  (not a T-327 write path; the T-314 child or orchestrator that owns it): after `new WebGPURenderer(...)`, before
  `init()`, `const image = renderer.getCanvasTarget().depthTexture.image; image.width = -1; image.height = -1;` citing
  `docs/research/hud-allocation.md`. `getDepthBuffer` only compares these with `===` and overwrites them
  (`WebGPUTextureUtils.js:612-628`), so no result or frame changes.
- **`{ x, y }` literals stay Tagged:** `@noble/curves` `toAffine` (trystero Nostr) returns `{ x: bigint, y: bigint }`
  (trace `toAffine+128/+147`; node repro `work/t-327/exp/litshare.mjs bigint`); `P5` `literalXY` still 6.0 B/store. Per-frame
  doubles never live in `{ x, y }` literals: `Float64Array` cells, as attempt 4 did for `RadarFrame`.
- Wrote `docs/research/hud-allocation.md` (cause, evidence, technique per case, five-step checklist), a paragraph in
  `docs/best-practices/threejs.md` ("Boxed stores in optimised code"), the research index row. `shell/live-text.ts` left
  as is: its rule is the React per-tick render (T-331), which the new page does not cover. `pnpm --filter @botzin/doc-links
start check`: PASS, 0 broken.
- **Next for the T-327 worker:** once the seed lands, re-run attempt 4's `L2`-style diagnostic (`opt.ts`,
  `SETTLE_SHOOT=1 SETTLE_MS=120000 PROFILE=1`) to see what remains of `nameplate.update` 65 B/frame and `placeFrame`
  26 B/frame; apply the checklist to what remains. The gate settle change (attempt 4) is still needed for warm-up.

### 2026-11-17 orchestrator: back to open, second budget

Technique: `docs/research/hud-allocation.md` (attempt 5). T-330 applies the `webgpu.ts` depth-texture seed first.
Then: the last 65 B/frame of `nameplate.update` and `placeFrame` 26 B/frame, by the note's checklist (Vector3 stores
should be gone; any `{ x, y }` literal goes to `Float64Array` cells). Owner accepted (2026-11-17) the radar cells and
`BOTZIN_JS_FLAGS` in `e2e/browser.ts`; they land with this task.

### Attempt 6 (re-analyst, 2026-11-17): second budget 1/3, nameplate.update 65-88 B/frame still open

- Re-measure (seed and 10-shot settle in the tree; real clock settle 10 shots; manual clock settle shows 0 shot events, not my files): gate `g5-1.out` (record `work/runs/dc77178-d68d214a823f2a7f/t327-g1.result`, FAIL on others' sites). My files, real clock: `nameplate.ts update` 64.4 B/frame (516 B samples, flat), `gui-font glyphLayout` 16.7 (9 to 14 frames, on a plate text redraw), `wind-arrow.ts setBasis` 6.1 (LATE). Manual clock: none of my files. `pose3d`, `radar.build`, `placeFrame`, `sameFrame` are gone.
- Changed: `nameplate.update` writes `screen` and `textBox` by field instead of `Vector2.set`/`Vector4.set`; `wind-arrow.ts` `toScene` by field stores and `setBasis` writes the 16 matrix elements as `makeBasis` does. Tests 23/23. Gate `g5-2.out` (`dc77178-f8c2a51b9d61be27/t327-g2`, with the `nameplate`/`toScene` edit only, before the `setBasis` write): `update` 87.7 B/frame (not lower), `setBasis` 6.0.
- Partial-inlining diagnostic (`BOTZIN_JS_FLAGS=--max-inlined-bytecode-size=60`, `work/t-327/g5-inl.out`): `update` stays its own leaf at 85.8 B/frame, so the boxes are in `update`'s own body, not in a non-inlined callee; `makeBasis` (three.core.js:8063) shows as its own frame at 8.5 B/frame, which the `setBasis` edit removes (not yet re-measured). Wind-arrow pose frames appear only as decaying warm-up there.
- `HYPOTHESIS` (untested): the three `mesh.matrix.elements[12..14] = n[0..2]` stores per shown plate box when `Matrix4.elements` has a generic (PACKED_ELEMENTS) kind. Experiment A (those stores removed) was started in the shared tree for a few seconds (14:45:05 to 14:45:14 UTC, `nameplate.ts`) and stopped and restored at the coordinator's order; its run never measured (empty log). Restored file equals `work/t-327/nameplate.good.ts`. Further experiments go on a copy only.
- Not done: Classic rows, second same-key gate run, Accepted-sites proposal. `glyphLayout` is a per-redraw array (on change): proposed below if it stays after the other sites are clear.

## Accepted sites (proposed), attempts 6 and 7 (proposals; the orchestrator moves validated ones)

- `gui-font.ts glyphLayout`, kind: on a change. One `xs` array and one result object per plate text redraw (`nameplate.ts:104` `drawPlate` and `:216`, called when a plate's text or health changes). Measured: 11 frames in both full-settle runs (frames 1002..1809 in a 2381-frame window, two bursts at bins 5 and 7), 10.4 and 10.9 B/frame, sizes 520 to 540 B (an array growing by `push`). Proposed `maxFrames`: 20 (3 to 15 seen over 6 runs).
- `nameplate.ts update => (native):0 atan / tan / abs`, kind: warm-up (the gate's DECAYING class). 0.4 to 1.3 B/frame in the first two bins (frames 137 to 306) of the window only: `update` is in Maglev there, where the `Math.atan/tan/abs` builtin calls box (`work/t-327/bench/mm.mjs`); flat and gone once TurboFan has it. Proposed: accept a DECAYING site whose last sample lies in the first 30 percent of the window and whose function reaches status 41 in the window; `maxFrames` 400. This is an oracle rule change (owner), not a code change.

### Attempt 6, continuation (same attempt, coordinator messages): bisect done, oracle item 1 not met

- Matrix4 hypothesis refuted: `work/t-327/exp/m4probe.ts` (`out/M4a.json`, real GPU, 11.5 million wrapped calls): fresh `new Matrix4().elements` is PACKED_DOUBLE (`%HasDoubleElements`), no non-number element in any call. `makeBasis` still boxes as an argument-passing site; `setBasis` now writes the 16 elements.
- Bisect without touching the tree: `work/t-327/exp/variant.config.mjs` serves a variant of `nameplate.ts` from `work/t-327/variants/` through a Vite pre-plugin; `optv.ts`, `runv.sh`, `sites.mjs`. Update samples per window frame (516 B each), 120 s settle (all TurboFan, `L0`..`L3`, `M1`, `M2`): whole `update` 0.19; stopped before the projection 0.106; stopped before the first `dx` 0.0; no sqrt (M1) 0.098; sqrt called but unread (M2) 0.25. So the residue sits between the eye read and the visibility result (the `dx..distance` arithmetic and the `sqrtSlot(root)` call inside the per-plate loop), plus about 0.09 after it (project, anchor, quad, rect). `occluded` and `toTorque` are not it (V1 unchanged). `update` is Maglev until frame about 10700 in the real match (tier log `out/V0.json`), which the 50 s settle windows partly catch.
- Tried and reverted: `Math.sqrt` for the plate loop distance. Gates `g6-1`, `g6-2` (key `dc77178-ffb7e064f0ff040f`, records `work/runs/dc77178-ffb7e064f0ff040f/t327-h1.result`, `t327-h2.result`; two gates at once cut the settle to 3972 and 3138 frames, so tiers differed): `update` 93.8 and 99.2 B/frame, no better. The tree holds the `sqrtSlot` version again (equal to `work/t-327/nameplate.good.ts`).
- Final tree: Classic rows 1, 2, 3, 4, 8: 5/5 PASS, no re-bless (`work/runs/dc77178-4099bdb3156f76a0/t327-classic-g.result`). Tests 23/23 (nameplate, wind-arrow). Oracle item 1 NOT met, item 3 partial (MVP, restart not run).
- Residue as proposed sites, none yet justified as "once per turn or only on a change":
  - `nameplate.ts update` (profile line 437), 65 to 100 B/frame real clock, flat: not accepted (steady per-frame); cause inside the per-plate loop, cut points above.
  - `wind-arrow.ts setBasis` 6 to 24 B/frame, `wind-arrow-pose.ts poseWindArrow`, `orientFromDir`, `torqueAxesOfCamera` 18 to 58 B/frame (LATE: after a wind change or camera move; the pose rebuilds on a change, but the functions run in Maglev for a long window in the loaded runs).
  - `gui-font.ts glyphLayout` 10 to 38 B/frame in 8 to 15 frames: a plate text redraw (on a health or name change), one array and one result per call; trigger: `drawPlate` -> `glyphLayout` on a text change (`nameplate.ts:104`, `:216`).
- Next, for a re-architect: the per-plate loop of `update` in TurboFan (variants in `work/t-327/variants/`), or a gate that holds the tiers (the manual clock shows none of these files).

### Attempt 7 (re-analyst, 2026-11-17): full-settle gate, cause of the per-plate residue not named, two sites proposed

- Step 1, gate under `work/.gpu-measure.lock` with a full settle (11501 and 11564 frames, 10 shots; keys `dc77178-e18aa5e3f5044dfb` and `dc77178-8629f269c0ea4b73`, they differ because peers edited; `work/t-327/g7-1.out`, `g7-2.out`, records `work/runs/<key>/t327-i1.result`, `t327-i2.result`): `wind-arrow.ts setBasis`, `wind-arrow-pose.ts` (`poseWindArrow`, `orientFromDir`, `torqueAxesOfCamera`), `radar`, `world-labels`, `trajectory-aid` are absent on both clocks. They only listed in the earlier runs that held a short settle (3000 to 4000 frames, two gates at once): a tier effect, not code. Left on the real clock: `nameplate.ts update` 195.1 and 198.7 B/frame (bins `322 263 25 47 45 ...` and `362 225 41 44 62 ...`: two heavy bins at the start of the window, then flat at about 40 samples per bin, about 90 B/frame), `gui-font.ts glyphLayout` 10.4 and 10.9 B/frame (11 frames in both), and `update => atan/tan/abs` 0.4 to 1.3 B/frame DECAYING (frames 137 to 306). Manual clock: none of these files.
- Step 2, why `nameplate.update` stays. Evidence (all `work/t-327/exp/out/`):
  - Tier: at the window's start `update` is Maglev (status 25, `V0.json` tier log: Maglev from frame 213, TurboFan only at about 10694, every shot deopts it back, `update 16385/25` at frames 821, 1043, 1897, 2518); the two heavy bins are that Maglev time, where each `Math.atan/tan/abs` builtin call boxes (the DECAYING lines) and every double result is boxed.
  - Steady state in TurboFan (120 s settle, all `update` status 41): 0.19 samples per frame (about 98 B/frame, `L0`); stopped before the first `dx` 0.0 (`L3`); stopped before the projection 0.106 (`L2`); no sqrt 0.098 (`M1`); `sqrtSlot` called but unread 0.25 (`M2`). So the boxes are between the eye read and the visibility result and again after the projection; `occluded` and `toTorque` are not them (`V1`), nor is the `Matrix4` elements kind (`M4a.json`: `PACKED_DOUBLE`) nor any numeric field of `Vector2/3/4` or `Material.opacity` (`P7.json`, store probe on `x`, `y`, `z`, `w`, `opacity`, TurboFan: 0 B/store).
  - Allocation stacks (`--trace-allocation-stack-interval=3000`, `S1`, last quarter of the log): the top frame is an optimised `update` at about 20 distinct code addresses, in clusters of 3 to 4 allocations spaced about 40 bytes apart (`0x...5a63, 5a86, 5aae, 5ad8` and `600a, 6054, 6095`): a run of boxed double stores, not one call. The optimised frames carry no source line, so the value is not named. `HYPOTHESIS` (untested): per-plate doubles flowing through `plate.*` fields or `const` locals live across the non-inlined `sqrtSlot`/`plateVisibilityOf`/`projectSlots` calls. Value-level cause: NOT established.
- Step 3, classification:
  - (a) fix: `wind-arrow.ts` `toScene`/`setBasis` (done, `makeBasis` boxed its 16 arguments), `nameplate.ts` `screen`/`textBox` field stores (done, no measured effect).
  - (b) proposals, in "Accepted sites (proposed)" below and in `docs/mail/T-314.md`: `glyphLayout` (on a text change, `maxFrames` 20), and the DECAYING `update => atan/tan/abs` Maglev warm-up lines.
  - (c) open, not proposed for acceptance: `nameplate.update` steady about 90 B/frame; it is a per-frame site. Next step for a re-architect: the `--print-opt-code` or `--trace-turbo` disassembly of `update` at the clustered addresses, or the Turbofan graph of the plate loop.
- Step 4: two full-settle gate runs above (both FAIL on `nameplate.update`, `glyphLayout`, the DECAYING lines, and on other workers' sites); Classic rows 1, 2, 3, 4, 8 5/5 PASS no re-bless (`work/runs/dc77178-4099bdb3156f76a0/t327-classic-g.result`, tree unchanged since). MVP and restart not run (oracle item 3 partial). Tree: `sqrtSlot` restored, equals `work/t-327/nameplate.good.ts` plus nothing else.

### Validation (2026-11-17, Opus re-architect) - FAIL

- **Citations.** Read the T-327 log, attempts 1-7, and the T-341 hand-over. `pnpm --filter @botzin/doc-links start check`: `PASS doc-links check: 3058 citations in 670 files, 14 Covers entries, 0 broken`. New files (`effects/hypot.ts`, `effects/effect-clips.ts`, `renderer/camera-look.ts`, `packages/movie/src/trail.rs`) cite only `T-NNN` history; no spec covers them (no spec exists for these modules), a gap for the docs, not this oracle.
- **Oracle.** Gate 3 runs on one key `dc77178-2ec7cc94d8f4eff9` (frozen tree, real GPU `nvidia/ampere`, 10-shot settle, `flock work/.gpu-measure{,.2}.lock`): `work/runs/dc77178-2ec7cc94d8f4eff9/val-gate-{1,2,3}.result`, all `FAIL game e2e` (real clock 111 / 120 / 107 unaccepted sites, 887 / 927 / 949 B/frame summed; manual 4 each, 131 / 143 / 138). Every site, owner, cause class and entry verdict: `work/t-314-final/residue.md`. Classic `val-classic.result` 10/10 PASS (no re-bless), restart `val-restart.result` 1/1 PASS, planted control `val-restart-plant.result`, MVP `val-mvp.result`, levers `val-levers.result` (same directory).
- **Harness defect found.** The gate writes its heap profiles to `apps/game/work/allocation/` (cwd-relative, untracked, not ignored); `run-record` hashes untracked files under `apps/`, so each gate run changes the next run's key. Runs 1-2 shared the key by running side by side; run 3 shared it after moving the two runs' profiles to `work/t-314-final/profiles/`. Earlier "keys differ, peers edited" pairs are at least partly this.
- **Oracle (this task).** Item 1: none of `wind-arrow*`, `radar`, `nameplate*`, `world-labels`, `trajectory-aid` lists a site in 3 runs on one key (only the `ok RECURRING engine` render lines). Still listed in a write path: `gui-font.ts:18 glyphLayout`, 12.5 / 15.8 / 12.8 B/frame in 13 / 14 / 12 frames. All of its bytes come from the React HUD, not the plates: the heap profiles (`work/t-314-final/profiles/real-clock-*.heapprofile`, `node work/t-314-final/callers.mjs <profile> glyphLayout`) put them under `Chat.tsx:133` > `chat-rules.ts:145 wrapLine` (26-35 KB), `CenterPrint` and `GuiTextView`. The `nameplate.ts update => atan/tan/abs` warm-up proposal is moot (that code left with T-341). Item 3: tests pass (apps/game 1185 pass bar the browser test). Classic `work/runs/dc77178-2ec7cc94d8f4eff9/val-classic.result` 10/10 PASS, no re-bless; restart `val-restart.result` 1/1 PASS; planted control `val-restart-plant.result` FAILs as expected; MVP `val-mvp.result` 7/7 PASS; levers `val-levers.result` PASS (all key `dc77178-2ec7cc94d8f4eff9`).
- **Frames.** Viewed this run's Classic frames `work/t-130/evidence/2026-11-17T16-58-59-462Z/final.png` and `fire.png`: bot, terrain, sky, HUD and the plate `Player.1 (1)` with its bar, as before.
- **Diff.** none against invariants or owner rules. Oracle files: `git diff HEAD --stat -- apps/game/e2e` lists only `allocation-sites.ts` (orchestrator, the approved additive-pass engine entry), `allocation.ts` and `levers.ts` (T-336, validated) and `browser.ts` (`BOTZIN_JS_FLAGS`, owner-accepted); no worker edited its oracle.
- **Verdict.** FAIL on item 1 only: `gui-font.ts glyphLayout` is listed. The `glyphLayout` maxFrames 20 proposal is rejected: it names the wrong trigger and its count is observed, not from code. The fix is in T-331's paths: wrap each chat line once when it arrives, not on every HUD render. No T-327 code needs to change. The task closes when the gate stops listing the site.

### Attempt 8 (re-analyst, 2026-11-17): world-labels regression, environmental canvas cause, fixed

- Cause: not the T-327 edits. Reverting `world-labels.ts` to dc77178 and removing the Vector3 depth seed changed nothing; probes showed the sprite state correct but the label canvas all zeros (`fillRect` then `getImageData` gave `[0,0,0,0]`, also on a bare `data:` page). An accelerated 2D canvas is blank on this Chrome 156 real-GPU harness; `willReadFrequently: true` canvases work.
- Fix: `world-labels.ts` `drawLabel` uses `getContext('2d', { willReadFrequently: true })` (software canvas, as `gui-font.ts`). No allocation change.
- Records: `work/runs/55cd22d-d040c7e2d928f0e2/fix-labels-e2e.result` (all 7 label checks ok; remaining FAILs are the same audio and allocation checks as the earlier `close-e2e` record), `fix-labels-classic.result` (rows 1,2,3,4,5,8: 6/6 PASS, no re-bless).

### Closed with T-400 (orchestrator, 2026-11-19, session 9)

The owner merged this task into T-400 (2026-11-18) and, closing it, replaced the zero-allocation target
(2026-11-19): avoid per-frame allocation in the three.js canvas path, accept a minimal measured residue by name,
re-profile after each big milestone; the React and JavaScript UI is outside the rule. The wind compass is fixed (`b2eb55a`, `5d47f9a`, `c6cca5b`); the radar and nameplates render through the accepted engine `render` entry. T-400's rounds were
validated by V13 and V14 (`work/par/val-v13/verdict.md`, `work/par/val-v14/verdict.md`); its gate passes twice on
`13578bd-22c36367338c4c5c` (`work/t400/t400-close4-1.log`, `-2.log`).

- **Owner, 2026-11-19 (session 9):** "Close with T-400": T-400's validator verdicts (V13, V14) count for this task.
