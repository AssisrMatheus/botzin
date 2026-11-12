# T-254: A test pins the projected shadow's raw haze, and the fog research note is current

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when a test fails if `projected-shadow-view.ts` passes the slot's fog through `shapeFogAmount` instead of
  `shadowFogAmount` (mutation shown in the log: revert the call, the test fails), and `docs/research/sky-water.md:199-200`
  names `shadowFogAmount` and the GC-trace test `world-fog-alloc.test.ts` beside the counter test.
- **Attempts:** 0/3
- **Depends on:** none

## Objective

Two leftovers from the T-244 second validation (2026-11-11, `tasks/done/T-244-fog-volume-consumers.md`,
`work/t-244-val2/mutation.log`): reverting the shadow view to `shapeFogAmount` passes all 29 tests, and two lines of the
research note predate attempt 2.

## Done when

- [ ] Wiring test with the mutation shown
- [ ] Research note lines updated

## Notes / evidence

## Questions

## Attempt log
