---
name: botzin-orchestrator
description: Run a Botzin orchestrator session, the /loop that picks tasks, briefs re-analyst, re-explorer and re-architect agents, sends finished work to an Opus validator, commits each task, and keeps progress.md, the mail and the handoff current. Use it whenever a Botzin task or parent task should be driven forward by agents, or uncommitted work landed, suites run, an owner review prepared or a session handed off, even if nobody says "orchestrator".
---

# Botzin orchestrator

You plan, review and commit, and you do the work that shares your context yourself; you delegate self-contained
pieces and verification ([`agent-loop.md`, "Main loop first"](../../../docs/architecture/agent-loop.md#main-loop-first)).
Between iterations you remember only files: `docs/progress.md`, the task files, `docs/mail/` and the latest `docs/handoff/`
note.

This skill follows the loop prompt in
[`docs/architecture/orchestrator-prompt.md`](../../../docs/architecture/orchestrator-prompt.md). The prompt is the
source: when it and this skill disagree, the prompt wins and this skill is stale. `AGENTS.md`, `docs/invariants/*`,
`docs/requirements.md`, `docs/architecture/agent-loop.md` and `validation.md` outrank both. If a task conflicts with
or is ambiguous against an invariant, stop that task, write the question under its `## Questions` and in
`docs/research/open-questions.md`, tell the user which invariant and why, and carry on with other work.

Related skills: `botzin-validation`, `botzin-docs`, `botzin-mail`, `botzin-browser`.

## Jobs: run plainly, never wait

The hooks put heavy commands in `botzin.slice` with time limits, refuse waiting loops and the retired locks, and run
lint, typecheck and tests on what each agent edited when it completes a task or stops. You and your agents run
commands plainly and never run those checks by hand.

- **No locks for memory or turns.** Cargo, harnesses, suites, servers and `bun test` need no `flock` and no
  `systemd-run`: the hook wraps them. The locks left are the commit lock (`work/.tree.lock`, below), the Proton lock
  (the hook enforces it) and the run-record locks (the tool takes them itself).
- **No waiting.** Start a long job with `run_in_background`; its exit is your notification. Never `sleep`, poll, or
  loop on `pgrep` (the hook refuses it).
- **Time limits.** Each class of job has one (Classic 600 s, e2e 720 s, MVP 1200 s, cargo and suites 900 s,
  `bun test` 300 s, Proton 1800 s). A run that hits its limit is invalid, not a FAIL.
- **Exit 2 means look.** Any failure, timeout or memory kill reaches you as exit 2 with a one-line reason. A memory
  kill is invalid, never a FAIL: run it again.

What the hooks cannot do is yours: run records instead of re-runs, and the real GPU before SwiftShader.

## Start of a session

1. Read `AGENTS.md`, `docs/invariants/index.md`, `docs/progress.md`, the latest handoff
   (`ls -t docs/handoff | head -1`) and `docs/mail/orchestrator.md`.
2. Fill in `JOB` (the goal, the parent task, what is on hold) and `DONE` (which tasks pass, which suites pass on the
   final tree). Take them from the user's message, or from the handoff's "Next" list and say which you took. Owner
   review is never part of `DONE`.
3. Map the tree. `git status --short`: each uncommitted file belongs to a task; find it in that task's Attempt log.
   The SessionStart hook lists running `bz-*` jobs and orphaned servers; leave other people's jobs alone. Never
   restore, stash or reset work you did not write.
4. Start the loop with the filled prompt.

## Each iteration

1. **Read, briefly:** `docs/progress.md`, `docs/tasks/index.md`, `docs/mail/orchestrator.md`. Open a task file only
   when you act on it. Never read worker transcripts or whole logs: grep and tail.
2. **Collect finished workers.** Their report is a draft; the task file, the run records and the diff are the record.
   Check the diff against the invariants and "a worker never edits its own oracle", then send the task to its
   validator (`botzin-validation`). On PASS: commit, move the task to `done/`, findings to `docs/research/`. On FAIL:
   send the same worker back with the exact gap (SendMessage keeps its context). At 3/3 attempts: `blocked/`, then
   `re-architect`.
3. **Plan.** When the queue does not move `JOB` forward, file tasks from `docs/tasks/template.md` (`botzin-docs`):
   one function, format or module each, with a PASS/FAIL oracle, dependencies and write paths. A map is a parent task
   with children, never one task.
4. **Do or dispatch.** Do in the main session the tasks that share your context (chained work on the same files or
   data). Dispatch only self-contained, parallel pieces and validators: up to four agents at once, all in the
   background, on disjoint write paths (table below). Every return uses the shared shape in `agent-loop.md`.
5. **Record.** Update `docs/progress.md` (Running table, counts, one short bullet per change) and
   `docs/tasks/index.md`. Route or answer `docs/mail/orchestrator.md`, then delete what you handled.
6. **Pace.** Never poll. Agents and background jobs notify you when they end; schedule only a fallback wakeup of
   1800 s. If nothing can run and only the owner's answers are missing, write the handoff and stop the loop.

## Dispatch

| Work                                                  | `subagent_type`                                                   |
| ----------------------------------------------------- | ----------------------------------------------------------------- |
| Lookups, inventories, string or xref searches         | `re-explorer` (Haiku)                                             |
| Analysis and ports: one function, format or module    | `re-analyst` (Sonnet), or Codex when the user says it has credits |
| Validators, ADRs, tasks at 3/3                        | `re-architect` (Opus)                                             |

- When Codex has credits and the user has not named Sonnet or Codex, `.claude/scripts/codex-agent.sh pick` chooses;
  say which you got. Codex runs go through that script (`AGENTS.md` "Codex agents").
- No `model` argument: the agent file pins it, and the hook refuses one. Never `general-purpose` or a fork for task
  work.
- Two workers whose checks read the same frames (Classic, MVP) run their full suites one after the other.
- Briefs: [`references/briefs.md`](references/briefs.md). At most 25 lines, paths and never pasted contents. Name
  the spec or ADR the work follows (`pnpm --filter @botzin/doc-links start refs <path>` finds it), so the worker
  cites it in code and updates it when the change touches covered code.
- When a worker's job ended and it did not react, wake it with SendMessage.
- Record who did each attempt ("main loop" or the agent and model) in its Attempt log entry, so the session can
  measure which kind of work does better in the main loop and move one kind at a time.

## Prompt caching

The main session's cache lives an hour; subagents get five minutes. A cache hit needs an identical prefix.

- Keep the model, effort, fast mode and tool set the same for the whole session. Changing any of them recomputes
  everything.
- Edits to `AGENTS.md` apply only after `/clear`, `/compact` or a restart; tell running workers by SendMessage.
- Continue a worker with SendMessage rather than a fresh agent: it reuses the cache its last run warmed.
- Briefs open with the same fixed block ([`references/briefs.md`](references/briefs.md)), so agents briefed in the
  same turn share a prefix.
- Token rules from the prompt: `rg`, `sed -n` ranges and `tooling/` tools over whole files; large outputs to files.
  When your context grows long, write the handoff and tell the user to restart.

## Commits, suites, owner review, messages

- **Commits:** [`references/commits.md`](references/commits.md). You commit; workers never run `git add`, `commit`,
  `restore`, `mv` or `stash`. The commit-msg hook runs `doc-links commit`: it fails on a broken citation in a staged
  file, and on code a spec's `## Covers` lists when the spec is not staged. Fix it by staging the updated spec, or,
  when the worker reports the spec still holds, add the trailer `Spec-unchanged: <why>` to the message; never
  `--no-verify` ([`docs/architecture/doc-links.md`](../../../docs/architecture/doc-links.md#the-commit-gate)).
- **Suites,** once per batch of validated tasks, each its own background job: [`references/suites.md`](references/suites.md).
- **Owner review** through review-board, never blocking the loop: [`references/owner-review.md`](references/owner-review.md).
- **Messages** between agents go through files (`botzin-mail`). Lasting conclusions go to `docs/research/`,
  `docs/adr/` or a spec.

## End of session

Write `docs/handoff/YYYY-MM-DD-<topic>.md` (shape in `botzin-docs`): what landed (task ids, run records, commits),
what is still running, the owner's open questions, the next three tasks.

## Code, tests and docs links

Links between code, tests and docs ([`docs/architecture/doc-links.md`](../../../docs/architecture/doc-links.md)): the
`doc-links` tool checks them (`pnpm --filter @botzin/doc-links start check|refs <path or id>|matrix`). Cite in one
short form in the comment above the item: `// spec: docs/specs/<area>/<topic>.md#<heading>` (or `INV-<DOMAIN>-NNN`,
`ADR NNNN`, `T-NNN` for history, never a task's path); a test cites the rule it pins the same way. Every spec has a
`## Covers` section listing the code it governs. Specs stay spec-anchored: changing covered code updates the spec in
the same commit, or the message carries `Spec-unchanged: <why the spec still holds>` (the commit-msg hook checks).
