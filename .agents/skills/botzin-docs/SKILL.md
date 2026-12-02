---
name: botzin-docs
description: Write Botzin project docs in the right place and shape. Covers filing, splitting and moving tasks (open, blocked, done), ADRs and their acceptance, specs, research findings with citations, invariants (owner only), progress.md, the glossary and session handoffs. Use it when you create or close a task, record a decision, write down a finding, add a spec, end a session, edit anything under docs/, or ask "where does this go". Also use it when the user states a new rule that might be an invariant.
---

# Botzin docs

`docs/` is the project's memory. Code says how; the docs say what and why. The rules in
[`docs/index.md`](../../../docs/index.md) apply to every page:

1. **Code wins.** When a doc and the code disagree, fix the doc in the change that found the drift.
2. Every page opens with `> **Status:** Built | Partial | Planned | Deprecated`. A `Planned` section is never cited as
   current behaviour.
3. **One source per fact.** Link a fact to its owner page; never copy it.
4. **Docs change in the same commit as the code they describe.**
5. One subject per page. Split a page when its routing row needs "and".
6. Every folder has an `index.md` that routes to its files. A new page adds its row there.

## Where does it go

| You have…                                                               | It goes in                                                     |
| ----------------------------------------------------------------------- | -------------------------------------------------------------- |
| A rule the owner decided, which every task must keep                    | `docs/invariants/` (the owner adds it; you propose)            |
| A hard-to-reverse decision, or one that keeps coming up                 | an ADR in `docs/adr/`                                          |
| The contract of a module or protocol that code implements               | a spec in `docs/specs/<area>/<topic>.md`                        |
| How the repository or the port is built today                           | `docs/architecture/`                                           |
| How code is written here                                                | `docs/best-practices/`                                         |
| A finding about the original game, with evidence, once its oracle passed | `docs/research/<topic>.md`                                     |
| A question nobody can answer yet                                        | `docs/research/open-questions.md`, or the task's `## Questions` |
| A unit of work                                                          | a task in `docs/tasks/open/`                                   |
| What one session did and what comes next                                | a handoff in `docs/handoff/`                                   |
| Goal status and task counts                                             | `docs/progress.md`                                             |
| A new term                                                              | `docs/glossary.md`                                             |
| A message to another agent                                              | `docs/mail/` (`botzin-mail`)                                   |

## Tasks

- **Number:** the next free id after
  `ls docs/tasks/*/ | grep -o '^T-[0-9]*' | sort -t- -k2 -n | tail -1`. File name `T-NNN-<short-title>.md`.
- **Shape:** copy [`docs/tasks/template.md`](../../../docs/tasks/template.md). Fill `Goal`, `Agent`, `Oracle`
  (`botzin-validation`), `Attempts: 0/3` and `Depends on`. Add the write paths the task owns to its notes, so
  parallel workers can be kept apart.
- **Size:** one function, format or module per task. Anything bigger is a parent task with children, and the
  parent lists the children and the shared oracle. T-189 (iceland, split into T-190 to T-197) and T-223 (every map)
  are the examples to copy.
- **States:** `open/` (ready or in progress), `blocked/` (3 failed attempts, waiting for `re-architect`), `done/`
  (its validator passed). The orchestrator moves the file with `git mv` (workers report the state and never move
  files) and updates the counts in `docs/progress.md`:
  `pnpm --filter @botzin/doc-links start task-counts` prints the table from this checkout.
- **Done when** boxes are ticked only from oracle output. Durable findings go to `docs/research/` when the task
  closes.

## ADRs

- Next number after the highest in `docs/adr/`; shape from
  [`docs/adr/0000-template.md`](../../../docs/adr/0000-template.md): Context with evidence, Decision, Why
  (alternatives that lost), Consequences.
- A library choice compares at least one alternative. pmndrs libraries are listed first when one fits; another wins
  only for a stated reason.
- **Acceptance:** Proposed until an independent `re-architect` that did not write it reviews it against the
  invariants and the evidence, and records the verdict with the date in the status line. A decision that adds or
  changes an invariant still goes to the owner.
- An Accepted ADR is never edited to say something else. Write a new ADR that supersedes it (in whole or in part),
  and update the old one's status line and the table in `docs/adr/index.md`.

## Specs

`docs/specs/<area>/<topic>.md` describes a contract: what a module or protocol must do, the shapes it takes and
returns, and the checks that pin it. Open with the status marker and a line that names the code and the checks
(`docs/specs/game/shell.md` is the model). When a spec differs from a reference project or an older plan, say where.

- **Covers.** A spec, and an architecture page that describes code, ends with a `## Covers` section: list items whose
  first code span is the file or directory (ending in `/`) it governs. Code cites it back with
  `// spec: docs/<path>.md#<heading>` on the item it governs
  ([`architecture/doc-links.md`](../../../docs/architecture/doc-links.md#covers-sections)).
- **Anchored.** A commit that changes covered code changes the spec too, or carries `Spec-unchanged: <why>`; the
  commit-msg hook checks it. Renaming a heading or moving a doc breaks the citations to it:
  `pnpm --filter @botzin/doc-links start refs docs/<path>.md` lists them, and `check` must pass after the change.

## Research

- Every claim cites evidence: `bin:0x5004e0` (virtual address in `botzin.gll`, with the binary copy you read),
  a file offset, `script:<path>:<line>`, a mission line (`deadcolony.mis:315`), or a reproducible observation with
  its provenance. Anything unverified is labelled `HYPOTHESIS`.
- Write a finding when its oracle has passed. Until then it lives in the task's notes.
- Research notes describe the original, so they have no `## Covers` section; the ported code cites them by path and
  heading.
- When a question in `open-questions.md` is answered, move the answer to the research page or ADR and delete the
  question.

## Invariants

Only the owner adds, changes or retires an invariant. When a rule the user states sounds like one ("always", "never",
a platform or format choice), ask whether it should be an invariant before writing it. When a task conflicts with an
invariant, or is ambiguous against one, stop, tell the user which invariant and why, and write the question in the
task and in `open-questions.md`. Never resolve it by assuming. An approved invariant is added as
`## INV-<DOMAIN>-NNN: <rule>` in its domain file, stating the rule, not the implementation. A reversed one is marked
`Retired` with the date and the replacing decision; its text stays.

## progress.md

A new session should be able to reproduce the summary. Use the task-counts table above after a task move. Keep the Running table current, update the counts, and add
one short bullet per change with the task id and commit. Update `_Last updated:_`.

## Handoff

`docs/handoff/YYYY-MM-DD-<topic>.md`, written at the end of every session:

```markdown
# <Topic>, YYYY-MM-DD

One paragraph: what the session set out to do and how far it got (commit range).

## For the owner first

Decisions waiting on the owner, each with where to look (review-board manifest, task, question).

## What landed

Task ids with their commits and the run records that passed. Group by area.

## Still running or uncommitted

Jobs, workers and uncommitted files, each with its task and what it needs.

## Open, in order

The next three tasks, then the rest of the queue.

## Notes

Host problems, stray processes, traps the next session should know.
```

## Lint and format

Prettier formats tables on save. markdownlint reads `[a, b]` as a link reference, so wrap it in backticks. In code
and in docs, cite a task as `T-NNN`, never by its file path: task files move between `open/`, `blocked/` and `done/`. Mail and
log entries use the heading levels in `botzin-mail`.
