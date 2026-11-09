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
- **Attempts:** 1/3
- **Depends on:** T-177, T-165 (shares `apps/game/src/renderer/match-engine.ts`)

## Objective

Match the original's view for players who are not acting: their own orbit on the acting bot, no free look.

## Done when

- [x] Oracle item 1 (unit test `camera-rig.test.ts` "a waiting client"; scenario `apps/game/e2e/waiting-camera.ts` PASS)
- [x] Oracle item 2 (unit test; scenario check 4: `z`/`e` and a 40 px mouse move leave head 0, mode botOrbit, orbit yaw moved)
- [x] Oracle item 3 (suites `work/s-0109c/`)

## Notes / evidence

- T-177 follow-ups F1 and F2 (`work/t-177/followups.md`); the port picks the camera from the snapshot alone
  (`rigTarget`, `match-engine.ts:835`).

## Questions

## Attempt log

### Attempt 1

- **Change:** `createCameraDirector().update(..., waiting)` returns `botOrbit` instead of `bot` for a client that does not
  hold the turn (`camera-rig.ts`); `match-engine.ts` `waitingClient(snapshot)` (local client set, `turnClient` set and
  different) feeds it, ignores `e` (FOV) for such a client, and `cameraState().mode` exposes the director mode. `route`
  already returns `{0,0}` with the head untouched for an orbit target, so the mouse path needed no `controls.ts` edit.
- **Evidence:** rules `game.cs:850-864`, `:1040-1062` via `docs/research/waiting-player.md`. `HYPOTHESIS`: `e` zoom does
  nothing for a waiting client. Phase `starting` is sampled one frame ahead of the director, so a stale `bot` shows there.
- **Checks:** `bun test src/match src/renderer/match` 143 pass; tsc, eslint, prettier clean on touched files;
  `bun run e2e/waiting-camera.ts` 5/5 PASS (frame `work/t-178/waiting-orbit.png`).

- **Orchestrator review (2026-11-09): PASS, done.** The suites ran on the combined tree with T-178, T-179 and T-180
  (`work/s-0109c/`): e2e exit 0, Classic 10/10, MVP 7/7 twice, presets PASS, `waiting-camera` 6/6 (`waiting2.log`),
  completion line exit 0 (`completion2.log` lint, `completion3.log` format, typecheck and test). Orchestrator check
  change in `e2e/waiting-camera.ts`: a waiting client may show `item` in the `starting` phase. At endTurn every client
  orbits the new item (`game.cs:837-848`, T-170). The `active` phase stays `botOrbit` only. The three tasks are
  committed together, because their sim, schema, frame and `match-engine.ts` changes interleave in the same files.
