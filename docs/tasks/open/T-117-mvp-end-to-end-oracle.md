# T-117: MVP end-to-end oracle: two browsers, one match by URL over the relay

- **Goal:** G3, G4
- **Agent:** re-analyst
- **Oracle:** PASS when (1) `pnpm --filter @botzin/game test:e2e:mvp` exists and runs to completion (no harness crash
  or timeout) and prints one `PASS`/`FAIL` line per MVP step below, then a summary line; (2) two consecutive runs give
  identical per-step verdicts; (3) every `FAIL` step has an entry in `docs/mail/orchestrator.md` naming the step, the
  observed value, the expected value and its evidence source (task file, research page or `bin:`/script citation);
  (4) `pnpm lint && pnpm format && pnpm typecheck && pnpm test` exit 0. A step that FAILs because the game lacks the
  feature does not fail this task; a step that cannot be observed (no hook to read it) does.
- **Attempts:** 0/3
- **Depends on:** T-066, T-085, T-090, T-114

## Objective

One recorded oracle that plays the MVP as a user would: two `agent-browser` sessions open one match link over the
Rust relay (`apps/relay`), and the script checks every MVP step from the snapshot/bus state, not from screenshots.

MVP steps (expected values come from the ported Rust sim and its cited evidence, never from descriptions):

1. Both pages join by URL and agree on the match (same client count, same `GOLDEN`-style state hash at a tick).
2. Turns alternate between the clients; the turn timer expires and passes the turn when no one fires.
3. A shot from each side flies, explodes, damages (health drops by the sim's value) and applies knockback.
4. A bot dies; the death is scored (`score.rs` `on_death`/`inc_score`) on both pages.
5. The round ends (winner or round limit per `score.rs`), the round resets (bots respawn, health restored) and the
   score carries over; the HUD (React DOM) shows the same score as the snapshot.
6. Both pages' state hashes stay equal through the whole run.
7. Memory: after a match restart, `renderer.info` memory counts (geometries, textures) and every renderer pool size
   return to the values recorded after the first match start.

Scripted inputs may drive aiming and firing (`apps/game/src/match/scripted-inputs.ts`) so the run is deterministic.

## Done when

- [ ] Oracle items 1-4
- [ ] Recorded run output saved under `work/t-117/` and its summary pasted in the Attempt log

## Notes / evidence

Existing harness: `apps/game/e2e/{run,relay,net,match,browser}.ts`. Host rule: one e2e suite at a time
(`pgrep -f 'e2e/run.ts'` empty before starting).

## Questions

## Attempt log
