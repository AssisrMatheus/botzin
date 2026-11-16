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
- **Attempts:** 2/3
- **Depends on:** T-214 (the gate and the site list)

## Objective

The effects layers, particles and smoke trails allocate nothing per frame or per tick in steady-state play (owner rule, 2026-11-11: heap may grow
with the app; per-frame allocation in port code may not).

## Done when

- [ ] Gate shows no site of these files on either clock, 2 runs on one key (record paths)
- [ ] Accepted sites (proposed), if any, each with a cited reason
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

## Accepted sites (proposed)

- `src/effects/additive-pass.ts:48 particlePass.updateBefore => three PassNode updateBefore/_update` (about 5 KB/frame, real clock):
  the additive particles' own scene render (ADR 0022, one extra `renderer.render` of the scene into a second target); the
  allocation is three.js's per-render bookkeeping, not port code, and the pass is skipped while no additive particle lives
  (`setActive`). Proposed as an engine site like the `render` entries of `ENGINE_ENTRYPOINTS`; the port cannot remove it.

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
