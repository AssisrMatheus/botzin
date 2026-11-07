# T-121: Match end, round reset and score as the original plays them

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when (1) `docs/research/match-flow.md` documents, with citations (`base/server/game.cs` and other
  decompiled scripts by path and function, `bin:` addresses if the engine is involved), what the original does when a
  mission's game ends: the `gameOver` condition, the end delay, whether scores and kills reset or carry, what starts
  next (new mission, same map, lobby), and how bots respawn and health is restored; (2) `packages/sim` implements
  exactly that, with one `cargo test` per cited rule (`~/.cargo/bin/cargo test -p sim` exits 0); (3) any change to
  `GOLDEN_HASH_10000` is explained in the Attempt log; (4) `pnpm --filter @botzin/game test:e2e:mvp` still prints
  PASS for steps 1-4, 6 and 7; (5) the completion line exits 0. Where the evidence disagrees with step 5's expectation
  in `apps/game/e2e/mvp.ts` (for example, scores do not carry over), write it to `docs/mail/orchestrator.md`; never
  edit `mvp.ts`.
- **Attempts:** 0/3
- **Depends on:** T-117

## Objective

Close the sim part of MVP step 5 (T-117): today `end_mission` (`packages/sim/src/turn.rs`) zeroes scores, clears bots
and returns to `Lobby`; the evidence decides what the MVP should do instead (no lobby in the MVP: the next game starts
on the same map).

## Done when

- [ ] Oracle items 1-5

## Notes / evidence

T-117 finding: `docs/tasks/done/T-117-mvp-end-to-end-oracle.md`, `docs/mail/orchestrator.md` (2026-11-07 entry).

## Questions

## Attempt log
