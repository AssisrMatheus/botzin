# Agent loop

> **Status:** Partial. The loop runs by hand from the main session; a script that drives it is planned.

How agents hand work to each other. Messages are markdown files under `docs/`, not chat. A new session, a
subagent or a Codex thread starts with no memory of earlier turns. Whatever the next attempt needs has to be in a
file it reads.

## Mailboxes

| File                            | Carries                                                                                  | Written by                     |
| ------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------ |
| `tasks/<state>/T-NNN-*.md`      | One task's brief, its oracle, the attempt log, and open questions for the user           | Orchestrator, worker, reviewer |
| `handoff/YYYY-MM-DD-<topic>.md` | One session's summary: what was done, what's next, what's uncertain                      | Orchestrator, at session end   |
| `research/*.md`                 | Durable findings with evidence, once an oracle has passed                                | Worker, when the task is done  |
| `progress.md`                   | Counts and goal status                                                                   | Orchestrator                   |
| `mail/T-NNN.md`                 | One task's append-only inbox; its worker reads it first                                  | Any agent                      |
| `mail/orchestrator.md`          | Requests to the orchestrator; deleted once handled ([`mail/index.md`](../mail/index.md)) | Any agent                      |

The task file is the main channel. A subagent's final report is a draft. What counts is what lands in the task file.

## Roles

- **Orchestrator:** the main session. It picks the task, briefs the worker, runs or checks the oracle, records the
  result and moves the file. It does not do the worker's analysis itself.
- **Worker:** `re-analyst` (Sonnet or Codex) or `re-explorer`. It makes one attempt on one task.
- **Oracle:** the check named in the task ([`validation.md`](validation.md)). It decides PASS or FAIL.
- **Escalation:** `re-architect`, for tasks at the retry cap and for tasks without an oracle.
- **User:** answers the questions in the task file. Only the user changes an invariant.

## The loop

The orchestrator's `/loop` prompt is [`orchestrator-prompt.md`](orchestrator-prompt.md); every command runs under
[`AGENTS.md`](../../AGENTS.md) "Jobs".

1. **Pick.** Choose an open task whose dependencies are done and whose oracle exists. Prefer the smallest scope
   and the strongest oracle. One task file has one writer at a time; parallel workers get disjoint tasks and paths.
2. **Brief.** Give the worker the task file path, the invariants that apply, and the scope. The brief points at
   files instead of copying them. The worker reads the attempt log first and does not repeat a failed approach
   unchanged.
3. **Attempt.** The worker does the work and runs the oracle itself.
4. **Record.** The worker appends an entry to `## Attempt log` and bumps `Attempts`. A worker that stops without
   writing its entry has used up the attempt anyway. The orchestrator writes the entry from what it saw.
5. **Verify.** The orchestrator re-runs the oracle, or reads its recorded output, and checks the diff against the
   rules in [Protecting the oracle](validation.md#protecting-the-oracle).
6. **Decide.**
   - **PASS:** tick "Done when" from the oracle output, move findings to `research/`, move the task to `done/`,
     update `progress.md`.
   - **FAIL, under the cap:** go back to step 2 with a fresh worker. The log is its memory.
   - **FAIL at 3/3:** move the task to `blocked/`. `re-architect` reads the log, writes an approach (often a better
     oracle or a smaller task) in the file, and moves it back to `open/`.
   - **Needs the user:** add the question under `## Questions`, mention it in the handoff, and pick another task.
7. **Hand off.** At the end of the session, write the handoff note.

## Attempt log entry

Append, never rewrite. Keep oracle output short: the first line and the part of the diff that matters. An example
(the tool path is illustrative):

```markdown
### Attempt 2: 2026-10-31, re-analyst (Sonnet)

- **Tried:** read the DTS mesh section as 16-bit indices after the vertex block.
- **Oracle:** `bun tooling/dts-check/check.ts work/assets/shapes` → FAIL
- **Output:** `player.dts: mesh 3 primitive 0 expected 412 indices, read 206`
- **Learned:** index count is a 32-bit field; the 16-bit read halves it.
- **Next:** re-read the count as u32 and re-run on all shapes.
```

## Writing tooling for the loop

Work spent on tooling pays off more than work spent on the prompt. When a worker keeps making the same mistake,
fix the check or the tool so the mistake gives a clear message or can't happen: a precise oracle error, a guard
in a script, a missing input listed by name. Don't add another line to the brief.
