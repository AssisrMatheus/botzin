# T-334: run-record never reuses an INVALID run, and an INVALID allocation run prints no FAIL line

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when all of these hold:
  1. `tooling/run-record` treats a record whose run exited 3 with an `INVALID` summary line as invalid: "use the
     record, else run" runs it again (like a wall-clock timing FAIL), and a unit test proves it.
  2. run-record's own lock timeout exits with a code other than 3 (and other than 0, 1, 2), documented in
     `tooling/index.md`, with a unit test.
  3. An `INVALID` allocation run (`apps/game/e2e/allocation.ts`) prints no line starting `FAIL` (a `^FAIL` monitor must
     not fire on it); it prints `INVALID ...` lines instead. Proved by the unit tests in
     `apps/game/e2e/allocation-profile.test.ts` or a live `--reload-mid-window` run through run-record.
  4. `cargo test -p run-record` (or the crate's name) and the allocation unit tests pass; clippy and rustfmt clean.
- **Attempts:** 1/3
- **Depends on:** T-333 (exit 3 = INVALID)

## Objective

An invalid run is never mistaken for a result: it is neither reused nor read as a FAIL.

## Done when

- [x] Oracle item 1
- [x] Oracle item 2
- [x] Oracle item 3
- [x] Oracle item 4; `tooling/index.md` ("run-record") updated

## Notes / evidence

- T-333 validator (2026-11-16, `docs/tasks/done/T-333-allocation-gate-v2.md`, last Validation entry): run-record reuses
  an exit-3 record on the same key (`tooling/run-record/src/record.rs:157-181`, the timing rule is the model); its lock
  timeout also exits 3; an INVALID run still prints `FAIL [allocation] ... window is valid`.
- Write paths: `tooling/run-record/`, `tooling/index.md`, the INVALID output lines in `apps/game/e2e/allocation.ts` and
  `allocation-profile.ts` (output only; no change to classes, verdicts or settle), their tests, `work/t-334/`, this file,
  `docs/mail/T-334.md`. Must not touch: `apps/game/src`, `packages/*`.

## Questions

## Attempt log

### 2026-11-16 attempt 1 (re-analyst)

- Item 1: `Invalid::InvalidRun` in `tooling/run-record/src/record.rs` `validity` (exit 3 and `INVALID` in the summary); tests `record::tests::invalid_run` and `runner::tests::invalid_run_is_run_again` (a real command exits 3, second call runs again, `rejected == InvalidRun`, count file 2).
- Item 2: lock timeout exits `LOCK_TIMEOUT_EXIT = 4` (`lib.rs`, used in `main.rs`; help text and `tooling/index.md` updated); test `exit_tests::lock_timeout_exit_is_its_own`.
- Item 3: the `FAIL` line came from `run.ts` printing the failing "window is valid" check. `allocation.ts` no longer adds that check; it prints `invalidLine(...)` (`INVALID [label] ...`, stderr) and returns `reportedChecks(checks, invalid)`, which is empty for an INVALID run (a valid window's FAIL is not printed beside the INVALID summary either). Proved by the unit test in `apps/game/e2e/allocation-profile.test.ts`; no browser run (the item allows unit tests). Classes, verdicts, settle untouched; `run.ts` untouched.
- Item 4: `cargo test -p botzin-run-record` 44 passed; clippy `-D warnings` and `cargo fmt --check` clean; `bun test e2e/allocation-profile.test.ts` 17 pass; ESLint and tsc clean on the three e2e files. No run-record file written (direct commands; tests are the oracle).

### Validation (2026-11-16, Opus re-architect) - PASS

- **Citations.** T-333's last Validation entry (the three follow-ups) against the diff. `record.rs` `validity` now
  returns `Invalid::InvalidRun` for exit 3 with `INVALID` in the summary, placed after the key, command, status and
  summary checks. `lib.rs` `LOCK_TIMEOUT_EXIT = 4` is used in `main.rs`; help text and `tooling/index.md` say exit 4 and
  that an INVALID run is run again.
- **Oracle.** Run here: `cargo test -p botzin-run-record` gives 44 passed, including `record::tests::invalid_run` (exit 3
  plus INVALID rejected; exit 3 with `FAIL` and INVALID with exit 1 still reused), `runner::tests::invalid_run_is_run_again`
  (a real exit-3 command runs twice, count file 2) and `exit_tests::lock_timeout_exit_is_its_own`. Clippy
  `--all-targets -D warnings` clean, `cargo fmt --check` clean. From `apps/game`: `bun test
e2e/allocation-profile.test.ts` 17 pass, ESLint clean on the three files. No browser run needed: oracle item 3
  allows unit tests.
- **Frames.** None.
- **Diff.**
  - No `^FAIL`: `allocation.ts` no longer adds the "window is valid" check. A spoiled window prints `invalidLine`
    (`INVALID [label] ...`), and `reportedChecks` returns no checks for the run, so `run.ts` prints no `FAIL [allocation]`
    line. Site lines start `ALLOCATION [...]`, never `FAIL`.
  - Never PASS: `run.ts:1573-1585` tests `invalidWindows` before `ok`, so an INVALID run prints `allocation summary:
INVALID` and exits 3 even with an empty check list. Dropping the check is safe.
  - Never reused: `InvalidRun` (tests above).
  - Exit 4: no caller in `.claude/hooks`, `.agents/skills`, `docs/architecture`, `AGENTS.md`, `apps/game/e2e` or
    `tooling/` tests run-record's 3 or 4 (`review-board`'s own exit 3 is a different tool, not run through run-record).
    run-record passes a recorded command's code through, so 4 is unique only while no suite exits 4 itself; none does
    today, and the `LOCK TIMEOUT` line tells them apart.
  - Classes, verdicts and settle are unchanged.
- **Note for the orchestrator (not a gap).** In a full `dev` pass, an INVALID allocation window makes the whole run exit 3
  (`run.ts:1585`), and run-record now runs it again. Other groups' `FAIL` lines still print, but the exit code no longer
  says FAIL for them, so read the log, not only the exit code, when a full pass ends INVALID.
- **Verdict.** PASS for oracle items 1 to 4.
