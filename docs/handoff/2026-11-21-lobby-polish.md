# Pre-match lobby polish

> **Status:** Built

The pure lobby UI now uses translucent panels, a brushed-steel wordmark and team formation diagrams. The
[pre-match UI spec](../specs/ui/pre-match.md) records the layout and input behavior.

## What landed

- Dialogs capture pointer events inside the lobby overlay. The dock and mode dialog share `findMatchDisabled`.
  The container can set `privateDisabled` to block room creation and joining while preserving local practice.
- The nickname, invite and room-code inputs use ui-sdk's `onValueChange`. The dock announces service messages
  while the queue is idle.
- Lobby and recipe tests passed 40 of 40. Storybook passed 247 of 247. Both workspaces passed lint and typecheck.
  On the RTX 3070, Storybook accepted a room code and switched to Map Veto with a pointer click at 360 px.

## Open

The app container owns the eligibility flags. Repository-wide lint stopped at a pre-existing Markdown table error
in [cloud rendering](../modern-rendering/clouds.md).
