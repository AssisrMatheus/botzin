# T-329: No per-frame allocation in bot pose, movie playback and scene objects (T-314 child)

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

The bot pose, movie playback and scene objects allocate nothing per frame or per tick in steady-state play (owner rule, 2026-11-11: heap may grow
with the app; per-frame allocation in port code may not).

## Done when

- [ ] Gate shows no site of these files on either clock, 2 runs on one key (record paths)
- [x] Accepted sites (proposed), if any, each with a cited reason
- [ ] Module tests, Classic 10/10, MVP 7/7, restart and planted control pass

## Notes / evidence

- Write paths (this task only; other T-314 children hold the rest of `apps/game/src`):
  - `apps/game/src/renderer/bot-animator.ts`
  - `apps/game/src/renderer/movie-pose.ts`
  - `apps/game/src/renderer/thread-pose.ts`
  - `apps/game/src/renderer/image-animation.ts`
  - `apps/game/src/renderer/match-scene-objects.ts`
  - `apps/game/src/renderer/match-statics.ts`
  - `apps/game/src/renderer/shape-detail.ts`
  - `apps/game/src/renderer/sun-flare.ts`
  - `packages/movie/src/`
  - `apps/game/src/renderer/clip-sampler.ts` (new, T-329), `apps/game/src/renderer/body-animation.ts` and `apps/game/src/renderer/static-detail.ts` with their tests (granted to T-329 by the coordinator, 2026-11-16: no other task holds them)
  - Tests beside those files, `work/t-329/`, this file, `docs/mail/T-329.md`.
- Not writable: `apps/game/e2e/` (the gate is the oracle), any other child's paths.
- Site list: every entry in `work/t-214/*-clock-*.sites.json` (and the T-214 task's "Port-code sites" table) whose
  `frame` file is in the write paths; per-file totals in `work/t-214/by-file.txt`. bot-animator.ts 2.2, movie-wasm.ts 1.8, match-scene-objects.ts 0.8, shape-detail.ts 0.4 KB/frame (real clock).
- How to fix: `docs/best-practices/threejs.md` "Memory leaks and object pools" and "Draw calls, instancing and
  animation": reuse scratch objects; pools with an owner and a cleanup path; no closures, arrays or strings created in
  render or tick paths; GPU paths over per-frame CPU loops. A rewrite keeps its source citations and passes the parity
  tests of the code it replaces.

## Accepted sites (proposed)

Per the coordinator's ruling (`work/t-314-gate/proposal.md` sections 2 and 6) the earlier load-time and mixer proposals are withdrawn: the recurring ones were removed, and the one-off load-time keys need no entry (the v2 gate prints a ONE-OFF and does not fail it).

- `match-scene-objects.ts update => (native) subarray` (SINGLE): the smoke trail's `smokeView(count)` makes one `subarray` view the first time each particle count is seen (`match-scene-objects.ts` `smokeView`); at most `DIRIGIBLE_PARTICLES.cap` + 1 distinct counts over a match, so at most that many frames, `maxFrames` 1 per window in practice (HYPOTHESIS: the trail's count moves inside a small range). Trigger: `smokeViews[count] === undefined`.
- `packages/movie/src/movie-wasm.ts call => call` (SINGLE, 0.3 to 1.2 B/frame, one sample at a different frame each run): the one sample is a WebAssembly call boundary object (`js-to-wasm` frame, run r7 frame 649; r5 frame 2133); no per-frame trigger in the code (`call` allocates nothing: fixed arity). HYPOTHESIS: a one-off from the browser; not accepted yet, listed so the validator can judge it.
- **(attempt 4) movie-wasm views re-made after the movie module's memory grows** (SINGLE, one sample each, often in the
  same frame): keys `packages/movie/src/movie-wasm.ts poseFrom => packages/movie/src/movie-wasm.ts poseFrom`,
  `... frameFrom => ... frameFrom`, `... (anonymous) => ... (anonymous)` (the reader `floatViewer` returns), `... recordsInto
=> ... recordsInto` (`copyFloats`), `... emit => ... emit` (the emit block's viewer, l2). Trigger: `movie-wasm.ts` `floatViewer` (`cached?.buffer === memory.buffer` false),
  `copyFloats` (`memoryFloats?.buffer !== memory.buffer`), `poseFrom` (`timeView?.buffer !== memory.buffer`): each makes
  one view the first call after `memory.buffer` was replaced. Evidence: `work/t-329/exp/growth.ts`, log
  `work/t-329/growth-b.out` (record `t329-growth-b`): the instance that exports `botzin_flare_create` grows from 1 769 472
  to 2 621 440 bytes in 45 s, one to four 64 KiB pages at a `shotFired`, `damaged` or `explosion` event, while the
  terrain and sim memories stay fixed. maxFrames: 1 per growth per viewer; growths seen per 10 s window: up to 3
  (`HYPOTHESIS` as a bound). **Preferred over acceptance:** reserve the particle storage at creation in
  `packages/movie/src/particles.rs` (`Emitter.particles: VecDeque::new()`, `:415`) and `effects_ffi.rs` (`output`,
  `slot_records`: `Vec::new()`, `:289-292`) to each pool's `cap`, so the module's memory stops growing in play and
  these entries are never needed (capacity only: same values). Whether the growth plateaus or leaks is not settled.
- **(attempt 4) `thread-pose.ts transitionBodyAt => thread-pose.ts transitionBodyAt`, kind `warm-up`** (RECURRING/DECAYING,
  5 to 7 samples in 2 frames at frames 104 to 158 of l1 and l2, none later): the action-change path
  (`bot-animator.ts syncBodyThread` -> `composer.transitionBodyAt` when the sim's body sequence changes) runs only on a
  change, so the first ones after the settle run cold. The 120 s diagnostic `work/runs/dc77178-f43977252bde6b67/t329-warm120h.result`
  (`SETTLE_SHOOT=1 SETTLE_MS=120000 PROFILE=1`, profile `work/t-329/exp/out/t329-warm-h.heapprofile`, 43 HUD events,
  trigger still firing in the window) has no sample of any T-329 file, this one included (rule F).
- **(attempt 4) `clip-sampler.ts add => three parseTrackName`** (SINGLE, frame 0 of g1's window): the first play of an
  image clip registers it with the weapon's `ClipPlayer` (`bot-animator.ts startImage`, `playerClips.get(clip) ===
undefined` -> `weaponPlayer.add(clip)` -> `PropertyBinding.parseTrackName`); once per clip per animator per match (a lazy
  init). maxFrames: the image clips of the mounted weapon shapes not yet played, per bot.

## Questions

## Attempt log

### 2026-11-16 attempt 1 (re-analyst): most steady sites gone, gate still FAIL

Did: baseline gate (`work/t-329/base.out`, key `3de24ab-638d067fd4031bf7`) then three rounds (`r1`..`r3`). Source changes:
`packages/movie/src/movie-wasm.ts` (`call`/`must`/`run` fixed arity, no rest or spread; new `poseInto(ms, target)`, `recordsInto(target)`, `orientedRecordsInto(target)`, `copyFloats` over a cached all-memory view; old forms kept; tests added in `movie-wasm.test.ts`, 4 pass);
`match-scene-objects.ts` (blimp and actor poses through `poseInto` into per-player targets, indexed loops, smoke records into one scratch with one view per count; `NO_MOVIE` error made once);
`movie-pose.ts` (writes `elements`, not a 16-argument `Matrix4.set`);
`bot-animator.ts` (cached root index so no per-frame `sequenceIndex`/`toLowerCase`, one in-place `lastBody` record, the image thread stepped only on a change, `placeLookThreads`, and the bones: `adoptBone` turns `matrixAutoUpdate` off and `poseBoneMatrix` writes each bone's matrix elements with `Matrix4.compose`'s arithmetic; `bone.position.x/y/z` become accessors over the matrix so `match-engine.ts` `shadowNodeOffset` still reads the pelvis; `quaternion`/`rotation` of a bone are no longer kept, so `thread-pose.test.ts` `poseOf` now reads `bone.matrix.elements`: that edit changes a test, validator please read it);
`image-animation.ts` (`bodySequences` cached per weapon, `placeLookThreads`), `thread-pose.ts` (indexed blend loop), `shape-detail.ts` (indexed loop, one `updateWorldMatrix` each and the matrix elements instead of `getWorldPosition`/`getWorldScale`), `match-statics.ts` (indexed loops, inline distance), `sun-flare.ts` (`toScene` without destructuring, the `previous` time in a `Float64Array` cell).
Result, real clock, steady-state sites of these files: bot-animator `pose` 2.0 KB -> gone (r3), movie-wasm `pose`/`records`/`call` gone, `match-scene-objects` `update` own 0.2 -> 0, `movieMatrix`, `syncBodyThread`, `sync`, `applyBlend`, `nlerp` gone. Still listed on r3 (`work/t-329/r3.out`, key `3de24ab-9b068a9400126c01`): `match-scene-objects update => three update` (mixer) 0.6, `match-statics update` 0.1, `sun-flare update` 0.1, `shape-detail select` 0.1 (own and `updateWorldMatrix`), plus `createMatchStatics => clone` 1.4 (load, lands in the real window) and the 0 KB residue of `pose`, `call`, `run`, `placeLookThreads`, `stepImageThread` and the load-time keys (manual clock lists 138 keys of these files in all).
Learned: a node micro-benchmark of `Object3D` `fromArray` over 40 bones allocates 0 bytes once optimised, yet Chrome showed 1.9 KB per frame from `pose`; removing the Euler callback did not change it (r2) and writing only matrix `elements` did (r3), so the browser boxes per-field stores of three's vector and quaternion classes. Remaining 0.1 KB sites are the same kind (three `Vector3`/uniform field stores in `sun-flare` `centre`/`colour`/`half`, doubles passed to `static-detail.ts` and fog functions from `match-statics update`).
Not done: oracle items 1 and 3 (gate clean on both clocks twice on one key, Classic 10/10, MVP 7/7, restart): not run, the gate is not clean. `bun test renderer` 615 pass, 1 fail (`loaded-world.test.ts`, `ENOENT` spawning the browser in `e2e/browser.ts:141`, unrelated to these files). Next: back `sun-flare`'s `centre`/`colour` uniforms and `match-statics`' per-item inputs with typed arrays (or a vector subclass over a `Float32Array`), a 1 000-frame skip of unchanged static inputs is not general; decide the mixer entry point and the load-time keys with the orchestrator; `static-detail.ts` and the fog functions are outside this task's paths.

### 2026-11-16 attempt 2 (re-analyst): mixer and scratch sites gone, five small sites left that need other files

Did (on the coordinator's ruling; gate v2 with the frame marker and settle, `work/t-314-gate/classify.py` not needed once the gate prints classes):

- The whale and `outdoorflash` mixers: three.js allocated nothing literal per frame but the port's use made it dispatch a `loop` event object (`AnimationAction.js:829`) every frame, because `setTime(elapsed)` wrapped; setting the time modulo the clip length first removed that. The rest of the 0.5 KB/frame was the mixer's own per-track `evaluate` calls (megamorphic, boxed arguments), no cited allocation line, so not an engine entry: `apps/game/src/renderer/clip-sampler.ts` (new) plays linear position/quaternion/scale tracks over typed arrays and writes node matrices, with `AnimationMixer` kept as the fallback for any other clip (`createClipSampler` returns `undefined`). Parity test `clip-sampler.test.ts` (4 pass): the synthetic clip and the real `outdoor.glb`/`whale.glb` `ambient` clips match the mixer's matrices to 1e-9 at 60 times including the loop and key times; `scene-objects.test.ts` reads node positions through accessors the sampler leaves on the nodes.
- Bones (`adoptBone`/`poseBoneMatrix`, attempt 1) and the clip nodes now carry accessors over typed state for `position`/`quaternion`/`scale`.
- Typed cells instead of boxed doubles: `thread-pose.ts` (`timeCell`, `kCell`, `BlendThread.cell` for the arm and look positions), `image-animation.ts` `placeLookThreads`, `sun-flare.ts` (`BackedVector3` over a `Float64Array` for centre, colour and the sizes uniform; centre and colour computed into the cells, not through `Vector3.copy`/`addScaledVector`), `match-scene-objects.ts` (one `elapsedMs` per frame), `shape-detail.ts` (no `updateWorldMatrix`: the LOD hook runs after `render` updated the matrices).
  Gate (real GPU, `nvidia/ampere`, settle 12.7 s): r4 `work/t-329/r4.out` -> r5 -> r6 -> r7 `work/t-329/r7.out` (key `0b22109-...`, run record `work/runs/<key>/t329-allocation-r7.result`). Gone from the FAIL list: mixer `update` (548 B/frame), `match-statics update`, `sun-flare toScene`/`addScaledVector`, `placeLookThreads`, `thread-pose` and `movie-wasm` sites, `shape-detail updateWorldMatrix`. Still FAIL RECURRING on r7 (real / manual B/frame): `bot-animator.ts get` 47 / 38, `match-scene-objects.ts update` 39 / 10, `shape-detail.ts select` 22 / 20, `bot-animator.ts syncBodyThread` 20 / 0, `sun-flare.ts update` 12 / 0; and SINGLE `movie-wasm call`, `match-scene-objects update => subarray` (proposed above).
  Why those five stay, and what each needs (all outside this task's write paths): (1) `get` is the pelvis `position` accessor read by `match-engine.ts` `shadowNodeOffset` every frame: T-330 reads `pelvis.matrix.elements[12]`/`[13]` instead (mail `docs/mail/T-330.md`); the site then disappears. (2) `syncBodyThread`: `bodyThreadPosition`/`bodyTransitionProgress` in `body-animation.ts` return fresh doubles; needs `body-animation.ts` in this task's paths to give them a typed-cell form. (3) `shape-detail select`: `selectShapeLevel` calls `staticPixelSize`/`detailScale`/`selectDetailSize` in `static-detail.ts` with fresh doubles; same need. (4) `match-scene-objects update` keeps two boxed numbers per frame (`elapsed` for `flare.update`, `elapsedMs` for `smoke.driver.advanceTo`): a cell form of `advanceTo` (T-328's `smoke-trail.ts`). (5) `sun-flare update`: the flare rule's `frame(dt, ...)` takes a fresh `dt` (movie-wasm `createFlare`, mine) and `flareHalfSize` returns one; next step is a cell argument for `dt`, which I did not do for lack of a measured gain beyond 12 B/frame.
  Classic rows 1, 3, 4, 8 (the rows these files draw): 4/4 PASS, no re-bless (`work/t-329/classic3.out`, record `t329-classic-1348c`). `bun test src` from `apps/game` renderer: all pass but `loaded-world.test.ts` (`ENOENT` launching the browser, unrelated). Not run: MVP 7/7 and the restart suite (the gate is not clean).

### 2026-11-16 attempt 2, continued (coordinator's grant of `body-animation.ts` and `static-detail.ts`)

Did: typed-cell forms with the same expressions (the old functions delegate to them, so every existing test is the bit-identity check): `bodyThreadPositionInto`/`bodyTransitionProgressInto` (`body-animation.ts`), `detailScaleInto`, `staticPixelSizeInto`, `selectDetailSizeFrom` and the `PIXEL_*` slots (`static-detail.ts`, test added), `selectShapeLevelFrom` (the pixels per unit kept while the view's aspect and fov do not change) and `largestAxisScaleInto` (`shape-detail.ts`), `setBodyStateCells` (`thread-pose.ts`), the animator's `bodyCells`, `match-statics.ts update` through `pixelCells`, and the flare's `dt`: `frameFrom(cell, ...)` in `movie-wasm.ts` `createFlare` with `FlareRule.frameFrom?` and `flareHalfSizeInto` in `sun-flare.ts`. Lint clean, `bun test src/renderer` all pass but `loaded-world.test.ts` (ENOENT launching the browser).
Classic rows 1, 3, 4, 8: 4/4 PASS, no re-bless (`work/t-329/classic4.out`, record `t329-classic-1348d`).
Gate: r8 and r9 (`work/t-329/r8.out`, `r9.out`) are INVALID, not FAIL: `real-clock: no shot in the 30 s window (the HUD saw no shotFired or explosion event)`; T-333's own `t333-v2-gate` and `t333-v2-plant` runs print the same, so the harness's shot witness (`allocation.ts` `FIRE_EVERY_MS`, `hud-last-event`) is not firing on this tree: not a measurement of these changes (the manual window was never reached). The last valid run is r7, before these cell forms. The invalid r9 real profile classified by hand (frames assumed 2350, the window is longer, so B/frame there is high) lists `syncBodyThread`, `bot-animator get` and `match-scene-objects update` as recurring: not comparable with r7. Needs a valid run once T-333's shot check works.

### 2026-11-16 attempt 2, after T-330 and T-328 landed (valid gate v2 windows)

Did: `advanceToCell` (T-328) called from `match-scene-objects.ts update`; the frame's time computed into `clockCell`/`clockMsCell` and passed as cells (`poseOfCell` -> new `poseFrom(cell, target)` on the movie handle, which calls the module's `botzin_movie_pose` straight from the cell; `flare.updateFrom(cell, view)`); `blimpPosition` rewrites one array; the min/max clamps in `body-animation.ts` and `thread-pose.ts` are conditionals (`+ 0` keeps their -0 result); the weapon image clip plays through a `ClipPlayer` (`clip-sampler.ts`: several clips over one node set, rest transform then the clip's tracks, loop or hold-last-key) instead of `AnimationMixer`, which allocated 240 B/frame for every frame a state clip was held (`work/t-329/a1.out`, key `0b22109-*`); the player runs its code 4000 times on a throwaway clip once (`warmClipCode`) because a shot's clip plays about 1 s and never left the interpreter on its own (`sampleTrack` 249 -> 61-72 B/frame over 18 frames).
Valid pair on one key: `work/t-329/c1.out`, `c2.out` (records `work/runs/f87d1c8-285137cdab823e04/t329-allocation-c1`, `-c2`, FAIL: sites left). Classic: see below.
Residue of my files (real clock, B/frame in c1 / c2; the manual clock lists only `match-scene-objects.ts update` at 12):

- `clip-sampler.ts sampleTrack` 72 / 61, RECURRING/DECAYING (the first 18 frames of a shot's clip: cold code even after the warm-up, HYPOTHESIS: the warm-up's polymorphism differs from the weapon's tracks); a `warm-up` entry needs the owner-approved 120 s diagnostic, not made.
- `bot-animator.ts syncBodyThread` 40 / 39 and `body-animation.ts bodyThreadPositionInto` 28 (these two only while the sim changes the action: shots and moves), `thread-pose.ts transitionBody` 3 / 2.
- `match-scene-objects.ts update` 26 / 24 real, 12 manual (what remains after the cells is not located; `wall?.update(eye.x, eye.z)`, `moveAmbient`/`Matrix4.equals` and the three `Vector3` reads are the candidates).
- `movie-wasm.ts poseFrom` 10 / 12: the `elapsed` argument of the `botzin_movie_pose` export is boxed at the wasm call; the fix is a Rust export that reads the time from the module's memory (not done: needs a wasm rebuild).
- `bot-animator.ts update` 11 / 8, `blimpPosition` 7, `clip-sampler.ts` setup costs when a clip is first registered (`add`, `expose`: once per weapon clip per bot; ONE-OFF in a longer window), `stepImageThread`/`imageTimeoutMs` singles on a state entry.
  Classic rows 1, 3, 4, 8 and 9 (row 9 is the restart memory check, pools back to baseline): 5/5 PASS, no re-bless (`work/t-329/classic6.out`, record `t329-classic-c`). Lint clean, `bun test src/renderer` all pass but `loaded-world.test.ts` (ENOENT launching the browser).

### 2026-11-17 attempt 3 (re-analyst): wasm time cell, ClipPlayer parity test, warm-up diagnostic; gate v2 not clean, awaiting the Vector3 seed

Did:

- `packages/movie/src/ffi.rs`: new exports `botzin_movie_time_cell(handle) -> *mut f64` (the handle's time cell in linear memory) and `botzin_movie_pose_cell(handle)` (same pose and null result as `botzin_movie_pose`); Rust test `pose_cell_matches_pose` (cargo test: 29 pass). `movie-wasm.ts` `poseFrom` writes `cell[0]` into a `Float64Array` view of that cell and calls `botzin_movie_pose_cell(handle)`, so no double crosses the call; falls back to the old export when the module lacks them. Built under `flock -x work/.tree.lock` (`packages/movie/dist/botzin_movie.wasm`, sha256 `c33ac245...`); `bun test` movie 4 pass (poseInto vs pose bit-equal). Gate d1: `movie-wasm poseFrom` no longer listed (was 10-12 B/frame).
- `clip-sampler.test.ts`: `clip player against the mixer it replaced` (2 tests): a synthetic clip and every clip of `work/converted/data/shapes/weapons/singlecannon/weapon.glb` played once and held (`LoopOnce`, `clampWhenFinished`, the action `bot-animator.ts` used before) match `ClipPlayer.apply(index, cell, false)` to 1e-9 on every node matrix, at times before 0, inside and past the clip end. 6 pass in the file.
- `bot-animator.ts`: `lastBody`'s four doubles moved to `lastCells` (Float64Array); `match-scene-objects.ts`: `blimpAt` seeded with fractions so it is a double array from the start. Same values.
- Warm-up diagnostic (120 s of shooting before the window, `work/t-329/exp/opt.ts` copy of T-327's, `SETTLE_SHOOT=1 SETTLE_MS=120000 PROFILE=1`; record `work/runs/dc77178-440eea14943cf10a/t329-warm120c`, profile `work/t-329/exp/out/t329-warm.heapprofile`): `clip-sampler sampleTrack`, `syncBodyThread` own, `bodyThreadPositionInto`, `bot-animator update`, `thread-pose transitionBody`, `movie-wasm` all absent. Steady residue of this task's files then: `bot-animator sync` 25.5 B/frame, `match-scene-objects update` 22.1, `blimpPosition` 4.4, `match-statics update` 0.4. These are the 12 B Vector3 stores of `docs/research/hud-allocation.md`; the seed in `webgpu.ts` had not landed when I stopped (no `depthTexture` in that file), so not re-measured.
- Gate v2 as is (`work/t-329/d1.out`, record `work/runs/dc77178-6e1e10ecc5965c3c/t329-allocation-d1`, FAIL, run before the `lastCells` edit): real clock still lists `syncBodyThread` 59, `sampleTrack` 57 (18 frames), `match-scene-objects update` 28, `bodyThreadPositionInto` 23, `bot-animator update` 15, `blimpPosition` 8, small `clip-sampler add/duration/expose` setup entries. All are first-shot cold code or the Vector3 boxing. Not run twice on one key.
- A no-inlining profile (`work/t-329/exp/out/t329-noinl.heapprofile`, record `t329-noinline`) shows `mission-area-wall.ts update` (not a T-329 path, 52 B/frame there) beside `match-scene-objects update`: a candidate for part of that site's 22 B, `wall?.update(eye.x, eye.z)`; its owner should check.
  Not done: gate clean twice on one key, MVP 7/7, restart suite, Done-when ticks. Next (a successor, since this is 3/3): re-run the gate once the seed and T-336's gate change are in; if `sync`/`update` remain, give `mission-area-wall.ts` `update` typed cells and bisect `sync` with `opt.ts`.
  Classic rows 1,3,4,8,9 after the edits: see `work/t-329/classic7.out`, record `t329-classic-d`.

### 2026-11-17 orchestrator: blocked at 3/3, to a re-architect with T-327's residue

Attempt 3 ended before its dependencies landed: the `webgpu.ts` Vector3 seed (T-330, applied 2026-11-17) and the
gate settle change (T-336, in validation). Re-architect scope: re-measure on the seed (and T-336 once validated), then
the steady residue of the 120 s diagnostic (`bot-animator sync` 25.5, `match-scene-objects update` 22.1,
`blimpPosition` 4.4 B/frame) by `docs/research/hud-allocation.md`; check whether `mission-area-wall.ts update`
(T-330's file) is inlined into `match-scene-objects update`; then MVP and the restart suite.

### 2026-11-17 attempt 4 (re-architect): every recurring site of these files removed; left: proposed entries, one key, MVP

Did (all values bit-identical; every new form is pinned by an `Object.is` test against the expression it replaces):

- Mechanism found after the `webgpu.ts` seed made `Vector3` fields Double: a double read from a field, or computed, and
  passed to a call that is not inlined is boxed at the call, charged to the caller (`work/t-329/exp/callbox.mjs`, output
  `out/callbox.txt`); a `??`/`?:` that merges such a double with `undefined` or a constant before a typed store is
  boxed too; a double written to a closure `let` is boxed per write. Located with a partial-inlining diagnostic
  (`BOTZIN_JS_FLAGS="--max-inlined-bytecode-size=60"`, record `t329-inline60`), which keeps small helpers inlined.
- `bot-animator.ts`: `update` and `syncBodyThread` pass their numbers through `threadCells` (new
  `bodyThreadPositionFrom`, `bodyTransitionProgressFrom` in `body-animation.ts`, `THREAD_*` slots), `setBodyAt`/
  `transitionBodyAt` (`thread-pose.ts`) take the entity position from a cell, the look pitch goes through `lookPitch`
  (`placeLookThreadsFrom`, `image-animation.ts`, one store per branch), the image clip's length and speed live in
  `imageLength`/`imageScaleCell` (`ClipPlayer.durationInto`, `clip-sampler.ts`), and a state entry writes one of two
  alternating records (`stepImageThreadInto`, `newImageThread`) instead of making one; `imageTimeoutMs`' key table is a
  module constant; `armPosition` clamps without `Math.min`/`Math.max` (`+ 0`, NaN kept); `setClipTime` takes the thread.
- `match-scene-objects.ts update`: the clock is stored per branch (`held ?? clockSeconds - origin` boxed 12 B/frame on the
  real clock). The wall call's two boxed arguments (24 B/frame) were fixed by T-330 from `docs/mail/T-314.md`
  (`mission-area-wall.ts` `updateFrom(eye)`, and the one-line call here under the grant in that mail).
- Pooled records: T-331 made `frame-reader.ts` rewrite entity and pose records in place mid-attempt, which moved boxing
  into `sync` (gate i1/i2: `sync` 22 B, `placeLookThreads` 24 to 31 B/frame); the cell forms above removed it.
- Tests added: `body-animation.test.ts` (position and transition cell forms against the T-149/T-155 expressions over a
  grid with -0), `image-animation.test.ts` (`armPosition` against the `Math` form with -0, NaN and infinities;
  `placeLookThreadsFrom`; two alternating records against `stepImageThread` across states and weapons). Renderer tests:
  630 pass, 1 fail (`loaded-world.test.ts`, ENOENT launching agent-browser under bare `bun test`, as before).
  Lint, typecheck and Prettier clean on the edited files; `pnpm --filter @botzin/doc-links start check`: `PASS doc-links
check: 2922 citations in 660 files, 14 Covers entries, 0 broken`.

Gate (real GPU `nvidia/ampere`, settle with 3 shots; `work/t-329/<run>.out`, records
`work/runs/<key>/t329-allocation-<run>.result`):

| Run                                                                       | `match-scene-objects update` real / manual | other T-329 sites                                                                                                                               |
| ------------------------------------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| e5, e6 (start)                                                            | 32.6-37.3 / 22.7-23.6                      | `bot-animator update` 10.8-13.6; singles                                                                                                        |
| h1, h2 (clock fix)                                                        | 18.4-24.0 / 24.8-25.5 (the wall call)      | none recurring                                                                                                                                  |
| l1 `dc77178-61ea923175a28004`, l2 `dc77178-ae678e192ce01925` (final code) | gone                                       | `thread-pose transitionBodyAt` 5-7 samples in 2 frames, DECAYING (proposed `warm-up`); l2 one `movie-wasm emit` SINGLE (proposed memory growth) |

With the proposed entries set aside, l1 and l2 list no site of these files on either clock. **Not one key:** other
workers edited the shared tree between every pair (T-327, T-330, T-331); the two runs of each pair have different keys.
The 120 s diagnostic on the final code (`work/runs/dc77178-f43977252bde6b67/t329-warm120h.result`) has no sample of any
T-329 file.

Suites on the final code: Classic row 1 `work/runs/dc77178-35ab2006f54a8e92/t329-classic-row1.result` PASS (0 LSB both
views); rows 1, 3, 4, 8, 9 `work/runs/dc77178-f43977252bde6b67/t329-classic-f.result` 4/5, row 1 FAIL there was T-327's
`nameplate.ts` saved mid-run (09:45:14), the 40 x 6 px health bar only (`work/t-329/frames/row1-tick0-*.png`), PASS on
rerun; restart `work/runs/dc77178-35ab2006f54a8e92/t329-restart-b.result` 1/1 PASS; planted control
`work/runs/dc77178-294daeb603d4cc59/t329-restart-plant-b.result` FAIL as expected. MVP
`work/runs/dc77178-7d5632e81d595b34/t329-mvp.log`: TIMED OUT (INVALID), the match still running at turn 57 with no
winner; T-335's MVP runs on this tree time out the same way (`work/t-335/mvp2.out`), so not these files.

Also found: the movie module's linear memory grows by one to four 64 KiB pages per shot, damage or explosion
(`work/t-329/growth-b.out`); that is the trigger of the view re-make singles. Reserving the particle storage at creation
(see "Accepted sites (proposed)") would remove them without an entry.

Not done: two gate runs on one key (needs a quiet tree, or the orchestrator's batch run once the entries land), MVP 7/7
(blocked by the tree-wide timeout), Classic rows 2, 5, 6, 7, 10 (not in this scope).

### Validation (2026-11-17, Opus re-architect) - PASS

- **Citations.** Question (b): `clip-sampler.test.ts` re-run with the worst difference printed (`work/t-314-final/clips/`): `ClipPlayer`/`createClipSampler` against `AnimationMixer` gave 0 on every node matrix. That covers every `singlecannon` weapon clip, the item `itempack_g2.glb ambient`, the scene clips and the synthetic clips: exact, not just within 1e-9. The 120 s warm-up record `work/runs/dc77178-f43977252bde6b67/t329-warm120h` (profile `work/t-329/exp/out/t329-warm-h.heapprofile`) has no `transitionBodyAt` node. `pnpm --filter @botzin/doc-links start check`: `PASS doc-links check: 3058 citations in 670 files, 14 Covers entries, 0 broken`. New files (`effects/hypot.ts`, `effects/effect-clips.ts`, `renderer/camera-look.ts`, `packages/movie/src/trail.rs`) cite only `T-NNN` history; no spec covers them (no spec exists for these modules), a gap for the docs, not this oracle.
- **Oracle.** Gate 3 runs on one key `dc77178-2ec7cc94d8f4eff9` (frozen tree, real GPU `nvidia/ampere`, 10-shot settle, `flock work/.gpu-measure{,.2}.lock`): `work/runs/dc77178-2ec7cc94d8f4eff9/val-gate-{1,2,3}.result`, all `FAIL game e2e` (real clock 111 / 120 / 107 unaccepted sites, 887 / 927 / 949 B/frame summed; manual 4 each, 131 / 143 / 138). Every site, owner, cause class and entry verdict: `work/t-314-final/residue.md`. Classic `val-classic.result` 10/10 PASS (no re-bless), restart `val-restart.result` 1/1 PASS, planted control `val-restart-plant.result`, MVP `val-mvp.result`, levers `val-levers.result` (same directory).
- **Harness defect found.** The gate writes its heap profiles to `apps/game/work/allocation/` (cwd-relative, untracked, not ignored); `run-record` hashes untracked files under `apps/`, so each gate run changes the next run's key. Runs 1-2 shared the key by running side by side; run 3 shared it after moving the two runs' profiles to `work/t-314-final/profiles/`. Earlier "keys differ, peers edited" pairs are at least partly this.
- **Oracle (this task).** Item 1: the only site of these files in 3 runs on one key is `thread-pose.ts:280 transitionBodyAt`: 1.8 and 1.5 B/frame in 2 frames (frames 163..194 and 103..111, first half of the window), absent in run 1. The proposed `warm-up` entry is valid on both checks. The movie-wasm view entries are no longer needed (T-339: no growth, no key). The `smokeView` subarray, the `movie-wasm call` single and `clip-sampler add` do not appear. Item 2: the `transitionBodyAt` warm-up entry, valid as proposed (the orchestrator lands it in `allocation-sites.ts`). Item 3: renderer tests pass, plus Classic, MVP, restart and plant (below). Classic `work/runs/dc77178-2ec7cc94d8f4eff9/val-classic.result` 10/10 PASS, no re-bless; restart `val-restart.result` 1/1 PASS; planted control `val-restart-plant.result` FAILs as expected; MVP `val-mvp.result` 7/7 PASS; levers `val-levers.result` PASS (all key `dc77178-2ec7cc94d8f4eff9`).
- **Frames.** Viewed this run's Classic frames `work/t-130/evidence/2026-11-17T16-58-59-462Z/final.png` and `fire.png`: bot, terrain, sky, HUD and the plate `Player.1 (1)` with its bar, as before.
- **Diff.** none against invariants; every cell form is pinned by an `Object.is` test. Oracle files: `git diff HEAD --stat -- apps/game/e2e` lists only `allocation-sites.ts` (orchestrator, the approved additive-pass engine entry), `allocation.ts` and `levers.ts` (T-336, validated) and `browser.ts` (`BOTZIN_JS_FLAGS`, owner-accepted); no worker edited its oracle.
- **Verdict.** PASS once the orchestrator lands the `transitionBodyAt` warm-up entry, citing the record above. With it, no site of these files is listed, and every suite passes on the frozen tree. Out of blocked.
