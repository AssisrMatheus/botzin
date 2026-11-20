# T-421: AimDirection on turn events instead of per-tick bus state

- **Goal:** G1
- **Agent:** re-analyst (re-architect for the ADR 0040 change)
- **Oracle:** a container DOM test on the tween clock (`apps/game/src/shell/match-hud/AimDirectionContainer.dom.test.tsx`)
  that turns the bot for 2 s on a stubbed bus: `AimDirection` renders at most twice per turn (start and end), never
  once per tick, and its angle and direction texts at 0, 1/2 and the end of the turn equal what the sim's pitch and yaw
  give at those ticks (`hud-rules.ts` `aimAngle`, `aimDirection`); a turn that reaches the datablock's limit holds
  there (INV-UI-001, no value past the limit); plus a `hud-events.test.ts` case that pins the `aim/turn-start` and
  `aim/turn-end` sequence, `ratePerMs` and the limits for a bot whose datablock values differ from the default. Or, if
  the owner keeps the exception: the owner's answer recorded in ADR 0040 and this file, and the task closed without code.
- **Attempts:** 0/3
- **Depends on:** T-403 (done)

## Objective

Make the aim readout follow the same rule as the power bar and the clock: the sim glue emits a turn-start and a
turn-end event, and the UI tweens between them, so the DOM no longer re-renders at tick rate while the bot turns.

## Done when

- [ ] The owner chose: replace the exception with events (the rest of this list), or keep it (record it, close)
- [ ] `apps/game/src/scenes/match/hud-events.ts` emits `aim/turn-start { from, ratePerMs, limit }` per axis when a turn
      starts and `aim/turn-end { value }` when it stops, from the sim's snapshot; the rate and the limits come from the
      active bot's datablock (generic bot code, no per-bot constants)
- [ ] `AimDirectionContainer.tsx` listens with `onBusEvent` and tweens toward the limit with `@botzin/ui/motion`,
      linear; the end event sets the exact value; `hud-same.ts` no longer compares pitch and yaw for the HUD
- [ ] ADR 0040 superseded or amended (a new ADR if its Decision 3 changes), `docs/specs/ui/hud.md` events table updated
- [ ] Oracle passes; `e2e/run.ts --only dev:match` and `--mode allocation` pass (no allocation on the tick path)

## Notes / evidence

- Today: `AimDirectionContainer.tsx:21-22` selects `state.match.pitch` and `state.match.yaw` with `createBusSignal`;
  `hud-same.ts:80-83` makes a match update a change whenever the one-decimal text of either moves, so while a key turns
  the bot the element re-renders at tick rate (31 Hz). ADR 0040 Decision 3 and "Why" ("Events for the aim lost for
  now") record this as an exception: the turn has no known end, and the limits are not in the HUD values.
- The T-415 validator (`work/t-415/validator.md`, section 5) calls the exception weak: the power charge also has an
  unknown end (release) and is tweened toward its clamp with an end event. The same shape fits the aim: tween toward
  the datablock's limit at the datablock's rate, and let the end event set where the turn stopped.
- Owner rule (T-403 brief): the simulation never updates a HUD element per frame; values with a known course travel as
  events and the UI tweens them (INV-UI-001: never past the two known states).
- Find the turn rate and the pitch and yaw limits in the bot datablocks the sim already reads (generic bot physics:
  each bot's own values, never code constants); cite the datablock fields and the sim code that applies them.

## Questions

- **2026-11-20, for the owner:** keep the AimDirection tick-rate exception of ADR 0040, or replace it with the
  turn-start/turn-end events above?

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../architecture/agent-loop.md#attempt-log-entry)).
