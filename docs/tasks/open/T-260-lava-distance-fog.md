# T-260: Distant lava fogs as the original's does

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the original's fog of a lava (or any liquid) surface with distance is cited from the binary (the
  fluid render path's fog: per-vertex haze, the fog colour, any liquid-type exception) and ported with a unit test of
  named inputs, and world_4 `crater-rim` and `bridges-lava` far-lava cells pass the cell rule (`work/t-234/` masks and
  capture); Islands, world_5 and iceland water frames do not get worse; Classic stays 10/10.
- **Attempts:** 0/3
- **Depends on:** none

## Objective

T-234 attempt 1 (2026-11-12): the port draws the distant `Magma_1` surface exactly at the fog colour `(166,86,0)`; the
original shows `(254,120,29)` (`bridges-lava`) and `(254,167,80)` (`crater-rim`). `HYPOTHESIS`: the original does not fog
lava to the fog colour (or fogs it differently from water). Roughly 100 failing cells.

## Done when

- [ ] Cited rule from the binary
- [ ] Port and test
- [ ] world_4 far-lava cells pass; other water frames not worse; Classic 10/10

## Notes / evidence

- `work/t-234/`, originals `work/t-229/world_4/frames/`; T-226 (liquid looks), T-204/T-244 (fog volumes and consumers).

## Questions

## Attempt log
