# Workspace changelog links

> **Status:** Built

The relay transport and other workspace changelogs now link dependency updates to their Git commits. Changesets uses the same link format for future releases. The [control cursors handoff](2026-11-27-control-cursors.md) records the original lint failure.

## Next

`pnpm lint` still fails in `@botzin/game`: two `@typescript-eslint/no-floating-promises` errors in
`src/shell/lobby/Lobby.tsx` (lines 191 and 469) on `main` at `aada4e5b`. The root, doc-link and other workspace lints
pass.
