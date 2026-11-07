# Reverse engineering

> **Status:** Built

How we analyse the original game. The aim is a functional port (ADR 0001): we recover behaviour and reimplement it
on top of the open-source engine. We don't aim for a byte-matching decompilation.

## Evidence

- **Every claim about the original game cites evidence:** a virtual address (`0x00401234` in `botzin.gll`), a file
  offset, a string, a script path, an OpenMASE source line, or a reproducible in-game observation.
- **Unverified claims are labelled `HYPOTHESIS`.** A hypothesis never reaches code without a task to verify it.
- **Engine first.** Before analysing a function or script, check whether it is stock Torque. If it is, link to the
  engine source and move on. Our effort goes into Botzin-specific code.

## Process

- **One task, one function or one format.** Keep a subagent's scope narrow.
- **Every task has an oracle**, and done means it passes. A reviewer's approval or a worker's explanation is not
  an oracle ([`validation.md`](validation.md)).
- **Work runs in the agent loop:** pick, brief, attempt, record, verify. Each attempt is logged in the task file,
  which carries all state between agents ([`agent-loop.md`](agent-loop.md)).
- **Retry cap.** After 3 failed attempts on the same task, move it to `tasks/blocked/` with notes on what was tried,
  and escalate to the `re-architect` agent.
- **When a task is done:** move its file to `tasks/done/`, update `progress.md`, add new terms to `glossary.md`, and
  record any hard-to-reverse decision as an ADR.
- **End every session** with `handoff/YYYY-MM-DD-<topic>.md`: what was done, what's next, what's uncertain.

## Safety

- Original and dumped binaries run directly on Windows and only inside the Wine prefix elsewhere (INV-ORIGINALS-004). On Linux, prefer Proton through Lutris (`umu-run` with GE-Proton or UMU-Proton; installed:
  `/usr/bin/lutris`, `/usr/bin/umu-run`, GE-Proton 10/11 under `~/.steam/steam/compatibilitytools.d`) over plain Wine.
- Copy files out of `vendor/` into their own new directory under `work/` before analysing them
  (INV-ORIGINALS-001).
- Scripts we write live in `tooling/`. Pass `work/` paths to them as arguments, and run Python that reads dumps with
  `python3 -I`, so nothing in a dump directory can be imported or executed.

## Agents and models

| Work                                                                               | Agent (`.claude/agents/`) | Model  |
| ---------------------------------------------------------------------------------- | ------------------------- | ------ |
| Searching files, strings and xrefs; summarising Ghidra output; inventorying assets | `re-explorer`             | Haiku  |
| Analysing one function, script or file format; writing loaders and ports           | `re-analyst`              | Sonnet |
| Architecture, engine/game boundaries, ADRs, tasks blocked after 3 attempts         | `re-architect`            | Opus   |

With a strong oracle, the cheaper agent does the bulk of the work; Opus is for designing oracles and for what is
left after the retry cap ([`validation.md`](validation.md#models)).

## Sources for implementation

Owner rule (2026-10-30): ported rules, values and behaviour come only from the original game's scripts, data and
engine code, cited as `script:` or `bin:` evidence. Descriptions of how the game plays (`research/gameplay-owner.md`)
and recorded observations guide the search and serve as validation; they are never the source of an implementation.
Once a rule is ported and its parity oracle passes, the ported code and its parity tests (with their links to the
original's evidence) are the source of truth for every later task; owner descriptions never override them.

Evidence order (owner, 2026-10-30): decompiled code and data first; memory reads from the running original (golden
traces) to validate; screenshot comparison last, only for questions code and memory cannot answer (visual parity).
Keep game launches few and batched.

## Capturing from the running original

Owner (2026-10-30): writing the running game's memory and code, and patching working copies under `work/`, is
allowed and valid for identifying, troubleshooting, debugging and making captures reproducible. Agents choose the
best method for the problem. Originals under `vendor/` stay untouched (INV-ORIGINALS-001). When a run is used as
evidence, its provenance lists every memory write and code patch (address, bytes or value, tick, reason), so readers
know what the original would have done unaided.

## Rewriting ported code

Owner rule, 2026-11-07: the port is not a transliteration. Ported code may be rewritten for performance, parallelism,
modularity and reusability (data-oriented layouts, batching, GPU work, shared modules), as long as the original's
logic stays intact and deterministic: the same rules, values and order of effects, and equal outputs for equal inputs
on every platform. A rewrite keeps the citations of the code it replaces and passes the same parity tests; a change in
any result is a bug, not an improvement.
