# T-153: Make the MVP milestone pass (steps 3 and 5)

- **Goal:** G2, G4
- **Agent:** re-analyst
- **Oracle:** PASS when `pnpm --filter @botzin/game test:e2e:mvp` reports 7/7 steps, run twice. Any change to `apps/game/e2e/mvp.ts` is made only after the orchestrator approves it in this file, because the evidence moved (T-141 HUD, T-144 rules, T-151/T-152 input) and not the game. `test:e2e` and `test:classic` 10/10 still pass, and so does the completion line.
- **Attempts:** 2/3
- **Depends on:** T-117, T-144, T-151, T-152

## Objective

The milestone run on 2026-11-07 (`work/milestone-mvp/e2e-mvp.log`, HEAD `efe5a40`) passed 5/7 steps.

- **Step 3:** each of client 1's 5 shots damages. Each of client 2's 5 shots flies and explodes with `damaged=0`.
- **Step 5:** there is no game over after 22 467 ticks, with the round counter at 22 of limit 28. The check reports "no HUD score element", although `hud-score-team1` and `hud-score-team2` exist and show `0` and `-2`.

## Done when

- [ ] The oracle passes

## Notes / evidence

Diagnose before changing anything:

- **Step 3:** find out whether client 2 misses because of the game (for example the scripted aim or the turn after T-152's sign change, T-151's routing of look to the turn client, or the second bot per player from T-144) or because of the geometry the check assumes. Compare with the original's rule wherever the game is involved.
- **Step 5:** find out whether the match end is wrong in the sim against `score.rs` and the original's rules (T-144, `docs/research/match-rules.md`), or whether the check's tick budget or HUD lookup predates T-144 and T-141.

- **Approved check change (orchestrator, 2026-11-08): four bots.** The evidence moved: `requirements.md` "Match size" is now two players with two bots each, and T-159 ported `?bots=` (`gamelobby.cs:168-183`). `apps/game/e2e/mvp.ts`: `BOTS_PER_PLAYER = 2`; both pages open `?match&bots=2...`; step 1 also requires 4 bots in each page's first trace entry (both bots exist from the match start, `game.cs:537`); step 7's local restart opens `?match&bots=2&debug`. Typecheck, lint and format pass; not yet run. The worker never edits this file.

## Questions

Proposed edits to `apps/game/e2e/mvp.ts` (a worker may not edit it; the orchestrator approves them). The game follows the ported rules in both steps.

1. **Step 5, tick budget (line 37).** `PLAY_TIMEOUT_MS = 720_000` gives about 22 400 ticks at the page's 31.2 ticks/s. With no kills the verdict is the round limit: headless, the same script and seed `[2,3]` over the real terrain and statics give `GameOver` at tick 30 236 (`winner_team 1`, scores 0 and -2; `work/t-153/probe2.log`, `work/t-153/t153_probe.rs.txt`), plus `AFTER_GAME_OVER_TICKS` 700 afterwards. Edit: `const PLAY_TIMEOUT_MS = 1_200_000;` (about 31 000 ticks needs about 1 000 s). Evidence moved: T-144 (round and score limits, `score.rs:204-212`, round limit 28 for 2 clients). The check passed 6/7 at T-117 only because step 5 was already failing the same way (`T-117` Learned line: "no verdict in 22 514 ticks with neutral aim").
2. **Step 3, aim.** The page's script (`apps/game/src/match/scripted-inputs.ts`, `holdTicks: 10`) holds the trigger 10 ticks with neutral look. Headless, with the browser's exact setup, a 10-tick charge lands 18 m from bot 2's spawn at (31.1, -281.0, 68.9) every turn (bot 1 is 175 m away) and lands 5 to 7 m from bot 1's own spawn, so "client 1 damages" is bot 1 hurting itself (`Damaged bot_id 1` after `ShotFired bot_id 1`) and client 2 can never damage anything. Aiming at the enemy and charging 30 to 120 ticks reaches the enemy half of the map (probe, `HOLD=30..120 AIM=1`). So no value of the current knobs passes step 3. Needs a new task (T-154, `apps/game/src/**`): an opt-in `aim=enemy` mode of the fire script that sends Move yaw and pitch toward the other bot (original signs, T-152) and brackets the charge from the last `explosion` event's distance to the enemy. Then mvp.ts line 232 adds `&aim=enemy`, and `everySideHit` (line 508) counts a `damaged` event only when `event.botId` differs from the shooter's bot id, so self-damage no longer passes it.
3. With 1 to 3 done, step 5's HUD lookup needs no change: `hud-score-team1`/`hud-score-team2` exist and show the snapshot scores (`0`, `-2`), and `hudPairs` was empty only because no `gameOver` had happened.

**Orchestrator answer (2026-11-07): all three edits approved.** The evidence moved: T-144's round limit (`score.rs:204-212`) makes a no-kill match end at tick 30 236. The page's neutral 10-tick shot cannot reach the enemy 175 m away, so self-damage was passing the check. The game is right in both steps.

- **Attempt 2 (worker):** add the opt-in `aim=enemy` mode to the fire script (`apps/game/src/match/scripted-inputs.ts`) as proposed in item 2, with Bun tests. It must be a dev and debug test driver only, absent from production builds like the other `?debug` seams (T-136 and T-137 checks). It sends Move yaw and pitch in the original's signs and brackets the charge.
- **Orchestrator:** after attempt 2 lands, edit `mvp.ts`: `PLAY_TIMEOUT_MS = 1_200_000`, `&aim=enemy` in the page URL, and `everySideHit` counting only damage to a bot other than the shooter's. Then run the milestone.

**Milestone after attempt 2 (orchestrator, 2026-11-07, `work/milestone-mvp/e2e-mvp-3.log`):** 2/7. Run 2 (`e2e-mvp-2.log`, 0/7) is void: the orchestrator's commit at 22:28 rewrote unstaged app files and the dev server reloaded the pages.

- **Step 3:** `aim=enemy` in the browser hits once (client 1, shot 3); client 2 never hits. The probe predicted hits by shot 3 or 4, so the TypeScript driver differs from the Rust probe.
- **Step 4:** no deaths, a consequence of step 3.
- **Step 2:** all turns pass except the last (turn 56, gap 32 992 ms against 19 000): game over fell in it. The check never saw a match end before; decide from the code whether this is a check edge case or a real end-of-match timing rule.
- **Step 5:** game over at tick 32 508 with team scores 0 and 0, and the sim names team 1 the winner while the check expects no winner. Which side wins a tie, in `score.rs` and in the original?
- **Step 7:** after restart 2 there are 3 entities and 29 draw calls, against 2 and 22. Is it a field item present at that moment (T-145 timing), or an item that survives a restart, against the original?

- **Related (orchestrator, 2026-11-07):** Classic row 9 (restart memory) flaked in T-150, T-151 and T-155 (`work/t-155/classic-2.log`), which may share step 7's cause. Diagnose both together.

## Attempt log

### Attempt 1 (re-analyst, 2026-11-07): diagnosis, no game change

- **Method:** `work/t-153/t153_probe.rs.txt` (an ignored integration test, removed from `packages/sim/tests` so lint stays clean) replays the page's script (equip at `starting`, 10-tick trigger, neutral look, seed `[2,3]`) over `TerrainWorld` plus `StaticsWorld` with the map's DTS files, as `ffi.rs:182-190` builds it. It reproduces the milestone log exactly: bot 2 spawn (33.6457, -299.232, 83.449) then z 82.459, bot 1 killed only by itself at tick 2816 (killer null), final bot 1 position (-115.66, -256.68, 66.31), bot 2 at 100 health. Without statics it does not (bot 2 spawn z 72.8), so the statics matter.
- **Step 3 cause: check assumption, not game.** Every neutral shot of bot 2 explodes at (31.08, -280.997, 68.885), 18 m away, and damages nobody; bot 1's shells explode 5 to 7 m from itself and damage itself (5 `Damaged bot_id 1`). Spawn yaw is 0 by design (`spawn.rs:334`); T-151 and T-152 are not involved, because the page sends zero look when the mouse is idle (`input-source.ts` routes only a sampled look).
- **Step 5 cause: check budget.** Nothing kills, so only the round limit ends the match. The sim does it at tick 30 236 (`score.rs verdict`, round counter above 28); the check stops at 720 s, about 22 467 ticks, round 22. The HUD ids exist and match; the "no HUD score element" text is a consequence of no `gameOver`.
- **Fixes made:** none to game or sim (no game defect found). Proposals are under Questions.
- **Not run:** `test:e2e:mvp`, `test:e2e`, `test:classic`: no code changed, so a rerun repeats the 2026-11-07 result.

### Attempt 2 (re-analyst, 2026-11-07): `aim=enemy` scripted aimer

- **Built:** `apps/game/src/match/scripted-aim.ts` (aim maths in the original's Move signs, T-152; a feedback aimer), `scripted-inputs.ts` (`aim` option, `look()`), `input-source.ts` (adds the script's look to the turn client's), `Game.tsx` (`?aim=enemy`) and `match-engine.ts` (passes `aim`). Off by default, so existing runs are unchanged. The fire script learns only from confirmed `explosion` events.
- **Algorithm:** aim at enemy plus a correction; charge = ground range to that point / metres flown per tick of charge last shot (start 3); after each landing the rate is re-measured and the correction grows by 0.8 of the miss. A plain bisection over the charge was tried first in the probe and failed (wind moves each shell 30 to 60 m sideways and the range is not monotone in the charge), so the loop corrects the aim point instead.
- **Headless evidence** (`work/t-153/probe-aim.log`, probe `work/t-153/t153_probe.rs.txt`, same algorithm in Rust over the browser's terrain and statics, seed `[2,3]`): bot 1 (client 1) takes `Damaged` from client 0's shots at ticks 2937 and 3947, bot 2 (client 0's) from client 1's shot at 3484, all by the third or fourth of the 5 shells. The match then ends by the round limit at tick 32 394, so the approved `PLAY_TIMEOUT_MS` raise is still needed. The probe is not in the tree.
- **Tests:** `scripted-aim.test.ts` (aim signs, wrap, aimer maths and determinism, script look and learning, confirmed-only events, and a source scan that only `match-engine.ts` imports the scripted modules and `Game.tsx` loads the engine only under `import.meta.env.DEV`). The TS port is checked against the maths, not run against the sim; the browser MVP run is the first end-to-end check.
- **Checks:** `pnpm --filter @botzin/game test` and the completion line pass (`work/t-153/completion.log`); `test:e2e` passed (`work/t-153/e2e.log`, includes the production checks). `test:classic` and `test:e2e:mvp` not run (orchestrator runs the mvp edits).
