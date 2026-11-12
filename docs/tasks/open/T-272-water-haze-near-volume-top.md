# T-272: Water near the camera is hazed as the original's when the eye is just above a live fog volume

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the haze of the water surface near the camera, with the eye just above a live volume's top (swamp
  `smoke-water`: eye 0.28 above the `15 10 41` volume; port water flat fog colour (104,102,125) from 2 units out against
  the original's brown (121,102,103)), follows the original's rule cited from the binary (per-vertex `getHazeAndFog` on the
  fluid's vertices, the band walk for an eye near a band edge, T-204/T-244), with a unit test of named inputs, and the
  swamp `smoke-water` water cells pass the cell rule; Islands, world_4, world_5 water frames not worse; Classic 10/10.
- **Attempts:** 0/3
- **Depends on:** none

## Objective

T-235 attempt 1 (2026-11-12): with the eye raised to z 60 the port's water turns brown, so the live volume's haze
saturates the near water when the eye sits just above the volume's top; by the band rule the haze 2 units out should be
about 0.1, the port shows about 1. `HYPOTHESIS`: per-vertex haze on coarse water vertices, or the band walk at the edge.

## Done when

- [ ] Rule cited
- [ ] Port and test
- [ ] smoke-water water cells pass; other water frames not worse

## Notes / evidence

- `work/t-235/` (frames, scores), `work/t-229/swamp/frames/smoke-water.png`; T-204, T-244 (fog volumes, consumers).

## Questions

## Attempt log
