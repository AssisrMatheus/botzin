# 2026-10-30: Validation and the agent loop

## Done

- Read two write-ups on agent-driven decompilation (momo5502, 2026-10-09; Chris Lewis) and turned their lessons
  into docs. A reviewer agent is not a check, a strict pass/fail oracle makes cheaper models useful, agents game
  the check, and tooling beats prompting.
- New pages: `architecture/validation.md` (oracles, their strength, protecting them, model routing) and
  `architecture/agent-loop.md` (task files as the message channel, the pick → brief → attempt → record → verify
  loop, attempt-log format).
- The task template now has `Oracle`, `Questions` and `Attempt log`. Every open task now names a proposed oracle.
  Routing added to `AGENTS.md`, `docs/index.md` and `architecture/index.md`. Glossary has a Process section.
  `re-analyst` and `re-architect` are updated in both `.claude/` and `.codex/`.

## Next

Start the first task in the loop (T-001). Write an oracle script under `tooling/` once there is code to check.

## Uncertain

- The oracles proposed for T-001 to T-010 are drafts. The owner of each task should confirm or tighten them.
- Whether a DSO compiler matching the original version exists (T-002, T-003). Without one, the T-003 oracle falls
  back to "decompiled scripts run in the engine".
- The planned hash check that protects oracle scripts is not built yet.
