# T-328: No per-frame allocation in effects layers, particles and smoke trails (T-314 child)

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

The effects layers, particles and smoke trails allocate nothing per frame or per tick in steady-state play (owner rule, 2026-11-11: heap may grow
with the app; per-frame allocation in port code may not).

## Done when

- [ ] Gate shows no site of these files on either clock, 2 runs on one key (record paths): NOT MET, see second-budget attempt 1 (residue: T-340 `cast`, `emitTrail` steady proposal, warm-up proposals)
- [x] Accepted sites (proposed), if any, each with a cited reason (list above, from the gate output)
- [ ] Module tests, Classic 10/10, MVP 7/7, restart and planted control pass

## Notes / evidence

- Write paths (this task only; other T-314 children hold the rest of `apps/game/src`):
  - `apps/game/src/effects/`
  - `apps/game/src/renderer/smoke-trail.ts`
  - Tests beside those files, `work/t-328/`, this file, `docs/mail/T-328.md`.
- Not writable: `apps/game/e2e/` (the gate is the oracle), any other child's paths.
- Site list: every entry in `work/t-214/*-clock-*.sites.json` (and the T-214 task's "Port-code sites" table) whose
  `frame` file is in the write paths; per-file totals in `work/t-214/by-file.txt`. singlecannon-effects.ts 3.5, explosion-director.ts 1.3, debris.ts 1.3, particle-layer.ts 0.7, smoke-trail.ts 0.6, player-water.ts 0.4 KB/frame (real clock); most show on the real clock only (tick-driven).
- How to fix: `docs/best-practices/threejs.md` "Memory leaks and object pools" and "Draw calls, instancing and
  animation": reuse scratch objects; pools with an owner and a cleanup path; no closures, arrays or strings created in
  render or tick paths; GPU paths over per-frame CPU loops. A rewrite keeps its source citations and passes the parity
  tests of the code it replaces.

- **Allocation investigation (T-360, 2026-11-17, [`work/t-360/alloc/report.md`](../../../work/t-360/alloc/report.md)):** F effects tails after a shot (~10 B/frame over 16 sites, deopt to a boxing tier).

## Accepted sites (proposed)

Evidence: gate runs `work/t-328/gate-a.out` (key `dc77178-a134ed2a547ad435`) and `gate-b.out` (key `dc77178-d283a7612f227207`, other workers edited the tree between them), diagnostic `work/t-328/exp/out/d1.json`.

1. `src/effects/additive-pass.ts:48 particlePass.updateBefore => three_webgpu.js updateBefore` (4.2 to 4.4 KB/frame, real clock): ENGINE.
   The heap profile's own chain (`work/allocation/real-clock-2026-11-17T15-11-31.029Z.heapprofile`, ours, port frame only
   at `particlePass.updateBefore`) is `PassNode.updateBefore` > `_renderScene` > `_renderTransparents` > `renderObject` >
   `_renderObjectDirect` > `Bindings._update`, with no port frame below `updateBefore`. Source (three r186,
   `apps/game/node_modules/three/src`): `nodes/display/PassNode.js:906` `renderer.render(scene, camera)`;
   `renderers/common/Renderer.js:1072-1074` (`_renderObjectDirect`: `this._bindings.updateForRender(renderObject)`);
   `renderers/common/Bindings.js:146-148` (`updateForRender` > `_updateBindings`), `:344` (`for ( const bindGroup of bindings )`),
   `:356-367` (`_update`: iterator over `bindGroup.bindings`, `cacheKey += ...` at `:362`, `:395`, `:448`). It is the same
   per-object bindings work the main scene render does, which `ENGINE_ENTRYPOINTS` already accepts under `render`
   (`allocation-sites.ts:45-56`); the gate keys it differently only because the port wrapper `particlePass.updateBefore`
   sits between the pass and the render. Proposal: add the engine entry
   `src/effects/additive-pass.ts particlePass.updateBefore => vite-deps/three_webgpu.js updateBefore`, `requiresBelow: '_renderScene'`,
   reason as above. The port cannot remove it (ADR 0022 needs the second render); it is skipped while no additive particle lives.
2. `singlecannon-effects.ts advance`/`placeShockwave => three.core AnimationMixer _update/evaluate` (44 to 54 and 11 to 13
   B/frame): ENGINE. `visual.mixer.update(0)` (projectile activate/maintain clips) and `shape.mixer.update(0)` (shockwave clip) run
   `AnimationMixer._update` > `PropertyBinding.evaluate`/`restoreOriginalState`/`_getValue_toArray` (`three.core` `evaluate` leaf,
   stack in the profile); the port frame is the caller only. Needs an engine entry keyed on `AnimationMixer.update`; not removable
   without replacing the mixer (INV-DATA-001 keeps the clips three.js plays).
3. Not ours, needs the match files (T-330/T-331): `singlecannon-effects.ts cast` (138 to 184 B/frame, only while debris lives).
   `debris.hooks.cast` calls `castRay.t(from, to)` and three times `castRay.normal(from, to, axis)`
   (`match-engine.ts:1024-1046`), which call `session.castRay`/`castRayNormal` (`match/sim-wasm.ts`) with six `number` arguments
   and a returned `number` each: 6 boxed doubles per call, 4 calls per live body per frame. Fix there: a cell-based
   `castRayInto(from, to, out: Float64Array)` returning the fraction and normal in one wasm call; then `hooks.cast` here copies
   from the cell (the hook is ready to change in the same commit).
4. Tiny, bounded, not growing (about 1 to 19 B/frame each, each at most a few HeapNumbers per event): `advance` 19 (its
   `ms / 1000, ms` arguments to non-inlined `director.advance`, `debris.advance`, `splashes.advance`, `shakes.update`: converting them
   to cells would change the signatures the tests and `match-driver` share), `emitTrail` 7 (one call per projectile tick),
   `containsAt`, `clipOpacity`, `spawn`, `place`, `placeShockwave`, `randI`, `randIn` and the SINGLE entries (1 or 2 samples):
   returned doubles of small functions that run per event (shot, explosion, tick) and sit in V8 tier Sparkplug/Maglev
   (diagnostic `d1.json`: `lightExplosion`, `placeShockwave`, `launch` stay Sparkplug 16385 after 50 s and 10 shots).
   Proposal: a `kind: 'per-event'` accepted kind (budget: at most 25 B/frame per site and 100 B/frame summed, each trigger a
   shot, tick or explosion event, cited), which is safe because the rate follows events, not frames, and the planted control
   (16 B per frame, every frame) must still FAIL on its own `maxFrames`.

### Second budget, attempt 1 (gate runs `work/t-328/gate-e.out`, `gate-f.out`; 120 s record `work/t-328/exp/out/w120.heapprofile`)

Items 2 and the mixer lines of the list above are REMOVED by code (`effect-clips.ts`); item 4's `advance` is removed. What stays:

1. Engine entry `additive-pass.ts particlePass.updateBefore` (4.3 to 4.5 KB/frame): the owner approved it; the gate prints it `ok ... engine`.
2. `singlecannon-effects.ts cast` (168 to 204 B/frame): T-340's (`castRayInto`), unchanged here.
3. Proposed `steady`: `src/effects/singlecannon-effects.ts emitTrail => src/effects/singlecannon-effects.ts emitTrail`
   (and the same frame as `onTick` in the 120 s record), `maxFrames: 33`, `trigger: 'src/effects/singlecannon-effects.ts` the
   `emitTrail(state, ...)` calls in `onTick` (one per projectile per simulation tick)'. 6.2 to 7.5 B/frame, 28 to 29 samples in
   21 to 22 frames, frames in the window's second half, in gate-d, gate-e and gate-f. It is NOT warm-up: the 120 s record
   (settle 27 225 frames, 10 shots) still has `onTick` 2.3 B/frame (11 samples, 10 distinct frames of 2494). Cause not found
   (every double in `emitTrail` is a typed-array or array element, the callee `emit` is the movie rule; the leaf frame is our
   own function). `maxFrames` 33 is 1.5 times the observed 22 (`HYPOTHESIS`: flight ticks of the window's shots).
4. Proposed `warm-up` (reason cites `work/t-328/exp/out/w120.heapprofile`, settle 27 225 frames, 10 shots, `node work/t-327/exp/sites.mjs <file> 2494 'effects/|smoke-trail'` lists only `onTick`): every other effects site of the gate output, absent after
   120 s: `singlecannon-effects.ts placeShockwave`, `place`, `explode`, `shake`, `acquireProjectile`, `onTick => (native) delete`;
   `water-volume.ts containsAt`; `effect-shapes.ts clipOpacity`; `explosion-director.ts spawn`, `launchDebris`, `randomDirection`,
   `rotateAbout` (and its `sin`); `random.ts randI`, `randIn`, `randF`, `randRange`, `randF => fround`; `debris.ts launch`;
   `smoke-trail.ts upload`.

## Questions

## Attempt log

### 2026-11-16 attempt 1 (re-analyst): own-code allocation removed; the rest is inside `packages/movie`

Did (all under the write paths, tests unchanged and passing: `bun test src/effects` 169 pass, `tsc --noEmit` clean, lint clean on these files):
`debris.ts` (no `forEach` closures, no array destructuring of `hit.normal`, no per-body object in `visit`, no `splice`),
`explosion-director.ts` (no closures in `explode`/`advance`, one reused record in `visit`), `splash.ts` (no `ring.color` spread, no
`slots` Map: per-splash `emitterSlots`, no `map`/`forEach` closures), `player-water.ts` and `singlecannon-effects.ts` (no `Map`
iterators: an insertion-order list beside each Map, `seen` flags instead of a `Set`, no `find` closure per event, scratch trail
velocity/axis, scratch debris basis, one scratch shake instead of a spread plus `map`), `camera-shake.ts` (no `find`/`reduce`
closures), `footprints.ts` (one reused `Set`), `effect-shapes.ts` (no destructuring of `scale`), `smoke-trail.ts` (no destructuring,
no `ROWS` iterator). Random draws and their order are unchanged. The project's `prefer-for-of` lint forces `for-of` over plain
arrays, so those stay.
Gate run (real GPU, key in `work/runs/*/t328-allocation.result`, log `work/t-328/run1.out`): still FAIL. Moved: `debris.ts advance`
1.3 -> 0, `explosion-director.ts advance` 1.3 -> 0.3, `camera-shake` 0.1 -> 0.2 (noise), `player-water` 0.4 -> 0.3. NOT moved:
`singlecannon-effects.ts render` 2.4 KB/frame (both clocks), `advance` 1.1, `particle-layer.ts upload` 0.9, `smoke-trail.ts frame` 0.1,
splash/footprints/water-volume 0.1-0.2.
Cause (evidence `packages/movie/src/movie-wasm.ts:331-344`): every rule call goes through `must(name, ...args)` / `run(name, ...args)`,
which builds a rest-args array and passes doubles to a non-inlined `call`; `records()`/`orientedRecords()` (`:498`, `:533`) make a
Float32Array view per layer per frame. `render` calls `upload` for each particle layer, `advance` calls `rule.advance` for each, and
the emit hooks of debris, explosions, splashes, water and the smoke trail call `rule.emit`: all inlined into the frames above.
These are T-329's files (`packages/movie`), not writable here. Remaining in my files after that: `camera-shake.update` and
`water-volume` (double arguments boxed when a call is not inlined, `HYPOTHESIS`, check once movie is done), and `footprints.onTick`
through `audio/footsteps.ts` (`bots.set(id, {...})` per bot per tick, `bots.keys()` iterator), which is T-331's path.
Not run: Classic, MVP, restart (the oracle item 1 cannot pass yet). Next: T-329 makes `must`/`run` and the output views
allocation-free (fixed-arity calls, cached views), T-331 does `footsteps.ts`; then rerun the gate twice on one key.

### 2026-11-16 attempt 2 (re-analyst): movie forms, cells, indexed loops, `hypot3`

Did: (a) `particle-layer.ts` takes `recordsInto`/`orientedRecordsInto` when the rule has them (T-329's mail), else the old
path (world emitters); (b) `smoke-trail.ts`: `advanceToCell(cell: Float64Array)`, `recordsInto?` on `ParticleRule`, `simulated`
a number (-1, never undefined), written in `docs/mail/T-329.md`; (c) every per-frame/per-tick `for-of` over an array in the effects
files is an indexed loop with a cached length (`(native) next` leaves in the gate's manual-clock `render`), with Maps kept beside
arrays; (d) `hypot3` (`effects/hypot.ts`) replaces the varargs `Math.hypot` (`(native) hypot`), the same algorithm as V8's
`MathHypot`, 0 differences against node 24 over 2 million vectors (`work/t-328/hypot/h.mjs`; `hypot.test.ts` holds V8 values
because Bun's `Math.hypot` differs in the last bit); (e) `setTorqueBasis` writes `matrix.elements` (no 16-argument `Matrix4.set`);
`debris.bounce` reads `dt` from a `Float64Array` cell; (f) footsteps site written to `docs/mail/T-331.md`.
Tests: `bun test src/effects src/renderer/smoke` 171 pass; tsc and lint clean. Gate runs (real GPU, adapter not swiftshader):
`work/runs/*/t328-allocation.result` (keys differ per edit), logs `work/t-328/run2.out` (before (c)-(e)) and `run3.out` (after),
profiles `work/t-328/allocation2/` and `allocation3/`. Run 3 vs run 2, real clock B/frame: singlecannon `render` 1689 -> 2.7,
`advance` 653 -> 24, `particle-layer upload` gone, `explosion-director advance` 324 -> 3, `player-water update` 288 -> 32, `splash advance`
141 -> 0, `water-volume` 123+19 -> 0, `camera-shake update` 117 -> 1, `smoke-trail frame` gone, `setTorqueBasis` 189 -> 95.
Still listed (run 3): `additive-pass` 5121 (three internals, proposed above); the debris cluster, active only in the frames where
debris lives: `debris.bounce` 441, `debris.advance` 141, `eulerMatrix` 61 and its `sin`/`cos`, `hypot3` 46 (`abs` leaf 126, removed
after the run), `setTorqueBasis` 95, `orientFromDirection` 33, `placeBody` 27, `lightExplosion` 19, `placeShockwave` 15,
`normalise` 12, `footprints.onTick` 12 (T-331's `footsteps.ts`), `onTick` 10, plus single-digit sites. `HYPOTHESIS`: these are number
temporaries (boxed doubles) in code that runs only while an explosion's debris is alive and so stays in V8's lower tiers; a fix is
either a warm-up that tiers the code up before play (a second `Random`, so the real draws are untouched) or typed-array scratch
math throughout; neither was tried. Classic rows 2, 3, 4, 8 PASS (`work/runs/0b22109-0b773af91bdbc70d/t328-classic.result`);
row 1 FAILed (max delta 218/235 LSB) with other workers' edits in the tree (`environment.ts`, `match-engine.ts`, ...): re-run alone
in `work/t-328/classic-r1.out` (`work/runs/*/t328-classic-r1.result`): FAIL again, 218/235 LSB, so it is deterministic. The tick0 frame has no live effect (every particle layer draws 0 instances), and T-329 and T-331 passed row 1 at delta 0 earlier today; about 57 files under `apps/game/src` (sky-state, sun-flare, nameplate, radar, ...) were edited by the other children meanwhile. `HYPOTHESIS`: not from this task; not proven (no revert allowed). The validator's batch run decides.
Next: an attempt 3 on the debris cluster (warm-up or scratch math), after T-331's footsteps; then two valid runs on one key.

### 2026-11-17 attempt 3 (re-analyst): boxed-double cluster removed; residue is engine, cross-owner and per-event

Cause first (owner direction), tiers measured: `work/t-328/exp/opt.ts` (copy of the T-327 probe, `%GetOptimizationStatus`) after a 50 s
settle with a shot every 2 s: `debris.bounce` Maglev (25), `hypot3` and `debris.advance` TurboFan (41), `lightExplosion`, `placeShockwave`,
`launch` still Sparkplug (16385) (`work/t-328/exp/out/d1.json`). So the debris numbers were not cold code: the TurboFan/Maglev code was
boxing at call boundaries. A double passed to or returned from a function that is not inlined is boxed (`work/t-329/exp/out/callbox.txt`);
`hypot3(x, y, z)` was called five times per live body per frame (three boxed arguments plus a boxed return each), `eulerMatrix(x, y, z, out)`
three arguments, `water.contains(x, y, z)` three per call, `Number.isNaN(x)` boxes its argument.
Did (a, real fixes, values bit-exact): `effects/hypot.ts` `hypotInto(v, out)` (the same algorithm, a vector in and a `Float64Array` cell out, `x !== x`
for `Number.isNaN`), `hypot3` kept on top of it (`hypot.test.ts` still equals V8's `Math.hypot`); debris, explosion-director, singlecannon-effects use
`hypotInto` with a cell; `eulerMatrix(rotation, dtCell, out)` (the same products `rotation[i] * dt * RAD`); `water-volume.ts` `containsAt(point)` used
by singlecannon-effects and player-water (`contains(x,y,z)` stays, on top of it); `lightExplosion` without the `lerp` closure, the `toScene` array
and `setRGB`/`set` calls; `placeShockwave` without the two `find` closures. `bun test src/effects` 171 pass, tsc and eslint clean.
Gate, real GPU, `work/t-328/gate-a.out` (`work/runs/dc77178-a134ed2a547ad435/t328-gate-a.result`) and `gate-b.out`
(`work/runs/dc77178-d283a7612f227207/t328-gate-b.result`), both FAIL, keys differ (other workers edited the tree between them), settle 48 s, 11.5k frames, 10 shots.
Run 4 (before the edits, `run4.out`) to gate-a, B/frame: `hypot3` 242 -> 0, `debris.bounce` 191 -> 0, `debris.advance` 184 -> 0, `lightExplosion` 41 -> 0,
`placeShockwave` 30 -> 2.4, `orientFromDirection` 12 -> 0, `player-water` 3.9 -> 0, `lerp` 3 -> 0. Left: the entries in "Accepted sites (proposed)" (engine 4.2 KB,
cast 138 to 184, mixers 44 to 54, per-event 1 to 19 each).
Not run: Classic, MVP, restart (oracle item 1 cannot pass, and the validator's batch run covers them); the effects edits since the attempt-2 Classic rows 2, 3, 4, 8 PASS
change no drawn value (parity tests pass) but are unchecked on frames. BLOCKED at 3/3: item 1 needs the orchestrator's accept entries (1, 2, 4), and the `cast` change in `match-engine.ts`/`sim-wasm.ts` (3).

### 2026-11-17 orchestrator: 3/3, to the re-architect's rule-change write-up

Attempt 3 removed the debris, hypot, bounce and explosion sites (242, 191, 184, 41 B/frame to 0). The rest is classified
(b) with evidence (engine additive pass, `AnimationMixer.update(0)`, per-event sites) or cross-owner (`hooks.cast`:
cell-based `castRayInto` in `match-engine.ts` and `sim-wasm.ts`). Under the owner's 2026-11-17 direction these go into
the one rule-change proposal (`docs/mail/T-314.md`), not a fourth attempt.

### 2026-11-17 orchestrator: reopened, second budget (rule v3 decision)

Owner approved only the additive-pass engine entry (now in `allocation-sites.ts`); the `per-event` kind is not approved.
Must fix (`docs/research/allocation-gate-rule-v3.md` section 3): `advance(ms)` without the `ms / 1000` arguments
(`singlecannon advance` runs every frame); projectile and shockwave `AnimationMixer`s to `createClipSampler`
(`renderer/clip-sampler.ts`, as T-330 did for field items), with an engine entry proposed only for a clip the sampler
refuses. Event-bound sites left after that are accepted only as rule v2 `steady` entries (`maxFrames`, `trigger` from
code) or `warm-up` entries (120 s record). `hooks.cast` is T-340's.

### 2026-11-17 attempt 4 = second budget attempt 1 (re-analyst): mixers and `ms / 1000` removed; residue `cast`, `emitTrail`, cold per-event tails

Did (values bit-exact, tests): (1) `debris.advance(ms)` and `shakes.update(ms)` divide inside (`ms / 1000`), so `advance` passes no derived double
(tests in `debris.test.ts`, `camera-shake.test.ts` take ms; `25 / 1000` and `31.25 / 1000` equal the old literals). `playerWater.update(entities, snapshot, ms)` reads
`snapshot.alpha` inside (a field read passed as an argument was the 15.7 to 28 B/frame `advance` site: it is absent in gate-e and gate-f).
(2) The projectile (`activate` once, then `maintain` looping) and the shockwave and sphere `ambient` (LoopOnce, clamped) mixers are replaced by
`effects/effect-clips.ts` `createEffectClips` over `renderer/clip-sampler.ts` `createClipPlayer` (not edited). The sampler REFUSES these clips as they are: the visual
mesh carries a step (`InterpolateDiscrete`) `scale` track (`work/converted/data/shapes/particles/shockwave.glb`, `sphere.glb`: scale 1 until the last key, 0 at `t = duration`, so the mesh
vanishes when the clip ends; the projectile's step tracks are constant 1 = rest). My wrapper hands the sampler the linear tracks, drops a step track equal to the rest scale and applies the
other (`DiscreteInterpolant` semantics) after it. `effect-clips.test.ts`: poses equal the mixer's to < 1e-9 for shockwave and sphere over 61 times each, and for the projectile over a
400-frame flight (16/33 ms frames, past the activate end and 2+ maintain loops); the mesh is hidden at the last key and shown at 0. `bun test src/effects` 174 pass, tsc and eslint clean.
Gate, real GPU, `work/runs/dc77178-fa378673f49bc9bc/t328-gate-e.result` and `dc77178-c63d6d0e74cd575b/t328-gate-f.result` (keys differ: other workers edit the tree; both settle 48 s, 11447 and 10797 frames, above the 8000 floor): both FAIL, no AnimationMixer site, no `advance` site;
left in my files: `cast` 168 to 183 (T-340), `emitTrail` 6.3, `placeShockwave`, `containsAt`, `clipOpacity`, `place`, `spawn`, `randIn` 0.4 to 1.7, singles. See "Accepted sites (proposed)", second budget. Not two runs on one key.
Classic rows 2,3,4,8 (`work/runs/dc77178-61f7074ab0655a13/t328-classic-c.result`): 3, 4, 8 PASS; row 2 FAIL on the terrain blend custom material in the audit (terrain-factory is not in my paths; HYPOTHESIS: another child's edit, row 2 passed in attempt 2). MVP and restart not run.
GPU direction (orchestrator message): the remaining loops are tiny (3 projectile nodes, one shockwave mesh); a GPU clip design would not remove an allocation that the typed-array sampler now has none of, so I did not build one.

Follow-up, same attempt (orchestrator: find WHY `emitTrail` allocates). Result: NOT FOUND; the proposal "maxFrames 33" above is withdrawn (not from a code trigger).
Evidence, all real GPU, 50 to 60 s settle with a shot every 2 s, `work/t-328/exp/runtv.sh`, `runtv2.sh` (variants of `singlecannon-effects.ts` served by `work/t-327/exp/variant.config.mjs`, the tree untouched; heap profiles `work/t-328/exp/out/tv-*.heapprofile`, outputs `runtv.out`, `runtv3.out`):

- Node microbench of `emitTrail`'s arithmetic, `hypotInto` and the real `water-volume.ts` (`work/t-328/exp/trail-bench.ts`, `--min-semi-space-size=64`, 100k calls after 300k warm-up): 0.10 B per call, with and without the water tests, so a hot V8 tier does not allocate there.
- Variants: base `onTick` 15 samples, `emitTrail` 3; no `emit` calls in `emitTrail`: `onTick` 8, `emitTrail` 3; `emitTrail` cut after its arithmetic: `onTick` 9, `emitTrail` 4. So the movie `emit` path and the water tests are not the source.
- `onTick` returning at its top (guard `layerList.length >= 0`): 0 samples; returning after the wind block: 45 samples; returning after the wind block, the follow scan and the `seen` reset (before the projectile loop): 0 samples. The 45 versus 0 inversion shows the function's tier, not one expression, decides (the later cut has more code and none).
  A `Date.now()` guard in the first try boxed its own result and was discarded.
- Typed cells for the wind (`windNow`/`windSent` as `Float64Array`), run through the gate and a 120 s record (`work/t-328/gate-g.out`, key `dc77178-15304b6dd2910a14`; `work/t-328/exp/out/w120b.heapprofile`, settle 23 981 frames): `onTick` 28 samples at 120 s (not lower), `emitTrail` still in the gate. Reverted; the tree has the original wind code.
  `HYPOTHESIS` (not proven): `onTick` (with `emitTrail` inlined) boxes a double in a tier V8 keeps it in (Maglev or a TurboFan phi); no single expression found. Open for a re-architect reading the TurboFan graph (as T-327 did for `nameplate`), or a rule entry. Last gate `gate-g` after the revert is not run; effects files are unchanged from gate-e/f except for this revert (no net change).

### 2026-11-17 orchestrator: emitTrail is a tier effect of per-tick TS; move it to WASM

The follow-up shows `onTick`/`emitTrail` allocate by V8 tier, not by one expression (cutting the function later gives
fewer samples). Per-tick TS reaches TurboFan only after ~3000 calls (~97 s at 31 Hz). Owner direction
(performance-first) and INV-STRUCTURE-005 (game logic in Rust/WASM, TS only the shell): attempt 2 moves the trail
emission into the movie WASM module, fed by per-tick cells, values compared bit-equal against the TS version.

### 2026-11-17 attempt 5 = second budget attempt 2 (re-analyst): trail emission moved into the movie WASM; the `emitTrail`/`onTick` site shrinks (6.3 to 1.3 B/frame in the gate) but does not vanish

Orchestrator direction (INV-STRUCTURE-005, performance first): the per-tick segment arithmetic and the emits are Rust now.

- `packages/movie/src/trail.rs` (new): `hypot3` (V8's `Math.hypot` algorithm in `f64`), `segment_vectors` (velocity `(to - from) / seconds`, axis the negated unit velocity or `[0, 0, 1]`), `narrow` (`f64` to `f32` where an emission takes it, as the old `Float32Array` store rounded). `effects_ffi.rs`: `botzin_trail_create`, `_input` (a block of 16 `f64` cells: dry and wet particle handles and slots, mode, ms, from, to, crossing), `_emit` (one handle argument), `_free`. `movie-wasm.ts`: `createTrail()` (`cells()`, `emit()`, `dispose()`), the `TRAIL` and `TRAIL_MODE` layouts, and `handle` on a particles rule. `cargo test -p botzin-movie` 32 pass; `cargo clippy -p botzin-movie` clean (`cargo clippy --all-targets` has 3 errors, all in the existing `src/ffi.rs` test at :330-343, not this change). The wasm was rebuilt under `flock -x work/.tree.lock` (`packages/movie/dist/botzin_movie.wasm`, 70699 bytes).
- `singlecannon-effects.ts` `emitTrail`: the water tests stay in TypeScript (booleans, one `crossing` array) and pick the mode; the segment goes into the cells and `trail.emit()` is the only call; the dry and wet handles are read once at setup; literal-index stores.
- `effects/trail-emit.test.ts`: a 260-tick flight down through the surface and up again (a standing tick, more than 2 crossings) emitted the old way (`hypotInto`, `rule.emit` in doubles) on one pair of emitters and through `createTrail` on another: every tick, dry and wet, the particle record bytes are equal (`Buffer.equals`, so bit-equal; 1044+ expects). `bun test src/effects` 175 pass, tsc and eslint clean.
- Gate, real GPU, one run on slot 3 (`work/runs/dc77178-77c88a5dcd2b9263/t328-gate-h.result`, settle 48 s, 11494 frames): FAIL; `emitTrail` 1.3 B/frame (6 samples in 5 frames), was 6.2 to 7.5. After the handle and literal-index change (`work/runs/dc77178-b5402373dbeb32b5/t328-gate-i.result`, 11424 frames): FAIL, `emitTrail` 1.3 B/frame (6 samples in 6 frames), `onTick` a SINGLE. The 120 s records (`work/t-328/exp/out/w120c.heapprofile`, 28 623 frames; `w120d.heapprofile`, 17 377 frames): `onTick` 16 and 18 samples (3.3 and 6.1 B/frame over the window), no better than the TypeScript version (11 and 28), so the 120 s residue is not in the arithmetic or the emits; the v5 bisect puts it in the projectile loop or the events loop of `onTick`, which this change leaves in TypeScript. Cause still not isolated.
- Classic rows 3, 4, 8 PASS (`work/runs/dc77178-ba9b2f6d748a14a6/t328-classic-h.result`). MVP and restart not run.
  Open: the `onTick` residue (about 3 to 6 B/frame at 120 s) and the per-event tails of "Accepted sites (proposed)"; `cast` is T-340's.

### Validation (2026-11-17, Opus re-architect) - FAIL

- **Citations.** Question (a): `effects/hypot.ts hypotInto`/`hypot3` and `renderer/projected-shadow.ts hypot2Cells`/`hypot3Cells`, bundled from source (`work/t-314-final/hypot/`) and run under node 24 (V8 13.6), against `Math.hypot` with `Object.is`. The input set was the 3375-case edge grid (+-0, +-Infinity, NaN, subnormals, 1e+-300, max) plus 2 M seeded vectors, a quarter of them random full-range bit patterns: 0 differences in each function. The argument: V8's `MathHypot` (`src/builtins/math.tq`) is the same steps, so they agree; bun's JSC `Math.hypot` differs in the last bit, which is why the unit tests hold V8 values. Question (d): `packages/movie/src/trail.rs hypot3`, extracted as written and compiled with rustc, is bit-equal to V8 on 203 375 of those inputs. `trail-emit.test.ts` passes (bit-equal records over a 260-tick flight; its old path equals HEAD's `emitTrail` with `Math.hypot` replaced by the proven-equal `hypotInto`). Question (b): `effect-clips.test.ts` re-run with the worst difference printed (`work/t-314-final/clips/`): 0 for the projectile, shockwave and sphere against `AnimationMixer`. `pnpm --filter @botzin/doc-links start check`: `PASS doc-links check: 3058 citations in 670 files, 14 Covers entries, 0 broken`. New files (`effects/hypot.ts`, `effects/effect-clips.ts`, `renderer/camera-look.ts`, `packages/movie/src/trail.rs`) cite only `T-NNN` history; no spec covers them (no spec exists for these modules), a gap for the docs, not this oracle.
- **Oracle.** Gate 3 runs on one key `dc77178-2ec7cc94d8f4eff9` (frozen tree, real GPU `nvidia/ampere`, 10-shot settle, `flock work/.gpu-measure{,.2}.lock`): `work/runs/dc77178-2ec7cc94d8f4eff9/val-gate-{1,2,3}.result`, all `FAIL game e2e` (real clock 111 / 120 / 107 unaccepted sites, 887 / 927 / 949 B/frame summed; manual 4 each, 131 / 143 / 138). Every site, owner, cause class and entry verdict: `work/t-314-final/residue.md`. Classic `val-classic.result` 10/10 PASS (no re-bless), restart `val-restart.result` 1/1 PASS, planted control `val-restart-plant.result`, MVP `val-mvp.result`, levers `val-levers.result` (same directory).
- **Harness defect found.** The gate writes its heap profiles to `apps/game/work/allocation/` (cwd-relative, untracked, not ignored); `run-record` hashes untracked files under `apps/`, so each gate run changes the next run's key. Runs 1-2 shared the key by running side by side; run 3 shared it after moving the two runs' profiles to `work/t-314-final/profiles/`. Earlier "keys differ, peers edited" pairs are at least partly this.
- **Oracle (this task).** Item 1: the residue in its paths, 3 runs on one key: `emitTrail` 2.6 / 1.3 / 1.7 B/frame (12 / 6 / 7 frames, per projectile tick); `placeShockwave` 1.3-3.4 (6-14 frames); `place`, `clipOpacity`, `containsAt`, `explosion-director spawn`, `randI`, `randIn` 0.7-2.7, recurring at every shot; SINGLE tails (`shake`, `onTick`, `explode`, `acquireProjectile`, `cast`, the `(native)` leaves). The proposed `warm-up` entries are invalid for `placeShockwave`, `place`, `clipOpacity`, `containsAt`, `spawn`, `randI` and `randIn`: they sample the window's second half (spans to frames 1600-2330), so warm-up check 1 fails them. `emitTrail` has no valid entry (`steady` withdrawn; the 120 s records still list `onTick`). Item 3: suites pass (below), `bun test` apps/game 1185 pass. Classic `work/runs/dc77178-2ec7cc94d8f4eff9/val-classic.result` 10/10 PASS, no re-bless; restart `val-restart.result` 1/1 PASS; planted control `val-restart-plant.result` FAILs as expected; MVP `val-mvp.result` 7/7 PASS; levers `val-levers.result` PASS (all key `dc77178-2ec7cc94d8f4eff9`).
- **Frames.** Viewed this run's Classic frames `work/t-130/evidence/2026-11-17T16-58-59-462Z/final.png` and `fire.png`: bot, terrain, sky, HUD and the plate `Player.1 (1)` with its bar, as before.
- **Diff.** none against invariants. The movie trail export, the WASM rebuild and the cells keep values (tests above). Oracle files: `git diff HEAD --stat -- apps/game/e2e` lists only `allocation-sites.ts` (orchestrator, the approved additive-pass engine entry), `allocation.ts` and `levers.ts` (T-336, validated) and `browser.ts` (`BOTZIN_JS_FLAGS`, owner-accepted); no worker edited its oracle.
- **Verdict.** FAIL on item 1: the per-tick `emitTrail`/`onTick` residue and the per-event tails that recur through the window. Name the boxed value in `onTick`'s projectile and event loops (the a5 bisect), or move those loops to WASM as the trail was. Per-event tails need fixes; the owner did not approve a per-event kind.

### Closed with T-400 (orchestrator, 2026-11-19, session 9)

The owner merged this task into T-400 (2026-11-18) and, closing it, replaced the zero-allocation target
(2026-11-19): avoid per-frame allocation in the three.js canvas path, accept a minimal measured residue by name,
re-profile after each big milestone; the React and JavaScript UI is outside the rule. Its remaining sites are accepted by the owner as measured (groups C and D of `work/t400/proposal.md`). T-400's rounds were
validated by V13 and V14 (`work/par/val-v13/verdict.md`, `work/par/val-v14/verdict.md`); its gate passes twice on
`13578bd-22c36367338c4c5c` (`work/t400/t400-close4-1.log`, `-2.log`).

- **Owner, 2026-11-19 (session 9):** "Close with T-400": T-400's validator verdicts (V13, V14) count for this task.
