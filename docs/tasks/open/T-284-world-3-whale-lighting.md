# T-284: world_3's whales are lit and fogged as in the original

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the ambient actor (`whaleActorData`, `whale.dts`, `fxdata.cs:89`) takes its light and fog from the
  original's code path for shapes (cited: the shape lighting and fog functions in the binary, compared with stock TGE
  `shapeBase`/`TSShapeInstance` render paths), ported with tests, and world_3's `ruins-columns` and `ship-bubbles`
  whale cells (74, 153 and the whale body: today dG +20..+39, dB +27..+54) pass the cell rule under the owner-accepted
  whale clock and wind calibrations.
- **Attempts:** 0/3
- **Depends on:** T-236

## Objective

world_3's whales are lit and fogged as in the original, ported from the original's code and data.

## Done when

- [ ] Cause cited from the original's code or data
- [ ] Port and test
- [ ] Oracle passes

## Notes / evidence

- Filed by the T-223 orchestrator, 2026-11-12. Source: T-236 validator (2026-11-12) item 6 gap (a); T-236 attempt 1 follow-up (1). Heat frames: `work/t-236/score/`.

## Questions

## Attempt log
