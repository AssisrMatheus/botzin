---
name: botzin-validation
description: Decide whether Botzin work is done. Covers who does what (owner, orchestrator, worker, oracle, validator), how to write a task's oracle, the independent re-architect validator pass, run records, frame comparisons with the original (the cell rule, frame-compare) and golden re-blesses. Use it when writing or choosing an oracle, acting as a validator, judging a READY FOR VALIDATION report, reusing or computing a run record, comparing port frames with the original, or deciding whether a check, golden or tolerance may change. Use it for any question about whether a piece of work passes or may close.
---

# Botzin validation

An agent's explanation of its work is not evidence. A check it cannot argue with is. Read
[`docs/architecture/validation.md`](../../../docs/architecture/validation.md) once: it holds the reasons and the full
rules. This skill is the procedure.

## Who does what

| Role              | Who                                  | Does                                                                                       | Never                                                     |
| ----------------- | ------------------------------------ | ------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| **Owner**         | the user                             | Answers `## Questions`, approves looks and re-blesses, changes invariants                  | —                                                         |
| **Orchestrator**  | the main session                     | Files tasks with oracles, briefs, collects reports, sends work to validators, commits      | Analyses or writes the code; validates its own judgement  |
| **Worker**        | `re-analyst`, `re-explorer`, Codex   | One attempt on one task; runs the oracle; writes the Attempt log entry                     | Edits its oracle; ticks a box without check output; moves task files; commits |
| **Oracle**        | a command or a recorded observation  | Prints PASS or FAIL on its first line, then what to fix                                    | Depends on anyone reading the agent's reasoning           |
| **Validator**     | a fresh `re-architect`          | Re-checks diff, evidence, run records and frames; appends "Validation"; PASS or FAIL       | Validates work it wrote; fixes the work                   |
| **Escalation**    | `re-architect`                       | Takes tasks at 3/3, designs oracles, writes ADRs                                            | Changes an invariant                                      |

A task closes only on a validator's PASS. The worker never closes its own task, and the orchestrator's reading of a
report is not a validation.

## Writing an oracle

- Name it in the task's `Oracle:` line before work starts. If you cannot name one, the task goes to `re-architect`
  first.
- **Code before play.** The best oracle is a unit or parity test of the ported rule against the values the original's
  code and data give, or a headless sim run that cites its source. A played match, the port's or the original's, is
  for milestones or for questions code cannot answer.
- **Strong or weak.** A mechanical, repeatable check is strong. A second decompiler, another agent or a code reading
  is weak, and a result checked only that way stays `HYPOTHESIS`.
- **Exact or 95%.** Simulation values and what is drawn (text, glyphs, shapes, counts) are exact. Looks pass at 95%
  (pixels within tolerance, or a size, position or count within 5% or 1 px). Whole-scene frames use the cell rule
  (below).
- Output: `PASS` or `FAIL` on the first line, then which field, offset, cell or value differs, expected and actual.
  Write it for the next agent to act on.

## Protecting the oracle

These count as FAIL whatever the output says:

- The worker changed its own oracle, golden files, tolerances, masks or input list.
- Expected outputs hard-coded, test inputs special-cased or skipped, errors caught and hidden, a lint rule or test
  suppressed.
- A band widened or a mask added so that a real difference passes. Never widen a band to pass.
- Per-map or per-bot constants in code where the value belongs in that map's or bot's data.

An oracle changes only when the evidence moved: a separate decision, with the reason written in the task and a
validator's or the owner's agreement. The orchestrator makes that change, never the worker being judged.

## Validator procedure

1. Read the task file: `Oracle:`, `Done when`, the whole Attempt log, and `docs/mail/T-NNN.md`.
2. Read the diff of the task's paths (`git diff -- <paths>`; for committed work, `git show <sha>`). Check it against
   the invariants, `AGENTS.md`, `botzin-best-practices`, and "Protecting the oracle" above.
3. Check every citation the task leans on: open the address, script line or data file and confirm it says what the
   task claims (the `rea` MCP or `npx rea-agents`, `botzin-reverse-engineering`). Check the doc links too: new code
   cites its spec or ADR, the spec's `## Covers` section lists it, and
   `pnpm --filter @botzin/doc-links start check` prints PASS; quote its last line under **Citations**. A task that
   adds or changes an invariant, spec or requirement adds the test that cites it (`refs <id>` shows a `unit test` or
   `e2e test` row)
   ([`architecture/doc-links.md`](../../../docs/architecture/doc-links.md)).
4. Use the run records (below). Re-run only what no valid record answers. Run the narrowest check that settles a
   doubt.
5. View every frame the oracle compares with the Read tool: port, original, diff or heat map. Counting meshes once
   missed an opaque projectile that a glance at the frame would have caught.
6. Append the entry below to the task's Attempt log, then reply in 8 lines or fewer.

Batch small tasks into one validator. Keep the scope narrow: verify the oracle, the diff and the cited evidence,
nothing beyond.

```markdown
### Validation (YYYY-MM-DD, provider/model re-architect) - PASS | FAIL

- **Citations.** What you opened (tool, binary copy, address or script line) and whether it matches.
- **Oracle.** The command or record (`work/runs/<key>/<suite>.result`), its first line, and whether the record is
  valid for the current tree.
- **Frames.** Which PNGs you viewed and what you saw.
- **Diff.** Findings against invariants and owner rules, or "none".
- **Verdict.** PASS, or FAIL with the exact gap the next attempt must close.
```

## Run records

Compute each result once and share it (`AGENTS.md` "Jobs", "Speed"; usage in
[`tooling/index.md`](../../../tooling/index.md#run-record)).

- `target/debug/run-record key --adapter rtx3070` prints the key and the digest of each input, so a changed key shows
  which input moved.
- `target/debug/run-record run --suite <name> --adapter <rtx3070|swiftshader> [--input <work path>]... -- <command>`
  prints `USED` and the existing result, or runs the command and prints `RAN`. It holds the record's lock, so a second
  agent asking for the same run waits and reads the same result. Run it from the directory the command needs.
- A record is invalid when the key differs (any source, lockfile, built WASM, browser, adapter or listed `work/`
  input changed, uncommitted edits included), when the run was killed or timed out, when it has no summary line, or
  when the command or flags differ. A worker who edits after its last run has to run again before it reports.
- "N in a row" means N passing runs on one key.
- Run it plainly: the hook puts the job in `botzin.slice` with its time limit, and no lock or waiting loop is needed
  (the tool holds its own record lock). Any failure, timeout or memory kill comes back as exit 2 with a one-line
  reason. A timeout or memory kill is invalid, never a FAIL: run it again. A wall-clock timing FAIL gets one more run.

## Frames

- **Reuse first.** Look under `work/*/` for a frame of the needed state before opening the port or the original, and
  name the frame you reused.
- **Match the original.** The original was captured at 800x600. Render the port at 800x600 from the same camera
  record, and pose the port to match the original, never the reverse. The owner accepts calibrated inputs for posing
  (HUD wind, the whale clock, the wave phase); they never enter the game code.
- **The cell rule** for whole scenes with random state: masks fixed before the run, 50x50 cells, mean R, G, B and luma
  within 13 of 255. Score with
  `pnpm --filter @botzin/frame-compare start cells <port.png> <original.png> --masks <masks.json> --heat <heat.png>`.
  A region that passes needs no port change.
- **Adapter.** Record the adapter a page really got (`requestAdapter()`, logged as `ADAPTER` by the harnesses). Compare
  a frame only with a golden blessed on the same adapter.
- **Re-bless** a golden only with the owner's approval, after you view the new frame next to the old one. Keep a backup
  of the old golden and say where it is.
- **UI components** are checked per story, not per scene: `snapshots` compares each story with its per-adapter
  baseline under `work/storybook/baselines/`, and `snapshots:parity` compares a Classic component with its crop of
  the original by the 95% rule, masks from `apps/storybook/src/snapshots/hud-parity.ts`
  ([`specs/ui/storybook.md`](../../../docs/specs/ui/storybook.md#visual-snapshots)). Their unit oracle is the
  workspace `test` script (pinned Bun), never a bare global `bun test` ([`specs/ui/testing.md`](../../../docs/specs/ui/testing.md)).

## Code, tests and docs links

Links between code, tests and docs ([`docs/architecture/doc-links.md`](../../../docs/architecture/doc-links.md)): the
`doc-links` tool checks them (`pnpm --filter @botzin/doc-links start check|refs <path or id>|matrix`). Cite in one
short form in the comment above the item: `// spec: docs/specs/<area>/<topic>.md#<heading>` (or `INV-<DOMAIN>-NNN`,
`ADR NNNN`, `T-NNN` for history, never a task's path); a test cites the rule it pins the same way. Every spec has a
`## Covers` section listing the code it governs. Specs stay spec-anchored: changing covered code updates the spec in
the same commit, or the message carries `Spec-unchanged: <why the spec still holds>` (the commit-msg hook checks).
