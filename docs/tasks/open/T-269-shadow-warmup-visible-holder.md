# T-269: The shadow warm-up waits for a visible holder and aims at the caster

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when T-257's per-caster warm-up (`projected-shadow-view.ts`) marks a caster warmed only after it drew
  every body detail level with the holder visible, aims the warm-up at the caster rather than the slot's previous
  position, and a unit test covers a caster hidden at its first update; Classic row 9 5/5 and full Classic unchanged.
- **Attempts:** 0/3
- **Depends on:** T-257

## Objective

Low-priority robustness from the T-257 validation (2026-11-12): today a bot hidden at its first update would be marked
warmed without drawing, and the warm-up relies on bot meshes never being culled. Neither happens in today's matches.

## Done when

- [ ] Visibility check and caster aim; test
- [ ] Row 9 5/5; Classic unchanged

## Notes / evidence

- `tasks/done/T-257-restart-gate-first-start-detail-levels.md` (validation).

## Questions

## Attempt log
