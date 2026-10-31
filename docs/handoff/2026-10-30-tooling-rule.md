# 2026-10-30: Tooling-first rule

## Done

- New rule: prefer a reusable tool under `tooling/` over a direct `python`/`bash` call when a task runs more than
  once. Written in `best-practices/tooling-scripts.md`, with an output contract for agent-readable markdown output.
- New registry `tooling/index.md` (table of tools plus a usage block per tool). Linked from `AGENTS.md`,
  `docs/index.md`, `best-practices/index.md` and `architecture/workspaces.md`. Removed `tooling/.gitkeep`.

## Next

The first oracle script (see the validation-loop note) is the first tool to register.

## Uncertain

- Nothing enforces that a new tooling workspace has an index row. A lint or test check could.
