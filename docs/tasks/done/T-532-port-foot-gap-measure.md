# T-532: Measure the port's foot-to-ground gap

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** `bun apps/game/e2e/foot-ground.ts` prints one row per spot (sim position, lowest foot vertex z, drawn ground z, collision ground z, gap) and a `PASS`/`FAIL` summary line against a stated gap limit, and writes one level-camera frame per spot
- **Attempts:** 1/3
- **Depends on:** none

## Objective

A repeatable harness that puts a bot on chosen spots (flat and sloped; terrain, interior and static shape) of at least
four maps, measures how far the drawn feet are from the drawn ground, and captures a ground-level side view of each.

## Done when

- [x] `work/t-531/spots.json` lists at least 6 spots per map on at least 4 maps, each with map, position, yaw, slope and surface kind
- [x] The harness prints the gap per spot for the standing pose (run pose not measured: not cheap, the bot leaves the spot) and writes `work/t-531/port/<map>-<spot>.png`
- [x] The report `work/t-531/port-findings.md` says, per cause, where a gap comes from (sim position, shape origin, animation, drawn terrain against collision terrain, interpolation), with numbers
- [x] A contact sheet per map (every spot in one picture) is written by a reusable tool

## Notes / evidence

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-12-01)

- **Spots:** `work/t-531/spots.json` written first (picker `work/t-531/pick-spots.py`: original `.ter` heightfields, cell
  planarity, spawn spheres, water and interiors from the missions; interior spots from T-229's `T229REC` rests). 30
  listed, 27 measured: world_4 6, swamp 6, deadcolony 7 (2 interior), world_1 6, metalworld_2 2 interior. Ids never
  renamed; `world_4-flat-1`, `-steep-2` (under the lava surface) and `metalworld_2-interior-west` (guessed floor) are
  marked `invalid`, `world_4-flat-3` and `-steep-3` appended; `deadcolony-interior-bdd` turned out to be terrain
  (`measured` note).
- **Harness:** `apps/game/e2e/foot-ground.ts` (map-capture pattern: own dev server, agent-browser on the real GPU,
  muted, `enterHarness`), reading the new debug-only seams `match.footGround(id)` (`apps/game/src/debug/foot-ground.ts`:
  skinned `Bip01 L/R Foot` vertices, drawn ground by ray into the visible terrain LOD, interiors and statics; simulation
  ground by `botzin_sim_cast_ray` and the terrain-only ray) and `match.simGround(x, y, z)`
  (`apps/game/src/scenes/match/debug-seam.ts`, behind `DEBUG_BUILD`). Side camera level with the ground, 4.5 m, 35h,
  side chosen to clear the sim ground; a second reading with the eye 80 m away (terrain LOD). Run pose not measured.
- **Sheets:** `frame-compare sheet` (new subcommand, `tooling/frame-compare/src/sheet.rs`, built-in 5x7 font, pairs
  and MISSING tiles; `tooling/index.md` updated); `work/t-531/make-sheets.py <root> [--pairs]` writes
  `work/t-531/sheets/port-<map>.png` (and `compare-<map>.png` once T-533's frames exist).
- **Findings:** `work/t-531/port-findings.md`. Flat ground and interior floors: 0.012-0.016 m (sim rest offset 0.010 m,
  `sMinFaceDistance`, plus soles 0.002-0.003 m over the origin). Slopes: the axis-aligned `Bot01Shape` box rests on
  its uphill corner, origin 0.08-0.34 m over the ground, matching `0.01 + tan(slope)(0.4675|sin yaw| + 0.328|cos yaw|)`
  to 1 mm on planar spots; the nearest sole edge floats 0.02-0.19 m. Drawn = collision terrain near the eye; with the
  eye 80 m away the terrain LOD moves the drawn ground -0.06..+0.19 m at 6 spots. Interpolation: none while standing.
- **Oracle:** `bun apps/game/e2e/foot-ground.ts` (final run, after the last edit to the harness and seams): 27 ROW lines, then
  `FAIL foot-ground 27/27 spots measured, 12 over the 0.05 m limit, gap mean 0.058 m min 0.012 max 0.189` (the FAIL is
  the measured slope gap against the 0.05 m limit, the expected result before T-534); log `work/t-531/oracle.log`,
  readings `work/t-531/port/foot-ground.json` (identical table to run 2). Frames and sheets viewed. Two retries
  (`swamp-steep-1`, `deadcolony-steep-1`: bot destroyed on a map's fifth placement, map reopened, cause not found).
- **Not mine:** `docs/research/bot-animation.md` shows as modified in the worktree; I did not edit it.
- **Checks:** `cargo test -p botzin-frame-compare` 19 passed; `pnpm --filter @botzin/frame-compare lint` clean; eslint
  on the three TS files clean; `pnpm --filter @botzin/game typecheck` clean.

### Validation (2026-12-01, anthropic/claude-opus-5-5 re-architect) - PASS

- **Citations.** `doc-links check`: `PASS doc-links check: 9424 citations in 2029 files, 593 Covers entries, 0 broken`.
- **Oracle.** `work/t-531/oracle.log` (before any fix): `FAIL foot-ground 27/27 ... 12 over the 0.05 m limit ... max 0.189`,
  the expected pre-fix measurement. Independence read in `apps/game/src/debug/foot-ground.ts`: soles are skinned
  `Bip01 L/R Foot` vertices (`getVertexPosition` after `skeleton.update`), ground is a three.js `Raycaster` onto the
  visible terrain LOD, interiors and statics; nothing from the drop driver. Limit 0.05 m unchanged in every later commit.
- **Frames.** `sheets/final-*.png` (5 maps) viewed; port-findings numbers match the `off` column.
- **Diff.** None against invariants. `frame-compare sheet` is Rust under `tooling/`, index updated.
- **Verdict.** PASS.
