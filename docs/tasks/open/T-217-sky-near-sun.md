# T-217: Sky near the sun on `iceland`, Classic

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) what makes the original's sky white near the sun is cited (sky box faces, the sun's flare or
  glow, fog or haze band, a blend; address, script or asset), ported with a unit or parity test of named inputs, and
  (2) the sky cells around the sun in T-211's six iceland frames pass the cell rule (`docs/architecture/validation.md`)
  with the T-215 v6 masks (wire-wall lines excluded, mask fixed before the run). The orchestrator runs the suites.
- **Attempts:** 0/3
- **Depends on:** T-215

## Objective

The sky near the sun looks like the original's.

## Notes / evidence

- T-215 (`work/t-215/scores-v6r14/`, `work/t-215/review/sun-glow.png`): the original's sky turns white near the sun and
  horizon right of centre; the port's stays pink. Sun values match the record (azimuth 20, elevation 15, colour
  0.8 0.8 0.9, ambient 0.4). Related: T-199 (sun flare), T-200 (haze band).
- Owner review (2026-11-11): "I agree, the sun is not exactly the same." Owner also reads cells 42-43 as the wire wall
  being muted (T-207); separate the two in the diagnosis.

## Questions

## Attempt log
