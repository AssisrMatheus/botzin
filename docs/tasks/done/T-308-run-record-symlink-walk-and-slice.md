# T-308: run-record never walks symlinks, and always runs in the slice

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) `cargo test -p botzin-run-record` includes a test whose `--input` directory holds a
  self-loop symlink (`pfx -> .`) and a link to `/`, and the listing finishes with each link listed once as a link (not
  followed), in bounded memory; (2) `target/debug/run-record key --adapter rtx3070 --input work/t-229` finishes in under
  10 s with peak RSS under 100 MB (`/proc/<pid>/status` VmHWM, recorded in the Attempt log); (3) the Claude Code hook
  wraps every way agents start it: a test in `.claude/hooks/` shows `pre-bash.ts` classifies `target/debug/run-record
run ...`, `../../target/debug/run-record run ...` and `pnpm --filter @botzin/run-record start ...` as heavy; and
  (4) `run-record run` on Linux, when not already in `botzin.slice`, relaunches itself into the slice the way the
  browser harnesses do (`apps/game/e2e/harness-lifecycle.ts`, owner exception in AGENTS.md "Jobs"), skipped on Windows
  and macOS, with a test.
- **Attempts:** 2/3
- **Depends on:** T-283

## Objective

On 2026-11-14 15:09 the kernel OOM killer killed the orchestrator's Ghostty tab (`app-ghostty-surface-transient-15223.scope`:
18.7 GB memory peak, 22.5 GB swap peak; `journalctl -k`: `Killed process 534025 (run-record) anon-rss:7695768kB`).
Two faults together:

1. `list_path` (`tooling/run-record/src/gather.rs`) uses `fs::metadata`, which follows symlinks, and recurses into
   directories. T-306 passed `--input work/t-229`, which holds a Proton prefix: `proton-prefix/pfx -> .` (a loop) and
   `dosdevices/z: -> /` (the whole filesystem). Six such runs at once grew without bound.
2. None of it ran in `botzin.slice`. The worker started `bash work/t-306/rr.sh`, which runs
   `pnpm --filter @botzin/run-record start run ... -- bun --cwd apps/game run e2e/map-capture.ts`. No `HEAVY` pattern in
   `.claude/hooks/pre-bash.ts` matches that (the e2e pattern wants `bun [run] e2e/` right after `bun`; `run-record` and
   `pnpm --filter <x> start` are not listed), and the new `map-capture.ts` harness does not relaunch itself into the
   slice. So the job's memory counted against the tab.

## Done when

- [x] Listing does not follow symlinks; loop test passes (`gather::tests::listing_does_not_follow_symlinks`, 40 cargo tests pass)
- [x] `work/t-229` key in bounded time and memory (0.14 s, 12224 KB maxrss; Attempt log)
- [ ] Hook classifies the three invocations as heavy (test)
- [ ] `run-record run` relaunches into the slice on Linux (test); `tooling/index.md` and AGENTS.md "Jobs" exception updated

## Notes / evidence

- Write paths: `tooling/run-record/src/`, `.claude/hooks/pre-bash.ts` and its test, `tooling/index.md`,
  `docs/architecture/tooling.md` (hooks section), AGENTS.md "Jobs" (one line naming run-record beside the harness
  exception). T-306 owns `apps/game/e2e/map-capture.ts` and adds its own slice relaunch.
- Changing what a listing contains changes run keys: old records keyed with a followed link become stale, which is
  correct.

## Questions

- 2026-11-14 (orchestrator): oracle item 4 makes `run-record run` relaunch itself into `botzin.slice`, a third
  exception to "repo scripts never call `systemd-run`" (AGENTS.md "Jobs", beside the e2e harnesses and the hooks). May it?
  **Answer (owner, 2026-11-14):** yes. Item 4 is in scope; AGENTS.md "Jobs" names it beside the harness exception.

## Attempt log

### Attempt 1 (re-analyst, 2026-11-14)

- Item 1: `list_path` now uses `symlink_metadata`; a link is one entry `<path> -> <target>`, never followed.
  Test `listing_does_not_follow_symlinks` (loop `pfx -> .`, `z: -> /`). `cargo test -p botzin-run-record`: 40 passed;
  clippy `-D warnings` clean.
- Item 2: only after item 1 passed, `target/debug/run-record key --adapter rtx3070 --input work/t-229`: 0.14 s,
  ru_maxrss 12224 KB (child maximum RSS, the kernel's VmHWM figure), exit 0.
- Item 3: `HEAVY` entry `run-record` (1200 s) in `.claude/hooks/pre-bash.ts`; test `.claude/hooks/pre-bash.test.ts`.
- Item 4 (owner approved, see Questions): `tooling/run-record/src/slice.rs`, called from `main` for `run` only;
  unit tests cover the Linux, in-slice, opt-out and command-line cases. A live relaunch could not be shown separately:
  the new hook rule already puts every run-record call in the slice, so the process starts inside it.
- Docs: `tooling/index.md`, `docs/architecture/tooling.md`, AGENTS.md "Jobs" updated.

### Validation (2026-11-14, Opus re-architect) - FAIL

- **Citations.** `work/t-229/proton-prefix/pfx -> .` confirmed (`ls -la`). No game-binary citations in scope.
- **Oracle.** (1) `cargo test -p botzin-run-record`: 40 passed, `gather::tests::listing_does_not_follow_symlinks` ok.
  (2) Measured myself on the current tree: `target/debug/run-record key --adapter rtx3070 --input work/t-229` 0.15 s,
  exit 0, polled `/proc/<pid>/status` VmHWM 8216 kB, child ru_maxrss 12632 kB: PASS. (3) `bun test ./pre-bash.test.ts`
  (from `.claude/hooks`): 5 pass. (4) `slice::tests` 2 pass. No run record used (none of these are suite records).
- **Frames.** None (no visual check in scope).
- **Diff.** Symlink listing is cross-platform: `symlink_metadata`/`read_link` are std on all three OSes (on Windows
  `is_symlink` also covers junctions), the test is `#[cfg(unix)]`, `slice.rs` is std-only and short-circuits on
  `!linux` before calling `systemctl`/`systemd-run` (INV-PLATFORM-005 holds). No double wrap: the hook's `job.ts` scope
  sits under `botzin.slice`, so `/proc/self/cgroup` contains it and `wants_relaunch` is false; the relaunched child
  gets `BOTZIN_IN_SLICE=1` (env survives `systemd-run --scope`). Non-blocking: `relaunch_if_needed` maps a
  signal-killed child to 128 rather than 128+signal, so a memory SIGKILL reads as 128, not 137; the first
  `relaunch_only_on_linux_outside_the_slice` `skip: true` assertion is duplicated.
- **Gap (hook pattern).** The `-` alternative in `/(^|[\s/])run-record\s+(run|key|-)/` classes reads as heavy. Probed
  through `bun pre-bash.ts`: `grep -rn run-record -- docs`, `grep run-record -r docs`, `ls tooling/run-record -la` and
  `git log --grep run-record -- tooling` are all rewritten to `job.ts --name run-record`; `job.ts` then turns grep's
  no-match exit 1 into a blocking "FAILED (exit 1)". (`cat tooling/run-record/...`, `grep run-record file`,
  `rg 'run-record run'` pass through correctly.)
- **Verdict.** FAIL. Next attempt: make the run-record pattern match only the program in command position (e.g. the
  token at the start of the command or after `&&`/`;`/`|`/`bash -c "`, by any path, followed by `run|key|--help`),
  and add the four commands above to `pre-bash.test.ts` as not heavy. Items 1, 2 and 4 need no change.

### Attempt 2 (re-analyst, 2026-11-14)

- Item 3 fix: the `run-record` heavy pattern in `.claude/hooks/pre-bash.ts` now matches only the program being run (any
  path, at the start or after `;`, `&`, `|`, `(`, `do`, `then` or env assignments) followed by `run`, `key` or `--help`,
  plus `pnpm --filter @botzin/run-record start`. `pre-bash.test.ts` adds the validator's four read commands, `cat
tooling/run-record/src/main.rs` and `rg 'run-record run'` as not heavy, and a bare, env-prefixed and `do` form as
  heavy: 14 pass (run from `.claude/hooks` as `bun test ./pre-bash.test.ts`); tsc and eslint clean.
- Signal exit: `slice::exit_code` reports 128 + signal for a signalled child (137 for SIGKILL), test added; the
  duplicated `skip: true` assertion is removed. `cargo test -p botzin-run-record`: 41 pass; clippy clean.

### Validation 2 (2026-11-14, Opus re-architect) - PASS

- **Citations.** None needed beyond Validation 1 (`work/t-229/proton-prefix/pfx -> .`).
- **Oracle.** Re-checked item 3 and the changed `slice.rs` only. `bun test ./pre-bash.test.ts` (from `.claude/hooks`):
  14 pass. `cargo test -p botzin-run-record`: 41 passed, including `slice::tests::signalled_child_reports_128_plus_signal`.
  Probed `bun pre-bash.ts` myself: `cd tooling/run-record && ../../target/debug/run-record run ...` and
  `BOTZIN_X=1 target/debug/run-record run ...` are heavy; `grep -rn run-record -- docs` and `echo run-record run` pass
  through. Items 1, 2 and 4 stand from Validation 1 (the diff only touched the exit-code path).
- **Frames.** None.
- **Diff.** The hook pattern now matches only the program in command position, which closes the Validation 1 gap.
  `exit_code` gives 128 + signal; `signal_of` is `#[cfg(unix)]` with a `None` fallback elsewhere, so Windows still
  builds (INV-PLATFORM-005). `bash -c "...run-record run..."` (and `flock <lock> run-record run`) are no longer
  wrapped by the hook; this is acceptable: item 3 names only the three direct forms, `run` in such a wrapper relaunches
  itself into the slice (item 4, with `RuntimeMaxSec`), and `key` is bounded (0.15 s, 12.6 MB, item 2).
- **Verdict.** PASS. Oracle items 1-4 are met.

### 2026-11-14 orchestrator: closed

Validation 2 PASS (items 1-4). Moved to `done/` and committed.
