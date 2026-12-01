# T-535: Foot IK for bots

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** `bun apps/game/e2e/foot-ground.ts --both-feet` prints PASS: each sole is within 0.03 m of the drawn ground under it at every measured spot, standing; the IK solver's pure unit tests pass; the allocation gate stays flat
- **Attempts:** 3/3
- **Depends on:** T-534

## Objective

Both feet of a grounded bot meet the ground under them on slopes and steps: the body drops to the lower foot's ground
and a two-bone leg solve bends the other leg, with the soles tilted to the ground. Presentation only.

## Done when

- [x] Standing on every measured slope, each sole is within 0.03 m of the drawn ground under it and neither knee bends backwards or past its reach (clamped, falling back to T-534's drop)
- [x] While running, the IK weight follows the foot's planted phase (the sequence's foot triggers or foot height in the clip), so swinging feet keep their animation; blends by frame time
- [ ] Off in the air, in water, dead, and beyond a distance where it cannot be seen; lever `ik` in T-534's group (air, water, dead and landing: `PASS foot-ground-states 4/4`, `work/t-531/after-ik/states-a3.log`; the distance has no check output yet)
- [ ] The solve runs after the animation pose and before skinning, writes bone matrices only, allocates nothing per frame, and costs are reported for 8 bots (ms per frame)
- [ ] Spec and research updated; ADR only if a library is used (original code preferred)

## Notes / evidence

References (owner asked for a web search, 2026-12-01):

- three.js r187 has no WebGPU IK example: the one IK example is `examples/webgl_animation_skinning_ik.html`, on the
  add-on `examples/jsm/animation/CCDIKSolver.js` (installed: `apps/game/node_modules/three/examples/jsm/animation/`).
  The solver only writes bone rotations on the CPU and is renderer-agnostic; WebGPU skinning reads the bone matrices, so
  IK is a bone write after the animation pose and before the skeleton update. CCD is iterative and a weaker fit for legs.
- Preferred: an analytic two-bone solve (hip, knee, ankle; closed form, no iteration), original code, no library.
  Method as in ozz-animation's foot IK sample (https://guillaumeblanc.github.io/ozz-animation/samples/foot_ik): ray per
  foot, drop the pelvis to the lowest foot's ground, two-bone solve per leg with the pole vector taken from the animated
  knee direction, then aim the ankle to the ground normal. Same steps:
  https://docs.vulkan.org/tutorial/latest/Advanced_glTF/Procedural_Animation_IK/04_foot_placement.html and
  https://gamedeveloper.com/programming/inverse-kinematics-two-joints-for-foot-placement.
- Libraries seen, not chosen: `three-ik` / THREE.IK (FABRIK, unmaintained work in progress), `ossos`. pmndrs publishes no
  IK library (search 2026-12-01), so the pmndrs-first rule has no candidate.
- CPU path reason (AGENTS.md "Prefer GPU solutions"): two legs for at most 8 bots, a few dozen floats per frame; report
  the measured cost.
- Owner (2026-12-01): goldens may be re-blessed once, at the very end, after IK.

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-12-01)

- **Built.** Pure solver `apps/game/src/render-kit/animation/foot-ik.ts` (`solveTwoBone` analytic two-bone with the pole
  from the animated knee, clamp to fold and 0.999 reach; `rotationBetween`, `scaleRotation`, `groundNormal` limited and
  weighted, `plantWeight`, `ankleHeight`), 11 unit tests in `foot-ik.test.ts` (reach, straight leg, unreachable,
  knee side both ways, zero weight is the identity, target at the animated ankle gives the pose back). Mode `ik` (default)
  in `groundDrop` with `ikRange` 40, `maxTilt` 35, `plantLow` 0.01, `plantHigh` 0.04, and `maxDrop` raised 0.35 -> 0.5.
  `ground-drop-driver.ts`: leg chains by `Bip01 L/R Thigh/Calf/Foot`, foot rig (sole corners and up) in each foot bone's
  frame, animated corners sampled each frame, per-foot tilt and ankle height, body to the lower planted foot, the solve
  writes thigh, calf and foot `matrix`/`matrixWorld` only; scratch made once. Called after the dev pose's pin
  (`driver.ts`). Eye from `scene.ts`; seam `groundDrop(id).ik`, `ikCorners`, `groundDropTimed(id, on)`. Rays now recast
  per sample (equivalent in `drop` mode). `resting` now also needs `bodyBlend >= 1`. Specs: `animation.md` "Foot IK",
  levers, Covers; `match.md` driver duties (`scene-levers.md` lists no group: unchanged).
- **Harness (additive).** `--both-feet` (`BOTH` rows, `PASS|FAIL foot-ground-both` at `--both-limit` 0.03),
  `--original-camera` / `--matched`, repeated `--lever group.key=value` (through `?levers=`), `--run-trace <ticks>`
  (`COST`, `RUN`). Existing columns, lines and limits unchanged.
- **Iterations.** (1) First run: every idle leg counted as unreachable (nearly straight) and the fallback held itself
  on; far readings sank the uphill foot. Fixed: per-foot tilt and need first, fallback from geometry, far snaps off.
  (2) Tilting about the ankle slid the corners 4 cm across a 28 deg slope: their grounds now follow the ground plane.
  Oracle then 26/27 on `foot-ground-both` (`world_1-steep-2` L 0.252: lower foot needs 0.436 m, past `maxDrop` 0.35).
  (3) `maxDrop` 0.5: `world_1-steep-2` R sank -0.117 (the uphill leg folds to its limit and cannot lift 0.3 m), and
  `world_1-steep-1` was read with the solve easing back in (out of `ikRange` of the game camera until the side camera).
  Added a geometric reach test (fold and stretch at full weight) and snap-in at `ikRange`; then span and 1 cm tolerances
  and the `bodyBlend` read guard.
- **Oracle, last code** (`work/t-531/after-ik/oracle.log`, real GPU nvidia/ampere): `PASS foot-ground 27/27` (max 0.046),
  `PASS foot-ground-far 27/27`, `FAIL foot-ground-sunk -0.039`, `FAIL foot-ground-both 11/27 over`. The `ik` matched
  run on the same code (`mode-ik.log`) gives the same 11, so it is deterministic.
- **Why the spots fail (evidence: DROP `samples` in `oracle.log` vs `work/t-531/after-drop/oracle.log`).** T-534's rest
  footprint (`sole-footprint.ts`) depends on the idle frame it is read in: the same Bot01 left sole is a 0.24 x 0.06 m
  rectangle at z 0.015 in one page load and a single point (-0.209, -0.132, 0.019) in another; on deadcolony z is
  -0.008/-0.018 (not the idle's 0.002-0.003). The foot rig is built from it, so the lowest corner is not the lowest
  vertex: deadcolony soles float 0.031 (T-534 measured the same 0.031), swamp-steep-1/2 and world_4-steep-3 float or
  sink 0.04-0.13. `world_1-steep-2` is geometric: 0.44 m between the grounds under the two feet is past the uphill leg's
  fold, so it falls back to the drop (L 0.280, R 0.046), as the brief specifies.
- **Next step proposed.** Build the foot rig from every vertex whose heaviest bone is the foot (or a child), kept in the
  foot bone's frame (bind pose through the skeleton's bone inverses, or one idle read), and take the lowest of them per
  frame and their extreme points for the ground plane; no sole band, no idle-phase dependence.
- **Running.** `work/t-531/after-ik/run-trace-plant-0.03-0.1.log` (world_1-steep-2, 40 ticks of `run`, earlier thresholds):
  each foot's sole height in the clip rises and falls with the stride (planted -0.02..0.02 m, swinging 0.06..0.11 m) and
  its eased weight follows; the trace was not re-run with 0.01/0.04. Frames `work/t-531/after-ik/run-trace/run/`.
- **Cost.** `COST` lines: about 0.01 ms per bot per frame for the whole `ik` update standing and running (mean of 120 and
  40 samples at the browser's 0.1 ms timer resolution), about 0.08 ms for 8 bots.
- **Allocation.** `bun apps/game/e2e/run.ts --mode allocation`: `INVALID` (the scenario saw 0 of 10 shots in 180 s; no
  verdict), log `work/t-531/after-ik/allocation.log`. Not re-run.
- **Frames.** `work/t-531/matched/{ik,drop}/` from the last code, `work/t-531/matched/off/` from the code before the last
  two fixes (mode `off` runs none of them). Viewed: ik deadcolony-steep-1, swamp-steep-1; side frames swamp-steep-1 and a
  run frame. Not every matched frame was viewed.
- **Not ticked:** no Done-when box has passing check output on the last code.

### Attempt 2 (re-analyst, 2026-12-01)

- **Footprint from bind data (scope 1).** `sole-footprint.ts` rewritten: `soleSamplesFromBind` (pure) takes the skinned
  mesh's bind-space vertices (geometry through `bindMatrix`), each vertex's foot (heaviest bone `L/R Foot` or a child),
  the feet's inverse bind matrices and the body's up; the sole is the vertices within 0.02 m of the lowest along up, and
  the 8 samples per foot are its extreme vertices every 45 degrees from its long axis, kept in the foot bone's frame.
  `readSoleRig` reads the mesh with the most vertices (shown or not). Up in bind space: the first try (world up carried
  back through the mesh's world) gave a one-vertex sole, because the converter keeps mesh data in shape space (Torque
  +z up) and puts the axis turn on the root bone (`tooling/dts-to-gltf/src/axes.ts`; Bot01's IBMs: foot sole vertices at
  z 0.001). Now: feet-to-thighs bind direction snapped to the nearest bind axis within 20 degrees; on all ten bots it is
  0.0-1.2 degrees from +z (botg2_02 7.9), `work/t-531/after-ik/a2/bind-up.log` (scratch reader
  `work/t-531/after-ik/a2/scripts/bind.ts`). `ground-drop-driver.ts`: the drop and the solve both place the samples
  through the foot bones' current world matrices each frame (no idle read, no `POSED_AFTER`/`STANDING`/`READS`); a
  foot without a thigh-calf chain takes the drop; `groundNormal` reads the four diagonal samples. Unit tests
  `sole-footprint.test.ts` (4): same data gives the same samples and hash, samples are sole vertices in the foot frame at
  the sole's extremes, a turned foot bone carries them, a foot without vertices gives no rig. Debug seam `rigHash`
  (printed in every `DROP` line's JSON): `542cabaf` on all 27 page loads of every full run (two oracles, three matched
  runs, iteration 1), so two loads give the same samples.
- **Bot01's leg (evidence: `ik` cells 14-17 in `DROP`, and the skin's joints).** `Bip01 L Calf` is not a skin joint and
  sits 0.030 m above the foot, the thigh is 0.337 m: the leg folds from its idle span 0.366 m to 0.307 m, about 6 cm.
- **Reach limit (scope 3).** `ikTarget` no longer falls back on a binary reach test: each planted leg bounds the body
  offset (hip at fold ... `IK_REACH` from its ankle target, or the span the pose has), the body takes the lower foot's
  offset clamped into those bounds with the fold bound winning, so the uphill foot plants, the body drops as far as the
  bent leg allows and the downhill leg straightens as far as it reaches. Harness (additive, granted): `reachLimit` from
  the measured drawn ground under each sole's nearest vertex and the rig's legs from the drop (`ik` cells 12-17), a
  `BOTH ... reach-limited` row, a `foot-ground-reach` line, and `foot-ground-both` judging the rest.
- **Iterations.** (1) Bind rig with the wrong up: swamp-steep-1 both soles -0.09 (one-vertex sole). (2) Up from the
  bind hips-feet axis: full run `work/t-531/after-ik/a2/iter1.log` PASS foot-ground, -far, -sunk, `foot-ground-both`
  26/27 (world_1-steep-2 L 0.244: the old binary reach fallback). (3) Leg-bounded body offset: final code.
- **Oracle, final code** (`work/t-531/after-ik/oracle-a2-1.log`, `oracle-a2-2.log`, real GPU nvidia/ampere, frames in
  `work/t-531/after-ik/a2/oracle-{1,2}/`), identical both runs: `PASS foot-ground 27/27` (gap 0.010 at every spot),
  `PASS foot-ground-far 27/27` (max 0.015), `PASS foot-ground-sunk` (deepest 0.010), `PASS foot-ground-both 27/27`
  (worst 0.012), `foot-ground-reach` 2 spots: **world_1-steep-2** (ground diff 0.133 m against 0.058 m the legs take up:
  R plants with its leg at the fold, lift 0.058, L straight and 0.183 m over the ground) and **world_4-steep-3** (ground
  diff 0.099 m against 0.058, yet both soles at 0.010: the soles tilt and stand at different heights in the idle, so the
  ground difference under the nearest vertices overstates what the legs must take up; the classification is
  conservative there). The three steep spots and deadcolony: world_4-steep-3 L/R 0.010, swamp-steep-1 0.010/0.010,
  swamp-steep-2 0.010/0.010, deadcolony 0.010 on every spot (T-534's 0.031 float is gone). A narrow run of
  world_1-steep-2 alone (`a2/narrow-w1s2.log`) reached both soles (body -0.325); the full runs settle it 0.08 m
  differently (body -0.246, after the earlier world_1 spots): HYPOTHESIS, the placement settles differently after the
  previous spots; both full runs agree.
- **Mode `drop` also fixed** (same bind rig): `matched-drop-a2.log` PASS foot-ground, -far, -sunk.
- **Running (scope 4).** `work/t-531/after-ik/run-trace-a2.log` (world_1-steep-2, 40 ticks of `run`, plantLow 0.01,
  plantHigh 0.04; frames `a2/run-trace/run/`): with the bind samples the stance sole sits 0.002-0.03 m over the origin
  and the swing sole 0.05-0.09 m; each foot's weight eases up on touch-down (R 0.90 at tick 21) and down through the
  stance as the sole rises past 0.01 (R 0.25 at tick 30, before lift-off at 0.054), and stays near 0 in the swing; the
  solve lifts the planted ankle by up to 0.058 m (L lift -0.007..0.007, R -0.026..0.038). So on a slope the run's planted
  foot is pulled to the ground for the first half of its stance and released progressively in the second; a plantHigh
  of about 0.05 would hold the whole stance (not changed: no oracle covers it).
- **Cost.** `COST` lines: 0.018 ms per bot standing, 0.028 ms running (mean of 120 frames and 40 ticks); 8 bots 0.15
  and 0.22 ms per frame.
- **Allocation (scope 5).** `bun apps/game/e2e/run.ts --mode allocation`: INVALID again, the same cause as attempt 1
  (the settle saw 0 of 10 shot events in 180 s), `work/t-531/after-ik/allocation-a2.log`. Narrow profile instead
  (additive `--alloc <s>` / `--alloc-warm <frames>` in the harness: CDP sampling heap profile at 512 B, freed objects
  included, bytes with a drop module on the stack, one bot standing on swamp-steep-1, near camera, after 3000 frames):
  **10.0 KB per frame** in `ik` on attempt 1's math (the same after 30000 warm-up frames,
  `alloc-narrow-warm-a2.log`), most of it under `Math.hypot`: V8 boxes its result even optimised (Node 24, 2e7 calls:
  1230 minor GCs against 4 for `Math.sqrt` of the sum, or for an inlined helper). Replaced by `length2/3/4`
  (`foot-ik.ts`) in the solve and the driver: **4.2 KB per frame** in `ik` (`alloc-narrow-a2-fixed.log`), of which
  0.5 KB is the drawn terrain lookups (`terrain-factory.ts:150`, under `update`); mode `drop` on the same spot 2.1 KB
  per frame (`alloc-narrow-a2-drop.log`). So the leg solve adds about 2.1 KB per frame per bot over the drop. The rest
  sits in the driver's own frames (`update`, `prepareFeet`, `ikTarget`, `solveLeg`, `updateChains`) with no callee
  named: HYPOTHESIS, doubles boxed at calls V8 does not inline (the `drawnTerrain`, `water`, `plantWeight`,
  `turnAbout` arguments). Not fixed further this attempt; the allocation box stays unticked.
- **Frames (scope 6).** `work/t-531/matched/{off,drop,ik}/` regenerated on the final code with `--original-camera`
  (logs `matched-{off,drop,ik}-a2.log`); sheets `work/t-531/sheets/final-{world_4,swamp,deadcolony,world_1,metalworld_2}.png`
  (original | off | drop | ik), all viewed. Every ik tile has both soles on the ground, the body lower on the steep
  spots, no inverted knee. **Found, outside this task's scope:** deadcolony-interior-bda draws the bot dark in `ik`
  (matched and side frames): the player light's interior probe starts at the skinned mesh's world position
  (`render-kit/stack/scene-lighting.ts:404`), which the drop moves; `ik` lowers the body 0.012 m there (drop 0.002), the
  mesh origin ends about 2 mm under the interior floor and the probe misses it. The original lights a player from its
  own (box) position, so the probe should read the holder (simulation position), not the drawn body.
- **Re-run after the `Math.hypot` change.** Both oracle runs and the `ik` matched frames were run again on that code
  (logs above overwritten); the `off` and `drop` frames are from the code just before it, which `off` does not run and
  `drop` runs with equal lengths to 1e-15.
- **Not ticked:** off in the air, water, dead and far (no check output this attempt); allocation (see above); spec
  updated (`animation.md` Ground drop, Foot IK, Tests, Covers) but no research note.

### Attempt 3 (re-analyst, 2026-12-01)

- **Allocation (a).** Cause found with a Node microbenchmark of the driver on a synthetic Bip01 rig
  (`work/t-531/after-ik/a3/bench.ts`): the browser runs the drop's frame path in V8's mid tier (Maglev) for thousands of
  frames (Node `--no-turbofan`, 3000 frames: 6.7 KB per frame in `ik`, the browser's attempt-2 profile 4.2 KB), where
  `Math.sqrt`, `Math.atan2`, `Math.min`, `Math.max`, `Math.sign`, `Math.trunc`, `Number.isNaN` (16-32 B a call), `for...of`
  (545 B a call of two chains), every double passed to or returned from a non-inlined call, and loop-carried doubles in
  `ikTarget` box; `**`, `Math.atan`, `sin`, `cos`, `exp`, `abs` do not (micro tests `/tmp`, numbers in the spec). Rewrite,
  same logic: numbers through `Float64Array` cells (`NORMAL_*`, `DROP_*` slots, `scaleRotation`'s weight cell,
  `plantWeight` and `ankleHeight` write their result, `stepGroundDrop`/`dropTarget`/`touchesGround` read cells, `update`
  returns nothing), `ikTarget`'s running bounds in cells, indexed loops (suppression with the reason), rotation matrices
  written from quaternion cells (no `Quaternion.set`), `** 0.5`, `angleOf` via `Math.atan`, NaN as
  `!(x <= Number.POSITIVE_INFINITY)`, the water asked only when the origin moved, and the drawn terrain for all 21
  samples in one call (`TerrainMesh.drawnHeights`, `packages/terrain-view`; the old per-point `drawnHeight` now wraps it).
  **Measured the same way** (`--alloc 20`, swamp-steep-1, 3000 warm frames, real GPU nvidia/ampere):
  `ik` **4229.6 -> 28.5 B/frame** (25.7 before the T-536 deepest-offset line), `drop` **~2100 -> 22.4 B/frame** (`alloc-narrow-a3-ik.log`, `alloc-narrow-a3-drop.log`).
  Residue by site: `update` 17.7/7.6 B and `stepGroundDrop` 10.8/14.8 B per frame (`ik`/`drop`): the body pivot's
  `position.y` and the drop state's field stores (HYPOTHESIS: Tagged field representations, T-327's mechanism). The
  terrain lookup no longer appears. Node proxy after the change: `ik` 7.9, `drop` 9.6 B/frame in Maglev.
- **Light probe (b).** `scene-lighting.ts` (probe origin only): the probe walks up from the drawn mesh to the pivot the
  driver marks (`GROUND_DROP_PIVOT`, `ground-drop.ts`) and takes its offset back out along the holder's up, so it starts
  at the simulation position. Checked the other per-object position readers: distance fog reads the holder already
  (`world-fog-shapes.ts` `fogOriginOf`, `markFogOrigin`); the shape detail level (`shape-detail.ts` `ownerOf`) and the
  renderer's frustum culling read the drawn body, which is where it is drawn (correct for culling; the detail distance
  moves by the offset, at most 0.5 m); the projected shadow follows the drawn body by T-534's table. Frames:
  before `work/t-531/matched/ik/deadcolony-interior-bda.png` (attempt 2, bot dark), after
  `work/t-531/after-ik/a3/matched-ik/deadcolony-interior-bda.png` (lit as `off`), both viewed.
- **Air, water, dead (c).** Harness `--states` (additive): on world_1, before its spots on a fresh page (the jump needs
  the turn; after six spots' settles the bot did not lift off, HYPOTHESIS: the turn had run out), a jump (space down and up
  on separate ticks; a 6 m fall when there is no lift-off, labelled), shallow water found from the sim ground inside
  world_1's `WaterBlock`, and `sim.kill`; a `STATE` line per tick and `PASS|FAIL foot-ground-states`.
  `work/t-531/after-ik/states-a3.log` (`--map world_1 --both-feet --states`, final code): **PASS 4/4**: air (jump) worst
  weight 0.015, offset 0.002, IK 0.001 once 320 ms off the ground; landing back over 0.95 233 ms after touch-down (last
  0.998, IK 0.993/0.996); water at -80,-320,42.91 weight 0.000; dead weight 0.003 320 ms after the kill. The full run
  (`oracle-a3.log`) ran the check after the spots: no lift-off, its 3 m fall too short to judge (air FAIL, landing,
  water and dead PASS); the harness then moved the check before the spots, harness only.
- **Frames and tilt (d).** `work/t-531/after-ik/<spot>.png` regenerated on the final code (full run); viewed
  swamp-steep-1, deadcolony-steep-1, world_1-steep-1: each sole follows the slope line, no level sole on its toe. New
  harness `SOLE` lines (sole samples placed through the drawn foot bones, drawn ground under each): **swamp-steep-1 L heel
  0.011 toe 0.011 m, sole pitch 28.4 deg against ground 28.5; R heel 0.011 toe 0.011, 28.7 against 28.7**. Nothing to fix.
- **Oracle, final code** (`work/t-531/after-ik/oracle-a3.log`, real GPU, after T-536's deepest-offset change, which
  keeps Bot01 at 0.5 m): `PASS foot-ground 27/27` (max 0.010),
  `PASS foot-ground-far 27/27` (max 0.015), `PASS foot-ground-sunk` (deepest -0.002), `PASS foot-ground-both 27/27`
  (worst 0.012; reach-limited world_4-steep-3 and world_1-steep-2 as in attempt 2). Unit tests: 59 pass
  (`render-kit/animation/`), terrain-view 4 pass (the batched lookup equals the per-point one bit for bit).
- **Cost.** `work/t-531/after-ik/run-trace-a3.log` (world_1-steep-2): 0.014 ms per bot standing (120 frames), 0.020 ms
  running (40 ticks), 8 bots 0.113 and 0.160 ms per frame (attempt 2: 0.15 and 0.22), at the browser's 0.1 ms timer.
- **Not ticked:** "beyond a distance" (the `ikRange` skip has no check output this attempt: the far reading prints gaps,
  not the solve state); "allocates nothing per frame" (28.5 B per frame remain, named above).

### Validation (2026-12-01, anthropic/claude-opus-5-5 re-architect) - PASS

- **Oracle.** `after-ik/oracle-a3.log` (nvidia/ampere): `PASS foot-ground-both 27/27 ... worst 0.012`, 2 reach-limited
  (world_4-steep-3 both soles 0.010; world_1-steep-2 L 0.183). The reach classification uses the drawn-ground difference
  measured by the harness and leg lengths from the drop's `ik` cells 12-17; I checked those lengths against the rig read
  independently (`after-ik/a3/legs.log`: Bot01 thigh 0.337, calf-foot 0.030; cells 0.3369/0.0296), so world_1-steep-2's
  excuse is geometric (0.133 m ground difference against 0.058 m the folded leg takes up). Never a spot id.
- **Distance cut-off (was unticked).** My run `--both-feet --only swamp-steep-1 --lever groundDrop.ikRange=0`
  (`work/t-531/validation/ikrange0.log`): mode `ik`, solve flag 0, `BOTH L 0.124 R 0.010`, identical to mode `drop`
  (`option/off.log` 0.124): past `ikRange` the solve is off and the drop holds.
- **Allocation.** `alloc-narrow-a3-ik.log` 28.5 B/frame per bot (4229.6 before); accepted under AGENTS.md (minimal,
  re-profile after the milestone). The full `--mode allocation` gate never produced a verdict (INVALID twice, scenario
  saw no shots): owed at the batch suites, not a blocker here. Scratch and rig maps live inside `createGroundDropDriver`
  (one per match, dropped with it).
- **Frames.** Full size `after-ik/swamp-steep-1.png`, `deadcolony-steep-1.png` (both soles on the slope, knees forward),
  `world_1-steep-2.png` (left foot visibly ~0.18 m over the ground: the reach-limited spot).
- **Non-blocking.** Running on a slope has only the weight trace (`run-trace-a3.log`), no gap check; the planted foot is
  released in the second half of the stance (`plantHigh` 0.04). The reach classification would excuse a spot if the
  driver reported zero leg lengths (`validation/mut-off.log`: swamp-gentle-1 "reach-limited" with mode `off`); harden it to
  read the bones from the skeleton and treat missing lengths as not limited.
- **Verdict.** PASS.
