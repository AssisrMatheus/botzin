# T-263: world_4's sky as bright as the original's

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the cause of world_4's darker sky is found in the original's code and data and ported with a test
  of named inputs, and the sky cells of world_4 `crater-rim` and `bridges-lava` pass the cell rule (`work/t-234/` masks);
  Islands, world_5, iceland and world_1 sky cells not worse; Classic 10/10 (moved rows viewed and reported).
- **Attempts:** 0/3
- **Depends on:** none

## Objective

T-260 attempt 1 (2026-11-12): the port's whole sky above the horizon is about 40 darker in red than the original's on
world_4, e.g. (115,66,26) against (254,125,16) at (500,60); 26 sky cells fail on `crater-rim`, 23 on `bridges-lava`.
`sky_redsky.dml` has 7 entries (no cloud layer). Candidates (`HYPOTHESIS`): the box texture load or colour space, the bans'
fog colour, a sun or flare term, emitter light.

## Done when

- [ ] Cause cited
- [ ] Port and test
- [ ] world_4 sky cells pass; other maps not worse; Classic 10/10

## Notes / evidence

- `work/t-260/classify.py` (cells by what the ray sees), `work/t-234/`, originals `work/t-229/world_4/frames/`.

## Questions

## Attempt log
