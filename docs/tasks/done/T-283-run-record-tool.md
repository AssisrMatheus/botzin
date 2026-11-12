# T-283: A tool computes the run-record key and does "use the record, else run"

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when a Rust tool under `tooling/` (INV-STRUCTURE-006), listed in `tooling/index.md`, (a) prints the
  run-record key for a suite exactly as AGENTS.md "Jobs", "Speed" defines it (short HEAD hash plus a 16-hex sha256 of
  `git diff HEAD --binary`, the untracked files under `apps/`, `packages/` and `tooling/`, `Cargo.lock`,
  `pnpm-lock.yaml`, `packages/*/dist/*.wasm`, the `agent-browser --version` line, the adapter, and a size-and-mtime
  listing of the suite's `work/` inputs); (b) given a suite name and a command, holds `work/runs/<key>/<suite>.lock`,
  prints the existing valid `<suite>.result` if there is one, else runs the command, tees `<suite>.log` and writes
  `<suite>.result` (summary line, exact command, exit code, start and end time); (c) treats a record as invalid in every
  case AGENTS.md lists (key, command or flags differ; killed, timed out or no summary line; a wall-clock timing FAIL);
  unit tests cover each invalid case and a change to any key input; it runs on Windows, Linux and macOS
  (INV-PLATFORM-005).
- **Attempts:** 2/3
- **Depends on:** none

## Objective

Agents hand-write run-record keys today; one tool makes "compute each result once" reliable.

## Done when

- [x] Key computation matches AGENTS.md, with tests per input
- [x] Use-the-record-else-run under the record lock, with tests for every invalid case
- [x] `tooling/index.md` entry; AGENTS.md "Jobs" points to the tool

## Notes / evidence

- Source: `docs/architecture/orchestrator-prompt.md`, "Before the first session with this prompt".
- Suite `work/` inputs: Classic reads its goldens and captures; maps read `work/converted/`.

## Questions

## Attempt log

### Attempt 1 (re-analyst)

- Added `tooling/run-record` (crate `botzin-run-record`, lib `run_record`, bin `run-record`): `key.rs` (pure key from
  `KeyInputs`), `gather.rs` (git diff, untracked, lockfiles, `packages/*/dist/*.wasm`, `agent-browser --version`,
  adapter, size-and-mtime listing), `record.rs` (result format and the invalid cases), `runner.rs` (`<suite>.lock` via
  `File::lock`, tee, `.result`). Workspace members and default-members lines added; `tooling/index.md` entry and an
  AGENTS.md pointer line added.
- Checks (each in `botzin.slice`): `cargo test -p botzin-run-record` 31 passed (`work/t283-test.log`);
  `cargo clippy -p botzin-run-record --all-targets -- -D warnings` clean (`work/t283-clippy.log`);
  `cargo fmt --check` clean (`work/t283-fmt.log`). Manual: `run` twice printed RAN then USED.
- Not run: `rust-gate lint` (machete, licences, deny) and the wasm32 `rust-gate typecheck` for this crate; the
  validator should run them. Killed-by-signal test is `cfg(unix)`; Windows is untested here.
- Decisions: the adapter is a `--adapter` argument (default `unspecified`); work inputs are `--input` arguments;
  timing suites are marked by `--timing`; the lock is a blocking `File::lock` (wrap in `timeout` to bound the wait).
- Follow-up in attempt 1 (coordinator): `--wait <secs>` (default 1800) bounds the lock wait with `try_lock` polling;
  on timeout a `LOCK TIMEOUT` line and exit 3; unit test `lock_wait_is_bounded`. Package scripts and turbo.json follow
  review-board (host-only; other host-only tooling crates have no wasm32 step). Gates via pnpm in `botzin.slice`:
  `pnpm --filter @botzin/run-record lint` (machete, licences, deny, clippy) PASS `work/t283-gate-lint.log`, `typecheck`
  PASS `work/t283-gate-typecheck.log`, `test` 32 passed `work/t283-gate-test.log`; `cargo fmt --check` clean.

### Validation (re-architect, 2026-11-12): FAIL, the summary line

- Key (a): PASS. Inputs as AGENTS.md lists, one test per input (`key.rs`, `gather.rs` `each_gathered_input_changes_the_key`);
  `run-record key --adapter swiftshader --input work/t-091` printed `cafdd64-5d069e01314d98a4` with per-input digests.
- Run (b): works. Classic through it (`work/runs/cafdd64-5d069e01314d98a4/classic.result`): RAN, 10/10, exit 0, lock and
  tee fine. Tests: 32 passed (`work/t283-gate-test.log`); clippy, fmt, gates clean per the attempt log. Not re-run.
- **Gap (c), FAIL:** the summary line is "the last line that starts with `PASS` or `FAIL`" (`record.rs:193`). (1) Classic's
  summary is `Classic summary: 10/10 rows PASS ...`, but the record stores `PASS Classic row 10: ...`, so a run with row 1
  FAIL and row 10 PASS records a PASS summary. (2) `cargo test` (`test result: ok. N passed`) and `bun test` (`N pass  N fail`)
  print no such line, so their records are always `NoSummary` and never reused: the tool's own `tooling/index.md` example
  (`cargo test -p botzin-sim`) can never be USED, and the existing records (`sim-maps`, `bun-maps`) would be invalid. Fix:
  recognise each suite's real summary (`Classic summary:`, `test result:`, bun's `pass`/`fail` line, e2e's first
  `PASS|FAIL game e2e`), or take a `--summary <regex>`; tests for each.

### Attempt 2 (re-analyst), fix for the validator's gap (c)

- `find_summary` now recognises each suite's real line (priority: `--summary <text>`, `PASS|FAIL game e2e`, last
  `... summary: ...`, cargo `test result:`, bun `N pass`, last `PASS`/`FAIL` line). The exit code decides pass or fail:
  the timing-FAIL rule is now "timing suite and non-zero exit", never the summary text. One test per case in
  `record.rs` (Classic row 1 FAIL + row 10 PASS picks the `Classic summary:` line, e2e, cargo, bun, custom) and in
  `runner.rs` (`FAIL` then a later `PASS` line with exit 1 records exit 1 and is rejected as a timing FAIL).
- Gates in `botzin.slice`: `pnpm --filter @botzin/run-record lint|typecheck|test` PASS (`work/t283-gate-lint.log`,
  `-typecheck.log`, `-test.log`, 37 tests), `cargo fmt --check` clean. `tooling/index.md` and `--help` updated.

### Validation 2 (re-architect, 2026-11-12): PASS, the summary-line gap is closed

- `find_summary` (`record.rs:215`) tries `--summary`, `PASS|FAIL game e2e`, the last `... summary: ...` line, cargo
  `test result:` (first `FAILED`, else last with passed tests), bun `N pass`, then the last `PASS`/`FAIL` line. One test
  per case, including Classic with row 1 FAIL and row 10 PASS (`summary_classic_not_last_row`). `validity` now treats only a
  timing suite with a non-zero exit as invalid; the exit code decides pass or fail. Help and `tooling/index.md` match.
- Re-run through the tool itself, in `botzin.slice`, key `7be47de-ef6f8fc05a2c461d`: `cargo test -p botzin-run-record`
  37 passed, summary `test result: ok. 37 passed; ...` (`work/runs/7be47de-ef6f8fc05a2c461d/run-record-test.result`); the
  same command again printed `USED` (a cargo record is now reusable); clippy `-D warnings` clean
  (`run-record-clippy.result`, `--summary Finished`). The worker's gates (`work/t283-gate-*.log`) ran after the last source edit.
- Minor, not blocking: bun's summary is the `N pass` line alone (the `N fail` line is not in it); the exit code still
  records the failure.
