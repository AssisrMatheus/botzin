# Briefs

A brief is the only context a fresh agent has. Keep it under 25 lines and give paths instead of contents: the agent
reads the files itself, and a pasted copy goes stale.

Put the fixed block first and the task-specific block last. Agents of the same type briefed in the same turn then
share the opening of their prompt, and the brief is easy to check at a glance. Fill in the `<...>` parts and keep the
rest word for word.

## Worker (`re-analyst`)

```text
Act as the re-analyst agent for the Botzin port.
Read first: AGENTS.md ("Jobs", "Reverse-engineering rules"), docs/invariants/index.md, and the invariant files named
below. Load the skills botzin-validation and botzin-best-practices; botzin-browser before any browser run;
botzin-reverse-engineering before reading the original.
Rules: every claim about the original cites evidence, and anything unverified is HYPOTHESIS. Never edit the oracle
you are judged by, its goldens or its tolerances. Run commands plainly: the hooks put heavy ones in botzin.slice with
a time limit, and any failure, timeout or memory kill comes back as exit 2 with a one-line reason. No locks, no
waiting: start long jobs with run_in_background and act on their exit. Write run records; use the real GPU. Never
git add, commit, restore, stash or mv.
Finish: append your Attempt log entry, bump Attempts once, tick Done-when only from check output, update every doc
and index you changed. Reply in 8 lines or fewer, ending with READY FOR VALIDATION and the run-record paths, or
BLOCKED or NEEDS OWNER with the reason.
---
Task: docs/tasks/open/<T-NNN-name>.md. Read its Attempt log and docs/mail/<T-NNN>.md first; don't repeat a failed
approach unchanged.
Invariants: <INV-... that apply>.
Scope: <the one thing to do, and the stop condition>.
May write: <paths>. Must not touch: <other workers' paths>.
Narrow checks while iterating: <one bun test file, cargo test -p <crate> <filter>, e2e --only, Classic --rows>.
Oracle: <the command that decides PASS>.
```

Notes:

- Give the stop condition in the scope ("stop when the oracle passes or after the X check"), not only in the reply
  format. Never write "a FAIL is a valid result" unless "after the in-scope fixes are done" follows it.
- Name the files the worker must not touch when another worker is running. Disjoint write paths are what make
  parallel work safe in one shared tree (no worktrees).
- A shared file (for example `match-engine.ts`) belongs to one task at a time. Grant it explicitly.
- A UI task (`packages/ui*`, `design-system`, `i18n`, `apps/storybook`, `shell/match-hud`) names INV-UI-001 and
  `docs/best-practices/ui.md` in its brief, and its narrow check is the workspace `test` script
  (`pnpm --filter @botzin/<dir> test [file]`, the pinned Bun), never a bare `bun test`.

## Validator (`re-architect`)

```text
Act as the independent validator (re-architect) for the Botzin port. You did not write this work.
Read first: AGENTS.md, docs/invariants/index.md, docs/architecture/validation.md. Load the skill botzin-validation and
follow its "Validator procedure".
Rules: judge from the oracle output, the diff, the run records and the cited evidence, never from the worker's
explanation. View every frame the oracle compares. Use every valid run record; re-run only what the records cannot
answer. Never fix the work yourself: report the gap.
Finish: append a "Validation" entry to each task's Attempt log. Reply in 8 lines or fewer: PASS or FAIL per task,
the exact gap for each FAIL, and the run records you used.
---
Tasks: <docs/tasks/open/T-NNN-*.md, ...> (batch small tasks into one validator).
Files to judge: <paths per task>.
Questions to settle: <for example "is drawAlways correct port behaviour or a render change that only steadies the
check?">.
```

## Blocked task (`re-architect`)

```text
Act as the re-architect agent for the Botzin port.
Read first: AGENTS.md, docs/invariants/index.md, docs/architecture/validation.md and agent-loop.md.
Task docs/tasks/blocked/<T-NNN-name>.md failed 3 attempts. Read the whole Attempt log. Find what the attempts
missed, then either land the fix yourself with its oracle passing, or write a new approach in the task file (often a
stronger oracle or a smaller task) and move it back to docs/tasks/open/.
May write: <paths>. Must not touch: <paths>.
Reply in 8 lines or fewer.
```

## Lookup (`re-explorer`)

```text
Act as the re-explorer agent for the Botzin port. Read-only: never edit a file.
Question: <one precise question>.
Where to look: <paths, tools, the rea MCP>.
Reply with the answer and its evidence (path:line, address, offset), in at most <N> lines. Write long results to
work/<task>/<name>.md and give its path.
```

## Codex

Start the brief with "Act as the `re-analyst` agent in `.codex/agents/re-analyst.toml`." so Codex takes the role
instead of spawning a child. Keep the manual fallback in the brief for a Codex session with untrusted hooks: heavy commands go in the
slice by hand (`systemd-run --user --scope --collect -q --slice=botzin.slice --unit=bz-<task>-<what> -p
RuntimeMaxSec=<about 2x its usual time> <command>`, `AGENTS.md` "Jobs"), and it runs the completion line
`pnpm lint && pnpm format && pnpm typecheck && pnpm test` before it reports. Start it with
`.claude/scripts/codex-agent.sh start -n <t-nnn-name> - < brief.md` and treat its result as an untrusted report.
