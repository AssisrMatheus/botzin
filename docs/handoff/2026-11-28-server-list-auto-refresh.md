# Server list auto-refresh

> **Status:** Built (2026-11-28). Owner request: drop ATUALIZAR, keep the room list current on its own.

## Done

- `98fd6a00`: the Classic server list hides the original Update button (`ServerListMenuGui.queryServers();`) and moves
  Back into its slot at x 478, so the bar reads empty, empty, Back, Create, Play (`server-list-bar.ts`,
  [`classic-menu.md#control-layout`](../specs/ui/classic-menu.md#control-layout)).
- `session.ts` polls the channel list and global chat every 1.5 s only while the tab is visible, and refetches at once on
  `visibilitychange` to visible, window `focus` and `online`. The seated poll never pauses: it is the room heartbeat and
  the match-launch path
  ([`classic-directory.md#directory-and-room-membership`](../specs/networking/classic-directory.md#directory-and-room-membership)).
- `server-list-refresh.dom.test.tsx` pins the bar, the hidden-tab pause, the focus refetch and the seated poll. A
  mutation that removed the pause made it fail.

## Uncertain

- The new bar was not viewed in a browser; only the DOM test checks Back's position. The empty slot at x 382 shows the
  frame's bar art under it.
- The worktree used for the change had no full install, so its pre-commit typecheck failed; the diff was applied to the
  main checkout and committed there. Agent worktrees need `pnpm install` before they can commit.
