# T-178: A waiting player's camera orbits the acting bot, and its mouse only moves that orbit

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. When the local client does not hold the turn, the camera is the original's orbit (mode 2) on the acting bot from
     the turn start until the shot (`game.cs:850-864` `focusOnObject`; distance and idle follow per
     `docs/research/camera.md` T-169), not the chase camera; from the shot on, the existing modes stay. Unit test in
     `camera-rig.test.ts`, plus a two-client scenario where client B's mode is `botOrbit` during A's turn and returns
     to `bot` on B's turn.
  2. For a waiting client, mouse deltas move only the orbit; free look (`z`) and first person (`e`) do nothing
     (`docs/research/waiting-player.md` section 2). Test: `route` with a waiting target returns `{pitch: 0, yaw: 0}`
     and leaves the head state unchanged.
  3. `test:e2e`, Classic 10/10, `test:e2e:mvp` 7/7 and the completion line pass (orchestrator runs the suites).
- **Attempts:** 0/3
- **Depends on:** T-177, T-165 (shares `apps/game/src/renderer/match-engine.ts`)

## Objective

Match the original's view for players who are not acting: their own orbit on the acting bot, no free look.

## Done when

- [ ] Oracle item 1
- [ ] Oracle item 2
- [ ] Oracle item 3

## Notes / evidence

- T-177 follow-ups F1 and F2 (`work/t-177/followups.md`); the port picks the camera from the snapshot alone
  (`rigTarget`, `match-engine.ts:835`).

## Questions

## Attempt log
