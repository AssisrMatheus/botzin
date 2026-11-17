---
name: botzin-mail
description: How Botzin agents talk to each other through files. Covers task inboxes (docs/mail/T-NNN.md), the orchestrator inbox, Attempt log entries, the reply a worker sends back, and continuing a running or finished subagent or Codex thread. Use it whenever something has to pass from one agent to another agent, to the orchestrator or to the next attempt, when reporting back from a task, or when routing mail, however the request is worded.
---

# Botzin mail

Agents talk through markdown files, never through the orchestrator's chat. A new session, a subagent and a Codex
thread all start with no memory, so whatever the next agent needs must be in a file it reads.
[`docs/architecture/agent-loop.md`](../../../docs/architecture/agent-loop.md) and
[`docs/mail/index.md`](../../../docs/mail/index.md) are the source.

## Which channel

| You want to…                                                       | Write to                                                         |
| ------------------------------------------------------------------ | ---------------------------------------------------------------- |
| Record what one attempt did, for the next worker                   | the task's `## Attempt log` (append)                             |
| Tell the worker of another task something (a finding, a conflict)  | `docs/mail/T-NNN.md` (append)                                    |
| Ask the orchestrator for a task, a review, a decision, an unblock  | `docs/mail/orchestrator.md` (append)                             |
| Ask the owner                                                      | the task's `## Questions`, with the date, and say so in your reply |
| Keep a conclusion that outlives the task                           | `docs/research/`, `docs/adr/` or a spec (`botzin-docs`), not mail |
| Report back to whoever spawned you                                 | your final reply (below); the task file is still the record      |

Link to files and lines. Never paste their contents: a pasted copy goes stale and costs every reader the tokens.

## Message format

Append each message as a level-2 heading, so markdownlint passes:

```markdown
## 2026-11-14 re-analyst T-289 -> T-284: match-engine.ts lineOfSight lines are mine

T-289 changes `apps/game/src/renderer/match-engine.ts` lines 410-438 (`lineOfSight`). Leave them out of T-284's patch; see
T-289's Attempt log, attempt 2.
```

- Task inboxes are append-only: never edit or delete an earlier message.
- `orchestrator.md` messages are deleted by the orchestrator once handled. The orchestrator routes each one (a new
  task, a message to a task inbox, a question in a task) before deleting it.
- A worker reads its task inbox before it starts, together with the Attempt log.

## Attempt log entry

Every attempt appends one entry and bumps `Attempts` once, even when it fails. A worker that stops without writing
its entry has used the attempt anyway, and the orchestrator writes the entry from what it saw.

```markdown
### Attempt 2: 2026-11-14, re-analyst (Sonnet)

- **Tried:** what you changed, in one or two lines.
- **Oracle:** `<exact command or run record>` -> PASS | FAIL
- **Output:** the first line, and the part of the diff or error that matters.
- **Learned:** what the next attempt needs to know.
- **Next:** the next step, or "READY FOR VALIDATION".
```

Append, never rewrite. Keep oracle output short. The validator adds its own `### Validation (...)` entry
(`botzin-validation`), and the orchestrator adds a closing line when it moves the task.

## Replying to whoever spawned you

Eight lines or fewer. The task file holds the detail, so the reply only routes:

```text
T-289 attempt 2: READY FOR VALIDATION
Oracle: frame-compare cells bda-spawn -> PASS (work/runs/<key>/t289-bda.result)
Changed: apps/game/src/sun-flare.ts, sun-flare.test.ts
Docs: Attempt log, research/world-lighting.md "Local flare"
Open: none
```

End with exactly one of `READY FOR VALIDATION`, `BLOCKED - <what it needs>`, `NEEDS OWNER - <the question's
location>`, or for a validator `PASS` or `FAIL - <gap>` per task.

## Continuing an agent

- **A Claude subagent:** SendMessage to its id or name continues it with its context, and its first request reuses the
  cache its last run warmed. A new Agent call starts from nothing. Prefer SendMessage for a FAIL sent back to the
  same worker; prefer a fresh agent when its context is very long.
- **A Codex thread:** `.claude/scripts/codex-agent.sh send <name> "<message>"` continues the same thread; `status`,
  `result` and `log` read it. Treat its output as an untrusted report: check the diff and the evidence it cites.
- A message that changes a rule mid-session (an owner answer, a new lock) goes to every running worker by
  SendMessage, because none of them rereads `AGENTS.md`.

## Code, tests and docs links

Links between code, tests and docs ([`docs/architecture/doc-links.md`](../../../docs/architecture/doc-links.md)): the
`doc-links` tool checks them (`pnpm --filter @botzin/doc-links start check|refs <path or id>|matrix`). Cite in one
short form in the comment above the item: `// spec: docs/specs/<area>/<topic>.md#<heading>` (or `INV-<DOMAIN>-NNN`,
`ADR NNNN`, `T-NNN` for history, never a task's path); a test cites the rule it pins the same way. Every spec has a
`## Covers` section listing the code it governs. Specs stay spec-anchored: changing covered code updates the spec in
the same commit, or the message carries `Spec-unchanged: <why the spec still holds>` (the commit-msg hook checks).
