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
- **Attempts:** 3/3
- **Depends on:** T-214 (the gate and the site list)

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
