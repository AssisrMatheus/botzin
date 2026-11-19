# T-340: Renderer clean fixes and a cell-based ray cast (T-314 child)

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when all of these hold:
  1. The gate (`--mode allocation`, real GPU, 10-shot settle, run under `flock -w 3000 work/.gpu-measure.lock`) no
     longer lists, on either clock, the sites below; each fix keeps values exact (unit tests pin them).
  2. Classic 10/10 with no re-bless, restart plus its planted control, MVP 7/7 (run records).
- **Attempts:** 2/3
- **Depends on:** T-330, T-328
- **Parent:** T-400 (owner, 2026-11-18: the app-wide allocation tasks are one optimization task of their own, outside T-360; [T-400](T-400-zero-per-frame-allocation.md))

## Objective

Land the clean fixes T-330 attempt 7 listed as (a) and one cell-based ray cast shared by the debris and the camera.

## Done when

- [ ] Oracle items 1 and 2, ticked from run output (record paths)

## Notes / evidence

- From `docs/tasks/blocked/T-330-renderer-core-allocation.md` Attempt 7 (a): `HazeAt` cell form (`prepareSlot` 52-70
  B/frame), `water.ts setEye`, `sky.ts follow`, the `frame`/`draw` closure `let`s (32-50), the `scene-lighting`
  callback, `decals.ts advance`.
- `castRayInto`: the six doubles of `castRay` box at the call (`match-engine.ts:1024-1046`, `sim-wasm.ts`); a form that
  takes its inputs and writes its outputs in `Float64Array` cells serves T-328's `debris.hooks.cast` (138-184 B/frame,
  `docs/mail/T-328.md`) and T-330's `RayCast.t`/`normal` (70-78 manual) together with the `camera-rig.ts` call site.
- Technique: `docs/research/hud-allocation.md`; mechanisms: non-inlined callee boxes double arguments
  (`work/t-329/exp/out/callbox.txt`), `Number.isNaN` boxes (use `x !== x`).
- Owner direction (2026-11-17): find why first; a site that is reasonable as is goes to
  `docs/research/allocation-gate-rule-v3.md`, not into contorted code.
- Added 2026-11-17 (rule v3 section 3): `castRayInto` writes the segment into WASM linear memory and the export takes
  only the handle (new `packages/sim` FFI export, rebuilt under `flock -x work/.tree.lock`); `place`, `prepareShadow`,
  `placeCamera`/`renderBitmap` `lookAt` (compose from cells or name the cause), the `camera-rig sample` call site; the
  terrain LOD call arguments through linear memory (`terrain-factory update`/`markUpdated`, `terrain-wasm callNumber`).
  Re-measure T-331's `orbitPose`/`thirdPersonPose` after the cast fix.
- Write paths: `packages/sim/src/ffi.rs` (the new export only), `packages/terrain-view/src/`, `packages/terrain/src/terrain-wasm.ts`, T-330's renderer files (`match-engine.ts`, `pipeline.ts`, `projected-shadow*`, `scene-lighting.ts`,
  `world-fog-shapes.ts`, `sky*.ts`, `environment.ts`, `water*.ts`, `decals.ts`, `mission-area-wall.ts`), the ray-cast
  parts of `apps/game/src/match/sim-wasm.ts` and `match/camera-rig.ts`, `apps/game/src/effects/debris.ts` (the `cast`
  hook call only), tests beside them, `work/t-340/`, this file.

- **Allocation investigation (T-360, 2026-11-17, [`work/t-360/alloc/report.md`](../../../work/t-360/alloc/report.md)):** E5 projected shadows render a slot every frame (1.2 KB engine bytes), T terrain LOD `terrain-wasm.ts:169`, `terrain-factory.ts:56` (~6 B/frame).

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-17): PARTIAL, gate FAIL on residue below; Classic 10/10, restart PASS

- Done: `castRayInto` (T-328 `cast`, T-330 `t`/`normal`, T-331 `orbitPose`/`thirdPersonPose` all gone from the gate). New `packages/sim` exports `botzin_sim_cast_block_ptr` and `botzin_sim_cast_ray_into(handle, terrain_only)`: the segment is written into a 10-float block in the boxed run, `t` and the normal come back in it; the same casts as the by-value exports (`cargo test -p botzin-sim --lib`: 346 pass, incl. `the_cast_ray_block_matches_the_by_value_exports`, bit equality for both modes, a miss, null). `sim-wasm.ts castRayInto`, `RayCast = { into(from, to, out) }` (`camera-rig.ts`, `match-engine.ts`, the one `cast` hook in `singlecannon-effects.ts`); `sim-wasm-cast.test.ts` pins bit equality with `castRay`/`castRayNormal` on the real module.
- Also: `FogModel.hazeInto(cells)` (`prepareSlot` 52-70 -> 1.3 B), `rig.sample()` reads alpha from `rig.sampleInput` (field), `Environment.follow(camera, clock)`, `water.setEye(eye)` plus `eyeTest.place` (surface computed once, same value), `sky.follow` field stores and `lower.value` only on change, `decals` clock in a `Vector4` field, `match-engine` clock/last/step as object fields, `driver.advanceBlock(timeBlock)` + `session.frameAt(block, read)` (T-331 proposal), `fixed-loop advanceBlock`. Tests: `world-fog.test.ts` (hazeInto bits), `camera-rig.test.ts`, 802 `bun test src/match src/renderer` pass.
- WHY (measured): a typed-array read needs `?? 0`, which makes the double a tagged value that boxes in Sparkplug/Maglev; plain-object number fields do not (`sample` 12.7 -> gone, `follow`, `setEye` 36 -> gone, `draw` 47 -> 21, `frame` 35 -> 11 real). Typed-array cells are fine to write, bad to read back in lower tiers: prefer object fields for inputs. A double stored into a node's `uniform(0).value` is a new heap number per store: use a `Vector4` field and `.x` (decals, water seconds).
- Records: gate `work/runs/dc77178-06a23413bcb11c36/t340-alloc-a.result` (before) ... last `t340-alloc-d` (`work/t-340-alloc-d.out`, key moved by edits between runs, so not two on one key), Classic `work/runs/dc77178-8fb52d3b70868763/t340-classic-a.result` 10/10, restart `.../t340-restart-a.result` PASS. Planted restart and MVP not run (gate not green).
- Gate residue in my files (real / manual B/frame): `place` 44 (animator.syncFromCells callee and field-item sampler, T-329 side; not named), `terrain-factory update` 33 + `terrain-wasm callNumber` 16 (needs a terrain FFI export in `packages/terrain/src/ffi.rs`, not in write paths), `draw` 21, `placeCamera => lookAt` 20 and `renderBitmap => lookAt` 2 (three.js `Object3D.lookAt`; a bitwise-equal inline `lookAt` in port code is the fix, not done), `prepareShadow` 14/12, `advanceBlock` 14 and `stepOnce` 2.7 (not the double argument: still after the cell form; cause unknown, `session.step`/`tick` path), `frame` 11 real / 37 manual, manual only: `scene-lighting` callback 48, `weaponModelFor` 41, `environment follow` 10 (cloud `stepCloudScroll(nowMs)` double args and `Vector2.set`, `flowDrift` args). The React sites (T-331/T-327) and `glyphLayout` (T-341) also fail the gate.
- Next: terrain FFI cells; inline `lookAt`; `place`/`prepareShadow` callee cell forms; clouds/`flowDrift` object form; then gate twice on one key, MVP 7/7. Specs: no covered spec text changed meaning; `Spec-unchanged: ray cast keeps its values, only the call shape changed`.

### Attempt 2 (re-analyst, 2026-11-17): PARTIAL, gate FAIL on the residue below; Classic 10/10, restart PASS, planted FAIL as expected

- Done: terrain LOD through linear memory (`botzin_terrain_lod_update_block(handle, args_ptr)` in `packages/terrain/src/ffi.rs`, five f32 args, pixel error computed in Rust; `terrain-wasm.ts updateBlock`, `terrain-factory.ts` fields instead of closure `let`s; `terrain-wasm.test.ts` pins the same arrays as `update`; terrain dist rebuilt): `terrain-factory update`, `terrain-wasm callNumber` gone. `camera-look.ts lookCameraAt` (three's `lookAt` arithmetic on numbers, `camera-look.test.ts`: 4000 random poses, quaternion and euler `Object.is` equal): `placeCamera`/`renderBitmap` `lookAt` gone. `prepareShadow` (`globalShadowSettingsOf`, `findDistanceDetailOf`, `findPixelSizeDetailOf` take the object), `blendPoseInto` reads `alpha` from the scratch and inlines `lerp`/`lerpAngle` (`interpolation.test.ts` bit test), cloud scroll (`CloudScroll.lastMs: number | undefined` was a tagged field: `drawn` flag, `stepCloudScrollTo`, `sky-cloud-rules.test.ts`), `flowDriftOf`/`baseDriftOf`, `fixed-loop` returns `ticks | 0`. `docs/research/hud-allocation.md` has the three new technique lines.
- Checks: `bun test src` 1186 pass; `cargo test -p botzin-terrain` and `-p botzin-sim --lib` pass; gate twice `work/runs/dc77178-198b7ff519949a0d/t340-alloc-ea.result` and `work/runs/dc77178-b30e42796347cf86/t340-alloc-eb.result` (the key moved between them though nothing of mine changed: another worker edited, so not two on one key), both FAIL; Classic `work/runs/dc77178-b25c8aef5cb829eb/t340-classic-b.result` 10/10, restart `...t340-restart-b.result` PASS, planted `...t340-restartplant-b.result` FAIL as expected. MVP not run (gate not green).
- Gate residue in my files, real clock B/frame (ea/eb): `place` 42/38, `draw` 25/24, `environment follow` 13/14, `frame` 12/9, `match-driver advanceBlock` 11/13 and `stepOnce` 3, `terrain-factory markUpdated` 2.6 (ea only). Manual only: `weaponModelFor` 44/41 (no double in its body; absent on the real clock: V8 tier), `scene-lighting` callback 41/48 (per dynamic object: `terrainHeight(x, z)`, `groundColorInto(...)` double arguments; absent on the real clock; the TSL route is a larger shader change), `frame` 33/39, `environment follow` 10/13. Not mine: `glyphLayout` (T-341), effects tails (T-328), the React sites.
- Not found: `advanceBlock` 11-13 and `stepOnce` 3 after the cell form and the `| 0` return. HYPOTHESIS: `onTick`/`reportTick` consumers inlined into them (HUD feed, `match-hud-feed`) or the wasm `session.step` argument conversion; needs a per-callee bisect (a stub `onTick`) that this attempt did not run. `place` and `draw` not bisected: their bodies call `animator.syncFromCells`, `plates.set`, `plateFieldsInto`, `statics.update(camera, w, h)`, `precipitation.update(..., clock.seconds, ..., appliedHorizontal)` and `lightnings.update(...)` with double arguments; the next worker should bisect by stubbing those calls one by one (2 minutes per gate run).
- Proposal (rule v2 `steady`/`warm-up`): `weaponModelFor` and the `scene-lighting` callback appear only on the manual clock, whose settle is 3000 frames, and not on the real clock at 9000+ frames.

### Validation (2026-11-17, Opus re-architect) - FAIL

- **Citations.** `cargo test -p botzin-sim --lib cast_ray`: `the_cast_ray_block_matches_the_by_value_exports` and the terrain hit/miss test pass; `sim-wasm-cast.test.ts` and `camera-look.test.ts` pass; `cargo test -p botzin-terrain` 14 pass; `terrain-wasm.test.ts` and `terrain-factory.test.ts` pass. The ray cast and `lookCameraAt` keep their values. Question (a) also covers `hypot2Cells`/`hypot3Cells` (0 differences from V8, see T-328's validation). `pnpm --filter @botzin/doc-links start check`: `PASS doc-links check: 3058 citations in 670 files, 14 Covers entries, 0 broken`. New files (`effects/hypot.ts`, `effects/effect-clips.ts`, `renderer/camera-look.ts`, `packages/movie/src/trail.rs`) cite only `T-NNN` history; no spec covers them (no spec exists for these modules), a gap for the docs, not this oracle.
- **Oracle.** Gate 3 runs on one key `dc77178-2ec7cc94d8f4eff9` (frozen tree, real GPU `nvidia/ampere`, 10-shot settle, `flock work/.gpu-measure{,.2}.lock`): `work/runs/dc77178-2ec7cc94d8f4eff9/val-gate-{1,2,3}.result`, all `FAIL game e2e` (real clock 111 / 120 / 107 unaccepted sites, 887 / 927 / 949 B/frame summed; manual 4 each, 131 / 143 / 138). Every site, owner, cause class and entry verdict: `work/t-314-final/residue.md`. Classic `val-classic.result` 10/10 PASS (no re-bless), restart `val-restart.result` 1/1 PASS, planted control `val-restart-plant.result`, MVP `val-mvp.result`, levers `val-levers.result` (same directory).
- **Harness defect found.** The gate writes its heap profiles to `apps/game/work/allocation/` (cwd-relative, untracked, not ignored); `run-record` hashes untracked files under `apps/`, so each gate run changes the next run's key. Runs 1-2 shared the key by running side by side; run 3 shared it after moving the two runs' profiles to `work/t-314-final/profiles/`. Earlier "keys differ, peers edited" pairs are at least partly this.
- **Oracle (this task).** Item 1: still listed, 3 runs on one key. Real clock: `match-engine place` 40-48 B/frame (178-208 frames), `draw` 20-26, `frame` 11-13, `environment follow` 8-12, `prepareSlot` 1.5-2.6, `terrain-wasm updateBlock` 0.7-15 (3 frames; called from `terrain-factory.ts:103 update`; not a view re-make, terrain memory is flat for 150 s), `markUpdated` 6.6 (one run), `sky follow` 4.4 (DECAYING, one run). Manual clock: `scene-lighting:147` 47-52 (213-236 frames), `weaponModelFor` 34-42 (156-189), `frame` 35-37, `environment follow` 10-15. The `castRayInto` sites (T-328 `cast`, `RayCast.t`/`normal`, `orbitPose`, `thirdPersonPose`) are gone, bar one `cast` SINGLE. Proposals rejected: the `weaponModelFor` and `scene-lighting` warm-up or steady entries. They are flat across the whole window (warm-up check 1 fails), have no 120 s manual-clock record, and no code bound. Item 2: suites pass. Classic `work/runs/dc77178-2ec7cc94d8f4eff9/val-classic.result` 10/10 PASS, no re-bless; restart `val-restart.result` 1/1 PASS; planted control `val-restart-plant.result` FAILs as expected; MVP `val-mvp.result` 7/7 PASS; levers `val-levers.result` PASS (all key `dc77178-2ec7cc94d8f4eff9`).
- **Frames.** Viewed this run's Classic frames `work/t-130/evidence/2026-11-17T16-58-59-462Z/final.png` and `fire.png`: bot, terrain, sky, HUD and the plate `Player.1 (1)` with its bar, as before.
- **Diff.** none against invariants; new FFI exports in `packages/sim` and `packages/terrain` carry tests. Oracle files: `git diff HEAD --stat -- apps/game/e2e` lists only `allocation-sites.ts` (orchestrator, the approved additive-pass engine entry), `allocation.ts` and `levers.ts` (T-336, validated) and `browser.ts` (`BOTZIN_JS_FLAGS`, owner-accepted); no worker edited its oracle.
- **Verdict.** FAIL on item 1: the per-frame `place`, `draw`, `frame`, `environment follow`, `scene-lighting` callback and `weaponModelFor` sites, plus `prepareSlot`, `sky follow` and `updateBlock` (cause unnamed). Bisect `place`/`draw` callee by callee, as attempt 2's Next says.

- Lint fix (re-analyst, 2026-11-17): clippy `indexing_slicing` in `packages/terrain/src/ffi.rs` (slice pattern `let &[..] = block else { return 0 }`) and `multiple_unsafe_ops_per_block` in test code of `packages/sim/src/tests/ffi.rs` and `packages/movie/src/ffi.rs` (one unsafe op per block); no behaviour change; `cargo clippy --workspace --all-targets` clean, `cargo test -p botzin-terrain -p botzin-sim -p botzin-movie` pass.

### Closed with T-400 (orchestrator, 2026-11-19, session 9)

The owner merged this task into T-400 (2026-11-18) and, closing it, replaced the zero-allocation target
(2026-11-19): avoid per-frame allocation in the three.js canvas path, accept a minimal measured residue by name,
re-profile after each big milestone; the React and JavaScript UI is outside the rule. Its sites are fixed (`2610e94`, `e891e2e`, `3f2ea45`, `572a7d1`) or accepted as measured (group E). T-400's rounds were
validated by V13 and V14 (`work/par/val-v13/verdict.md`, `work/par/val-v14/verdict.md`); its gate passes twice on
`13578bd-22c36367338c4c5c` (`work/t400/t400-close4-1.log`, `-2.log`).

- **Owner, 2026-11-19 (session 9):** "Close with T-400": T-400's validator verdicts (V13, V14) count for this task.
