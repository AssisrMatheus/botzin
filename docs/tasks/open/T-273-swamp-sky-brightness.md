# T-273: swamp's sky as bright as the original's

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the cause of swamp's darker sky at `smoke-water` (original brighter by a grey +15 to +40; the port's
  top rows identical at eye z 41.28 and z 60) is measured at named pixels against the sky texels along the ray (method of
  T-263, `work/t-263/texel.py`), found in the original's code and data (bans at this eye, fog volume haze on the sky,
  `nightsky` box faces), ported with a test, and the sky cells of swamp's frames pass; other maps' sky cells not worse;
  Classic 10/10.
- **Attempts:** 0/3
- **Depends on:** none

## Objective

T-235 attempt 1 (2026-11-12): `HYPOTHESIS` the original's sky fog bans are on at this eye; not checked.

## Done when

- [ ] Measured decomposition and cited cause
- [ ] Port and test
- [ ] swamp sky cells pass; others not worse

## Notes / evidence

- `work/t-235/`, `work/t-229/swamp/frames/`; T-245 (bans), T-263 (texel method).

## Questions

## Attempt log

- T-289 attempt 1 (2026-11-12): deadcolony's sky residue is the missing local sun flare (`FlareTP 1`), a rule swamp cannot share: swamp has no `fxSunLight`. Swamp's +12..+15 needs its own cause.
