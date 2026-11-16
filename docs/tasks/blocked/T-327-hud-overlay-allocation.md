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
- **Attempts:** 3/3
- **Depends on:** T-214 (the gate and the site list)

## Objective

The 3D HUD overlays (wind arrow, radar, nameplates and labels) allocate nothing per frame or per tick in steady-state play (owner rule, 2026-11-11: heap may grow
with the app; per-frame allocation in port code may not).

## Done when

- [ ] Gate shows no site of these files on either clock, 2 runs on one key (record paths)
- [ ] Accepted sites (proposed), if any, each with a cited reason
- [ ] Module tests, Classic 10/10, MVP 7/7, restart and planted control pass

## Notes / evidence

- Write paths (this task only; other T-314 children hold the rest of `apps/game/src`):
  - `apps/game/src/renderer/wind-arrow.ts`
  - `apps/game/src/renderer/wind-arrow-pose.ts`
  - `apps/game/src/renderer/radar.ts`
  - `apps/game/src/renderer/nameplate.ts`
  - `apps/game/src/renderer/nameplate-rules.ts`
  - `apps/game/src/renderer/world-labels.ts`
  - `apps/game/src/renderer/gui-font.ts`
  - `apps/game/src/renderer/trajectory-aid.ts`
  - Tests beside those files, `work/t-327/`, this file, `docs/mail/T-327.md`.
- Not writable: `apps/game/e2e/` (the gate is the oracle), any other child's paths.
- Site list: every entry in `work/t-214/*-clock-*.sites.json` (and the T-214 task's "Port-code sites" table) whose
  `frame` file is in the write paths; per-file totals in `work/t-214/by-file.txt`. wind-arrow.ts 8.8, radar.ts 8.7, nameplate.ts 7.9 KB/frame (real clock) lead the whole list; most are allocations inside three.js reached from these overlays, so look for per-frame object, material or render-target churn and extra render calls first. T-313 (labels, on hold) holds no files.
- How to fix: `docs/best-practices/threejs.md` "Memory leaks and object pools" and "Draw calls, instancing and
  animation": reuse scratch objects; pools with an owner and a cleanup path; no closures, arrays or strings created in
  render or tick paths; GPU paths over per-frame CPU loops. A rewrite keeps its source citations and passes the parity
  tests of the code it replaces.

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
