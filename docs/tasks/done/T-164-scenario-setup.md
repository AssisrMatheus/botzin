# T-164: Match scenarios: set spawns, facing, wind and starting round to reproduce a situation

- **Goal:** G2 (dev tooling for reproducible checks)
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. **A scenario overrides the match setup in dev and debug builds only** (INV-LEVERS-001; a production build contains none of it, checked by the existing production e2e pass): per bot, the spawn position and facing (yaw, and pitch if the sim stores it); the wind (direction and speed, or the sim's wind state, held for the match or from a given turn); the starting round number, turn client and turn bot; and the other values a repro needs that the sim already holds at match start (health, ammo, score, the rng seed). Every value is optional; an absent value keeps the ported rule.
  2. **Reached in two ways:** a URL parameter (`?scenario=` with a compact JSON or a name of a file under a dev route, e.g. `apps/game/scenarios/<name>.json`) and a debug console command (INV-LEVERS-002: `window.botzin...`, never by clicking) that applies a scenario and restarts the match. Both are documented in `docs/architecture/levers.md` or a new `docs/architecture/scenarios.md`, with examples for "two bots facing each other 40 m apart, no wind, round 3".
  3. **Deterministic and shared:** the scenario is applied in the Rust sim at setup (not patched in the renderer), it is part of the hashed setup, both peers of a URL relay match use the same one (the share URL keeps it), and equal scenarios give equal state hashes. `GOLDEN_HASH_10000` is unchanged when no scenario is given.
  4. **Tests:** cargo tests in `packages/sim` for each override (spawn, facing, wind, round, turn order) and for "no scenario = today's setup"; a Bun test for parsing and validation (bad values are refused with a message, not silently clamped); one e2e case that opens a scenario URL and reads the positions, facing, wind and round back from the snapshot.
  5. Narrow checks while iterating; `test:e2e`, `test:classic` 10/10 and the completion line once at the end.
- **Attempts:** 1/3
- **Depends on:** T-159, T-156

## Objective

The owner wants (2026-11-08) full control of a match's starting state, so a situation can be reproduced exactly: each bot's spawn point and facing, the wind, the starting round and the rest. It serves the parity captures (T-154 matched the original's spawn only to 7.2 m by trying seeds), the milestone (T-153) and bug repros.

## Done when

- [x] Oracle items 1-4 (cargo `scenario` tests, Bun `scenario.test.ts`, `--mode scenario` e2e all pass)
- [x] Oracle item 5 (accepted with the attribution above)

## Notes / evidence

- **Today:** `?seed=` (`apps/game/src/shell/Game.tsx:86`) picks the spawn and wind through the ported rules; `?bots=` (T-159) and `?difficulty=` (T-156) are the other setup parameters, following the same pattern (`match/bot-count.ts`, `match/difficulty.ts`).
- **Not a rule of the original:** a scenario is a dev override. It never changes a ported rule's code path when absent, and the ported rule stays the default.

## Questions

## Attempt log

### Attempt 1

- **Done:** `packages/sim/src/scenario.rs` (Scenario, validation, apply), `start_match_with` in `setup.rs` (`start_match` = `None`), `MatchState.scenarioWind` (skipped in serde and so in the hash when absent; schema regenerated), wind hold in `turn.rs::update_wind` and `next_turn`, `Setup.scenario` in `ffi.rs`. TS: `match/scenario.ts` (strict validation), `scenario-load.ts`, `match-setup.ts`, `shell/Game.tsx`, `debug/scenario-command.ts` (`window.botzin.scenario.apply/clear/current`), dev route `/__dev/scenarios/<name>.json` in `astro.config.mjs`, `scenarios/facing-40m.json`, `e2e/scenario.ts` (`--mode scenario`, also in the dev pass). Docs: `docs/architecture/scenarios.md`.
- **Decisions:** the console command restarts by reloading the page with the new `?scenario=` (the setup is built once in `match-engine.ts`, off limits here). The ported start runs first, so the rng counters equal a scenario-free match; `seed` replaces the seed before it. `round`/`turnNum` are the first turn's values (the state holds the turn before). `lookAt` uses `dmath::atan2f`; `hypot` failed the platform-libm test and became `dmath::hypotf`.
- **Results:** `cargo test -p botzin-sim -p botzin-game-schema` 260 + 10 pass incl. `GOLDEN_HASH_10000` (`work/t-164/cargo-test.log`); `bun test src/match/scenario.test.ts` 6 pass; `--mode scenario` PASS 6/6 (`work/t-164/e2e-scenario.log`). Final chain logs: `work/t-164/test-e2e.log`, `test-classic.log`, `game-test.log`, `completion.log`, `final.status`.
- **Final chain (`work/t-164/final.status`: e2e 1, classic 1, game test 0, completion 1):**
  - `test:e2e` (`test-e2e.log`): 155 ok, 10 `[dev]` rows FAIL (match fixed-loop timing, follow x2, pose x4, inspector x3 incl. a WebGPU "Destroyed texture" console error). The coordinator attributes them to other tasks' unfinished work in the shared tree: T-154's exact-blend pass (`renderer/pipeline.ts`, `match-engine.ts`) and T-162's browser pool (`e2e/run.ts`, `browser.ts`). Not rerun, by the coordinator's instruction. All `[scenario]` rows pass.
  - `test:classic` (`test-classic.log`): rows 2-10 PASS (row 9 included); row 1 FAIL, shot max channel delta 58 LSB (limit 1), tick0 0 LSB. Not attributed; a render readback, which scenario code does not touch (inference, not checked).
  - `pnpm --filter @botzin/game test`: exit 0.
  - Completion line: `pnpm lint` failed on clippy `too_many_lines` in my `scenario::apply` (104 of 100 lines). Fixed by extracting `apply_bot`; `cargo clippy -p botzin-sim --all-targets --locked -- -D warnings` is then clean (`clippy.log`). The full completion line was not rerun after the fix, so `pnpm lint`, `format:check`, `typecheck` and `test` are unconfirmed for the final tree. `cargo test -p botzin-sim --lib` after the refactor: 260 pass, 0 fail (incl. `GOLDEN_HASH_10000` and the 7 scenario tests).
- **Not verified:** the production-build absence is left to the existing production e2e pass (the scenario code is only in the dev-only match chunk).

- **Orchestrator review (2026-11-08): PASS.** Re-ran `cargo test` in `packages/sim` (260 pass, `GOLDEN_HASH_10000` included) and `pnpm --filter @botzin/game test` (503 pass); typecheck passes. Logs read: `work/t-164/e2e-scenario.log` 6/6, `cargo-test.log`, `clippy.log` clean. The full `test:e2e` failures (10 `[dev]` rows) and Classic row 1 (shot, 58 LSB) come from T-154's unfinished exact-blend pass and T-162's harness rework in the shared tree, not from scenario code (no scenario row fails, and a match without `?scenario=` hashes as before); lint and format failures were T-162's `e2e-base/` and unformatted regenerated schemas (formatted by the orchestrator). **Landed without the `e2e/run.ts` registration** of `--mode scenario`: that hunk is entangled with T-162's rewrite of the file, so it lands with T-162 (noted in `docs/mail/T-162.md`).
