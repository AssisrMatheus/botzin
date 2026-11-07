# T-123: Scripted aimer for the MVP oracle

- **Goal:** G3
- **Agent:** re-analyst
- **Oracle:** PASS when (1) `apps/game/src/match/scripted-inputs.ts` can steer yaw and pitch toward the opponent from
  the snapshot (deterministic: same inputs on both pages, no wall-clock or random input), opt-in by a URL knob, with a
  unit test; (2) `pnpm --filter @botzin/game test:e2e:mvp` with the knob reaches a `gameOver` event in both recorded
  runs, each run finishing in under 15 minutes, and two runs give identical per-step verdicts; (3) the completion
  line exits 0.
- **Attempts:** 0/3
- **Depends on:** T-117

## Objective

Make MVP step 5 observable: with neutral aim, 22 514 ticks produced one self-kill and no match verdict (T-117).
This is oracle-harness work: it changes how the test plays, never what the game does or what a step expects.

## Done when

- [ ] Oracle items 1-3

## Notes / evidence

`mvp.ts` may gain only the knob in the URL it opens; its step checks stay unchanged.

## Questions

## Attempt log
