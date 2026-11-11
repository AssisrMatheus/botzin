# T-219: Dev command to place a footprint decal from a T-211 record

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when a dev-only debug command (`window.botzin.sim` or `match`, absent from a production build,
  INV-LEVERS-001/002) places footprint decals at given positions, yaws and ages, a unit test covers it, the production
  build check shows it absent, and `work/t-215/capture.ts` (or a copy) places the records' prints so T-209's print cell
  on `icecrack-pink` is compared under the cell rule (the score itself is T-209's). The orchestrator runs the suites.
- **Attempts:** 0/3
- **Depends on:** T-216 (owner: after shadows)

## Objective

The port can draw the print the original's frame shows, so T-209 and T-185 can be scored.

## Notes / evidence

- T-215: no dev command places a decal, so the port's pink frames have no print. Print positions:
  `work/t-211/original/records/prints-all.json`, `projection-isolate.json`.
- Owner review (2026-11-11): "worth doing to compare missing footprint. Do it after shadows."

## Questions

## Attempt log
