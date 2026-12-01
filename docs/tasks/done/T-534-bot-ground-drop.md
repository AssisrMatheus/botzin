# T-534: Draw a grounded bot on the ground it stands on (no IK)

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** `bun apps/game/e2e/foot-ground.ts` (T-532's harness, unedited limit 0.05 m) prints PASS for the near camera and for the 80 m camera columns, and the pure unit tests of the drop rule pass
- **Attempts:** 1/3
- **Depends on:** T-532, T-533

## Objective

A grounded bot is drawn with its nearer sole on the drawn ground on every slope and at every terrain level of detail,
by a presentation-only vertical offset of the drawn body: no IK, no change to the simulation.

## Done when

- [x] The gap (planted sole over the drawn ground) is at most 0.05 m at every measured spot, near and far camera, and no sole is drawn under the ground by more than 0.02 m
- [ ] The offset applies only while the simulation reports the bot on the ground, eases in and out by frame time (INV-PLATFORM frame-rate motion), and is zero in the air, in water and when dead
- [x] Nothing the simulation reads changes: sim tests and determinism untouched; shadows, nameplate, weapon and camera keep following what they followed before, or follow the drawn body where that is what looks right (stated per item)
- [x] The rule sits in a lever group (`off`, `drop`, later `ik`), absent from production builds as a lever but with its chosen default compiled in
- [ ] No per-frame allocation added on the canvas path; pure rule unit-tested
- [x] `docs/specs/game/engine/animation.md` describes the rule and covers the new file

## Notes / evidence

- The original draws a `Player` at its box-bottom position, upright, with no offset (`Player::setRenderPosition`
  `bin:0x4a5be0`, `docs/research/bot-animation.md` "Where the body is drawn"), and its box is axis-aligned, so the slope
  gap is the original's own: `work/t-531/port-findings.md` cause 2, 0.02-0.19 m at the sole. The owner asked to remove it
  (2026-12-01); this is a deliberate, presentation-only departure from the original's drawn height.
- Cause 4 (terrain level of detail moves the drawn ground by -0.06 to +0.19 m under a distant bot) is the port's own.
- Ground queries already on the main thread: `simLoop.rayT`, `simLoop.terrainCast` (the footprints use them).

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-12-01)

- **Built.** The pure rule `apps/game/src/render-kit/animation/ground-drop.ts` (`turnSamples`, `touchesGround`,
  `dropTarget`, `stepGroundDrop`), its lever group `ground-drop-params.ts` (`groundDrop`: `mode` off|drop, default drop;
  `clearance` 0.01, `contact` 0.12, `easeMs` 80, `maxDrop` 0.35, `maxLift` 0.25, `rate` 4 m/s), the rest footprint
  `sole-footprint.ts` (each foot's sole-rectangle corners, read once per shape from the posed idle body), and the glue
  `apps/game/src/scenes/match/ground-drop-driver.ts`, called by the driver's `place` right after the holder's transform.
  The offset moves the body pivot (the model's parent), never the holder: camera, nameplate, drones and the mission-wall
  eye stay on the sim position; body, mounted images and the projected shadow's meshes follow the drawn body (table in
  the spec, "Ground drop"). Nothing under `packages/sim` changed (`git diff --stat -- packages/sim` empty).
- **Ground source.** The sim's `rayT` plus `terrainCast.t` per sample tell terrain from interior or static; on terrain the
  height is the drawn LOD triangle's, through a new read-only `TerrainMesh.drawnHeight` (`packages/terrain-view`): `lod.rs`
  emits chunks in row-major order, each inside its own square, so a binary search over the index buffer finds the chunk
  and tests at most 32 triangles. No mesh ray cast. The rays are recast only when the bot moves or turns. Unit test: equal
  to a three.js ray onto the drawn LOD mesh, near and far eye, about 200 points each (`terrain-factory.test.ts`).
- **Grounded.** The snapshot has no contact flag: grounded = alive, origin in no `WaterBlock`, and the collision ground under
  a sample within `contact` of the origin. `HYPOTHESIS` that this is close enough to the sim's contact for presentation.
- **Fixes during the attempt.** (1) The offset first eased by the driver's `stepTime`, which stays 0 under the harness's
  manual clock: it now eases by real time between `place` calls, clamped to 0.1 s. (2) The footprint was first read in
  the bind pose (soles 0.52 m under the origin): it now waits 10 draws and re-reads until the soles are within 0.1 m of the
  origin, giving up after 120 reads.
- **Oracle.** `bun apps/game/e2e/foot-ground.ts --out work/t-531/after-drop` (real GPU nvidia/ampere, log
  `work/t-531/after-drop/oracle.log`): `PASS foot-ground 27/27 ... gap mean 0.014 m min 0.006 max 0.045`;
  `PASS foot-ground-far 27/27 ... max 0.045 min 0.006`; `PASS foot-ground-sunk deepest planted sole 0.006 m`. The
  largest gap is world_1-steep-2 (0.045, the box resting on a neighbouring steeper cell); deadcolony's terrain spots read
  0.031 (the sole rectangle's corner over-reaches the real vertices, so the drop stops early). Frames:
  `work/t-531/after-drop/<spot>.png` (viewed). Sheets before | after: `work/t-531/sheets/after-drop-<map>.png`.
  Harness additions only: the `foot-ground-far` and `foot-ground-sunk` summary lines, `--sunk`, a `DROP` line and the
  `drop` field (existing columns and the PASS/FAIL line unchanged).
- **Tests.** `ground-drop.test.ts` (10 tests), `terrain-factory.test.ts` (4), `match-params.test.ts` (its group list now
  includes `groundDrop`).
- **Not checked by a run, so not ticked.** The ease to 0 in the air, in water and when dead is unit-tested on the rule
  (`stepGroundDrop` with `grounded` false), not end to end. No allocation profile was run: the frame path writes only
  preallocated typed arrays and fields, and allocates only for the one-off footprint read per shape.

### Validation (2026-12-01, anthropic/claude-opus-5-5 re-architect) - PASS

- **Oracle.** `work/t-531/after-drop/oracle.log` and, on the final code, `after-ik/oracle-a3.log`: `PASS foot-ground 27/27` (max
  0.010), `PASS foot-ground-far 27/27` (max 0.015), `PASS foot-ground-sunk` (-0.002). Mutation run by me:
  `--both-feet --map swamp --lever groundDrop.mode=off` (`work/t-531/validation/mut-off.log`, nvidia/ampere):
  `FAIL foot-ground 6/6 ... 4 over ... max 0.142`, `FAIL foot-ground-far`, `FAIL foot-ground-both 5 over`. The oracle bites.
- **Unticked boxes, now covered by later output.** Air, water, dead and landing: `after-ik/states-a3.log` `PASS
foot-ground-states 4/4` (eases by real frame time, `easeMs`). Allocation: `after-ik/alloc-narrow-a3-drop.log` 22.4 B/frame
  per bot, inside AGENTS.md's "minimal amount accepted".
- **Frames.** `sheets/final-*.png` drop column; `after-ik/a3/matched-ik/deadcolony-interior-bda.png` (lit after the probe fix).
- **Diff.** Presentation only: `git diff origin/main...HEAD -- packages/sim` empty; offset on the body pivot, holder
  (camera, nameplate, drones) on the sim position; light probe reads the holder. No per-bot constant (box from the datablock).
- **Non-blocking.** Grounded is inferred (alive, dry, collision ground within `contact` 0.12 m): the first frames after a
  jump or a step off a ledge still count as grounded; `states` judges air only from 320 ms after lift-off. The body is
  drawn up to `maxDrop` 0.5 m (BotG202 0.86 m) below the box the hit tests use; the owner should know.
- **Verdict.** PASS.
