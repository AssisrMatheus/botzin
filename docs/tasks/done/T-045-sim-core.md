# T-045: Simulation core (match tick in Rust)

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** `packages/sim` (Rust, pure functions per INV-DATA-001 and ADR 0011) runs the tick loop, schedules, turn phases, turn order, score, limits, verdict, respawn and spawn choice over `MatchState`, with projectiles stubbed; scripted scenarios from `research/game-rules.md` hit each phase transition at its exact simulation millisecond, the score table, and score and round limits for N = 1..10 equal the cited formulas; a 10 000-tick sync test (roll back one tick every tick) keeps hashes equal; `rust-gate negative` passes
- **Attempts:** 1/3
- **Depends on:** T-044 (done)

## Objective

Vertical slice: the match rules as code (T-044 follow-up). Rules come only from cited script/binary evidence.

## Notes / evidence

ADR 0011, `packages/game-schema`, `research/game-rules.md`, `research/physics.md`. Rules and values come only from the
original's code and data (AGENTS.md). Log through `botzin-log` (`architecture/logging.md`).

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:** created `packages/sim` (`botzin-sim`, Rust, native and `wasm32-unknown-unknown`, in the root workspace
  members) over `botzin-game-schema`: `start_match` (turn order, limits, team mix, first spawns, wind, `Pending`),
  `tick_with` / `tick` (scheduled events due, then the weapon-image update, then the projectile tick), the turn loop
  (`nextTurn`, `startTurn`, `endTurn`, `onStartFire`, `onFire`, `ProjectileData::onRemove`, `endMission`),
  `checkGameState` and `onDeath` scoring, `Armor::Damage`, respawn and `removePlayer`, `leave_client`,
  `pickSpawnPoint` / `getTerrainLevel`, the image state machine, counter-based RNG, the desync hash, the snapshot ring
  and `sync_test`. Two seams: `WorldQuery` (`world.rs`) and `ProjectileStep` (`projectile.rs`, stub `FixedFlight`).
  Schema change in `packages/game-schema`: `MiscAction::EndTurn` added (the post-flight `endTurn` lives in
  `$Game::MiscSchedule`, `script:base/server/weapon.cs:217`), regenerated `state.schema.json`, doc comments on
  `schedules.misc`, `next_turn`, `end_mission` and `num_spawns`; mapping and pinned totals unchanged (218 mapped, 20
  hypotheses). `pnpm-lock.yaml` gained the `packages/sim` importer.
- **Oracle:** `cargo test -p botzin-sim` 58 passed native; `pnpm --filter @botzin/sim test` 58 passed native and 58
  passed under `wasm32-unknown-unknown` (same pinned state hash after 10 000 ticks on both);
  `pnpm --filter @botzin/rust-gate start negative packages/sim` -> `PASS rust-gate negative: 9/9 fault checks
caught, baseline clean (packages/sim)`; `pnpm --filter @botzin/sim lint` and `typecheck` clean.
- **Output (the named oracle clauses):**
  - phase transitions at exact ms (default clock, no shots): `Starting` 4000, `Active` 6000, warning 16000, `Ending`
    21000, next `Starting` 23000 (`4000 + 19000 n`), for 15, 18 and 21 s clocks; shot turn with the trigger released in
    tick 199: `Releasing` 6368, `Flying` 7392 (`StartFire` = 32 ticks), `Ending` 9392, next `Starting` 11392, `Active`
    13392; verdict at 10 016 -> `endMission` at 20 016 (tests in `src/tests/turns.rs`, `rules.rs`, each naming its
    `script:` citation);
  - score table (enemy kill +2/-1, team kill -2, self kill and no killer -2, pusher credit, departed killer, dead bots
    ignored), limits for N = 1..10 x three clocks equal an independent restatement of `game.cs:471-491`
    (`limits_for_one_to_ten_clients_equal_the_cited_formulas`), verdict (score limit, gap, round limit, empty team,
    one client, tie chain);
  - `inv_net_002_rolling_back_one_tick_every_tick_keeps_the_hashes_equal_for_10000_ticks`: roll back one tick every
    tick for 10 000 ticks of a two-client match with turns, shots, two kills and both respawn paths; states, events and
    hashes equal, and equal to a run that never rolled back; also a 7-tick rollback through verdict, `endMission` and the
    lobby, and a negative test that the sync test catches a stepper with hidden state.
- **Learned (new findings from the scripts; each is cited in the tests):**
  1. `$Game::MiscSchedule` is one variable that holds the clock warning, the fallback `nextTurn`, the post-flight
     `endTurn`, the ordinary `nextTurn` and `endMission`; every `cancel($Game::MiscSchedule)` kills all of them
     (`game.cs:376-380`, `:374`, `weapon.cs:216`). Consequence, ported as written: a verdict reached inside `endTurn`
     (the out-of-area kill, `game.cs:333`) arms `endMission` (`:1304`) and `processStageEnd` (`:354`) then cancels it,
     so the match stays `Over` and never returns to the lobby (`a_verdict_inside_end_turn_loses_its_end_mission`).
  2. `%this.numSpaws++` (`game.cs:1142`) is a typo: `numSpawns` stays 0 (`:527`), so the client term of the spawn score
     (`:1091-1092`) is never added; only the global term (`:1095-1096`) acts. The `state.mvp.json` fixture has
     `numSpawns` 1 and 2, which the original never produces.
  3. `getTerrainLevel(..., %ignoreCrowd)` passes `%ignoreCrowd` as `%checkEmpty` (`game.cs:1139`): in the normal case no
     crowd check runs (two bots can spawn on one point); it runs only in the last-resort case.
  4. `if (%bestScore == 0.0)` (`game.cs:1098`) makes every candidate replace the best while the best score is 0.
  5. No script refills ammunition: a `SingleCannon` bot has 5 shots (`singlecannon.cs:242`, `maxInv` 100 is only a cap),
     and the simulation's `reset()` does not refill either; after 10 turns both bots are empty (`HYPOTHESIS`, T-005/T-038,
     whether the engine `reset()` or anything else restores ammo). The 10 000-tick test uses content with 100 rounds.
- **HYPOTHESIS left (each labelled in the code; recovering task):**
  - T-037: charge accumulates `powerRate` per second and caps at 1; `getImageLastPower` is the charge at release.
  - T-042 / T-005: order inside a tick (scheduled events, then the image update, then projectiles; ties by a fixed
    order, not posting order); an image state timeout is `ceil(timeout / 32 ms)` object ticks (the original accumulates
    `f32`, so exact multiples may take one more); `disableMove` also blocks the trigger; `SimSet::shuffle` is a uniform
    Fisher-Yates; the first weapon is mounted at spawn (`equip_slot` input is not applied).
  - T-038: `applyDamage` adds, clamps to `[0, maxDamage]` and disables at `maxDamage`; `reset()` clears damage,
    state, velocity, last-hit records and timers and restarts the image; `containerBoxEmpty` is a point-in-cube test;
    `isPointSubmerged` is the water block's box.
  - T-048: `isInMissionArea` is the XY rectangle of `Area` (height not checked).
  - T-049: movement, aim deltas (`yaw`, `pitch`, `axes`) are not applied; nothing in this task moves a bot after spawn.
- **Not done / out of scope:** projectile flight, charge curve, radius damage and push (T-047, T-037, T-038); terrain
  ground and collision (`WorldQuery` has no terrain implementation, T-048); items on the field, drones, decoys,
  `playersPerClient` 2 (refused with `SimError::Unsupported`, the state has no `playerNum`), `equipItem`, the lobby
  and the meta score.
- **Next:** orchestrator: review, move the task to `done/`, promote the findings above into `research/game-rules.md`
  and the glossary (suggested text in `docs/mail/orchestrator.md`).

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run: `pnpm --filter @botzin/sim test` 58 passed native and 58 on wasm32 (same pinned 10 000-tick
  hash); `rust-gate negative packages/sim` 9/9. Findings and hypotheses move to `research/sim-core.md` and corrections to
  `research/game-rules.md` via T-056.
