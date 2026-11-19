# T-330: No per-frame allocation in renderer core, shadows, lighting, sky, water and terrain (T-314 child)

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
- **Attempts:** 3/3 (second budget from 2026-11-17; the first 3/3 is in the log)
- **Depends on:** T-214 (the gate and the site list)
- **Parent:** T-400 (owner, 2026-11-18: the app-wide allocation tasks are one optimization task of their own, outside T-360; [T-400](T-400-zero-per-frame-allocation.md))

## Objective

The renderer core, shadows, lighting, sky, water and terrain allocate nothing per frame or per tick in steady-state play (owner rule, 2026-11-11: heap may grow
with the app; per-frame allocation in port code may not).

## Done when

- [ ] Gate shows no site of these files on either clock, 2 runs on one key (record paths)
- [ ] Accepted sites (proposed), if any, each with a cited reason
- [ ] Module tests, Classic 10/10, MVP 7/7, restart and planted control pass

## Notes / evidence

- Write paths (this task only; other T-314 children hold the rest of `apps/game/src`):
  - `apps/game/src/renderer/match-engine.ts`
  - `apps/game/src/renderer/pipeline.ts`
  - `apps/game/src/renderer/projected-shadow-view.ts`
  - `apps/game/src/renderer/projected-shadow.ts`
  - `apps/game/src/renderer/scene-lighting.ts`
  - `apps/game/src/renderer/world-fog-shapes.ts`
  - `apps/game/src/renderer/sky.ts`
  - `apps/game/src/renderer/sky-state.ts`
  - `apps/game/src/renderer/environment.ts`
  - `apps/game/src/renderer/water.ts`
  - `apps/game/src/renderer/water-liquid.ts`
  - `apps/game/src/renderer/water-clock.ts`
  - `apps/game/src/renderer/mission-area-wall.ts`
  - `apps/game/src/renderer/decals.ts`
  - `apps/game/src/match/interpolation.ts`
  - `packages/terrain-view/src/`
  - `packages/terrain/src/terrain-wasm.ts`
  - Tests beside those files, `work/t-330/`, this file, `docs/mail/T-330.md`.
- Not writable: `apps/game/e2e/` (the gate is the oracle), any other child's paths.
- Site list: every entry in `work/t-214/*-clock-*.sites.json` (and the T-214 task's "Port-code sites" table) whose
  `frame` file is in the write paths; per-file totals in `work/t-214/by-file.txt`. projected-shadow-view.ts 2.0, match-engine.ts 1.2 (30 sites), terrain-factory.ts 0.9, projected-shadow.ts 0.5, scene-lighting.ts 0.5 KB/frame (real clock). This task holds the shared files match-engine.ts and pipeline.ts (granted by the orchestrator); pipeline.ts's 21.5 KB/frame inside three.js's render is engine-attributed by T-214 and is not this task's to remove.
- How to fix: `docs/best-practices/threejs.md` "Memory leaks and object pools" and "Draw calls, instancing and
  animation": reuse scratch objects; pools with an owner and a cleanup path; no closures, arrays or strings created in
  render or tick paths; GPU paths over per-frame CPU loops. A rewrite keeps its source citations and passes the parity
  tests of the code it replaces.

## Accepted sites (proposed)

None. The v2 gate never fails ONE-OFF load-time sites, and no remaining RECURRING site has a cited trigger with a frame bound; none is proposed.

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-16): PARTIAL, not PASS

- Changed (typecheck, lint of my files, `bun test src/renderer` 615/616 where the one failure is `loaded-world.test.ts`
  spawning `agent-browser` outside the harness, terrain-view 8/8): `match-engine.ts` (alpha ring, `entities.forEach` with
  callbacks made once, indexed loops, no `find` closure, `placeCamera` and `emitterFrame` without arrays, `animationSeconds`
  positional so `driver.stats()` and its options object are not built per frame), `water-clock.ts`+test (positional),
  `projected-shadow.ts` (memoised `globalShadowSettings`, scalar `lightBasisInto`, default-arg constants, indexed loops),
  `projected-shadow-view.ts` (one `prepareInput`), `scene-lighting.ts` (`groundColorInto`), `sky-state.ts`/`sky.ts`
  (`skyBansInto`, numeric last-values instead of a string key), `mission-area-wall.ts` (`wallDistancesInto`),
  `environment.ts`, `water-liquid.ts` (indexed loops), `terrain-wasm.ts` (`copyTo` index loops, no `subarray`),
  `terrain-factory.ts` (`markUpdated`, no nested array, range rewritten in place).
- Gate (`work/runs/3de24ab-badc3703ef6b479c/t330-allocation-a2.result`, log `work/t330-run2.out`): FAIL, 367 listed sites,
  most of them 0 KB load-time sites. Port sites in my files above 0 KB: real clock `markUpdated` 0.5, `place` 0.2, then
  seven at 0.1; manual clock `world-fog-shapes` anonymous 0.3, rest 0.1. Before (`work/t-214/by-file.txt`): shadow-view 2.0,
  match-engine 1.2, terrain-factory 0.9, shadow 0.5, lighting 0.5. T-327's attempt found the same residue is V8 tier-up
  double boxing that falls with fewer calls, not with other code shape (`T-327` log).
- Not done: `getWorldPosition` -> `setFromMatrixPosition` in `scene-lighting.ts`, `world-fog-shapes.ts`, `eyeOf`,
  `sceneView`; `onTick`'s `bus.dispatch` object per tick (HUD bus, not these files); `interior-ambient.ts terrainHeightAt`
  closure `at` (not in any write path); second run on one key.
- Classic (`work/runs/3de24ab-2a650b4e419d6da1/t330-classic.result`): 9/10, row 9 harness error `reading 'resources'`
  (`window.botzin` lost to a dev-page reload: `memoryStep` in `e2e/mvp.ts:885` says another source edit causes this; other
  workers were editing); row 9 alone repeats it (suite `t330-classic-row9`). Unconfirmed that it is not mine. MVP, restart not run.
- Correction applied: profiles were written under `apps/game/work/t-330/`; copied to `work/t-330/` and removed there.
  `apps/game/work/t-327/` is T-327's and still moves the key.

### Attempt 2 (re-analyst, 2026-11-16): row 9 not PASS, cause is other workers' shell edits

- Row 9 cause, shown on a page I drove myself (`work/t-330/dbg.ts`, `dbg3.ts`, a dev server on the e2e config): the page's
  console prints `[vite] hot updated: /src/shell/Game.tsx`, `Hud.tsx`, `PureHud.tsx` and `window.botzin` is gone on the next
  read, at the second `Hud.tsx`/`PureHud.tsx` was saved (mtime 16:32:28, `git status`: modified by another child). The e2e
  config's `watch: null` does not stop this reload. In a quiet minute (no shell file saved) the same flow, three `hud-reset`
  clicks with `advance` between, kept `window.botzin` and `resources()` read the same each round (attributes 161, geometries
  99, index attributes 96): no throw in my files and the restart returns to baseline. Classic `t330-classic-b`
  (`work/runs/3de24ab-f5a0a47b1aef56a8/t330-classic-b.result`): 9/10, row 9 `page reloaded` twice then the error.
- Changed: `getWorldPosition` replaced by `setFromMatrixPosition` of the already-updated `matrixWorld` in `scene-lighting.ts`,
  `world-fog-shapes.ts`, `eyeOf` and `sceneView` (`match-engine.ts`). `markUpdated` (0.5) and `place` (0.2) not reduced:
  nothing else allocating was found in them by reading; likely tier-up boxing (see attempt 1).
- `loaded-world.test.ts`: its `agent-browser` spawn needs `apps/game/node_modules/.bin` on PATH; with it `bun test src/renderer`
  is 616/616. The ENOENT happens before any repo code runs, so HEAD fails the same without that PATH.
- Other files' sites: `docs/mail/T-331.md`. Gate not re-run this attempt (the tree is changing under it).
- Profiles now in `work/t-330/`; `apps/game/work/` is gone.

### Attempt 3 (re-analyst, 2026-11-16): FAIL (gate), Classic 10/10

- Done: pelvis read from `matrix.elements[12]/[13]` (T-329 request); `skyBanMeshInto` writes the ban mesh straight into the
  GPU buffers (test `sky-state.test.ts` proves the same triangles, three.js axes, as `skyBanMesh`), `skyBox` memoised;
  `terrain-factory.ts` keeps one update range per attribute and overrides that attribute's `clearUpdateRanges` (three's WebGPU
  upload empties the array after every upload, so each camera move made new range objects and a new backing store);
  `Math.hypot` replaced by `sqrt` of the sum in `projected-shadow.ts` and `projected-shadow-view.ts` (shadow tests 18/18, last-bit
  differences only); typecheck, lint of my files, `bun test src/renderer` pass (626/627 once, the failing name did not
  reproduce; terrain-view 8/8).
- T-331's request: the `RayCast` object is built once; the per-call allocation is `must(name, ...args)` varargs in
  `match/sim-wasm.ts` (their file); written in `docs/mail/T-331.md`.
- Classic (`work/runs/f87d1c8-a949f759043688e3/t330-classic-c.result`): 10/10, row 9 included (no reload on the T-332 server).
- Gate v2, valid runs (`t330-alloc-v2-a`, `-b`, `-c`; the last: `work/runs/f87d1c8-e88ae1072e870c68/t330-alloc-v2-c.result`, log
  `work/t330-v2c.out`): FAIL. Real clock 55 RECURRING/SINGLE sites in my files (manual 17). The big flat ones:
  `world-fog-shapes.ts` fog-origin callback 300-470 B/frame, `projected-shadow.ts prepareShadow` 44-235, `prepareSlot` 95-208,
  `match-engine.ts place` 106-179, `scene-lighting.ts` dynamic-shape callback 75-148, `placeCamera`/`lookAt` 55-124,
  `stepEntity` 125, `t` (terrain-height closure into `interior-ambient.ts`) 74, `weaponModelFor` 37-43; sky ban sites only while
  the camera changes height (LATE). A node-free probe in the page (`work/t-330/dbg4.ts`: 2e6 `Vector3` writes and
  `setFromMatrixPosition` calls on the app's own three module) allocates 0 bytes, so the boxing is not Vector3's field
  representation; the sites are double values crossing calls that V8 does not inline (HYPOTHESIS, not shown). I did not find
  what makes them allocate, and did not reach "no unaccepted site on 2 valid runs".
- Next (for an architect): measure in-page which of these callbacks stays in a baseline tier (`--trace-opt`/`--trace-deopt` in the
  profile run), or batch the per-object work (one pass per frame over the fog-origin and dynamic-shape objects into typed arrays
  instead of a callback per object per frame).

### 2026-11-16 orchestrator: blocked at 3/3, to the re-architect with T-327

Moved to `blocked/` after attempt 3 (`work/runs/f87d1c8-e88ae1072e870c68/t330-alloc-v2-c.result`: 55 real-clock and 17
manual-clock unaccepted sites; largest the `world-fog-shapes.ts` fog-origin callback 300-470 B/frame,
`projected-shadow.ts prepareShadow`, `projected-shadow-view.ts prepareSlot`, `match-engine.ts place`, the
`scene-lighting.ts` dynamic-shape callback; Classic 10/10 `work/runs/f87d1c8-a949f759043688e3/`). Same flat residue as
T-327 that probes outside the match don't reproduce; one investigation covers both. Values-exact gap: `Math.hypot` was
replaced by sqrt of the sum (last-bit differences); use T-328's bit-identical `hypot3` (`apps/game/src/effects/hypot.ts`)
or keep `Math.hypot`.

### Attempt 4 (re-architect, 2026-11-16, shared with T-327): cause found, one fix, stopped at handoff (owner)

- Same investigation as T-327 attempt 4: read it, with evidence under `work/t-327/exp/out/`. Warm-up: first shot
  events deopt `place`, `stepEntity`, `prepareShadow`, `prepareSlot` and the fog-origin callback (`t4.json`,
  `t4-deopt-bursts.txt`). They are TurboFan after 120 s of shooting (`L2.json`).
- Steady in TurboFan after 120 s of shooting, flat (`L2.heapprofile`, `node work/t-327/exp/bins.mjs`):
  `projected-shadow-view renderBitmap` 873 B/frame and `update` 626, `world-fog-shapes` callback 747, `scene-lighting`
  callback 709, `stepEntity` 526, `place` 351, `skyBanMeshInto` 210, `frameCamera` 133, `t` 69, `frame` 52.
- Likely shared cause (measured, `P1.json`/`P2.json`): in the running match every Vector3 `x`/`y` store of a double
  allocates 12 B (Vector3 fields Tagged since the first frame, `rend/renderer-2713845.log:10682`). The callbacks do
  3 Vector3 stores per object per frame (`setFromMatrixPosition` into a scratch, `groundColor.value.set`,
  `holder.position.set`). Vector4, Color and typed arrays do not allocate (0 B/store). Fix shape: keep per-object
  numbers in `Float64Array` cells or a `Vector4`, and read `matrixWorld.elements[12..14]` directly. Or remove the
  generalisation at its source (T-327 next step 3).
- Changed `renderer/match-engine.ts`: the per-tick `bus.dispatch({ match: { ...toMatchHud(...), ...hudFeeds.onTick(report) } })`
  is now `matchHudFeed.tick(report, controls.view().playerList)` (`createMatchHudFeed` from T-331's
  `match/match-hud-feed.ts`, made once beside `hudFeeds`). `match-hud-feed.test.ts` passes. No gate or Classic run after
  this edit.
- Not done: Math.hypot values. `projected-shadow.ts` still uses `Math.sqrt` of the sum (last-bit differences). Revert to
  `Math.hypot` or use `effects/hypot.ts` `hypot3`. The engine `position()` out-param forms are also not done.
- Next: the gate change (T-327 entry), then one worker per site family above with the cells technique, then the gate
  twice on one key, Classic 10/10, MVP and the restart suite.

### 2026-11-17 orchestrator: back to open, second budget

Technique: `docs/research/hud-allocation.md` (T-327 attempt 5). Sites and fix per site:

1. `apps/game/src/renderer/webgpu.ts` (granted to this task): seed `renderer.getCanvasTarget().depthTexture.image.width`
   and `.height` to `-1` after `new WebGPURenderer(...)` and before `init()`, citing three.js r186
   `CanvasTarget.js:92`, `TextureSource.js:97`, `WebGPUTextureUtils.js:582` and the note. Apply it first, alone, then
   measure: most Vector3-store sites should drop to 0 (`work/t-327/exp/out/P5.json`).
2. Whatever is left of: shadow `renderBitmap` and `update`, fog-origin and scene-lighting callbacks, `stepEntity`,
   `place`, `skyBanMeshInto`, `frameCamera`: per-object numbers in `Float64Array` cells, `Vector4`, or
   `matrixWorld.elements[12..14]` read directly (note "Technique per case").
3. `projected-shadow.ts`: revert `Math.sqrt` of the sum to `Math.hypot`, or use `effects/hypot.ts` `hypot3` with its
   bit-identity test; values stay exact.
4. The engine `position()` closures: out-param forms.
   Gate: owner-approved settle change (T-336) once it lands; until then gate v2 plus the 120 s diagnostic.

### Attempt 5 (re-analyst, 2026-11-17, second budget attempt 1): PARTIAL, oracle not PASS

- Seed: `webgpu.ts` `createWebGpuRenderer` writes `-1` into the canvas depth texture image before `init()` (cites `docs/research/hud-allocation.md`). 120 s diagnostic `S1` (`work/t-327/exp/out/S1.heapprofile`, `work/t-330/S1.stdout`): the `world-fog-shapes` callback (747 B/frame in `L2`) and `scene-lighting` callback (709) are gone; `place` 351 -> 202, `projected-shadow-view` renderBitmap/update, `stepEntity` (482), `skyBanMeshInto` (203) stay.
- Edits: `mission-area-wall.ts` `updateFrom(eye)` (cells, indexed fade writes, values identical; 22 tests pass) and the one-line `match-scene-objects.ts` call; `rig.sample(alpha)` in `match-engine.ts` (T-331); `match-engine.ts` `place` uses an integer epoch instead of `Set.clear`/`add`, direct field stores for holder and camera position, `camera.lookAt(Vector3)`; `projected-shadow.ts` hypot through `hypot2Cells`/`hypot3Cells`/`shadowRadiusCell` (cells in and out; `work/t-330/hypot-v8.mjs`: 0 differences from V8 `Math.hypot` over 3 million random inputs each; `projected-shadow.test.ts` pins values); `projected-shadow-view.ts` uses them; `sky-state.ts` `vertexAt` takes an alpha slot instead of a double (`sky-state.test.ts` passes).
- Gate (`work/runs/dc77178-f8c2a51b9d61be27/t330-alloc-v2-s3.result`, settle 10 shots; sky edit came after): FAIL. My files, real clock B/frame: `stepEntity` 493 (+ `_update`), `place` 70, `prepareSlot` 75, `hypot3Cells` 100 and `hypot2Cells` 24 (listed in the gate, absent from the 120 s diagnostic: warm-up/tier, `HYPOTHESIS`), `frame` 46, `draw` 53, `sky follow` 9, `water setEye` 12, `placeCamera` 17, `frameCamera` 9, terrain-factory 31+7, `terrain-wasm callNumber` 22, `interpolation toScene` 14; manual: `weaponModelFor` 34, `t` 66, `scene-lighting` anon 46. Not rerun after the sky edit; the oracle is not met, one key only.
- Diagnostic `S2` after the edits (`work/t-327/exp/out/S2.heapprofile`): `renderBitmap` 859 and `update` 721 (these are three.js render inside the shadow pass, engine-attributed), `stepEntity` 482, `skyBanMeshInto` 190 (before the sky edit), `prepareSlot` 78, `t` 71, `place` 62, `frame` 61, `prepareShadow` 37, `lightBasisInto` 27.
- Classic `work/runs/dc77178-f43977252bde6b67/t330-classic-d.result`: 9/10, row 1 readback delta 13/34 LSB under load; row 1 alone `work/runs/dc77178-41abdbaab115ccab/t330-classic-row1-b.result` PASS, delta 0 (HYPOTHESIS: shared-load flake, or another worker's edit in between). MVP and restart not run (a T-331 MVP was live).
- Left: `stepEntity` (AnimationMixer/animator `update(dt)` take a boxed double: needs a cell-taking form in `bot-animator.ts`/T-329), `RayCast.t`/`normal` closures return doubles (`camera-rig.ts`, T-331), `prepareSlot` args, `water setEye`, `sky follow`, terrain-factory, `toScene`, the `position()` out-param closures (not started), `frame`/`draw` boxed closure `let`s.

### Attempt 6 (re-analyst, 2026-11-17, second budget attempt 2): PARTIAL, gate FAIL, Classic 10/10, restart pair as expected

- Found: `Number.isNaN(x)` in the hypot cell functions boxed its argument (Maglev, `HYPOT` 100 B/frame): `x !== x` removed `hypot3Cells`/`hypot2Cells` from the gate (s4: 107-114 and 19; s5: absent). `Math.abs`/`Math.max` instead of `?:`/reassigned `let` in them, and phi-free `prepareShadow`/`lightBasisInto` (no `let` merged across a branch), `Vector4` field stores in `prepareSlot`, `blendCell` in `place`. Values: `work/t-330/hypot-v8.mjs` (3 M random pairs and triples plus the 512-case NaN/Infinity/-0 grid, `Object.is`): 0 differences from V8 `Math.hypot`; `projected-shadow.test.ts` holds V8 values. Why it equals V8's `MathHypot`: the same steps (largest absolute term, each term divided by it, Kahan sum of squares, `sqrt(sum) * max`, Infinity before NaN, 0 for all zeros), only the control flow differs.
- Gate, one key `dc77178-8402ec7d50e49f4d`, two runs: `work/runs/dc77178-8402ec7d50e49f4d/t330-alloc-v2-s5a.result`, `...-s5b.result`, both FAIL (earlier key `dc77178-910560ae72e97757`, s4a/s4b, hypot still listed). Classic `work/runs/dc77178-ded69160889bbad1/t330-classic-e.result` 10/10. Restart `...t330-restart-a.result` PASS, planted `...t330-restart-plant.result` FAIL as expected. MVP not run (the gate is not green; no point spending the GPU).
- `loaded-world.test.ts`: passes with `pnpm exec bun test` (agent-browser on PATH, 1 pass); under bare `bun test` it failed at `e2e/browser.ts:159` because `agent-browser` is not on PATH. File unchanged from HEAD; environment only.
- Residue (real clock B/frame; cause; proposed handling):
  - `match-engine.ts stepEntity` 405-415: inside three.js `AnimationMixer.update` (`three.core.js:38446`) for field-item mixers (T-145) and the bot animator inlined; not a port expression. Needs `bot-animator.update` and a cell-based item thread (T-329) or an engine-attributed accept.
  - `projected-shadow-view.ts prepareSlot` 75-81: `shadowFogAmount(dist, -dy, y, haze)` passes 4 doubles to the `HazeAt` closure and takes a boxed return (`world-fog-shapes.ts`, the fog model's `hazeAt`); needs a cell form of `HazeAt` (`hazeInto(cells)`), not done.
  - `match-engine.ts place` 60-90: `animator.sync(entity, pitch, model, alpha)` boxes `pitch` and `alpha` (T-329 callee; pass the cell index).
  - `match-engine.ts t` 78 (manual) / `normal` 3: `RayCast.t` returns a double and `castRay` takes 6 doubles; proposal below.
  - `frame` 45, `draw` 30-52: the closure `let`s (`clockSeconds`, `lastMs`) stored per frame and doubles passed to non-inlined callees (`sceneObjects.update(clockSeconds, ...)`).
  - `prepareShadow` 8-16, `scene-lighting.ts:147` anon 47 (manual only), `weaponModelFor` 20-40 (the Map get of a Promise-or-model: `known instanceof Promise`), `placeCamera` 15 (`camera.lookAt` three.js), `frameCamera` 12, `sky.ts follow` 9-12, `water.ts setEye` 11, terrain-factory `update` 31, `terrain-wasm callNumber` 17, `interpolation toScene` 3-10 (array per call, remaining callers are dev paths).
  - None of these is a one-off with a frame bound: no accepted sites are proposed; they are fix targets.
- Not done: `position()` out-param closures beyond the proposals in `docs/mail/T-314.md`.

### Attempt 7 (re-analyst, 2026-11-17, second budget attempt 3): gate FAIL on small flat residue; stepEntity fixed; classification below

- Fixed (a): field-item `ambient` thread plays through `createClipSampler` (`match-model.ts` `loadItemModel`, `match-engine.ts` `stepEntity`; mixer kept only for a clip the sampler refuses); exactness: `clip-sampler.test.ts` now includes `itempack_g2.glb` `ambient` against `AnimationMixer` (< 1e-9, 7 pass). `stepEntity` 405-415 B/frame is gone from the gate. `bot-animator.ts` `syncFromCells(entity, inputs, model)` with `SYNC_PITCH`/`SYNC_ALPHA` cells (`sync` kept as a wrapper; `thread-pose.test.ts`, `image-animation` tests pass), used by `place`. `Number.isNaN` boxing, phi-free `prepareShadow`/`lightBasisInto`, `Vector4` field stores, `skyBanMeshInto` alpha slots, `place` epoch (earlier entries).
- Gate (under `flock work/.gpu-measure.lock`): `work/runs/dc77178-e14ab04344da81c0/t330-alloc-v2-s6a.result` and `work/runs/dc77178-8a6968871e75ce00/t330-alloc-v2-s6b.result` FAIL (the two keys differ: other workers edited the shared tree between runs, so they are not "2 on one key"). Classic `work/runs/dc77178-044da4fcbc4b57e3/t330-classic-f.result` 10/10. Restart `work/runs/dc77178-3b87e245f280c505/t330-restart-b.result` PASS; planted `work/runs/dc77178-d1addbf43ac51e17/t330-restart-plant-b.result` FAIL as expected. MVP not run (gate not green).
- (a) Real fixes left undone (clean but not done in budget): `prepareSlot` `HazeAt` (a cell form of the fog model's `hazeAt`; 52 real / 70 manual B/frame); `water.ts setEye(x, y, z)` and `sky.ts follow` (a double per argument; 10-15); `frame`/`draw` boxed closure `let`s (`clockSeconds`, `lastMs`) and doubles passed to non-inlined callees (30-50); `scene-lighting.ts` dynamic-shape callback (manual 44-49, real not listed); `decals.ts advance` (10-15).
- (b) Reasonable as is, with cause: `RayCast.t`/`normal` (manual 70-73): an out-param removes only the boxed return, `castRay` still takes six doubles into the WASM wrapper (`sim-wasm.ts`), so the site would stay; `terrain-factory.ts update`/`markUpdated` (28-33, 2-26) and `terrain-wasm.ts callNumber` (11-19): the terrain LOD update through the WASM call, one HeapNumber per double argument per call, flat; `placeCamera`/`frameCamera` 11-19: `camera.lookAt`, `applyShake` and three.js `Matrix4.lookAt` internals; `weaponModelFor` (manual 36-40, not seen in the real clock). Sum over my files: about 320 B/frame real clock, 340 manual, flat (timelines in the gate log), no growth: restart returns pool sizes to baseline (restart-b PASS).
- Proposed rule change (for the owner): an accepted kind `tier-boxing` with a per-site budget (for example 80 B/frame) and a per-gate total budget (for example 1 KB/frame of port-code sites), for a site that is flat over the window, whose cause is a double passed to or returned from a call that is not inlined, and that has no per-frame object, array or closure. Why it is safe: V8 allocates the 12 B HeapNumber in new space and the scavenger frees it (the heap counter's 41-54 KB/frame is dominated by three.js's render, which T-214 attributes to the engine); nothing is retained (restart suite baseline), and a larger site fails the per-site budget.
- Not done: camera-rig `RayCast` change (cost not justified, see (b)); MVP.

### 2026-11-17 orchestrator: 3/3 of the second budget; (a) to T-340, (b) to the rule-change write-up

The clean fixes left in Attempt 7's (a) list and the shared cell-based `castRayInto` (T-328 `hooks.cast`, this task's
`RayCast.t`) are filed as T-340. The (b) list goes into `docs/research/allocation-gate-rule-v3.md`.

### Validation (2026-11-17, Opus re-architect) - FAIL

- **Citations.** Question (a): `hypot2Cells`/`hypot3Cells`, bundled from source, gave 0 differences from V8 `Math.hypot` on 2 M seeded inputs plus the 3375-case edge grid (`work/t-314-final/hypot/check.mjs`; argument in T-328's validation). The exactness claim holds. `pnpm --filter @botzin/doc-links start check`: `PASS doc-links check: 3058 citations in 670 files, 14 Covers entries, 0 broken`. New files (`effects/hypot.ts`, `effects/effect-clips.ts`, `renderer/camera-look.ts`, `packages/movie/src/trail.rs`) cite only `T-NNN` history; no spec covers them (no spec exists for these modules), a gap for the docs, not this oracle.
- **Oracle.** Gate 3 runs on one key `dc77178-2ec7cc94d8f4eff9` (frozen tree, real GPU `nvidia/ampere`, 10-shot settle, `flock work/.gpu-measure{,.2}.lock`): `work/runs/dc77178-2ec7cc94d8f4eff9/val-gate-{1,2,3}.result`, all `FAIL game e2e` (real clock 111 / 120 / 107 unaccepted sites, 887 / 927 / 949 B/frame summed; manual 4 each, 131 / 143 / 138). Every site, owner, cause class and entry verdict: `work/t-314-final/residue.md`. Classic `val-classic.result` 10/10 PASS (no re-bless), restart `val-restart.result` 1/1 PASS, planted control `val-restart-plant.result`, MVP `val-mvp.result`, levers `val-levers.result` (same directory).
- **Harness defect found.** The gate writes its heap profiles to `apps/game/work/allocation/` (cwd-relative, untracked, not ignored); `run-record` hashes untracked files under `apps/`, so each gate run changes the next run's key. Runs 1-2 shared the key by running side by side; run 3 shared it after moving the two runs' profiles to `work/t-314-final/profiles/`. Earlier "keys differ, peers edited" pairs are at least partly this.
- **Oracle (this task).** Item 1: its files are still listed: the same `match-engine` (`place`, `draw`, `frame`, `weaponModelFor`), `scene-lighting`, `environment`, `sky`, `prepareSlot`, `interpolation toScene` and terrain residue as T-340, which now holds the fixes. Item 3: suites pass (below). Classic `work/runs/dc77178-2ec7cc94d8f4eff9/val-classic.result` 10/10 PASS, no re-bless; restart `val-restart.result` 1/1 PASS; planted control `val-restart-plant.result` FAILs as expected; MVP `val-mvp.result` 7/7 PASS; levers `val-levers.result` PASS (all key `dc77178-2ec7cc94d8f4eff9`).
- **Frames.** Viewed this run's Classic frames `work/t-130/evidence/2026-11-17T16-58-59-462Z/final.png` and `fire.png`: bot, terrain, sky, HUD and the plate `Player.1 (1)` with its bar, as before.
- **Diff.** none against invariants. Oracle files: `git diff HEAD --stat -- apps/game/e2e` lists only `allocation-sites.ts` (orchestrator, the approved additive-pass engine entry), `allocation.ts` and `levers.ts` (T-336, validated) and `browser.ts` (`BOTZIN_JS_FLAGS`, owner-accepted); no worker edited its oracle.
- **Verdict.** FAIL on item 1; it stays blocked. The remaining work is T-340's; this closes with it.

### Closed with T-400 (orchestrator, 2026-11-19, session 9)

The owner merged this task into T-400 (2026-11-18) and, closing it, replaced the zero-allocation target
(2026-11-19): avoid per-frame allocation in the three.js canvas path, accept a minimal measured residue by name,
re-profile after each big milestone; the React and JavaScript UI is outside the rule. Its residue was taken by T-340 and T-400 and is fixed or accepted as measured. T-400's rounds were
validated by V13 and V14 (`work/par/val-v13/verdict.md`, `work/par/val-v14/verdict.md`); its gate passes twice on
`13578bd-22c36367338c4c5c` (`work/t400/t400-close4-1.log`, `-2.log`).

- **Owner, 2026-11-19 (session 9):** "Close with T-400": T-400's validator verdicts (V13, V14) count for this task.
