# Touch controls in a match

> **Status:** Built (mobile touch layer, worker A, 2026-11-27). Design source: `work/mobile-touch/design.md` (sections 2,
> 3, 6, 7, 8, 9 and the decisions of section 10). Checked by `touch-only.test.ts`, `controls.test.ts` (touch seam),
> `pointers.test.ts`, `touch-layout.test.ts`, `TouchLayerContainer.dom.test.tsx`, `game-touch.dom.test.tsx` and the
> component tests of `packages/ui/src/touch/`. The menu side of touch-only devices is
> [`classic-menu.md#touch-only-small-screens`](classic-menu.md#touch-only-small-screens).

A phone or a tablet with no mouse, trackpad or pen plays a match with gestures on the free canvas and taps on the HUD's
own boxes, and three buttons: FIRE, CANCEL (only while FIRE is held) and MENU. Desktop controls, input, UI and CSS are unchanged: the touch code is a lazy
chunk that only a touch-only device loads (owner rule, 2026-11-27).

## Owner rules this page applies

- Touch-only devices only; desktop unchanged in effect.
- No element overlaps another, the HUD, the canvas radar or the wind compass.
- Gestures and direct manipulation first; only FIRE, CANCEL and MENU are buttons; FIRE shows only on this client's own
  active turn and CANCEL only while FIRE is held.
- Holding FIRE aims down the sight, as the held `E` does on a keyboard. While FIRE is held, the left side turns the
  camera instead of walking, and pressing FIRE lets a walking thumb go: moving would cancel the charge
  (owner, 2026-11-28). Otherwise the floating stick walks on the own turn (the `touch.stick` lever, on by default).
- A touch-only device plays full screen where the browser allows it ([Fullscreen](#fullscreen), owner, 2026-11-28).
- Drag, swipe, pinch, double tap and long press all work.
- No allocation and no Solid signal write per `pointermove` or per frame; the UI changes on events only.
- The art is Kenney's CC0 "Onscreen Controls" `lineLight` set, in `currentColor`.

## Touch-only detection

`apps/game/src/shell/touch/touch-only.ts`, `createTouchOnly(override)`:

```text
touchOnly = override ?? (
  matchMedia('(hover: none) and (pointer: coarse)').matches
  && !matchMedia('(any-pointer: fine)').matches
  && !matchMedia('(any-hover: hover)').matches
  && navigator.maxTouchPoints > 0 )
```

- A hybrid laptop, a tablet with a trackpad and an iPad with a keyboard report `any-pointer: fine` and keep the desktop
  path. The user agent is never read.
- The value is false on the server and before the first settle; a `change` on any of the three queries reads it again.
- While true, `html[data-touch-only]` is set (reference-counted) and iOS's page pinch (`gesturestart`,
  `gesturechange`) is refused.
- `?touch=1` and `?touch=0` override it (`PageParams.touch`, read by `pages/_page-params.ts`, the one module that reads
  the URL); so does the debug lever `touch.force`.
- The page island creates one state and provides it as `TouchOnlyContext` (`pages/_GameIsland.tsx`); `Game.tsx` and the
  menu read it. A window without `matchMedia` (a test DOM) is not touch-only.

## The controls seam

`createControls().touch` (`scenes/match/controls.ts`) is the device-neutral entry set of the touch layer:
`axes`, `look`, `fire`, `jump`, `equip`, `cycle`, `zoom`, `freeLook`, `nextBot`, `togglePlayerList`,
`toggleTrajectory`, `setPlayerList`, `scope`, `reset`. Its type, `TouchControls`, and the port are in
`shell/touch/touch-port.ts`: the shell, the engine and the match all reach a shell module, never a scene's.

- Every entry gates itself on the `global` hotkey scope (the DOM handlers of `attach` do the same), so nothing moves the
  bot while a dialog, the chat line or the Escape menu owns the input. `reset()` and the scope subscription clear the
  stick, the free-look latch and the camera latches.
- `axes(x, y)` rounds each axis to the 1/16 lattice before `sample` adds it to the keys and packs it (`Move::clamp`
  truncates, so -0.03 would become -1/16).
- `fire(down)` counts only a change of state, so the trigger count's parity never desyncs.
- `zoom(direction)` walks the ladder blimp, third person, first person at 90, 45, 18, 9 and 4.5 (the `r` cycle's values),
  and stops at both ends.
- `scope(on)` is the held `E` (`setFirstPerson`): first person while held. It saves the first-person and blimp latches
  it replaces (a pinch's rung) and restores them when it lets go; a second press while held is ignored.
- `look(dx, dy)` is the mouse's `getMouseAdjustAmount` path; the look gain (`touch.lookGain`) is applied by the
  recogniser.
- The engine context carries the port (`EngineContext.touch`); the match sets it to its controller while its player
  bindings are attached and back to null on detach; a spectator never sets it.
- OPEN 3 (kept as desktop): a `pointercancel` or a scope loss during a charge releases the trigger, which fires the
  charge, as a lost mouse button does. The player's own cancel is CANCEL ([Cancel](#cancel)).

## Layout: nothing overlaps

`shell/touch/touch-layout.ts`, `touchLayout(stageWidth, stageHeight, playerListOpen, out, fireSize)`, writes every zone
into a preallocated `Float32Array` from the HUD's own sources: `classicBox`, `GAME_COMPONENTS` boxes, `radarRect`. The
leaderboard and the chat log keep the stage's left edge, the radar and the wind its right edge ([`hud.md#layout`](hud.md#layout)).

| Zone                    | Rule                                                                                                                   |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Free canvas             | y from `max(40s, 44)` to `513s`                                                                                        |
| Z-MOVE                  | x 0 to `0.4W`; y from `max(free top, list bottom) + 8` to `445s - 8`                                                   |
| MENU (44 px)            | right edge 8 px left of the radar, top `40s + 8`                                                                       |
| FIRE (72 px, 88 px hit) | right edge 16 px from the stage edge, centred at `y = 282.5s` (between radar and wind)                                 |
| CANCEL (FIRE's sizes)   | left edge 16 px from the stage edge, at FIRE's centre height, clamped so its hit square stays inside Z-MOVE's rows     |
| HUD tap zones           | Score and TeamBalance (down to 44 px), the tray, the aim readout to the stage's left edge, the chat log, the open list |

The radar is floored to whole pixels as the canvas draws it, so MENU sits up to 1 px left of design section 6's table.
`touch-layout.test.ts` pins the exact rectangles at 844x390, 667x375 and 1024x768 and the pairwise disjointness of
every element at 844x390, 667x375, 1024x768, 740x360, 932x430, 1280x800 and 1366x1024, list open and closed. A
portrait stage narrower than 480 px gets no zone: the rotate hint covers it.

## Gestures

`shell/touch/pointers.ts`, a state machine over four fixed pointer slots (typed arrays; no `Map`, no object per event).
Thresholds are the `touch` levers' defaults.

| Action          | Gesture                                                                                                                                     | Where                                                            |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Move            | Floating stick: thumb down, drag. Radius 56 px, radial dead zone 0.15 rescaled, each axis on the 1/16 lattice                               | Z-MOVE, own active turn, FIRE not held; otherwise the zone looks |
| Look / aim      | One-finger drag after an 8 px slop, gain 0.5                                                                                                | Free canvas; Z-MOVE out of turn or while FIRE is held            |
| Charge and fire | Hold FIRE: a held stick lets go, then the scope (`scope(true)`, first person) and the trigger; release anywhere fires and lets the scope go | FIRE, own active turn                                            |
| Cancel a charge | Press CANCEL while FIRE is held ([Cancel](#cancel)); FIRE's finger then lifts without firing                                                | CANCEL                                                           |
| Jump            | Double tap: two taps (each under 10 px and 250 ms) within 300 ms and 40 px; jumps on the second press                                       | Free canvas, own active turn                                     |
| Zoom            | Pinch: one rung per distance ratio 1.3, starting after 24 px                                                                                | Two fingers on the free canvas                                   |
| Free look       | Two fingers moving together (centroid 16 px, distance change under 12 px), held until a finger lifts                                        | Two fingers on the free canvas                                   |

`pointercancel` and `lostpointercapture` free the slot and undo what it held. The turn ending under a held stick or
FIRE releases it. The recogniser's `setFlags(fireShown, ownTurn, stickEnabled)` keeps the double tap's jump on the own
turn apart from the stick, which the layer enables with the lever on (the default).

## Cancel

The sim has one way out of a charge: moving. `Ready`, `Power` and `StartFire` go to `Moving` while the image's moving
flag is set, and leaving `Power` for anything but the fire state empties the charge (`packages/sim/src/image.rs`,
`bin:0x4d51f0`). The flag is set when the bot's action leaves the root action (`action.rs` `start_moving`,
`bin:0x4a2df0`), which takes some velocity. Letting go of the trigger first would fire, so CANCEL
(`TouchLayerContainer.tsx`):

1. lets go of the scope and walks the bot back (`axes(0, -1)`) with the trigger still held;
2. reads the charge on each tick (`bus.subscribeLive`, `live.power`); once a charge was seen and reads 0, it stops the
   bot and lets go of the trigger, which then fires nothing;
3. lets go anyway after 600 ms (`CANCEL_TIMEOUT_MS`), so a bot that cannot move fires instead of holding the trigger;
   the turn ending or the layer unmounting ends it too.

FIRE's finger stops acting at the press on CANCEL, so its later lift sends nothing.

## Fullscreen

`shell/touch/fullscreen.ts`, `keepFullscreen`, started and stopped with the touch-only state (`touch-only.ts`,
`TouchEnvironment.keepFullscreen`). A browser grants fullscreen only inside a user gesture, so the page cannot enter it
on load. Instead, every finger lift (`pointerup`, capture phase, not a mouse) asks for it while the page is not full
screen (`requestFullscreen({ navigationUI: 'hide' })`, or `webkitRequestFullscreen` on iPadOS), then locks landscape
where `screen.orientation.lock` exists. A player who leaves full screen with a system gesture is put back by the next
tap. iPhone browsers have no page fullscreen (WebKit grants it to video only), so nothing happens there; the web app
added to the home screen opens full screen from its manifest (`display: fullscreen`, `pwa/build/integration.ts`).

## HUD taps

| Box                                | Tap                           | Other                                                                 |
| ---------------------------------- | ----------------------------- | --------------------------------------------------------------------- |
| Score / TeamBalance, the open list | `togglePlayerList` (`F2`)     |                                                                       |
| Aim readout                        | `toggleTrajectory` (`t`)      |                                                                       |
| Chat log                           | `openChat('all')` (`u`)       | Long press 500 ms: `openChat('team')` (`y`); vertical drag scrolls it |
| Weapon tray                        | Equip the nearest filled slot | Swipe 24 px: next / previous; long press: `nextBot` (`Tab`)           |

`openChat(scope)` is exported by `match-hud/ChatContainer.tsx`; the `u` and `y` keys call it too. The chat log takes its
own fingers above the layer (`pointer-events: auto`, `touch-action: pan-y`, `overflow-y: auto` under
`html[data-touch-only]`, `match-touch.css`), so the browser scrolls it natively by a vertical drag; the layer listens on
the stage for a tap (under the slop, not cancelled by a scroll) and a long press on it. On a touch-only
device the player list starts closed (OPEN 2), so Z-MOVE has its full height on a phone. The chat line rises above the
on-screen keyboard: the layer writes `--touch-keyboard` on the stage from `visualViewport`.

## Laptop touchpads

A laptop's touchpad is a fine pointer, so the device keeps the desktop path; the match's own bindings
(`scenes/match/controls.ts`, `attach`) read it. The browser reports a two-finger swipe, a pinch and a mouse wheel's notch
all as `wheel`; `scenes/match/touchpad.ts` (`createTouchpadWheel`) tells them apart with two doubles of state:

- `deltaMode` is read first (Firefox keeps a mouse wheel in line mode only then); line or page mode is a notch.
- A pixel-mode event whose legacy `wheelDeltaX` and `wheelDeltaY` are whole multiples of 120 is a notch; anything else
  starts a touchpad stream, and every event stays in it until a 150 ms gap. A browser without the legacy pair (a test
  DOM) counts as a notch.
- A notch cycles the tray (`changeWeapon`), unchanged, Ctrl included.
- A swipe turns the camera by its raw `deltaX` and `deltaY`, as the same pixels of mouse motion would
  (`getMouseAdjustAmount`, the sensitivity setting), with no gain, curve or step; the direction follows the system's
  scroll setting.
- A pinch (`ctrlKey` set) walks the zoom ladder of `zoom(direction)`, one rung per `100 ln 1.3` of `deltaY` (the touch
  pinch's ratio 1.3, as Chromium sends `deltaY = -100 ln(scale)`).
- A swipe or a pinch refuses the page's scroll and zoom (`preventDefault`, a non-passive listener); a notch does not.

One-finger motion is the mouse path: `movementX` and `movementY`, with pointer lock after a click (T-151). Checked by
`touchpad.test.ts` and `match-shortcuts.dom.test.tsx`.

## The touch layer

`shell/touch/TouchLayerContainer.tsx`, loaded by `Game.tsx` through `lazy()` inside `<Show when={touchOnly()}>` for a
player's match (not a spectator, not a benchmark frame), placed after the canvas and before the HUD. One set of
`pointerdown`, `pointermove`, `pointerup`, `pointercancel` and `lostpointercapture` listeners on its root
(`touch-action: none`, `shell/touch/match-touch.css`), made once per mount. The stage's offset is measured on a resize
only. Signals change when the turn starts or ends, the stage resizes, the list toggles, or a finger lands on the stick;
a move calls the controls and, for the stick, schedules one frame that writes the knob's transform through preallocated
Typed OM values (a `transform` string where the browser has no Typed OM, Firefox). MENU calls the menu's
`ClassicMatchContext.escape()`; on a match page without the menu it sends the Escape key's press and release. In
gamepad mode the layer hides and lets go of every finger ([`gamepad.md#input-mode`](gamepad.md#input-mode)).

## Art and motion

`packages/ui/src/touch/`: `TouchStick`, `TouchButton` (`fire`, `cancel`, `menu`), `RotateHint`, `TouchIcon`.
The icons are Kenney's "Onscreen Controls" `lineLight` vectors (plain ring, ring with four dots, bullseye ring, three
bars; CANCEL is FIRE's outer ring with a cross drawn inside) and the "Game Icons" `phone` and `return` symbols, cut from the packs' sheets into `icons/*.svg`, filled with
`currentColor`. Credit: Kenney (kenney.nl), CC0 (`icons/LICENSE-kenney.txt`).

Tokens (`--game-touch-*`): `ink`, `halo`, `scrim` (the deep backdrop), `z-cover`, `opacity-idle` 0.35, `opacity-active` 0.9, `press-scale` 0.97,
`stick-size` 112px, `knob-size` 48px, `fire-size` 72px, `cancel-size` 72px, `menu-size` 44px, `gap` 8px, `duration-press` 80ms,
`duration-in` 120ms, `duration-out` 100ms, `duration-fade-in` 160ms, `duration-fade-out` 130ms, `ease` (out-quad).

| Element | Rest      | Active                                         | In                                  | Out                                                       |
| ------- | --------- | ---------------------------------------------- | ----------------------------------- | --------------------------------------------------------- |
| Stick   | opacity 0 | ring at 0.9                                    | opacity and scale 0.95 to 1, 120 ms | 100 ms                                                    |
| FIRE    | 0.35      | 0.9, scale 0.97 (CSS on `data-pressed`, 80 ms) | 160 ms fade at turn start           | 130 ms at turn end, out of the accessibility tree at once |
| CANCEL  | 0.35      | 0.9, scale 0.97                                | 160 ms when FIRE is pressed         | 130 ms when FIRE lifts or CANCEL is pressed               |
| MENU    | 0.35      | 0.9, scale 0.97                                | 160 ms on mount                     | none                                                      |

The layer shows no instruction text on screen (owner rule, 2026-11-27): no tutorial or hint line; the only text is the
rotate hint below.

Never ease-in, nothing above 300 ms, no glow, gradient or blur; with `prefers-reduced-motion` the stick fades without
scaling.

## The rotate hint

A touch-only stage narrower than 480 px in portrait shows `RotateHint` (`touch_rotate_title`, `touch_rotate_body`)
over the stage, the HUD included, on the deep backdrop; no touch element is created and the match keeps running under it (OPEN 4). A match the menu mounted
shows the menu's hint; a match page alone shows the layer's.

## Levers

Group `touch` (`shell/touch/touch-levers.ts`, debug builds only, bound by `Game.tsx` behind the lever gate):
`deadZone`, `stickRadius`, `lookGain`, `idleOpacity`, `activeOpacity`, `fireSize`, `pinchStep`, `doubleTapMs`,
`stick` (`on` by default, `off`: the floating move stick on the own turn), and `force` (`device`, `on`, `off`).

The levers and the layer share one tuning per mount (`TouchTuningSlot`, `shell/touch/touch-tuning.ts`). `Game.tsx`
holds the slot empty and imports that module's types only; the lazy layer or the lever binding fills it with the source
defaults (`tuningOf`), whichever loads first, so the desktop page loads none of the touch code (`pointers.ts`,
`touch-layout.ts`, `touch-tuning.ts`, `touch-levers.ts`) and the layer's chunk carries no lever schema.

## Strings

`touch_aria_layer`, `touch_cancel_label`, `touch_fire_label`, `touch_menu_label`, `touch_rotate_title`,
`touch_rotate_body` in `packages/i18n/messages/{en,pt-BR}.json` and `UiMessageInputs`.

## Not done in v1

- The e2e `--mode touch` harness and the allocation profile (design section 9 items 8 and 9).

## Covers

- `apps/game/src/scenes/match/touchpad.ts`
- `apps/game/src/shell/touch/touch-only.ts`
- `apps/game/src/shell/touch/fullscreen.ts`
- `apps/game/src/shell/touch/touch-port.ts`
- `apps/game/src/shell/touch/touch-layout.ts`
- `apps/game/src/shell/touch/pointers.ts`
- `apps/game/src/shell/touch/touch-levers.ts`
- `apps/game/src/shell/touch/touch-tuning.ts`
- `apps/game/src/shell/touch/TouchLayerContainer.tsx`
- `apps/game/src/shell/touch/match-touch.css`
- `packages/ui/src/touch/`
