# T-179: Gestures (`ctrl 1..0`, `serverCmdPlayGr`)

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when any client, at any time, can play gestures 1 to 10 as the original allows: the bind
  (`ctrl 1..0`), the command (`serverCmdPlayGr`, `game.cs:1175`), the `gr01..gr10` action threads and the
  `PlayerGR*` sounds (`player.cs:1401`), ported as a sim command plus a bind, with a parity test of the command against
  the script; and `test:e2e`, Classic 10/10, `test:e2e:mvp` 7/7 and the completion line pass (orchestrator runs the
  suites).
- **Attempts:** 0/3
- **Depends on:** T-177, T-165 (shares `packages/sim`)

## Objective

Port the original's gestures, open to every player, waiting or acting.

## Done when

- [ ] The oracle passes

## Notes / evidence

- T-177 follow-up F3 (`work/t-177/followups.md`, `docs/research/waiting-player.md`).

## Questions

## Attempt log
