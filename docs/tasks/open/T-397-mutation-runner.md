# T-397: A reusable mutation runner

- **Goal:** G1
- **Agent:** re-analyst; validator: re-architect
- **Oracle:** the fixed mutation oracle `work/t397/oracle/` (66 mutants, `command.txt`; every survivor in its `equivalent.md`; Validation 1, 2026-11-17) and its `signal-check.sh` and `collision-check.sh` PASS; `cargo test -p botzin-mutate` PASS (list parsing, anchor checks, snapshot and byte-identical restore,
  sharding, a stop mid-mutant restores the file); a run of T-369's fixed oracle (`work/t369-validate2/scripts/mutants.json`
  and `work/t369-close/mutants-v3.json`) through the tool gives the same KILLED and SURVIVED sets as
  `work/t369-validate4/` (114 and 25); `pnpm --filter @botzin/mutate lint|typecheck|test` PASS
- **Attempts:** 1/3
- **Depends on:** T-396
- **Parent:** T-360

## Objective

One tool runs a task's fixed mutation oracle the way the validators' scratch scripts did, in parallel and with the
evidence each FAIL needs, so no validator writes its own runner again.

## Done when

- [ ] `tooling/mutate` (Rust, INV-STRUCTURE-006): reads a mutant list (JSON: id, file, find, replace, occurrence,
      check), refuses a list whose anchors do not each match the tree once, snapshots every target file with its
      sha256, applies one mutant at a time, runs its check through `run-record` with `--timeout auto` (T-396), restores
      byte-identically and verifies the sha256 after each mutant and at the end
- [ ] A stop (signal, timeout) restores the live mutant before exiting; the check runs as a child so the runner stays
      responsive (the scratch runners' `spawnSync` loop ignored SIGTERM, T-366 attempt 5)
- [ ] `--shards <n>` runs the list across scope-only worktrees (`work/par/worktree.py` behaviour: sparse cone, the
      main tree's uncommitted changes, every file checked against the snapshot before running, fixed ports shifted per
      shard), archives every log before removing a worktree, and merges the results
- [ ] Output per mutant: KILLED or SURVIVED, the first failing test or check line, the duration and the log path;
      a summary with the survivors and an equivalence list check (`--equivalent <file>`: PASS only when every survivor
      is listed there with a reason or a named deferral)
- [ ] `tooling/index.md` documents it; validation.md "Validator rounds" names it as the way to run a fixed oracle

## Notes / evidence

- Owner (2026-11-17): speed without losing quality; parallel validators and mutants in scope-specific worktrees;
  dynamic timeouts. Scratch runners it replaces: `work/t369-validate3/scripts/mutate.py`, `work/t366-a5/mutate.ts`,
  `work/par/worktree.py`; lessons from their runs: `~/.claude` memory `feedback-no-worktrees` (snapshot check after
  creating a worktree, SIGTERM, `pkill -f` self-match, archived logs).
- Writes only: `tooling/mutate/`, `tooling/index.md`, `docs/architecture/validation.md` (one sentence), the Cargo and
  pnpm workspace entries.

## Questions

## Attempt log

### Attempt 1: 2026-11-17, re-analyst (Sonnet)

- Built `tooling/mutate` (crate `botzin-mutate`, `@botzin/mutate`): `run`, `check-list`, `equivalent`; unit tests for list parsing, anchors (once or at `occ`), sha256 snapshot and byte-identical restore, guard restore on drop, a stop mid-mutant (fake checker) and a real child ended by a stop and by the limit, sharding plan, merge, port shifts, the equivalent-list check, argument parsing. `cargo test -p botzin-mutate`: 28 passed; clippy `-D warnings`, `cargo doc -D warnings`, `pnpm --filter @botzin/mutate lint|typecheck|test` and doc-links: PASS.
- Proof: `work/t397/oracle-run/` (command in `work/t397/oracle-run.log` header: `mutate run --clean --link work/{converted,scripts,t-183,unpacked,t-329,t-211,t-172,t-328,t-154,t-028} --shards 2 --suite t397-oracle --timeout auto --equivalent work/t369-validate3/equivalence.md`, check `bun test src/render-kit/animation/ src/renderer/bot-animator src/renderer/image-animation src/audio/footsteps src/effects` from `apps/game`, the command of `work/t369-validate3/scripts/mutate.py`). Result: 139 mutants, 114 killed (V39 by the 30 s limit, `auto`: baseline 3.3 s, p99 4 s x 3, floor 30 s), 25 survived: T04 T05 T10 T11 T13 T17 T24 T25 T28 N02 N04 N09 N12 N15 N24 N27 N37 N38 V16 V20 V36 V40 V51 R01 R02, identical to `work/t369-validate4/results.txt`; equivalence list PASS. Whole run about 1 minute with 2 shards. Main tree targets equal `orig.sha256` after the run; both worktrees removed, logs under `work/t397/oracle-run/shard-*/archive/`.
- Three things found on the way: (1) the worktree baseline caught that `src/renderer` as a whole fails without the `work/` inputs and `agent-browser` (the coordinator's check line); the validate4 command is used instead. (2) A first run without the `work/` links passed its baseline but skipped 84 tests, so 50 mutants survived (`work/t397/oracle-run-nolinks-dirty/`): a worktree needs `--link` for every `work/` input the tests read, else survivors are false. (3) `thread-pose.ts` and `clip-sampler.ts` differ from validate4's `orig/` by the comment-only spec citation T-369 committed afterwards; every anchor still matches once.
- Added `--clean` (worktrees from HEAD alone) at the orchestrator's request while T-376 moves files in the main tree.

### Validation 1: 2026-11-17, re-architect (black box): FAIL

- **Fixed oracle (first pass):** `work/t397/oracle/` (README there): `mutants.json` (66 mutants over
  `tooling/mutate/src`), `command.txt` (the run: `mutate run --in-place --suite t397-mut --timeout auto ... -- cargo
test -p botzin-mutate`, with a binary copy built from the unmutated tree), `equivalent.md` (S08 only), and two
  binary-level scratch checks (`signal-check.sh`, `collision-check.sh`). From now on the Oracle line should name this
  list (orchestrator's change). Run 1 (`work/t397/oracle/run-1/results.txt`): 41 killed, 25 survived; sources
  byte-identical afterwards (`sha256sum -c orig.sha256` all OK). Survivors to kill: R04 (auto limit rounding), R05 (a
  mutant's own `check` ignored), R09 (no verify after each mutant), R14 (a failing baseline accepted), R20
  (`KILLED(timeout)` counted as a survivor), E03 (no process group), E06/E07 (no SIGTERM / no group SIGKILL), S05
  (verify passes a deleted target), P07 (a trailing number dropped by `shift_ports`), W03 (`--clean` ignored), W08 (no
  archive before removal), W09 (carried files not copied), C03 (main-tree drift ignored), C04 (`orig.sha256` mismatch
  accepted), C05 (stopped exit 0), C06 (survivors without a list exit 0), C10 (one worktree path for all shards), C11
  (`--only` unknown id), C12/C13 (no baseline), C14 (shard 0 ports shifted), C15 (no worktree-vs-main check), M01 (the
  signal handler sets no flag). `main.rs` and the `cli::run` orchestration have no test at all: integration tests under
  `tooling/mutate/tests/` driving `CARGO_BIN_EXE_mutate` on a temporary git repo would cover most of them.
- PASS: the proof rerun (`work/t397/oracle/proof-run.log`, the Attempt log's `--clean --shards 2` command with the
  validate2 and v3 lists and the five `--file` keys) gives 114 killed (V39 by timeout) and the same 25 survivors as
  `work/t369-validate4/results.txt`, equivalence PASS, main-tree targets equal `work/t397/oracle-run/orig.sha256`,
  worktrees removed, run records archived under `shard-*/archive/runs/`; a signal 4 s into a hanging check (TERM, INT,
  HUP; in place and in a worktree shard) exits 130 with the live mutant restored and the grandchild ended
  (`work/t397/oracle/signal-check.log`, 6/6); `pnpm --filter @botzin/mutate lint` and `typecheck` exit 0
  (`work/t397/oracle/gate-{lint,typecheck}.log`); doc-links PASS (3422 citations, 0 broken).
- FAIL 1 (worktree safety): `cli.rs:646-650` names a shard's worktree `work/wt/mut-<last component of --out>-<i>`, and
  when `worktree::create` refuses because that path exists (`worktree.rs:131-135`), `run_shard` still calls
  `archive_and_remove` on it (`cli.rs:655-678`). Scenario (`work/t397/oracle/collision-check.log`): another run with
  `--out <x>/run` is live in `work/wt/mut-run-0`; a second run with `--out <y>/run` exits 2 with "exists; remove it
  first", then deletes the first run's worktree (its live mutant and logs) and archives that run's logs as its own. Two
  default runs started in the same second (`work/mutate/<unix time>`) collide the same way. Remove only a worktree this
  run created, and make the name unique per run.
- FAIL 2 (INV-PLATFORM-005): `cli.rs:490-499` defaults `--run-record` to `<root>/target/debug/run-record` and checks
  `is_file()`; on Windows the binary is `run-record.exe`, so every `--suite` run without `--run-record` stops with
  "not found". Use `std::env::consts::EXE_SUFFIX`.
- FAIL 3 (false kills): `runner.rs:356-362` counts any failed check as KILLED. A check that `run-record` records as
  `status: killed` (SIGKILL, e.g. the slice's memory kill, AGENTS.md "Jobs": invalid, run again) becomes a kill, which
  makes the oracle look stronger than it is; only `status: timeout` is told apart (`exec.rs:56-58`). It should be
  reported as invalid (rerun or error), not KILLED.
- Open: on Windows `--link` needs symlink rights (`worktree.rs:389-394`), with no copy fallback; the tool's backstop
  (`runner.rs:236`, baseline limit + 120 s) can end a check before run-record's own `auto` limit when run-record's
  history gives a larger p99, which then reads as `KILLED(timeout)`.
