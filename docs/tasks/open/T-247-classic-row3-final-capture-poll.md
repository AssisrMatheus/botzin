# T-247: Classic row 3's `final` capture waits for its held state instead of a fixed delay

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the row 3 `final` capture polls for the held pose's state (as the `fire` capture does since T-216,
  `a03047a`) instead of a fixed 2.5 s wait, its blessed frame is unchanged, and `bun run e2e/classic.ts` passes 5 runs in a
  row under the locks.
- **Attempts:** 0/3
- **Depends on:** none

## Objective

Remove a host-load flake found by the T-242 validator (2026-11-11): on a loaded host the held pose's root time scale is
sometimes not applied yet when row 3's `final` frame is read.

## Done when

- [ ] `final` capture polls for the held state
- [ ] Classic 5/5 in a row

## Notes / evidence

- T-242 validation, `work/t-242-val/` (Classic run 2, row 3).
- Keep row 3's evidence (T-242 validator): the row reports only the script's last line and every run overwrites
  `work/t-130/pose/port/`; write each run's captures and the full compare output beside the Classic log.

## Questions

## Attempt log

- T-242 validator (2026-11-11): `rootScale` reads 0 whenever the body thread is scrubbed by the sim's body sequence
  (`bot-animator.ts:174`, `:459`); row 3 failed in 3 of 4 Classic runs on HEAD `1cf61f8`-era trees under load with four
  agents, while the T-242 worker's three runs (before `fc56fd1`) passed. First step: run row 3 on the commit before
  `fc56fd1` and on HEAD under the same load, to tell a regression from load; then fix the capture (or the cause).
