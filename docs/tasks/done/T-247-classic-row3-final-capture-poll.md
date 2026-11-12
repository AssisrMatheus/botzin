# T-247: Classic row 3's `final` capture waits for its held state instead of a fixed delay

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the row 3 `final` capture polls for the held pose's state (as the `fire` capture does since T-216,
  `a03047a`) instead of a fixed 2.5 s wait, its blessed frame is unchanged, and `bun run e2e/classic.ts` passes 5 runs in a
  row under the locks.
- **Attempts:** 1/3
- **Depends on:** none

## Objective

Remove a host-load flake found by the T-242 validator (2026-11-11): on a loaded host the held pose's root time scale is
sometimes not applied yet when row 3's `final` frame is read.

## Done when

- [x] `final` capture polls for the held state
- [x] Classic 5/5 in a row (row 3 7/7 across the worker's and validator's runs; the whole suite is green after the row 1 re-bless of T-245)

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

### Attempt 1 (re-analyst, 2026-11-11)

- **Regression vs load** (`work/t-247/runs/`, interleaved `--rows 3`, same host, other agents' runs queued on the locks):
  base `5b592e9` (the commit before `fc56fd1`, `work/t-247/base/`) 5/5 PASS, row 3 took 17.1-19.6 s; HEAD 4/5 PASS (head-1
  FAIL), row 3 took 22.7-25.1 s. So the tree is about 5 s slower per row 3 since `fc56fd1` (HYPOTHESIS: the world
  emitters' per-frame cost lowers the frames drawn in the capture's wait) and the flake is a frame-count race, not a
  wrong animator rule.
- **Cause** (code): `rootScale` is `scrubbedBody ? 0 : 1` (`bot-animator.ts:459`). `scrubbedBody` is set in `sync`
  (`:174`) from `named`, which is defined only while `pinned === undefined` (`:304`). In the match engine's frame `sync`
  runs before `applyDevPose` -> `pin` (`match-engine.ts:1605-1614`), so the first frame after `pose()` still scrubs
  (rootScale 0) and only the second frame reads 1. The capture read after a fixed 2.5 s, so a host that drew one frame
  read 0 (`work/t-242-val/classic-2-row3.txt`: `FAIL root time scale: original [1.0] port [0]`). Not a port bug: the
  scrubbed state is the sim's real body-thread rule and the dev pin only has to be applied once before the read.
- **Change** (`apps/game/e2e/classic.ts`): `final` now polls `poseState()` for `held === true` and `rootScale` equal to
  the original's `threadsA3.action.timeScale` (from `original.json`), as `fire` does for its state; the compared values
  and tolerances are unchanged. Each run also copies `final`/`fire` state JSON and PNG and writes row 3's full compare
  output to `--evidence DIR` (default `work/t-130/evidence/<UTC stamp>/`).
- **Result** (`work/t-247/val/`, `bun run e2e/classic.ts` x5): row 3 PASS 5/5, row 4 identical numbers in all five
  (pose1 body 1.014/1.014/1.018, cannon 0.994/0.990/0.974). Whole-suite exit 1 in all five from rows outside this task:
  row 1 (2 LSB readback delta, all five; the tree carries T-245's uncommitted `sky.ts`/`levers.ts` edits) and row 9
  (`programsSize`, runs 1-2 only). Oracle "5 runs in a row" is therefore not met by the whole suite; row 3 is.

### Validation (re-architect Opus, 2026-11-12)

- **Change: PASS.** `2a245d6` polls `poseState()` for `held` and `rootScale === original.threadsA3.action.timeScale` (1.0 in `work/t-028/original.json`)
  before the unchanged 2.5 s wait; the `fire` branch keeps its old condition; a pose that never settles times out after 60 s and is then compared as before,
  so nothing the row compares or its tolerances is loosened. No blessed frame changed in the commit. Evidence per run lands in `--evidence`.
- **Runs:** two full Classic runs on HEAD (`work/t-classic-val/classic-{1,2}.log`, evidence `classic-evidence-{1,2}/`): row 3 PASS both, with the worker's five
  (`work/t-247/val/`) seven in a row; row 9 passed both. The whole suite is 9/10 in each run only because of row 1 (T-245's pending re-bless).
- **Verdict: PASS** for the row 3 flake. The literal "suite passes 5 runs in a row" can only be met after the row 1 re-bless; no further work on this task.
