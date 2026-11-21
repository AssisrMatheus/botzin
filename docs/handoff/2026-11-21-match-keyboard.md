# Match keyboard, 2026-11-21

The [binding inventory](../research/controls.md#shipped-keyboard-map-and-browser-bindings-t-485) traces the shipped action maps and secure-build exclusions. F1 opens the localized shortcut sheet and editor. The Solid 2 shell shares a TanStack Hotkeys core profile with the game device. [ADR 0058](../adr/0058-match-keyboard-shortcuts.md).

## Robots and camera

Use a match with two or more owned robots to exercise Tab (for example, `?match&bots=2`). The acting player switches robots on Tab. A waiting player selects their next robot while their camera follows the server's chosen target. Q raises the camera while held, E holds first person, R changes zoom and Z permits free look. The mouse and keyboard write the same camera flags. [Robot selection evidence](2026-11-21-robot-selection-inputs.md).

## Browser-specific controls

Mod uses Command on macOS and Control on Windows and Linux. Mod+0 resets HUD scale, so gesture ten uses Mod+Shift+0. Mod+S saves the game canvas as PNG. The HUD is rendered separately in the DOM. F3 starts recording, F4 saves, and the locale's recordings page lists saved demos. Browser demos use the port's render frame format in IndexedDB. [Recording evidence](2026-11-21-demo-recording.md).

## Verification

The `dev:match-keyboard` browser check switches the live robot with Tab, opens F1, checks that Tab stays inside the dialog, and holds and releases Q through the browser keyboard. Mounted HUD tests cover remapping, conflict rejection, sequences and input release when a dialog takes focus.

The RTX 3070 run saved a recording with F3/F4, opened it from the recordings page, matched its camera target to the recorded robot and exited playback with Escape. The independent review passed all 31 mounted DOM tests, including the editor and chat excluding F3/F4, rejection of conflicting assignments, and immediate rebinding of record start to B.

The downloaded PNG passed a pixel check against the live match. The aggregate tests passed all 66 tasks and the typecheck passed all 56. Workspace lint passed all 58 tasks. Root Markdown lint reports a pre-existing column-count error at `docs/modern-rendering/clouds.md:1766`.
