# T-219: Dev command to place a footprint decal from a T-211 record

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when a dev-only debug command (`window.botzin.sim` or `match`, absent from a production build,
  INV-LEVERS-001/002) places footprint decals at given positions, yaws and ages, a unit test covers it, the production
  build check shows it absent, and `work/t-215/capture.ts` (or a copy) places the records' prints so T-209's print cell
  on `icecrack-pink` is compared under the cell rule (the score itself is T-209's). The orchestrator runs the suites.
- **Attempts:** 1/3
- **Depends on:** T-216 (owner: after shadows)

## Objective

The port can draw the print the original's frame shows, so T-209 and T-185 can be scored.

## Notes / evidence

- T-215: no dev command places a decal, so the port's pink frames have no print. Print positions:
  `work/t-211/original/records/prints-all.json`, `projection-isolate.json`.
- Owner review (2026-11-11): "worth doing to compare missing footprint. Do it after shadows."

## Questions

## Attempt log

### Attempt 1 (2026-11-11, Sonnet worker): PASS

- **Command.** `window.botzin.decals.place(position, yaw, ageMs = 0, decal = 'LightMaleFootprint')` returns `'placed'` or the refusal
  (`apps/game/src/debug/decal-commands.ts`, loaded by `Game.tsx` behind the same gate as `sim-commands.ts`; the match seam gets
  `placeFootprint`, a debug-build-only property of `match-engine.ts`). `position` is the point whose terrain is printed on (the ray runs
  0.01 above to 2 below it, as a live step), `yaw` in radians (forward `(-sin yaw, cos yaw, 0)`), `ageMs` 0..5000 (the fade starts at 3750).
  It calls `createFootprints().place`, which shares `drop()` with the live step (same ray, `decalCorners`, hook and pool): no second decal
  implementation. `decals.add` and `decal-queue.add` gained an optional age (`renderer/decals.ts`, one extra edit outside the wiring).
- **Tests.** `src/debug/decal-commands.test.ts` (validation, position/yaw/age/decal reach the seam, refusals), `footprints.test.ts`
  (`place` leaves the live corners at the age; a point 3 m up misses), `decal-queue.test.ts` (earlier birth expires from that time). 147 pass in
  `src/effects` and the new test; `tsc --noEmit` clean.
- **Production absence.** `e2e/levers.ts` `LEVER_STRINGS` now holds `botzin-decal-commands`, the module's marker; `leverBundleChecks` checks
  the production `dist/` has zero hits and adds a positive control for the debug build. Built both (`work/t-219/build.log`) and ran it:
  `work/t-219/bundle-check.txt`: 7 production files, 0 hits; debug build holds the marker in 1 file (`decal-commands.*.js`).
- **Capture.** `work/t-219/capture.ts` (copy of T-216's: bot yaw `atan2(-m1, m5)`, chat hidden) places the record's four prints before the
  camera freeze. Print fields: `records/prints-all.json` `pos` (raw float words = the hit point), `normal` (reads (0,1,0) on every print;
  it is `rot`, the forward axis of `addDecal(pos, rot, normal, ...)`, `HYPOTHESIS` for the label, so yaw = 0), age = `records/<shot>.json`
  `boundary.wall` minus the print's `wall` (2477, 1696, 1030, 230 ms). Check: the port pool's newest centre equals the original's decal
  `centre` in `projection-isolate.json` `icecrack-pink` to 8e-6 m for all four prints (`work/t-219/frames/capture.json`, `placedPrints`).
  Frames: `frames/icecrack-pink.png`, `frames/icecrack-real.png` (prints 16-19 of the real shot, same checks).
- **Cell rule, print cell 151 (350,450,50,50), v6 masks, specks 40 r14 grow 4:**
  - `icecrack-pink` v6 as is: `score-print-v6.txt`, nothing compared (the v6 `bot-shadow` mask 0,403,508,123 covers the cell).
    Without that mask (`score-print-v6-noshadowmask.txt`, mask copy in `icecrack-pink.v6-no-shadow-mask.json`): FAIL, dR -22.5, dG +1.4, dB -20.9,
    dLuma -8.3. **The original's print on the `-pink` frames is magenta** (the T-211 isolate probe, `print-crop.png`); the port draws the real dark
    texture, so the pink frame cannot pass on colour. T-209 should score the `real` frame.
  - `icecrack-real` v6 as is: nothing compared (same mask). Without the shadow mask (`score-print-real-v6-noshadowmask.txt`): PASS at bound 13; at
    bound 0 (`score-print-real-deltas-bound0.txt`) dR +0.6, dG +1.1, dB +2.1, dLuma +1.1 over 2020 unmasked px. `print-crop-real.png`: same
    place and shape; the port's print is fainter (T-209's darkness, 0.57 against 0.39).
- **Notes for T-209.** The pool holds one stray print from the capture's `W` probe walk (`live: 2` after the first placement), off screen. The
  v6 `bot-shadow` mask must be narrowed for the print cell to be compared at all (T-216 now draws the shadow). Not done here: the score is T-209's.
- **Result vs oracle:** PASS (command places prints at positions, yaws and ages; unit test; production check; the record's prints placed and
  comparable under the cell rule). Orchestrator runs the suites; the task is left in `open/`.

### Orchestrator close (2026-11-11): PASS

- Suites on `c9bf10c` (`work/s-1111e/`): Classic 10/10, `test:e2e` exit 0 (101 KB per drawn frame), restart mode PASS and
  its planted leak FAIL as expected, `test:e2e:mvp` 7/7 twice, presets and waiting camera PASS, completion line PASS.
