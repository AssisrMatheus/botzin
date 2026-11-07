# T-123: Headless match-end test and MVP step 5 alignment

- **Goal:** G3
- **Agent:** re-analyst
- **Oracle:** PASS when (1) a headless Rust test in `packages/sim` (no browser) drives the golden match from scripted,
  deterministic inputs to a `gameOver` event and through the end delay, and asserts each step 5 rule against
  `docs/research/match-flow.md` (T-121) with its script citations: the winner per `score.rs` `verdict`, scores and
  kills cleared, a new game on the same map, both bots alive at full health; (2) the test runs in seconds and its
  per-tick hash is stable across two runs; (3) step 5's expectation in `apps/game/e2e/mvp.ts` is aligned with the
  same research page (cleared scores, not carried) for the milestone end-to-end run, without running it as this
  task's oracle; (4) the completion line exits 0.
- **Attempts:** 0/3
- **Depends on:** T-117, T-121 (research page for step 5)

## Objective

Check MVP step 5 from the code, not by playing (owner rule, 2026-11-07, AGENTS.md "Validate from the code"): a
headless sim test reaches game over and checks the match-end rules T-121 recovered. In the browser, T-117 saw one
self-kill and no verdict in 22 514 ticks; playing longer is not the fix. This is oracle work: it never changes what
the game does.

## Done when

- [ ] Oracle items 1-4

## Notes / evidence

`mvp.ts` may change only step 5's expectation (orchestrator decision 2026-11-07: "score carries" was not from
evidence); its other step checks stay unchanged. A scripted aimer in the browser is no longer needed.

## Questions

## Attempt log
