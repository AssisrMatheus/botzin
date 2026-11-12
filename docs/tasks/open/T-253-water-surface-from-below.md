# T-253: The water surface seen from below, shaded as the original draws it

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the original's draw of the surface from below (`EyeSubmerged`, the fluid's underside pass in the
  binary: opacity, texture, any depth or shore alpha, fog) is cited from the binary and ported, a unit or pixel test pins
  it, and `frame-compare cells` on Islands `ruins-near` (`work/t-232/masks/ruins-near.json`, T-246 validator's method in
  `work/t-246-val/`) passes cells 48, 49 and 68-72 (y 100-150, x 250-450); Classic 10/10, moved frames viewed and reported.
- **Attempts:** 0/3
- **Depends on:** none

## Objective

The T-246 validator (2026-11-11) found the original's surface seen from below varies across the frame (red behind the
filter 79 to 111) while the port's is flat and matches only the original's lightest cells; the uniform 0.6 filter cannot
cause it. `HYPOTHESIS`: surface opacity 0.8 over the sky, a shore or depth alpha, or the wave phase.

## Done when

- [ ] Underside draw cited from the binary
- [ ] Port follows it; test
- [ ] `ruins-near` cells 48, 49, 68-72 pass
- [ ] Classic 10/10

## Notes / evidence

- `work/t-246-val/underside.py`, `cells.md`, `heat.png`; T-184 (eye warp and underside), `research/sky-water.md` "Eye warp".

## Questions

## Attempt log
