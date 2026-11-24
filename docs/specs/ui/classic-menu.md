# Classic out-of-match menus

> **Status:** Partial

## Control layout

The browser presents the original client's 800 × 600 menu frame. The Rust asset pack reads nested GUI declarations in source order. Each control keeps its enclosing control's index, source line, class, name and fields. Coordinates are relative to the enclosing control. Unnamed siblings are distinct controls. The shell maps original commands to explicit actions and renders localized text and interactive DOM elements on the shared UI layer. Only the menu frame scales. Match rendering has its own preset.

Classic uses the match HUD's component architecture. Shared controls and surfaces live in `packages/ui` as pure Solid components. Interactive controls compose the installed ui-sdk Solid primitives. Tailwind utilities, cva recipes and design-system tokens supply their appearance. Each component has a mirrored Storybook story and a server-rendering case. The shell binds localized content, original control geometry, actions and session state. Classic menu components do not introduce standalone stylesheets.

A fixed button caption uses its original font size while it fits. Longer captions scale uniformly inside the available text area after padding and icons, including after a locale or viewport change.

The English and Brazilian Portuguese lobby backgrounds have different blue fields beside the painted AVATAR heading. The selector fits the active background, and a sandbox badge reserves space beside the room title. The HT, ST, IQ and DX numbers on guns have independent origins. In the room they start at x 79, 103, 127 and 151. In Avatar they start at x 75, 95, 118 and 137. The shop puts those same four readings in a right-aligned column ending at x 147, at y 10, 31, 53 and 74. These coordinates are relative to the item button. Inventory names and categories use Ozone, and their stat values use 04B_03, following `dynamicObjectsGui.gui` and the corresponding `customProfiles.cs` declarations.

Avatar exposes all ten playable bots without a purchase. Clicking a bot row or either preview arrow changes the selection. Avatar and lobby previews loop the original idle clip on a black background. Dragging turns the camera around the bot; switching bots restores the front view.

The private local input is the original client GUI directory. Run `pnpm --filter @botzin/asset-pack start menu-layout` to produce `work/converted/client/ui/menu-layout.json`. This file records declarative controls. Script-created rows, inventory entries and button availability depend on live session data.

`CreateGameDlg` includes a localized Sandbox mode toggle (`Sandbox mode` / `Modo sandbox`, unchecked by default on each open) in its lower-left bevel slot. Rooms created in Sandbox mode display a localized visual badge on their channel listing card (`ServerCard`) and in the pre-match lobby header (`GameLobbyGui`) for both host and guest across rounds. Normal rooms omit the badge.

## Match return

A match entered through the menu supplies its HUD bus to its menu owner. Escape opens the original in-game dialog on key release. A confirmed Exit Level closes the round transport so both participants see results. The results rows come from the match HUD and use the tab stops from `base/server/game.cs:1427–1436`. The original ten-second end delay returns the participants without another click. Direct match URLs continue to open the match shell independently.

In a shared sandbox, either player can open **Esc → Sandbox**. The controls use the match's roster and loaded content. Players can add or remove bots, grant weapons, drop supplies by a selected bot, choose the next player or repeat a turn. The normal room's Escape dialog omits these controls. Sandbox rounds are ineligible for ranked validation.

## Covers

- `tooling/asset-pack/src/menu_layout.rs` extracts the control trees.
- `packages/ui/src/text/FitLabel.tsx` fits localized captions to their available text area.
- `packages/ui/src/menu/` places DOM controls in source order.
- `apps/game/src/shell/classic-menu/` binds the control trees to Rust, guest discovery, the match and the score table.
- `apps/game/e2e/classic-menu.ts` exercises two localized sessions.
- `apps/game/e2e/local-player-profile.ts` exercises saved identity, inventory and settings across tab lifetimes.
- `apps/game/src/engine/player-graphics.ts` validates and applies the production settings allowlist.
- `apps/game/src/debug/option-bindings.ts` resolves pre-match debug choices against live scene bindings.

## Running the browser flow

Build the classic menu WASM with `pnpm --filter @botzin/classic-menu build`, then run `pnpm --filter @botzin/asset-pack start menu-layout`. The local game host serves the generated GUI and localized art at its private development asset route. A private static host can serve the generated menu files under the URL set in `PUBLIC_BOTZIN_MENU_ASSETS`. The versioned game and simulation assets still follow the normal game setup.

Run `pnpm --filter @botzin/game dev` and open `/en/` and `/br/`. Each tab has its own guest identity. Enter the same channel, create a named room in one tab and select it in the other. Both players can set up their kits and vote Ready. The host selects the mission, wind, bot count and turn length and starts the round. A match entered from the menu requests the Modern renderer preset. Esc opens the match controls. End Game shows each participant's points and kills. Guest matches grant zero account bonus and credits. Both players return to the room for another round.

The development server hosts discovery and signaling locally. A separately hosted build uses a same-origin directory and configured signaling. Simulation and inputs travel over the match transport. See [Classic room discovery](../networking/classic-directory.md) and [the original-client walkthrough](../../research/original-lobby-flow.md).

## Two-player acceptance

With the private development host running, execute `pnpm --filter @botzin/game test:classic-menu http://127.0.0.1:4321/ ../../work/classic-menu-cycle`. The two muted browser profiles independently discover, create and join a room, change all four match settings, vote ready, start a match, display scores in both languages, return, play another round and remove the room. The test checks distinct network seats, confirmed ticks and desync status.

[English room](../../../work/classic-menu-cycle/room-en.png) · [Portuguese room](../../../work/classic-menu-cycle/room-br.png) · [English results](../../../work/classic-menu-cycle/results-1.png) · [Portuguese results](../../../work/classic-menu-cycle/results-br-1.png)

## Options access

The five Options tabs reserve five pixels on either side of each caption. Selected dropdown text fits beside the arrow, and sliders reserve a separate column for the reading. Setting names can wrap in the label column. Editable fields keep native cursor movement and horizontal scrolling.

Tabs with additional controls show a More settings button in the original Options bar. It opens a scrollable, keyboard-accessible view in the same blue display. The original controls are the default view. The same tabs and groups are available when Options opens before a match or from the in-game menu. Additional settings apply on edit and refresh the displayed values when the write completes.

Open **More settings** in Video or Miscellaneous to switch between the original controls and the scrollable parameter groups. The owner approved player-facing levers in production on 2026-11-24. The Video tab groups display, world quality and lens settings. The Miscellaneous tab includes field of view and camera shake. The device stores only reviewed presentation settings, checked against the renderer's setting types, supported levels and ranges at both load and write. These controls apply on match entry and while playing.

The [settings table](../../modern-rendering/quality-tiers.md#the-settings) defines the control type. Slider bounds and increments come from the setting definition. Dragging or using arrow keys previews the reading and commits the setting on release. The slider component also accepts a pair of bounds when a caller defines an interval. Each current production graphics setting takes a single value.

Opening the menu with `?debug` in a development or debug build additionally exposes the editable scene levers. Pre-match edits last for the tab session. The matching scene bindings apply them after creation. The production player setting allowlist excludes unrestricted camera movement, view distance, radar, targeting, visibility overrides, simulation commands, readbacks and instrumentation. Debug console access remains build-gated.

## Local player profiles

Each active browser tab plays as a distinct guest. On the same origin, a returning player can resume a saved local profile. Player ID, nickname, avatar, inventory, equipment, attributes, XP, balances and points persist independently of live room membership. Graphics, audio, mouse and keyboard preferences use the same player namespace. Existing device-wide preferences seed a profile that has no saved value. Room credentials remain scoped to the tab.

The profile keeps its most recent 32 completed normal-room scoreboards under its own `rounds.v1` storage key. Each entry records the public round ID, the player's seat and the simulator's two score lines, including signed match scores and kills. The results dialog can recover the same round after a reload. A rollback must confirm the terminal score before it is recorded. An early exit, a lost peer or a sandbox run produces no completed record.

Account points come from the saved player profile. The original `base/mase.cs:443-458` reads them from the MASE user-data packet. The original `base/server/game.cs:1341-1483` sends kills, remaining bots and team outcome to MASE and reads signed bonus and credit values from its answer. The vendored OpenMASE declares those packet types but provides no award handler. Local round scores and kills therefore remain separate from account points, XP and balances.

The top-bar nickname opens a one-field editor. Save or Enter applies a valid trimmed name to this guest. Cancel or Escape keeps the previous name. In a room, the directory confirms the new name and clears readiness before the local profile commits it.
