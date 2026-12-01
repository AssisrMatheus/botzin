# T-538: Bot feet on the ground (parent)

- **Goal:** G1, G2
- **Agent:** re-architect (orchestrator)
- **Oracle:** every child's oracle passes; the comparison sheets under `work/t-531/sheets/` show port feet no further from the ground than the original's at each sampled spot
- **Attempts:** 0/3
- **Depends on:** none

## Objective

Bots stand with their feet on the floor on every map, flat ground and slopes: first by removing every gap the port
adds over the original (no IK), then with foot IK for what the original itself leaves floating (owner, 2026-12-01).

## Done when

- [ ] T-532: the port's foot-to-ground gap is measured per map and spot, with level-camera frames
- [ ] T-533: the original's gap is measured at the same spots, with level-camera frames, and its placement rule is cited
- [ ] T-534: the port-only part of the gap is fixed without IK (filed after T-532 and T-533)
- [ ] T-535: foot IK closes the rest, presentation only (filed after T-534)
- [ ] Comparison sheets (original beside port, one picture per map) exist before and after each fix

## Notes / evidence

Filed as T-531; renumbered at the merge because `main` gained its own T-531 (e-mail verification) meanwhile. The
branch's commit messages and the scratch folder `work/t-531/` keep the old number.

Owner request (2026-12-01): "Fix instances where bot foot is not on the floor correctly and looks like they're floating
in various maps, first, without IK ... make the camera level with the ground ... comparison sheets with all screenshots
in a single picture. Then ... implement foot IK." Shared spot list: `work/t-531/spots.json` (T-532 writes it, T-533 reads it).

## Questions

## Attempt log
