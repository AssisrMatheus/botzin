# T-153: Make the MVP milestone pass (steps 3 and 5)

- **Goal:** G2, G4
- **Agent:** re-analyst
- **Oracle:** PASS when `pnpm --filter @botzin/game test:e2e:mvp` reports 7/7 steps, run twice. Any change to `apps/game/e2e/mvp.ts` is made only after the orchestrator approves it in this file, because the evidence moved (T-141 HUD, T-144 rules, T-151/T-152 input) and not the game. `test:e2e` and `test:classic` 10/10 still pass, and so does the completion line.
- **Attempts:** 0/3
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

## Questions

## Attempt log
