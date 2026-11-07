# T-123: Scripted aimer for the MVP oracle

- **Goal:** G3
- **Agent:** re-analyst
- **Oracle:** PASS when (1) `apps/game/src/match/scripted-inputs.ts` can steer yaw and pitch toward the opponent from
  the snapshot (deterministic: same inputs on both pages, no wall-clock or random input), opt-in by a URL knob, with a
  unit test; (2) `pnpm --filter @botzin/game test:e2e:mvp` with the knob reaches a `gameOver` event in both recorded
  runs, each run finishing in under 15 minutes, and two runs give identical per-step verdicts; (3) step 5's expectation
  in `mvp.ts` matches `docs/research/match-flow.md` (T-121): after `gameOver` and the end delay, scores and kills are
  cleared and a new game starts on the same map with both bots alive at full health, and the HUD score equals the
  snapshot before `gameOver`; (4) the completion line exits 0.
- **Attempts:** 0/3
- **Depends on:** T-117, T-121 (research page for step 5)

## Objective

Make MVP step 5 observable: with neutral aim, 22 514 ticks produced one self-kill and no match verdict (T-117).
This is oracle-harness work: it changes how the test plays, never what the game does or what a step expects.

## Done when

- [ ] Oracle items 1-4

## Notes / evidence

`mvp.ts` may gain the knob in the URL it opens and the step 5 expectation change in oracle item 3 (orchestrator
decision 2026-11-07: "score carries" was not from evidence); its other step checks stay unchanged.

## Questions

## Attempt log
