# T-242: A match restart leaves one extra item pickup for one restart

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** PASS when `e2e/run.ts --mode restart` and Classic row 9 pass five runs in a row on the current tree (the
  planted-leak control still FAILs), with the cause found and fixed, not masked by a looser gate.
- **Attempts:** 0/3
- **Depends on:** none

## Objective

Find why one restart in the T-226 validator's runs kept one extra item pickup entity (three render objects and one
pending timeout) that is gone again on the next restart, and fix it. The suites (T-223 closing) need this green.

## Done when

- [ ] Cause found (item respawn timing against the restart teardown, T-220)
- [ ] Fixed; restart mode and Classic row 9 pass 5/5; planted control FAILs

## Notes / evidence

- T-226 validator, 2026-11-11: `work/t-226-val/restart.log`, `work/t-226-val/classic.log`. Not water (`water:River`
  counters flat, `programsSize` 303238 then 303257 as before). The T-226 worker's own run passed this row, so it is
  intermittent (`HYPOTHESIS`: an `endTurn` item spawn landing between the teardown and the next start).

## Questions

## Attempt log
