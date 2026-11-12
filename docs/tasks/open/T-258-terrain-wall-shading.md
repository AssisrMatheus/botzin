# T-258: Steep terrain walls shade as the original's do

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the cause of the lighter lower faces of steep terrain walls (world_5 `bridge-near` cells 150, 151,
  160-163, 203, 205, dL +24..+39; `north-spawn` cells 160 (-15), 185) is found in the original's code and data and
  ported with a unit or parity test of named inputs, those cells pass the cell rule (`work/t-233/` masks and capture), the
  other world_5, Islands and iceland frames do not get worse, and Classic stays 10/10 (moved rows viewed and reported).
- **Attempts:** 0/3
- **Depends on:** none

## Objective

T-233 attempt 1 (2026-11-12): the lightmap is byte-exact (T-229) and fog and fog volumes are ruled out (`?fogstart=500`
byte-identical; the ray stays above the 0..5 volume), yet the far mesas' lower faces are lighter in the port while the
original's are flat. `HYPOTHESIS`: terrain wall shading — texture blending or detail on steep squares, lightmap sampling
or filtering at the wall, the terrain's material order, or the blend domain (T-207/T-209/T-245/T-217 found linear-light
blends where the original blends 8-bit encoded values).

## Done when

- [ ] Cause cited from the binary or data
- [ ] Port follows it; test
- [ ] world_5 cells pass; no other frame worse; Classic 10/10

## Notes / evidence

- `work/t-233/` (frames, masks, scores), originals `work/t-229/world_5/frames/`; T-233 attempt 1 in its task file.
- world_4 `masked-rect` (T-234, 2026-11-12): 15 failing cells on lighter steep cliff faces, the same symptom (`work/t-234/`).

## Questions

## Attempt log
