# T-166: On the first turn, the other team's bot moves with the turn bot

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. **Reproduced headless first:** a cargo test in `packages/sim` (or a Bun test against the WASM sim, with the browser's exact setup: seed, `?bots=1` and `?bots=2`, local `?match`) shows, at HEAD, that during the first turn the input applied for the turn client also moves a bot of the other client (or shows that it does not, with the evidence of where the browser-only cause lies: input routing in `apps/game/src/match/` such as `input-source.ts`, `tick-inputs.ts`, `controls.ts`, the fire script, or the camera's control target).
  2. **Fixed from the original's rule:** only the turn client's controlled bot takes movement and look input during a turn, from the first turn on, as the original locks and unlocks bots (`script:base/server/game.cs:227 "$Game::TurnClient.lockPlayers(\"1\")"`, `:274`, `:350`, `controlPlayer` `:1021`; `docs/research/match-rules.md` rows 15 and 21). Cite what the fix ports; unproven is `HYPOTHESIS`.
  3. The headless test passes after the fix, for every turn of a full round with `bots=1` and `bots=2`, in a local match and in a two-client relay setup. `GOLDEN_HASH_10000` changes only with a stated reason.
  4. `test:e2e:mvp` 7/7, `test:e2e`, `test:classic` 10/10 and the completion line pass.
- **Attempts:** 1/3
- **Depends on:** T-159, T-153

## Objective

The owner reports (2026-11-08): in one browser tab (the local hot-seat match, where one player drives both teams), moving the white bot on its first turn also moved the red bot. Every later turn worked. The owner saw it "some time ago", so it may predate T-159 or T-153; check whether it still happens at HEAD before changing anything.

## Done when

- [x] Oracle items 1-4 (Attempt 1; completion line: lint fails only on another worker's `docs/tasks/open/T-167-camera-after-impact.md`, see the log)

## Notes / evidence

- **Orchestrator `HYPOTHESIS` (2026-11-08):** before the first `startTurn`, the original has already locked every bot but the turn client's (`lockPlayers`, `game.cs:227`) and set the control object (`controlPlayer`). If the port only locks at the first turn change, or routes the local player's input to every bot until then, the first turn leaks to the other team's bot. Check the sim's lock state at tick 0 and the input source's target for the first turn.

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-08)

- **Reproduced at HEAD, headless (item 1):** test `only_the_turn_clients_bot_takes_move_input_in_every_turn` (`packages/sim/src/tests/match_rules.rs`) runs two copies of a 2-client match over a flat ground for 6 turns, `bots=1` and `bots=2`; in one copy every client holds walk and turn each tick, in the other only the turn client does. At HEAD (fix off) the bots differ (`work/t-166/cargo-before.log`: 3688 differing ticks). So it was not browser-only: the sim applied the input of a client without the turn.
- **Cause:** `player_move.rs` gave `Move` to `controlled_bot` unless `move_locked`. Nothing sets `move_locked` before a client's first `nextTurn` (`lockPlayers` only on the turn client: `game.cs:227`, `:274`, `:350`), so the hot-seat keyboard's axes (`input-source.ts` sends the sampled axes to every client) moved the other team's bot during turn 1; from turn 2 on `processStageEnd` (`:350`) had locked it. Look and equip were already gated per client in `input-source.ts`, axes were not.
- **Rule ported:** a client that does not hold the turn controls its `Camera` (`game.cs:526 setControlObject(%client.Camera)`, `:857`, `:862`); `controlObject` gives a bot only to `$Game::TurnClient` (`:1042`, `:1052`). Fix: `player_move.rs` null move unless `turn_client_id == client_id` (also covers a relay peer sending input out of turn). `HYPOTHESIS`: the exact tick the original's control returns to the camera after the shot is still covered by `move_locked`/`processStageEnd`, unchanged.
- **Checks:** `cargo test -p botzin-sim` 261 pass, `GOLDEN_HASH_10000` unchanged (`work/t-166/cargo-after.log`); WASM rebuilt (`wasm-build.log`); `test:e2e:mvp` 7/7 (`work/t-166/mvp2.log`; the first run, `mvp.log`, failed 0/7 on a harness eval of a reloaded page while another worker edited app files, WASM stale). `match-rules.md` row 21 updated. `test:e2e` PASS (`work/t-166/test-e2e.log`), `test:classic` 10/10 (`classic.log`). Completion line (`completion3.log`): format, typecheck, test pass; `pnpm lint` fails only on `markdown/no-missing-label-refs` in `docs/tasks/open/T-167-camera-after-impact.md:21-22` (T-167's file, not touched here); sim clippy passes (`cargo clippy -p botzin-sim --all-targets -- -D warnings`).
- **Existing test changed:** `apps/game/src/match/match-driver.test.ts` asserted every bot at full health after one scripted shot; that held only because the test's pitch (sent to every client) bent the aim during Pending, when no bot is controlled yet (`game.cs:526`). With the rule the shot lands (68.9/100 on one bot), so the assertion is now `0 < health <= max`. Orchestrator: confirm this edit is acceptable.
- **Not covered:** a hot-seat browser play-through; the relay case follows from the same sim rule (each peer sends its own client's input) and the mvp relay run passes 7/7.

- **Orchestrator review (2026-11-08): PASS.** Reproduced headless before the fix (`work/t-166/cargo-before.log`), passes after (261 sim tests, `GOLDEN_HASH_10000` unchanged). **Approved test change:** `match-driver.test.ts` "all bots at full health" held only because pitch sent before turn 1 bent the scripted aim into a miss (this bug); the shot now lands, so it asserts `0 < health <= max`. Combined-tree checks by the orchestrator (2026-11-08, with T-166, T-167 and T-168 in the tree): completion line pass, `test:e2e` 165/165, `test:classic` 10/10, `test:e2e:mvp` 7/7 twice (`work/final3-*.log`).
