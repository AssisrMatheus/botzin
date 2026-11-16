# T-323: world_3's whale cells pass at `ruins-columns` and `ship-bubbles`

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when world_3's whale cells pass the cell rule at 800x600 (`apps/game/e2e/map-capture.ts run world_3`,
  run-record with a summary line; real GPU when a monitor is attached, else SwiftShader by the owner's 2026-11-16
  decision, adapter recorded) under the owner-accepted whale clock and wind calibrations, or a changed calibration is
  cited from the original's record: `ruins-columns` 25, 26, 47, 70, 76, 77 and `ship-bubbles` 54, each cause cited from
  the original's code or data with a test.
- **Attempts:** 0/3
- **Depends on:** T-284 (wiring, committed)

## Objective

The whale lighting wiring (T-284) is in; the whale cells left are found and fixed, starting with the whale's position.

## Done when

- [ ] Whale position at the capture instant checked against the original (clock fit `sceneT0` 102, T-236
      `work/t-236/whale-fit.ts`)
- [ ] Each remaining light cause cited or refuted
- [ ] The listed cells pass

## Notes / evidence

- From the T-284 attempt-2 validation (2026-11-16, `docs/tasks/done/T-284-world-3-whale-lighting.md`), deltas port
  minus original R/G/B, SwiftShader, frames `work/t-284/moved/`:
  - `ruins-columns`: 25 (+17/+20/+28), 26 (-8/-16/-18, new), 47 (+16/+22/+32), 70 (+10/+9/+14), 76 (-2/-11/-15, new),
    77 (0/-13/-19, new).
  - `ship-bubbles`: 54 (+2/-6/-18, new).
- The signs flip along the whale's outline and the port's whale sits about 25 px right of the original's: check the
  whale clock fit first (`HYPOTHESIS`).
- Light causes, each `HYPOTHESIS`: the 0.2-per-100 ms colour ramp toward a new light value (and the colour left by
  earlier hits on the whale's path); the DTS `bounds` box centre against the port's bind-pose box for the ray origin;
  the shape fog.
- Not whale, out of scope: `ruins-columns` 153 is a seaweed plant the port does not draw (T-285); the other
  `ship-bubbles` failures are a red band on the right of the frame (to triage).

## Questions

- **2026-11-16 owner (second owner review 2026-11-16 (`work/review-2026-11-16-second/review-result.json`, SwiftShader frames)):** "Whale looks right" (choice: whale looks right). The listed cells still fail by score on SwiftShader; re-score on the real GPU when a monitor is attached before working them.

## Attempt log

### 2026-11-16 orchestrator: real-GPU scores (monitor attached)

`work/runs/442e9f8-*/map-world_3-real.result` (`nvidia/ampere`), frames `work/real-2026-11-16/maps/world_3/`:
`ruins-columns` 7 failing (25 +20/+28/+20, 26 -16/-18/-14, 47 +22/+32/+21, 70 +9/+14/+10, 76 -11/-15/-9, 77 -13/-19/-10,
and kelp cell 153, T-285); `ship-bubbles` 5 (whale cell 54 -6/-18/-5; right-edge cells 37, 57, 58, 79 at about +4 blue
only); `ruin-high` 0. The listed whale cells fail on the real GPU too.
