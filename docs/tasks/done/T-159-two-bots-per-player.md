# T-159: Two bots per player in a URL match, as the original's bot-count option

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. Every rule the bot count touches is ported from the scripts or binary and cited: the option and its bounds (`serverCmdSelectNumBotz`, `base/server/gamelobby.cs:168-182`), the default (`$Game::PlayersPerClient = 1`, `gamelobby.cs:25`), when the extra bot spawns (`game.cs:217`, `TurnClient.addPlayer()` in DeathMatch), which bot a client controls each turn (`controlPlayer`, `lockPlayers`) and how turns rotate between clients and their bots, and how the score and the game-over test count a client with two bots. Anything not found is a `HYPOTHESIS` in this file.
  2. Headless Rust tests in `packages/sim` cover each cited rule for 2 clients x 2 bots: four bots in the right slots, the spawn timing, the control and turn rotation over at least one full round, and game over when one client's bots are all dead. They pass with `cargo test`.
  3. A URL parameter (`?bots=1|2`; name it in this file) selects the count for both a local `?match` and a URL relay match; absent means the original's default, 1. Out-of-range values follow what `serverCmdSelectNumBotz` does. Both peers agree on the count (the host's or the room's value; cite how the original shares it, `commandToAll('NumBotzSelect', ...)`). A Bun test covers the parsing.
  4. A two-browser relay match with `bots=2` shows four bots, the turn passes to each client's bots as the ported rule says, and both peers' state hashes match. This is recorded in a new e2e case the worker adds (not `e2e/mvp.ts`, which is the orchestrator's) with its log under `work/t-159/`, and `test:e2e` passes.
  5. `test:classic` 10/10 and the completion line pass.
- **Attempts:** 1/3
- **Depends on:** T-144, T-066, T-085

## Objective

Each of the two players in a URL match controls two Bot01 bots, four in total (`requirements.md` "Match size"), chosen by a URL parameter that ports the original's lobby option.

## Done when

- [x] Oracle items 1-5 (item 5 per the Attempt 1 entry)

## Notes / evidence

- **Already done (T-144):** `packages/sim` `setup.rs::validate` accepts 1 to `ruleset.playersPerClient.max` (2); test `two_bots_per_client_take_slots_zero_and_one` (`docs/research/match-rules.md` row 9).
- **Starting points (orchestrator, 2026-11-08):** `gamelobby.cs:25` sets the default to 1; `gamelobby.cs:175` `if (%value > 2.0)`; `game.cs:1` `$Game::MaxPlayersPerClient = 10`; `game.cs:217` adds the second bot at the client's turn start in DeathMatch; `server.cs:177` sends `PlayersPerClient` with the turn time to clients. Check whether Classic is the DeathMatch game type here.
- **Write paths:** `packages/sim/**`, `apps/game/src/match/**`, `apps/game/src/net/**`, `apps/game/src/shell/**`, `apps/game/src/pages/**`, a new `apps/game/e2e/` case and its registration in `e2e/run.ts`, `work/t-159/`, this file, `docs/mail/T-159.md`, `docs/research/match-rules.md`. Off limits: `apps/game/src/renderer/**`, `apps/game/src/audio/**`, `apps/game/src/effects/**` and `e2e/allocation.ts` (T-158 is working there), and `e2e/mvp.ts`. If the renderer needs a change, write it in `docs/mail/T-159.md` and the orchestrator routes it.

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-08)

- **Rules (item 1):** option `gamelobby.cs:168-183` (wrap: above 2 gives 1, below 1 gives 2; admin and lobby gate; `commandToAll('NumBotzSelect')` `:182`; client `+`/`-` `client/gamelobby.cs:97`); default `:25`; both bots at start `game.cs:537`; refill only for the turn client `game.cs:217`; `lockPlayers` `:227`/`:274`/`:350`; `controlPlayer` keeps `Player` `:1021`; game over `game.cs:1264-1271` is score or empty team for 2 clients, bots only for one client, and `removePlayer` `:774-779` re-adds the turn client's last bot first. Classic is DeathMatch (`game.cs:7`). Written up in `docs/research/match-rules.md` "Bot count option (T-159)".
- **Finding:** "game over when one client's bots are all dead" is not a rule of the original with 2 clients; the test asserts the original's behaviour (match continues; ends on score `two_enemy_kills_of_two_different_bots_reach_the_score_limit`).
- **URL parameter:** `?bots=1|2` (`apps/game/src/match/bot-count.ts`, Bun test `bot-count.test.ts`); the host's share URL keeps the query, so both peers read the same value. Set from `shell/Game.tsx`, read by `hotSeatSetup` (renderer left untouched, see `docs/mail/T-159.md`).
- **Rust:** `setup.rs::select_num_botz`; six tests in `tests/match_rules.rs` (T-159 block). `cargo test` 241 passed (`work/t-159/cargo.log`).
- **e2e:** `e2e/bots.ts`, `--mode bots`, also run by `both`; scripted client presses Tab from its second own turn (`scripted-inputs.ts`). PASS in `work/t-159/e2e-bots.log`.
- **HYPOTHESIS:** non-numeric `?bots=` reads as 0 and wraps to 2; a joiner that edits the query desyncs (no setup handshake).

- **Orchestrator review (2026-11-08): PASS.** Re-ran `cargo test` in `packages/sim` (241 pass) and `pnpm --filter @botzin/game test` (445 pass). Read the worker's logs: `work/t-159/test-e2e.log` (PASS, 144 ok, including the four `[bots]` checks: turns A, B, A, B; four distinct shooters, two per team; equal hashes over 1 268 ticks; no console errors), `classic.log` (10/10). Code read: `bot-count.ts` follows `gamelobby.cs:175-179`. The oracle's "game over when one client's bots are all dead" was the orchestrator's wording, not a rule of the original; the worker tested the original's `game.cs:1264-1271` instead, which is right. The renderer still reads the count through the `chosenBotsPerPlayer` store (`docs/mail/T-159.md` has the explicit form); acceptable for the MVP.
