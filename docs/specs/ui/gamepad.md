# Gamepad: input mode, pad reader and in-match controls

> **Status:** Built (G1, 2026-11-27: input mode, pad reader, in-match mapping). Design source:
> `work/mobile-touch/gamepad-design.md` (sections 2, 3 and 6, with the decisions of section 8). Checked by
> `input-mode.test.ts`, `pad-poll.test.ts`, `pad-match.test.ts` (all under `apps/game/src/shell/input/`),
> `controls.test.ts` (pad seam) and `TouchLayerContainer.dom.test.tsx` (the layer lets go in gamepad mode). Menu
> navigation by pad is the next section's owner (G2).

A standard gamepad plays a match and drives the menus. The UI shows which input is in use only through the menus' focus
highlight and press feedback: no glyph legend, no instruction line, no onboarding hint (owner rule, 2026-11-27).

## Owner rules this page applies

- The UI changes only when a pad is actually used (a button press or a stick past half deflection), never on connect.
- Any keyboard, mouse or touch input flips the mode back at once, on every device.
- The touch layer hides in gamepad mode and returns on touch.
- No tutorial text on screen; press feedback is visible; nothing overlaps the HUD.
- Desktop keyboard and mouse look and behaviour are unchanged in pointer mode.
- The poll loop runs only while a pad is connected; no allocation per poll beyond the array `getGamepads()` returns; no
  signal written while nothing changes; the UI updates on change, never per frame.
- Rumble is optional and short, behind feature detection.

## Input mode

`apps/game/src/shell/input/input-mode.ts`, `createInputMode(touchOnly, options)`, one per page: the page island creates
it and provides `InputModeContext` (`pages/_GameIsland.tsx`); `Game.tsx` makes its own when the page provides none.

- `mode()` is a signal of `'pointer' | 'touch' | 'gamepad'` (pointer is keyboard and mouse), written only on a change;
  `current()` reads the same value synchronously. `onChange(listener)` runs inside `set`, before it returns.
- `html[data-input-mode]` carries the mode from the first settle. It starts `touch` on a touch-only device
  ([`touch.md#touch-only-detection`](touch.md#touch-only-detection)), else `pointer`, and follows the touch-only state
  while no pad is in use.
- Only trusted events count, so synthetic clicks and keys (the menu's pad navigation) never flip it.

| Input                                     | New mode                                          | Guard                                                                                        |
| ----------------------------------------- | ------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `keydown`                                 | pointer                                           | In touch mode, ignored for a text field's typing, a composition and `Process`/`Unidentified` |
| `mousemove`                               | pointer                                           | Only after 4 px of accumulated `movementX/Y`                                                 |
| `pointerdown`                             | touch for `pointerType === 'touch'`, else pointer | none                                                                                         |
| `wheel`                                   | pointer                                           | none                                                                                         |
| Pad button press (triggers at 0.5)        | gamepad                                           | From any connected pad; it becomes the active pad                                            |
| Pad stick crossing 0.5 deflection         | gamepad                                           | Above every movement dead zone, so drift never flips it                                      |
| `gamepadconnected`                        | unchanged                                         | Starts the poll only                                                                         |
| The last pad leaves while in gamepad mode | touch or pointer, as at start                     | Every held control is released first                                                         |

In pointer mode only `pointerdown` and `gamepadconnected` (plus `pageshow` and `visibilitychange`) listen; `keydown`,
`mousemove` and `wheel` are attached, passive and in the capture phase, only while the mode is not pointer. The mode is
presentation only: no device is ever disabled.

**The touch layer** stays mounted on a touch-only device. Under `html[data-input-mode='gamepad']` it is hidden and takes
no finger (`match-touch.css`; the rotate hint still shows), and its mode listener resets the recogniser and the touch
entries the moment the mode becomes gamepad. That reset releases only the touch layer's hold on the trigger, so it
never releases a trigger the pad pressed in the same poll. A finger on the screen switches back to touch through the
window's `pointerdown`; that first tap only wakes the layer.

## The pad reader

`input-mode.ts` exposes the pad's events as `pad` (`PadEvents`), available before the reader loads: `onEdge`,
`onFrame`, `onConnection`, `connected`, `inMatch`, `rumble`, the shared `state` and the page's `tuning`.
`pad-state.ts` holds the control ids (`PAD`: the W3C standard buttons 0 to 16 by position, as in the
[standard mapping](https://w3c.github.io/gamepad/#remapping), then the eight stick directions 17 to 24), the `PadState`
shape and the tuning defaults.

`pad-poll.ts`, a lazy chunk loaded on the first `gamepadconnected` (or at start when the browser already exposes a pad):

- One `requestAnimationFrame` loop, bound once, running only while a pad is connected and the page is visible; it reads
  at most every 12 ms. A poll that finds no pad, or a hidden page, releases every held control (the `release` edges and
  one frame at rest) and stops the loop.
- The active pad is the one last pressed, else the current one, else the first connected. Its axes, button values and
  pressed flags are copied into preallocated typed arrays, skipped when its `timestamp` did not change.
- Held controls: buttons by `pressed`; the triggers press at `triggerPress` 0.5 and release at `triggerRelease` 0.3; a
  stick direction starts on the dominant axis at `navEnter` 0.6 and holds until its own component drops below `navExit`
  0.4.
- Edges are reported in control order, then one frame: `press` and `release` for every control, `repeat` for the D-pad
  and the stick directions after `repeatDelayMs` 400, then every `repeatMs` 110 (`pad-repeat.ts`, cadence kept from the
  due time). `state.modeChanged` marks the poll whose press switched the mode.
- The only allocation per poll is the API's: the array `getGamepads()` returns and its `Gamepad` snapshots.

## The pad seam

`createControls().pad` (`scenes/match/controls.ts`) is the touch layer's entry set
([`touch.md#the-controls-seam`](touch.md#the-controls-seam)) built over the pad's own stick (`padAxes`, added to the
keys and the touch stick in `sample`), its own trigger bit and its own free-look latch, plus `toggleFirstPerson` (Y:
third person, or first person at the default FOV). Its type and port are in `shell/input/pad-port.ts`; the engine
context carries the port (`EngineContext.pad`) and the match sets it while its player bindings are attached, as for
touch.

- Every entry gates itself on the `global` hotkey scope; `reset()` and the scope subscription clear the stick and the
  latch.
- The trigger keeps one holder bit per device (mouse button 0, touch FIRE, pad RT). The count moves only when the first
  holder presses or the last one releases, so two devices on one trigger never desync its parity, and one device's
  reset never releases another's hold.

## In-match mapping

`shell/input/pad-match.ts`, a lazy chunk `Game.tsx` loads when a pad first connects during a player's match (never for
a spectator or a benchmark frame). While attached, `pad.inMatch()` is true.

| Pad                | Action                                     | Numbers                                                                                                                                |
| ------------------ | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| Left stick         | Walk (`axes`), sent on a lattice change    | Radial dead zone 0.15, rescaled; up is forward. (0.575, 0) gives 0.5                                                                   |
| Right stick        | Aim (`look`), every poll while deflected   | Dead zone 0.12, `m' = (m - 0.12) / 0.88`, 420 mouse px/s x `m'^2`, pitch x 0.6; full deflection held 300 ms ramps x1 to x2 over 500 ms |
| D-pad left / right | Fine aim: 1 mouse px                       | Repeats after 400 ms, then every 60 ms                                                                                                 |
| D-pad up / down    | One zoom rung toward the scope / the map   | No repeat                                                                                                                              |
| RT                 | Hold charges, release fires (`fire`)       | Trigger hysteresis 0.5 / 0.3; the release rumbles 80 ms on the own turn                                                                |
| LT                 | Free look while held                       | Trigger hysteresis                                                                                                                     |
| B                  | Precision while held                       | Scales the look by the Misc menu's Precision setting (default 50%), as the `C` key and the mouse side buttons do                       |
| A                  | Jump                                       |                                                                                                                                        |
| LB / RB            | Previous / next weapon                     |                                                                                                                                        |
| X                  | Trajectory mode (`t`)                      |                                                                                                                                        |
| Y                  | Third person / first person                |                                                                                                                                        |
| View (Select)      | Player list (`F2`)                         |                                                                                                                                        |
| L3                 | Next bot (`Tab`)                           |                                                                                                                                        |
| R3                 | Open the chat line (`u`)                   | Only while the `global` scope is active                                                                                                |
| Start              | Escape menu (`ClassicMatchContext.escape`) | Not scope-gated; menu navigation leaves Start alone while `inMatch()`                                                                  |

Home is unmapped in a match. Cancelling a charge is the sim's own rule: push the left stick. The stick is sent
again after the scope returns or a new controller attaches. A pad leaving releases what it held (a held RT then fires,
as a lost mouse button does). Rumble uses `vibrationActuator.playEffect('dual-rumble')` only where it exists; the
promise is not awaited.

While a menu, dialog or overlay owns the input, no button reaches the match. The mapping hears every edge before the
menu's pad navigation (`onEdge` with `first`) and takes the `global` scope at the poll's first edge: a press acts only
when the scope was the match's then and still is, and a release acts only after a press that acted. So A on the Escape
menu's resume control closes the menu without a jump, even when the menu's listener was added before the match's, and
a button pressed while the menu was open sends nothing when it is released after the close.

The pad's first press after it connects may be missed in a match: the mapping's chunk loads on that connect.

## Outside the match

Built by G2, 2026-11-27 (design section 4, without the legend). Checked by `pad-nav.test.ts`,
`pad-focus.dom.test.tsx`, `PadMenuContainer.dom.test.tsx` (all under `apps/game/src/shell/pad-menu/`),
`menu-audio.dom.test.tsx` (focus cue) and the component tests of `packages/ui/src/pad/`.

The Classic menus, the room list, the lobby, Options, the in-match Escape menu and every dialog work with a pad alone.
The navigation is a lazy chunk (`shell/pad-menu/PadMenuContainer.tsx`) that `MenuContainer` loads the first time the
mode becomes `gamepad`; a desktop that never uses a pad never fetches it. It acts on `InputModeState.pad` edges only
while the menu owns the pad (outside a match, or while the match's menu or a dialog is open) and never on Start during a
match (`pad.inMatch()`). The press that switches the mode only wakes the UI: the ring appears where focus is, nothing is
clicked.

| Pad               | Outside the match                                                                                     |
| ----------------- | ----------------------------------------------------------------------------------------------------- |
| D-pad, left stick | Move focus (the reader's repeat: 400 ms, then every 110 ms; stick enter 0.6, exit 0.4)                |
| A                 | Click the focused control; on a text field, open the on-screen keyboard                               |
| B                 | Click the scope's `[data-pad-back]`; else send Escape to a modal scope (notices, dialogs, open lists) |
| LB / RB           | Click the previous / next tab (`[role=tab]`, `[data-pad-tab]`) and focus it; no wrap                  |
| LT / RT           | PageDown / PageUp to a slider; else one page of the focused list                                      |
| Right stick       | Scroll the focused control's list (`scrollSpeed` 600 px/s, dead zone 0.12, squared)                   |

### Spatial navigation

`pad-nav.ts`, `pickFocus(rects, count, origin, direction)`, over a flat `Float32Array` of `left, top, right, bottom`:
a candidate's centre must be more than 1 px ahead and its cross-axis gap at most twice the centre distance (a
63 degree cone); the lowest `main + 3 x ortho - 8 x align` wins (`main` the gap along the move, `ortho` the cross-axis
gap, `align` the cross-axis overlap over the smaller span); ties go to the nearer centre, then DOM order. Nothing that
way: focus stays (no wrap).

`pad-focus.ts` collects candidates and their rects only on a navigation press. The scope is the last open
`[aria-modal=true]`, `[role=dialog]`, `[role=alertdialog]`, `dialog[open]`, `[data-pad-scope]` or open select list in
document order, else the menu stage; focus cannot leave it, and each scope remembers its last focus, restored when a
child scope closes. Disabled, `aria-disabled`, `inert`, `aria-hidden`, invisible and empty controls are skipped, and a
control inside a nested scope belongs to that scope. A slider takes the D-pad on its own axis and a listbox the vertical
D-pad while the key changes its value or selection; when the key changes nothing, focus moves on.

First focus, on a new screen: the `[data-pad-initial]` stamps (`MenuControls.tsx`: the channel cards, the room list,
Create, the room's Ready, the new room's name), then a pressed tab (Options), then the remembered or current focus,
then the top-left control. On an overlay or dialog change the remembered or current focus comes first. Back controls
carry `data-pad-back`: every control whose command maps to `MenuAction.Back` and the `popDialog` closes of the buddy,
contact, kick and in-game dialogs (the original binds no Escape in menus). The Options bar's radio buttons carry
`data-pad-tab`. Menu overlays and `.gui` dialogs are `data-pad-scope`.

### Focus ring and press feedback

`PadFocusRing` (`packages/ui/src/pad/`): one fixed element at the page level, inside the focused control's own box so
it overlaps no neighbour: a 2-unit band of `--game-pad-focus-ink` (the Classic hover blue of `b01_h.png`) with a 1-unit
`--game-pad-focus-edge` line inside, square, no glow, scaled with the menu frame. A slider's ring marks the whole slider.
It moves on a focus change, and is measured again on a scroll or a resize, never per frame. The focused silver button
also takes the hover caption colour and a channel card its hover art, as under the mouse.

Every handled press shows feedback for at least 100 ms, until release: the ring shrinks to `--game-pad-press-scale` and
swaps its band and edge colours (`--game-pad-press-ink`), and the control acted on (`data-pad-pressed`) shrinks too. A
press with nothing to act on (an edge, no Back) flashes the ring alone. A pad focus move plays the original hover cue
(`buttonOver.wav`, `menu-audio.ts`, only while `html[data-input-mode=gamepad]`); a click already plays it.

`shell/pad-menu/pad-menu.css` holds the gamepad-only rules, all under `html[data-input-mode='gamepad']`: no pointer
events on the stage's children and no cursor (no stale hover), no `:focus-visible` hairline (the ring replaces it), the
hover caption and card art on `[data-pad-focus]`, the press scale on `[data-pad-pressed]`.

Any keyboard or mouse input returns the exact desktop look: the keyboard closes, the ring and every `data-pad-*` mark
go, and a control the pad focused is blurred (text fields keep focus). A capture after a key press and a mouse move
matched the capture taken before any pad input pixel for pixel (`work/mobile-touch/shots/G2-00`, `G2-18`).

### On-screen keyboard

`PadKeyboard` (`packages/ui/src/pad/`), opened by A on a text field: a 400 x 141 unit steel panel at the menu frame's
bottom centre (z above the notices), a modal scope with the field's value on a blue display echo line (dots for a
password), a 10 x 4 grid of the menus' small silver keys (`1..0`, `qwertyuiop`, `asdfghjkl'`, `zxcvbnm,.?`; symbols:
`!@#$%&*()-`, `áàâãéêíóôõ`, `úüçñ_+=/:;`, ``"<>[]{}~^` ``) and a row of Shift, Symbols, Space, Delete and Done keys,
navigated by the same spatial rule. Pad shortcuts: X Delete, Y Space, L3 Shift (one-shot: the next letter only), LT
Symbols, Start Done, B close. A key writes the field's value and an `input` event and respects `maxLength`; Done closes
the keyboard and sends Enter to the field (the menu's fields, the password prompt and the nickname editor handle it); B
closes without submitting. Focus returns to the field. Strings: `pad_osk_label`, `pad_osk_shift`, `pad_osk_symbols`,
`pad_osk_space`, `pad_osk_delete`, `pad_osk_done` (accessible names; only Done is a visible caption).

Tokens (`--game-pad-*`): `focus-ink`, `focus-edge`, `focus-width`, `focus-edge-width`, `focus-caption`, `z-ring`,
`press-scale`, `press-ink`, `duration-press`, `ease`, `keyboard-echo-bg`, `keyboard-echo-shadow`,
`keyboard-echo-size`, `keyboard-inset-y`, `keyboard-inset-x`, `keyboard-key-width`, `keyboard-key-gap`.

## Levers

Group `gamepad` (`shell/input/gamepad-levers.ts`, debug builds only, bound by `Game.tsx` behind the lever gate):
`moveDeadZone`, `aimDeadZone`, `aimSpeed`, `aimPitchRatio`, `aimCurve`, `aimBoost`, `aimBoostDelayMs`, `aimBoostRampMs`,
`fineAimDelayMs`, `fineAimMs`, `triggerPress`, `triggerRelease`, `navEnter`, `navExit`, `repeatDelayMs`, `repeatMs`,
`scrollSpeed`, `rumble`, `rumbleMs`. They write the page's pad tuning, read on the next poll.

## Not done

- Per-device remap tables for non-standard mappings (Firefox's DualSense and Switch Pro): the reader reads every pad
  as standard.
- Menus: the ring cannot draw over a top-layer popup (ui-sdk select lists, the native benchmark results dialog);
  their own highlighted item shows the focus there. Long lists move focus row by row; the right stick scrolls them.
- The e2e `--mode gamepad` harness and the allocation profile with a held stick (design section 7 items 11 and 12).

## Covers

- `apps/game/src/shell/input/input-mode.ts`
- `apps/game/src/shell/input/pad-state.ts`
- `apps/game/src/shell/input/pad-poll.ts`
- `apps/game/src/shell/input/pad-repeat.ts`
- `apps/game/src/shell/input/pad-port.ts`
- `apps/game/src/shell/input/pad-match.ts`
- `apps/game/src/shell/input/gamepad-levers.ts`
- `apps/game/src/shell/pad-menu/pad-nav.ts`
- `apps/game/src/shell/pad-menu/pad-focus.ts`
- `apps/game/src/shell/pad-menu/pad-keyboard.ts`
- `apps/game/src/shell/pad-menu/PadMenuContainer.tsx`
- `apps/game/src/shell/pad-menu/pad-menu.css`
- `packages/ui/src/pad/`
