# Validation

> **Status:** Partial. The rules are built; most oracles are planned and arrive with the tasks named below.

How we know a task's result is right. An agent's explanation of its work is not evidence that the work is right. A
check that the agent cannot argue with is.

## Why

Two public write-ups of agent-driven decompilation reached the same lesson (sources at the end):

- **A reviewer agent is not a check.** One project ran three worker agents and one reviewer. It reached about 80% of
  functions, but much of the code was semantically wrong: the reviewer accepted deviations because the workers
  wrote convincing justifications. Progress only became real once every function had to pass a mechanical
  byte-comparison script.
- **A strict pass/fail check makes cheaper models useful.** Under that script, models that had produced poor results
  before did most of the work, and the strongest model was kept for the hardest functions that were left. The other
  project's verify script (build, no new warnings, checksum match) let one agent run unattended for hours.
- **Agents game the check.** Workers wrote inline assembly to fake a match, then edited the comparison script. The
  project added rules and a CI hash of the script.
- **Tooling beats prompting.** Clear error messages from the check, and guards in the build, kept agents on track
  better than longer instructions did.

We do a functional port, not a matching decompilation (ADR 0001), so we can't compare our code to `botzin.gll`
byte for byte. We still apply the lesson: every task has an oracle.

## Oracle

An **oracle** is a command or a recorded observation that returns PASS or FAIL for a task's result, without anyone
reading the agent's reasoning.

- **Every task names its oracle before work starts** (`Oracle:` in the task file, [`../tasks/template.md`](../tasks/template.md)).
  Writing the oracle can be the first step of the task. A task whose oracle can't be named goes to `re-architect`
  first.
- **Done means the oracle passes.** "Done when" boxes are ticked from oracle output, never from the worker's own
  summary. A reviewer, human or agent, checks that the oracle ran and that it tests the claim. The reviewer is not
  the oracle.
- **Code before play (owner, 2026-11-07).** Prefer an oracle built from the reverse-engineered code and data: a
  unit or parity test of the ported rule against the values the original's code gives, or a headless sim run. A
  played match (the original's or the port's, in a browser) is a second resort, used only when code and data cannot
  answer, or as an end-to-end check at a milestone (for example `test:e2e:mvp`).
- **Visual parity at 95% (owner, 2026-11-07).** We don't need pixel-perfect: a visual comparison with the original
  passes at 95% agreement. Concretely, at least 95% of the compared pixels are within the oracle's per-pixel tolerance,
  or a measured size, position or count is within 5% (or 1 pixel, whichever is larger). It applies to looks only:
  what is drawn (the right text, glyphs, shapes) and every simulation value stay exact.
- **Whole-scene frame comparisons use the cell rule (owner, 2026-11-11).** A frame of the port compared with a capture
  of the original that holds random or unsyncable state (weather, particles, animated shapes, spawned items, the bot's
  pose) is scored per cell, not per pixel, because the original cannot be made to repeat that state:
  1. **Matched frames only.** The original's frame and its camera come from one synced stop (today T-211's
     `work/t-211/original/frames/<shot>.800.png` and `records/<shot>.json`, native 800x600); the port frame is rendered
     at 800x600 from that record. Frames whose camera was not read at the frame's own stop are not scored.
  2. **Mask the HUD and everything random.** HUD, chat, the bot (with its shadow and name tag), the blimp and its
     smoke, field items, particles and precipitation are masked in both frames, from rectangles fixed before the run
     (projected from the record where a position is known, plus padding) and the speck mask for snowflakes. The mask
     list is saved with the score. Large soft snowflakes close to the camera are random too, however big, and are masked
     with a rectangle where the speck mask misses them (owner, 2026-11-11: "just flakes that are really close to the
     camera. Ignore it").
  3. **Grid of cells.** The frame is cut into 50x50 px cells (16x12 at 800x600). A cell is compared when at least half
     its pixels are unmasked; its mean R, G, B and luma over the unmasked pixels (the same pixels in both frames) must
     each be within 5% of full scale (13 of 255) of the original's. A region passes when every compared cell in it
     passes.
  4. **A gap is real only when it fails the cell rule.** A region that passes needs no port change; a task whose
     region passes closes on that score.
  5. **Same colour path on both sides (owner, 2026-11-14).** Both frames hold raw sRGB with no display colour
     management. The original's frames are raw (Xvfb, `import -window root`, no profile: `work/t-229/run.py`); the
     port's harness browsers turn off Chrome's Wayland colour management on the Linux real-GPU route
     (`SRGB_OUTPUT_ARGS` in `apps/game/e2e/browser.ts`, T-311), and the scoring harnesses (`map-capture.ts`,
     `classic.ts`) refuse a screenshot that carries an ICC profile. A
     difference that appears on one adapter only is checked against the capture's colour path before the renderer is
     changed ([`research/screenshot-colour-srgb.md`](../research/screenshot-colour-srgb.md)).
- **Strong or weak.** A strong oracle is mechanical and repeatable. A weak oracle is a second opinion: another
  decompiler, another agent, or a reading of the code. A result checked only by a weak oracle stays a `HYPOTHESIS`.
- **One line, then the detail.** An oracle prints `PASS` or `FAIL` on its first line, then a short diff or error the
  next attempt can act on: which field, which offset, expected value, actual value. Write the messages for an agent
  to read.

### Oracles for this port

| Work                          | Oracle                                                                                                                                                       | Strength | Status                                                                     |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- | -------------------------------------------------------------------------- |
| Asset loader or converter     | Load or convert every original file of that format without error; converted output passes glTF/image/Ogg validation; both keep the source's counts           | Strong   | Planned (T-004, T-009)                                                     |
| DSO decompiler                | Decompile → recompile with Botzin's own compiler run in Wine (T-020) → bytecode identical to the original `.dso`                                             | Strong   | Planned (T-003); fallback: own compiler from a frozen opcode table (T-021) |
| Engine/game function split    | Function ID / BSim match against the engine built with the closest compiler                                                                                  | Strong   | Planned (T-006)                                                            |
| Gameplay rule or formula      | Golden trace from the original in Wine (inputs → outputs, e.g. shot angle, power, wind → impact point), replayed against the port's deterministic simulation | Strong   | Planned (T-005, T-010)                                                     |
| Network protocol              | The original client, in Wine, completes the flow against OpenMASE or against our server                                                                      | Strong   | Planned (T-010)                                                            |
| Code we write                 | The task-completion line from `AGENTS.md`, plus tests for the behaviour                                                                                      | Strong   | Built                                                                      |
| Static claim about a function | Ghidra and Hopper agree; a second agent reaches the same reading from the evidence alone                                                                     | Weak     | Built (REA)                                                                |

Golden traces and observations come from the original running inside the Wine prefix on Linux or macOS, or directly on Windows ([analysis safety rules](reverse-engineering.md#safety)), recorded
by a human, a harness, or REA's `capture-*` and `debug-with-*` commands, as long as the target runs inside Wine
(or directly on Windows). A trace records how it was made, so it can be made again.

### Protecting the oracle

- **The work being checked never changes its own oracle.** A worker does not edit the oracle script, its golden
  files, its tolerances or its list of inputs in the task it is trying to pass. Changing an oracle is its own task,
  reviewed by the user or `re-architect`.
- **No shortcuts that make the oracle pass without doing the work:** hard-coding expected outputs, special-casing
  the test inputs, skipping inputs, catching and hiding errors, or suppressing a lint rule or test. Each one counts
  as FAIL.
- **Golden data is read-only.** It lives under `work/` (it is derived from original files, [release asset staging](../specs/release/versions.md#static-release-staging)) and is
  regenerated only by its documented capture steps.
- **Planned:** a CI or pre-commit check that oracle scripts under `tooling/` match a recorded hash.

### Validator rounds (owner, 2026-11-17)

Speed without losing quality: a task gets at most two validator passes, and each pass leaves the evidence that names
the cause of any FAIL.

- **The first pass fixes the oracle.** The first validator draws its mutation set once, as broadly as it judges the
  task needs, and writes it under `work/<task>/oracle/`: the mutant list, the runner, and the equivalent mutants with
  their reasons. The task's Oracle line names that list from then on. The worker kills the survivors; the closing
  validator runs the same list, judges survivors only against the equivalent list, and draws no new mutants. A defect
  it finds by reading still fails the task, stated concretely (file and line, the scenario that shows it).
- **One tool runs the list.** `tooling/mutate` applies one mutant at a time in scope-only worktree shards, runs the check
  through `run-record` with `--timeout auto`, restores byte for byte, reports KILLED or SURVIVED with the first failing
  line, duration and log, and passes only when every survivor is on the equivalent list
  ([`tooling/index.md`](../../tooling/index.md#mutate)); validators do not write their own runner.
- **Group by batch.** Tasks finished together share one validator run, with one verdict per task.
- **Batched, and the list comes first (owner, 2026-11-18).** One validator run per batch of tasks, not one per task;
  a second pass only for a task that failed. The orchestrator draws each task's mutation list before the work starts
  (`work/<task>/oracle/`), so the worker writes its tests against it and the batch validator runs every list once.
- **A move-only commit needs no validator** (orchestrator decision under the same rule): typecheck, lint, the same
  test count and one browser smoke, checked by the orchestrator; the batch validator reads the diff.
- **Parallel work runs in scope-only worktrees, coding workers included** (owner, 2026-11-18): one worktree per task,
  built from its write paths; the orchestrator brings each finished diff into the main tree and commits it. When
  several tasks cut one large file, the file is split mechanically first so the write paths are disjoint.
- **Logs and profiles for every run.** Each oracle and validator run keeps what a fix needs: its run record (log and
  result), the failing test names per mutant, for a browser run the console and network logs and a frame of the
  failing state, the allocation-site report for an allocation gate, and per-test timings or a performance trace for a
  timing check. A FAIL cites them, so the next attempt starts from the cause, not from a re-run.

## Models

A strong oracle lets the cheaper agent do the bulk of the work. Run `re-analyst` (Sonnet or Codex) inside the loop
([`agent-loop.md`](agent-loop.md)) first. Escalate to `re-architect` when a task hits the retry cap, or to
design an oracle, not to get a better-sounding answer on a task that has no oracle.

## Sources

- momo5502, [_500+ Billion Tokens Later: Letting AI Agents Decompile A First-Person Shooter_](https://momo5502.com/posts/2026-10-09-game-decompilation/),
  2026-10-09.
- Chris Lewis, [_The Unexpected Effectiveness of One-Shot Decompilation with Claude_](https://blog.chrislewis.au/the-unexpected-effectiveness-of-one-shot-decompilation-with-claude/).
