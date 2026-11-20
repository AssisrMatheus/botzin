# 0040. HUD events between the sim glue and the DOM UI

- **Status:** Accepted (owner, 2026-11-20: "Move to solid instead of react"); proposed (re-architect, T-413, 2026-11-19); independent review done (T-415 validator, 2026-11-20, `work/t-415/validator.md`: recommends Accept); amended by T-421 (2026-11-20: the aim moves from bus state to `aim/set`)
- **Date:** 2026-11-19

## Context

The owner's T-403 brief: "UI elements are NEVER updated every frame FROM THE SIM; they are event-based. Example: the
power bar charges while the user holds the mouse button. The sim tells the UI something like
`{ event: 'powerCharging:start' }` and `{ event: 'powerCharging:end' }` (…) and the UI uses anime.js to tween the frames
with the same timing, speed and easing (here linear) the sim expects", "UI elements emit and listen to events on the
event bus the three.js game also emits to and listens on", and INV-UI-001 (tween between known states, never
extrapolate).

What exists:

- The simulation (Rust/WASM) steps 32 ms ticks and reports values per tick in `RenderSnapshot.hud` (`power`,
  `clockRemainingMs`, `teamScores`, `tray`, `clients`, …). It has no event for a charge's start or a clock's setting:
  the HUD values are state.
- `apps/game/src/scenes/match/match-hud-feed.ts` is where a tick reaches the shell: it writes the tick's values into one
  scratch `MatchHud` and dispatches `match/update` on the shell bus (`shell/game-bus.ts`). The bus replaces its state
  only when a drawn value changed (`hud-same.ts`) and keeps the per-tick values in `bus.live` for the debug panel
  (T-331).
- The bus already carries one-shot events between the renderer and the HUD (`GameEvent`: `scene/reset`, `object/lap`).
- The original's own HUD works the same way for its clock: the server sends `clientCmdSetTurnClock(t)` once
  (`script:base/client/game.cs:6-12`) and `GuiClockHud` counts down on the client (`botzin.patch.exe` `FUN_004e3840`,
  `FUN_004e3980`, `docs/research/play-gui.md`). Its charge rises by a fixed step per tick and clamps at 1
  (`packages/sim/src/image.rs` `update`, `bin:0x4d51f0`, `bin:0x432bc0`); the weapon name hides 2 s after it shows
  (`playGui.cs:92`).

## Decision

1. **Events are derived at the sim-glue boundary, not in the UI and not in the sim.** `scenes/match/hud-events.ts`
   (`createHudEvents`) is called by the match feed once per tick, after the bus has the tick, and compares the tick
   with the one before. It emits only on a change the HUD cannot follow on its own. No sim rule or value changes; the
   edge detection is glue.
2. **The events** are members of the bus's `GameEvent` union (`HudEvent` in `shell/game-bus.ts`), named
   `<subject>/<happening>` like the bus's existing events:

   | Event                | Payload                                   | Emitted when                                                                   |
   | -------------------- | ----------------------------------------- | ------------------------------------------------------------------------------ |
   | `power/charge-start` | `from`, `to` (the clamp, 1), `durationMs` | the charge starts rising, or its rate changes (a rollback correction)          |
   | `power/charge-end`   | `power`                                   | the charge stops rising (clamp or release) or moves without rising; first tick |
   | `clock/set`          | `remainingMs` (`null`: no turn clock)     | the clock is not the countdown of the tick before (turn start, the shot's 1 s) |
   | `weapon/name-shown`  | `weapon`, `holdMs`                        | the mounted weapon's name is due (`weaponNameUntilMs` moved)                   |
   | `motd/broadcast`     | `text`                                    | a server broadcast line arrives (none offline; the transport will emit it)     |
   | `aim/set`            | `pitch`, `yaw` (radians), `durationMs`    | the shown aim (one decimal) changes or comes to rest; another bot; first tick  |

   A sender reuses one object per event type (no allocation per tick); a listener copies what it keeps.

3. **State that changes rarely stays bus state.** Scores, the tray, the client lines and the phase reach their
   containers through `createBusSignal`/`createBusSignalWhere`. Values with a known timed course travel as events. The
   aim (T-421) is neither: the player's mouse turns it by any amount on any tick, so it has no timed course, and as
   state it was replaced at tick rate while the bot turned. It travels as `aim/set`, emitted only when the text the HUD
   shows (one decimal per axis) changes, once more with the exact value when it comes to rest, and at once
   (`durationMs` 0) for a new active bot and on the first tick. Pitch and yaw left `MatchHud`; the last tick's aim is
   `bus.live.pitch` and `bus.live.yaw` for a container mounted mid-match.
4. **The element tweens between the two states an event names, on its own clock**, through `@botzin/ui/motion`
   (anime.js): the power bar from `from` to `to` over `durationMs`, linear, then holds; the clock from `remainingMs` to
   0, linear, then holds; the weapon name held for `holdMs` then hidden (`--game-ease-state`); the aim from the value it
   shows to the event's over `durationMs` (the one tick the change took), linear, the heading the short way round. The
   next event sets the exact resting value, so drift between the UI's clock and the sim's never accumulates past one
   event.
5. **Containers subscribe with `onBusEvent`** (`shell/bus-signals.ts`), which removes the listener with the owner. A
   container mounted mid-match starts from one read of `bus.live` (the last tick's values), never from a subscription
   to it.

## Why

- **Per-tick values through the store (what the old Classic HUD did through `subscribeLive`)** lost: it updates the DOM
  at tick rate (31 Hz) for values whose course is known in advance, which is what the owner ruled out.
- **Events emitted by the simulation itself** lost: the sim is deterministic Rust whose outputs are the snapshot; adding
  UI events to it would change the sim's interface (and its parity tests) for a presentation need, and the glue can
  derive them exactly from two ticks.
- **Edge detection inside the UI containers** lost: it would have the UI read per-tick values to find the edges, the
  same per-tick subscription in another place.
- **A ping-pong charge** (the owner's example said "ping-pong style") lost to the original: the charge clamps at 1 and
  holds (`image.rs`, `bin:0x432bc0`); the tween module keeps `alternate` for a weapon whose rule needs it.
- **The aim as bus state (T-413)** lost (T-421): a turning bot replaced the bus match at tick rate, the per-tick update
  the owner ruled out. **A turn-start event with a rate, tweened toward the pitch limit** (the T-421 draft) lost: the
  sim's look rule has no rate and no yaw limit. `Player::updateMove` adds each `Move`'s pitch and yaw and clamps the
  pitch only, to the datablock's `minLookAngle`/`maxLookAngle` (`packages/sim/src/player_physics.rs` `look`,
  `bin:0x4ac670`); the yaw wraps. The `Move` angles are mouse motion summed per tick (`scenes/match/controls.ts`
  `mouseMove`, `sample`; the original's `getMouseAdjustAmount`), so a turn's rate changes from tick to tick, and a tween
  toward a limit would run past where the bot stops (INV-UI-001). `aim/set` tweens between two ticks' values, both
  known.

## Consequences

- The HUD never subscribes to a per-tick value; `bus.live` and `subscribeLive` remain for the debug panel and the one
  read a container makes at mount.
- While the player turns the bot, `aim/set` arrives on each tick whose shown tenth changes: the player's own input,
  echoed. Nothing is emitted while the aim is still.
- Charge and clock start events carry durations computed from the sim's rate; a sim stall (pause, a long rollback)
  leaves the UI ahead until the next event. The shell's dev pause holds the clock in its container.
- A new HUD value with a timed course needs a new `HudEvent` member, its detector in `hud-events.ts` with a test, and a
  container that tweens it; a value without one stays state.
- `motd/broadcast` has no emitter until the MASE transport carries broadcasts.
