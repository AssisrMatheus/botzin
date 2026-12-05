# Pre-match lobby UI

> **Status:** Parked outside the player-facing game. Pure, presentational Solid 2 pre-match lobby UI in `packages/ui/src/lobby/`, localized in
> `packages/i18n` (`en`, `pt-BR`), with CSF Next stories in `apps/storybook/src/stories/ui/lobby/`.

The pre-match landing overlay sits transparently over the async WebGPU 3D lineup scene. Its centre stays open and
non-blocking (`pointer-events-none`) so the 3D bot showcase remains unobstructed; interactive surfaces anchor to the
four corners (`pointer-events-auto`) with translucent slate, brushed-steel identity, azure display, and yellow
Botzin cues drawn from semantic `@botzin/design-system` tokens. Modal backdrops and panels capture pointer input
over the non-interactive overlay.

## Design principles

- **Pure & controlled.** Every lobby component accepts typed state and callback props so the parent container in
  `apps/game` owns matchmaking, party, customization, and settings state. No component imports a bus, store, or app
  module, and no component fabricates production data (empty lists, missing MOTD, or unranked players render cleanly).
- **ui-sdk primitives.** Modals and the right-sliding settings drawer use `@ui-sdk/solid/dialog` (focus trapping,
  Escape dismissal, focus restoration), mode selection uses `@ui-sdk/solid/tabs` and multi-select `@ui-sdk/solid/toggle`
  (`ToggleGroup multiple`), and settings controls use `@ui-sdk/solid/switch` and `@ui-sdk/solid/slider`. Focus
  restoration and roving keyboard navigation leave every surface ready for future controller/gamepad bindings.
- **Minimal copy & full localization.** Every visible label and ARIA name resolves through `MessagesContext` and
  `resolveText` from `@botzin/i18n` (`port_lobby_*` keys in `en` and `pt-BR`).
- **Tactile polish.** Interactive buttons use subtle press feedback (`active:scale-[0.97]`), fast `ease-pui-out-quint`
  transitions on compositor properties (`transform`, `opacity`), and `@media (prefers-reduced-motion: reduce)` safety.

## Components and entries

| Entry                                   | Component(s)                                                                                                            | Role                                                                                                                                                                                                                                                            |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@botzin/ui/lobby`                      | Shared types (`LobbyOverlayProps`, `LobbyMatchMode`, `LobbyPlayerProfile`, `LobbyQueueStatus`, `LobbySettingsValue`, …) | Typed contract for containers                                                                                                                                                                                                                                   |
| `@botzin/ui/lobby/motd-card`            | `LobbyMotdCard`                                                                                                         | Optional upper-left bulletin card over transparent scrim; renders nothing when `motd` is absent                                                                                                                                                                 |
| `@botzin/ui/lobby/profile-banner`       | `LobbyProfileBanner`                                                                                                    | Lower-left player plate (nickname, points, world rank, optional party badges and Leave Party action) opening Customization, plus Invite trigger                                                                                                                 |
| `@botzin/ui/lobby/invite-banner`        | `LobbyInviteBanner`                                                                                                     | Incoming party invite toast/card(s) with Accept and Decline callbacks                                                                                                                                                                                           |
| `@botzin/ui/lobby/play-dock`            | `LobbyPlayDock`                                                                                                         | Lower-right selected mode chips, Modes trigger, and yellow metallic Find Match / live Queue Status & Cancel dock                                                                                                                                                |
| `@botzin/ui/lobby/customization-dialog` | `LobbyCustomizationDialog`                                                                                              | Dialog for editing nickname and selecting Bot, Idle pose, and optional showcase Weapon                                                                                                                                                                          |
| `@botzin/ui/lobby/invite-dialog`        | `LobbyInviteDialog`                                                                                                     | Dialog for inviting by nickname or from the online player list, plus current party roster and Leave Party action                                                                                                                                                |
| `@botzin/ui/lobby/mode-dialog`          | `LobbyModeDialog`                                                                                                       | Tabbed dialog: multi-select `1x1`/`2x2`/`3x3` queues, Map Veto grid with remaining veto budget, and Private tab with size/map pickers, `onCreatePrivateRoom(size, map)`, copy-friendly room code, `onCancelMatch`, `onJoinPrivateRoom(code)`, and `onPlayLocal` |
| `@botzin/ui/lobby/settings-drawer`      | `LobbySettingsDrawer`, `LobbySettingsButton`                                                                            | Right-sliding graphics and audio drawer and its reusable localized Settings trigger                                                                                                                                                                             |
| `@botzin/ui/lobby/overlay`              | `LobbyOverlay`                                                                                                          | Full responsive transparent landing overlay composing all four corners and controlled dialogs/drawer                                                                                                                                                            |

## Layout

- **Top-left:** Botzin metallic identity badge + optional `LobbyMotdCard`.
- **Top-right:** Always-reachable Settings button + incoming `LobbyInviteBanner` stack.
- **Center:** Open and `pointer-events-none` over the WebGPU lineup.
- **Bottom-left:** `LobbyProfileBanner` (click opens customization) + Invite trigger.
- **Bottom-right:** `LobbyPlayDock` (selected modes + Find Match / Cancel & real queue status).
- **Responsive:** Stacks cleanly on narrow viewports without overlapping the center showcase or clipping controls.

Customization, Invite, and Match Modes each offer Settings in their header. The drawer joins the active dialog's
ui-sdk stack. Dismissing the drawer preserves the dialog and restores focus to its Settings button.

Matchmaking cards show opposite formations in the Botzin team colors, with one marker per player on each side.
Map cards show the host-supplied `LobbyMapOption.previewUrl` above the map name. Missing or failed previews fall back
to a grid. Vetoed cards dim the preview and show an explicit veto label. The dock and dialog
share `findMatchDisabled`. The container supplies `privateDisabled` for offline or ineligible players, which blocks
room creation and joining while preserving local practice.
The play dock announces `queue.statusText` during an active search and while idle, so service or rejection
messages remain visible after a search ends. With `queue.statusHref` the whole status text is one link: the
container uses it for the rejoin link of a match the device can still return to, shown while no other notice is.
Editable ui-sdk inputs forward updates through `onValueChange`.

## Checks

- Every component has colocated `<Name>.test.tsx` (rendering, interaction, keyboard/focus, axe) and `<Name>.cases.tsx`
  (`checkServerRendering`).
- Every recipe is registered in `packages/ui/src/recipes.test.ts` and reads declared semantic/synthetic tokens only.
- Every component has a mirrored CSF Next story under `apps/storybook/src/stories/ui/lobby/` titled `Lobby/<Name>`,
  verified by `coverage.test.ts` and `stories.test.tsx`.

## Covers

- `packages/ui/src/lobby/` the pre-match lobby components, recipes, types, tests, and server-rendering cases
- `apps/storybook/src/stories/ui/lobby/` the Storybook stories for every lobby component
- `packages/i18n/messages/en.json`, `packages/i18n/messages/pt-BR.json` the `port_lobby_*` localized messages
