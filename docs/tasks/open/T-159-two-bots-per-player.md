# T-159: Two bots per player in a URL match, as the original's bot-count option

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. Every rule the bot count touches is ported from the scripts or binary and cited: the option and its bounds (`serverCmdSelectNumBotz`, `base/server/gamelobby.cs:168-182`), the default (`$Game::PlayersPerClient = 1`, `gamelobby.cs:25`), when the extra bot spawns (`game.cs:217`, `TurnClient.addPlayer()` in DeathMatch), which bot a client controls each turn (`controlPlayer`, `lockPlayers`) and how turns rotate between clients and their bots, and how the score and the game-over test count a client with two bots. Anything not found is a `HYPOTHESIS` in this file.
  2. Headless Rust tests in `packages/sim` cover each cited rule for 2 clients x 2 bots: four bots in the right slots, the spawn timing, the control and turn rotation over at least one full round, and game over when one client's bots are all dead. They pass with `cargo test`.
  3. A URL parameter (`?bots=1|2`; name it in this file) selects the count for both a local `?match` and a URL relay match; absent means the original's default, 1. Out-of-range values follow what `serverCmdSelectNumBotz` does. Both peers agree on the count (the host's or the room's value; cite how the original shares it, `commandToAll('NumBotzSelect', ...)`). A Bun test covers the parsing.
  4. A two-browser relay match with `bots=2` shows four bots, the turn passes to each client's bots as the ported rule says, and both peers' state hashes match. This is recorded in a new e2e case the worker adds (not `e2e/mvp.ts`, which is the orchestrator's) with its log under `work/t-159/`, and `test:e2e` passes.
  5. `test:classic` 10/10 and the completion line pass.
- **Attempts:** 0/3
- **Depends on:** T-144, T-066, T-085

## Objective

Each of the two players in a URL match controls two Bot01 bots, four in total (`requirements.md` "Match size"), chosen by a URL parameter that ports the original's lobby option.

## Done when

- [ ] Oracle items 1-5

## Notes / evidence

- **Already done (T-144):** `packages/sim` `setup.rs::validate` accepts 1 to `ruleset.playersPerClient.max` (2); test `two_bots_per_client_take_slots_zero_and_one` (`docs/research/match-rules.md` row 9).
- **Starting points (orchestrator, 2026-11-08):** `gamelobby.cs:25` sets the default to 1; `gamelobby.cs:175` `if (%value > 2.0)`; `game.cs:1` `$Game::MaxPlayersPerClient = 10`; `game.cs:217` adds the second bot at the client's turn start in DeathMatch; `server.cs:177` sends `PlayersPerClient` with the turn time to clients. Check whether Classic is the DeathMatch game type here.
- **Write paths:** `packages/sim/**`, `apps/game/src/match/**`, `apps/game/src/net/**`, `apps/game/src/shell/**`, `apps/game/src/pages/**`, a new `apps/game/e2e/` case and its registration in `e2e/run.ts`, `work/t-159/`, this file, `docs/mail/T-159.md`, `docs/research/match-rules.md`. Off limits: `apps/game/src/renderer/**`, `apps/game/src/audio/**`, `apps/game/src/effects/**` and `e2e/allocation.ts` (T-158 is working there), and `e2e/mvp.ts`. If the renderer needs a change, write it in `docs/mail/T-159.md` and the orchestrator routes it.

## Questions

## Attempt log
