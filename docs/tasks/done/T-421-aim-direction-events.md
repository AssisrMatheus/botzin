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
- **Oracle (proposed restatement, attempt 1, re-architect, 2026-11-20; the worker may not change its own oracle, so
  the validator or the owner accepts or rejects it):** the sim's look rule has no rate and no yaw limit (below,
  "Attempt 1"), so a turn-start event with a rate and a limit cannot exist without extrapolating (INV-UI-001); the
  orchestrator's brief allowed the fallback (tween to each new target on a change of the shown value). The checks that
  replace the start/end pair, none weaker on the per-tick rule: `AimDirectionContainer.dom.test.tsx` turns the bot for
  2 s with an uneven step per tick (mouse input) and reads the angle and direction texts at the start, the middle and
  the end of the turn equal to `aimAngle`/`aimDirection` of the sim's values at those ticks; a tick that changes the
  live aim without an event moves nothing (the container follows events only, never per-tick state); between two ticks
  it shows values between them and never past the new one; the heading tweens the short way across the box's wrap.
  `hud-events.test.ts` pins one `aim/set` per tick whose shown tenth changes, none while still, the exact resting value
  once, another bot at once; `match-hud-feed.test.ts` pins that a turning bot never replaces the bus match. Plus
  `e2e/run.ts --only dev:match` and `--mode allocation`.
- **Attempts:** 1/3
- **Depends on:** T-403 (done)

## Objective

Make the aim readout follow the same rule as the power bar and the clock: the sim glue emits a turn-start and a
turn-end event, and the UI tweens between them, so the DOM no longer re-renders at tick rate while the bot turns.

## Done when

- [x] Chosen by the orchestrator in the owner's absence (2026-11-20, owner to confirm): events, since the milestone
      brief says the UI is never updated per tick from the sim; reverting to the exception is ADR 0040 plus this diff
- [x] `apps/game/src/scenes/match/hud-events.ts` emits the aim's events from the sim's snapshot (restated: `aim/set`
      `{ pitch, yaw, durationMs }` on a change of the shown value; no rate and no limit exist in the sim's rule, so none
      is read from a datablock and no per-bot constant is used)
- [x] `AimDirectionContainer.tsx` listens with `onBusEvent` and tweens with `@botzin/ui/motion` (`tweenValue`), linear,
      between the shown aim and the event's; the last write is the exact value; `hud-same.ts` no longer compares pitch
      and yaw
- [x] ADR 0040 amended (still Proposed: Decision 2's table, Decision 3, 4, Why, Consequences), `docs/specs/ui/hud.md`
      events table updated
- [x] Oracle passes (the proposed restatement, pending review); `e2e/run.ts --only dev:match` and `--mode allocation`
      pass (no allocation on the tick path)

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

### Attempt 1: 2026-11-20, re-architect (Opus), with T-419

- **Found:** the sim's look rule has no rate and no yaw limit. `Player::updateMove` (`bin:0x4ac670`, port
  `packages/sim/src/player_physics.rs` `look`) adds each `Move`'s pitch and yaw to the body and clamps only the pitch,
  to the bot datablock's `minLookAngle`/`maxLookAngle` (`ArmorDef`); the yaw wraps into `0..2 pi`. The `Move`'s angles
  are the mouse motion summed per tick and quantised (`apps/game/src/scenes/match/controls.ts` `mouseMove`, `sample`;
  the original's `getMouseAdjustAmount`); no key turns the bot (A and D are the strafe axes). So the turn rate is the
  player's input and changes from tick to tick: a turn-start event with a rate tweened toward a limit would run past
  where the bot stops. The datablock fields the draft asked for exist for the pitch only and are the sim's clamp, which
  the tween never needs (it moves between two sim values).
- **Done:** `aim/set { pitch, yaw, durationMs }` (`HudEvent`), emitted by `createHudEvents` from the feed's `AimTick`
  (a class: its own map) on a tick whose shown tenth of either axis changes (`durationMs` the tick), once with the exact
  value when the aim rests inside a tenth, at once (0) for another active bot and on the first tick; nothing while the
  aim is still, and no degrees computed then. Pitch and yaw left `MatchHud` and `classicSame`; the match feed passes
  them as `aim` on `match/update`, which the bus writes to `live.pitch`/`live.yaw` (the container's one read at
  mount). `AimDirectionContainer` tweens from the shown aim to the event's with `tweenValue` (the heading the short way,
  `hud-rules.ts` `aimTurn`), cancelled on removal. In the allocation gate's match the aim never moves (the harness only
  fires), so the old per-tick state was not the T-419 trigger; T-419's cause is the entity objects' maps.
- **Checks:** `bun test` of `hud-events.test.ts`, `match-hud-feed.test.ts`, `hud-rules.test.ts`, `game-bus.test.ts`,
  `live-text.test.ts`; DOM tests of `src/shell/match-hud/` (26 pass, 0 fail); `tsc --noEmit` (game) exit 0; ESLint on
  every changed file clean. Suites and the gate: T-419's attempt log.
- **Open:** the first "Done when" box is the owner's (keep the exception or events); the orchestrator directed events
  under the owner's T-403 rule, which no agent message replaces. The task stays open for that answer.
- **Runs (key `69ea0e5-c7e3e02426ebe7b5`, real GPU):** `--only dev:match` `PASS game e2e`; `--mode allocation` 5 of 5
  PASS (T-419's attempt log). Proposed oracle's tests pass: `AimDirectionContainer.dom.test.tsx` (5 tests),
  `hud-events.test.ts`, `match-hud-feed.test.ts`, `hud-rules.test.ts` (`aimTurn`). Left open for the first box (the
  owner's answer) and for the validator's or owner's review of the restated oracle.

### 2026-11-20 validator (Opus re-architect) and orchestrator

- **Validator** (`work/t-419/validator.md`): PASS WITH FOLLOW-UPS. The restated oracle is sound (the sim's `look` has
  no turn rate, so start/end events with a rate would extrapolate, INV-UI-001) and the implementation meets it.
  Mutations: an event every tick, no exact event at rest, the long way across the wrap, no immediate event on a bot
  change: each red. Dropping the tween's cancel on unmount stayed green.
- **Orchestrator:** restated oracle accepted on the validator's recommendation. Added the missing test (`a readout
removed in the middle of a change stops its tween`); with the cancel removed it is red. Still to the owner: the
  readout changes at least once per tick while the mouse turns, from the UI's tween clock; say if the tick-rate
  exception should come back instead. Moved to `done/`.
