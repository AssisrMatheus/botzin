# T-294: world_3 joins the HUD-read wind table

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when `work/t-275/wind.json` has world_3's wind read from the original's HUD at each world_3 spot (speed by
  `mCeil(ST*3.6*2)`, `game.cs:52`; direction by the arrow match), with the frame and reading cited, and world_3
  captures use it.
- **Attempts:** 0/3
- **Depends on:** none

## Objective

world_3 joins the HUD-read wind table, ported from the original's code and data.

## Done when

- [ ] Cause cited from the original's code or data
- [ ] Port and test
- [ ] Oracle passes

## Notes / evidence

- Filed by the T-223 orchestrator, 2026-11-12. Source: T-236 attempt 1 follow-up (5).

## Questions

## Attempt log
