# T-535: Foot IK for bots

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** `bun apps/game/e2e/foot-ground.ts --both-feet` prints PASS: each sole is within 0.03 m of the drawn ground under it at every measured spot, standing; the IK solver's pure unit tests pass; the allocation gate stays flat
- **Attempts:** 1/3
- **Depends on:** T-534

## Objective

Both feet of a grounded bot meet the ground under them on slopes and steps: the body drops to the lower foot's ground
and a two-bone leg solve bends the other leg, with the soles tilted to the ground. Presentation only.

## Done when

- [ ] Standing on every measured slope, each sole is within 0.03 m of the drawn ground under it and neither knee bends backwards or past its reach (clamped, falling back to T-534's drop)
- [ ] While running, the IK weight follows the foot's planted phase (the sequence's foot triggers or foot height in the clip), so swinging feet keep their animation; blends by frame time
- [ ] Off in the air, in water, dead, and beyond a distance where it cannot be seen; lever `ik` in T-534's group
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
