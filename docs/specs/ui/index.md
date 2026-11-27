# UI specs

> **Status:** Built

Contracts for the shell's shared DOM UI packages (T-403). The review rules that apply them are in
[`../../best-practices/ui.md`](../../best-practices/ui.md).

| Page                                   | Covers                                                                                                                                                |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`behaviours.md`](behaviours.md)       | `@botzin/ui-behaviours`: anchoring, dragging and windowing, and the vercel-labs/ui pattern                                                            |
| [`design-system.md`](design-system.md) | `@botzin/design-system`: three-tier `game` tokens, the Tailwind bridge, the per-component map and snapshot references, icon atlases, fonts, DESIGN.md |
| [`components.md`](components.md)       | `@botzin/ui`: pure components on ui-sdk and cva, variants, tokens, localized text, animation, the app's global stylesheet                             |
| [`storybook.md`](storybook.md)         | `@botzin/storybook`: Storybook for the components, CSF Next stories, globals, the manifest for agents, story snapshots                                |
| [`testing.md`](testing.md)             | `@botzin/ui-testing`: the shared Bun test setup, colocated rendering and server-rendering tests, tween time, stories as Bun tests, coverage guard     |
| [`hud.md`](hud.md)                     | The match HUD's eleven elements in `@botzin/ui`, their containers in the game, the HUD events, the Classic layer and the parity plan                  |
| [`touch.md`](touch.md)                 | The in-match touch layer of touch-only devices: detection, gestures, FIRE and MENU, layout, art and levers                                            |
| [`gamepad.md`](gamepad.md)             | The input mode (pointer, touch, gamepad), the pad reader, the pad seam and the in-match pad controls                                                  |
| [Classic menus](classic-menu.md)       | Layout of the original menu controls in the DOM                                                                                                       |
| [`pre-match.md`](pre-match.md)         | The pre-match lobby UI in `@botzin/ui/lobby/*`, its controlled props/callbacks, ui-sdk dialogs/drawer, localization, and stories                      |
