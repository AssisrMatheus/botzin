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

## Improving a recurring workflow

Botzin keeps the shared context for a porting task in Git. A maintainer can start from its ID, find the evidence
that justified the change and see which check would catch a regression. Keep the observation in the attempt log.
Once verified, put the conclusion on the page that owns it and link there from the handoff. This applies the shared
workflow model in Notion’s [A new shape for work](https://www.notion.com/a-new-shape-for-work).

When the same chore comes back, pick one past case and identify who needed the result, what triggered the work
and how they checked it. Try the smallest improvement on that case. For example, moving a task changes the
progress totals. The orchestrator can preview the [task counts](doc-links.md#task-counts) from the checkout
and compare the proposed table with the folders before publishing it. Another agent can repeat the check from
the same revision.

Use the next comparable task to judge the change. Did someone still have to correct the result, repeat the check
or explain the inputs? Fix the step where that happened. A new reminder in every brief has a continuing cost.
Expand automation when the saved work justifies maintaining it. Decisions about parity, exceptions and acceptable
appearance still go to the people and checks named in [validation](validation.md).

## Roles

- **Orchestrator:** the main session. It picks the task, runs or checks the oracle, records the result and moves the
  file. It does the work itself when the work shares its context, and delegates the rest
  ([Main loop first](#main-loop-first)).
- **Worker:** `re-analyst` or `re-explorer`, used for a self-contained piece of work. It makes one
  attempt on one task.
- **Validator:** a `re-architect` with fresh context. It checks a finished task against its spec and oracle and
  never validates work it did ([`validation.md`](validation.md)).
- **Oracle:** the check named in the task ([`validation.md`](validation.md)). It decides PASS or FAIL.
- **Escalation:** `re-architect`, for tasks at the retry cap and for tasks without an oracle.
- **User:** answers the questions in the task file. Only the user changes an invariant.

## Main loop first

> **Status:** Built (owner, 2026-11-17). Source: Anthropic, "Building agents: When to fold subagents into your main
> agent loop" (2026-10-22,
> [article](https://claude.com/resources/articles/building-agents-when-to-fold-subagents-into-your-main-agent-loop)).

A single agent with skills often beats a set of subagents on quality, cost and latency: one context holds the whole
problem, and nothing is lost in a handoff. Subagents still win for verification, parallel work and isolation. So the
main session does the work by default and delegates only where delegation wins.

**Do it in the main session** when the work shares its context:

- chained tasks on the same files or data, where one task's output feeds the next;
- anything that would need a long brief going out and a lossy summary coming back;
- small work that costs less to do than to brief and check.

**Delegate to a subagent** only when one of these holds:

1. **Context bloat.** A self-contained piece would flood the main context (a large sweep, a long investigation), or the
   main session is measurably degrading.
2. **Parallel, independent work** with a clean interface and its own oracle, whose context can be thrown away after (a
   Rust tool, a separate module, a lookup sweep).
3. **Fresh eyes or a different setup.** Black-box verification: the validator gets the diff, the spec, the oracle and
   the run records, never the implementer's conclusions. Also work that needs other tools or instructions (Codex).

**How to delegate:**

- **Split by context, never by problem type.** One worker owns one self-contained piece end to end. Never a chain of
  specialists passing a result along: each handoff loses fidelity.
- **A subagent is a tool.** The main session keeps the loop and the decisions. It writes a self-contained brief and
  checks the return against real data (the diff, the run records), never against the summary alone.
- **Every return has the same shape**, at most 8 lines:

  ```text
  STATUS: READY FOR VALIDATION | PARTIAL - <what remains> | BLOCKED - <what it needs>
  Changed: <paths>
  Checks: <command> -> PASS|FAIL (<run-record path>), one per line
  Spec: <pages updated> | unchanged: <why>
  Open: <questions, or none>
  ```

**Measure, change one thing at a time, keep what holds up.**

- The evaluation set is what the project already has: each task's oracle, the closing suites and the allocation gate.
  Run a check more than once before trusting a change, and look at which checks flipped, not only the total.
- Every Attempt log entry names who did the work, so a session can compare: attempts per task, first-pass validation,
  suites that flipped, wall time.
- Move one kind of work at a time between the main session and subagents. Keep delegating a kind of work only if doing
  it in the main session measurably does worse.

**Keep the main context lean with progressive disclosure.** Procedure lives in skills and rules live in specs, loaded
when needed. A prompt names them instead of restating them. When the main context grows long, write the handoff and
restart; files are the memory.

## The loop

The orchestrator's `/loop` prompt is [`orchestrator-prompt.md`](orchestrator-prompt.md); every command runs under
[`AGENTS.md`](../../AGENTS.md) "Jobs".

1. **Pick.** Choose an open task whose dependencies are done and whose oracle exists. Prefer the smallest scope
   and the strongest oracle. One task file has one writer at a time; parallel workers get disjoint tasks and paths.
2. **Brief.** When the task is delegated, give the worker the task file path, the invariants that apply, and the scope. The brief points at
   files instead of copying them. The worker reads the attempt log first and does not repeat a failed approach
   unchanged.
3. **Attempt.** The main session or the worker does the work and runs the oracle.
4. **Record.** Whoever did the work appends an entry to `## Attempt log` (naming "main loop" or the agent and model)
   and bumps `Attempts`. A worker that stops without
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
