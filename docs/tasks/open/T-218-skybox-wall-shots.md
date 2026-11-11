# T-218: Skybox wrong on the `iceland` wall shots

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the cause is found and cited: the port's capture of the wall shots (camera, yaw, FOV from
  `work/t-211/original/records/wall-*.json`) is checked first, then the sky box (`sky_iceland` faces, their order and
  orientation, `iceland.mis` Sky fields) and the far terrain or shapes in view, (2) a fix with a unit or parity test of
  named inputs, and (3) the sky cells of the six T-211 `wall-*` frames pass the cell rule
  (`docs/architecture/validation.md`) with the T-215 v6 masks. The orchestrator runs the suites.
- **Attempts:** 0/3
- **Depends on:** T-215

## Objective

The port's sky and horizon on the wall shots match the original's.

## Notes / evidence

- T-215 (`work/t-215/review/wall-sky.png`, `scores-v6r14/wall-angle-*.t207.*`): on `wall-angle-20` the original shows a
  distant mountain where the port shows a tall slanted slab, and the port's sky is more lilac (dG down to -45).
- Owner review (2026-11-11): "Terrain and brightness looks correct. The issues are: Skybox on port seems broken. There
  are some shadows missing (T-216), wire wall on port is a bit darker (T-207)."
- T-215 noted the port bot's yaw missed the record on the wall shots; rule the capture out before changing the sky.

## Questions

## Attempt log
