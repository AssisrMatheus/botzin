# T-167: The camera after the projectile explodes, as the original does

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. The original's camera sequence from the shot to the next turn is recovered and cited in `docs/research/camera.md`, replacing the `HYPOTHESIS` items it touches: the 800 ms hand-over after the shot (`script:base/server/weapon.cs:172`, `:134`), what happens at impact and explosion (`script:base/server/weapon.cs:224 "focusOnObject("0", %obj.getEyeTransform(), ...)"`: the object, the transform, the min/max distances, and whether the camera orbits the impact point), how long it stays there, and when and how it returns to the bot (`script:base/server/game.cs:351` `focusOnObject($Game::TurnClient.Player)` at the stage end, `:540`, `:847`, `:1059`, `GameConnection::focusOnObject` `:850-856`). Check the engine side (`Camera::setOrbitMode` `bin:0x47b2a0`, `processTick`) with REA where the scripts do not settle it. Unproven items are `HYPOTHESIS`.
  2. The port's camera follows that sequence, timed from the sim's own events (shot, explosion, stage end), deterministic on both peers, with tunables as levers. A Bun test (`camera-rig.test.ts` or a new one) checks the camera's target and mode at each step for one shot, including the hold after the explosion and the return time.
  3. Frames saved as PNG under `work/t-167/` at the explosion, during the hold and at the return, viewed; reuse the original's frames under `work/*/` (e.g. `work/t-154/a6/`, `a12/`) to compare where the original's camera is after impact.
  4. `test:e2e` (camera-follow and effects checks), `test:classic` 10/10 and the completion line pass.
- **Attempts:** 1/3
- **Depends on:** T-151, T-154

## Objective

The owner reports (2026-11-08) that when the projectile hits and the status is "exploding", the port's camera comes back to the bot too early.

## Done when

- [x] Oracle item 1 (attempt 1)
- [x] Oracle item 2 (attempt 1)
- [x] Oracle item 3 (accepted by the orchestrator, see review): port frames saved and viewed; no original frame of the camera after impact exists (T-154 blanked `focusOnObject`), so no comparison to the original
- [x] Oracle item 4 (orchestrator re-runs on the combined tree): `test:e2e` PASS, `test:classic` 10/10, lint, typecheck, format of my files pass; `pnpm test` has 1 failure outside this task (below)

## Notes / evidence

- **Orchestrator lookup (2026-11-08):** `weapon.cs:224` focuses the turn client's camera on object `"0"` with the projectile's eye transform at impact, which reads as an orbit around the impact point with no object; the return to the bot is `game.cs:351` at the stage end. `HYPOTHESIS` until item 1.
- `docs/research/camera.md` "Orbit camera (projectile and focus)" already lists the 800 ms hand-over and notes the port keeps `camera.follow` on the bot until the projectile hands over.

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-08): items 1, 2 done; items 3, 4 partly

- **Item 1 (`docs/research/camera.md`, "Orbit camera").** The camera does not return at the stage end. Sequence: `onStartFire` -> `processStageEnd` focuses the bot in orbit mode (`game.cs:364`, `:341-351`); 800 ms after the last shot `controlObject(%p)` -> `focusOnObject(%p)`, orbit mode 2 on the projectile (`weapon.cs:172`, `game.cs:1040`, `:850-856`, `bin:0x47b312`); impact and explosion do nothing to the camera; on removal `onRemove` arms `endTurn` after `endTurnTime` (2000 ms default, 6000 for the sub-flak cannons) and focuses the camera on the point with the projectile's eye transform, mode 3 (`weapon.cs:206-224`, `bin:0x47b31e`); `endTurn` -> `processStageEnd` refocuses the bot only if the control object is not the camera (`game.cs:346-351`), and it is the camera, so nothing happens; `nextTurn` (`TurnEndDelay` 2000 ms later, `game.cs:2-3`, `:338`) -> `controlPlayer` -> `controlObject(Player)` returns the camera. Hold: 4000 ms for SingleCannon. Finding: Botzin's `Projectile` derives from `ShapeBase` (RTTI of `.?AVProjectile@@`, `bin:0x76977c`), so `getEyeTransform` and the camera fields work on it; the orbit tick adds `cameraRotOffset` to the camera pitch (`bin:0x47a473`). `HYPOTHESIS`: mouse rule of `Camera::processTick`; the projectile's rotation equals its velocity; continuous heading follow in mode 2.
- **Item 2.** `createCameraDirector` (`camera-rig.ts`) picks bot, object or point from the snapshot (follow id and turn phase `flying` or `ending`, so deterministic on both peers); `match-engine.ts` `rigTarget` and `frameCamera` use it, the orbit starts along the projectile's heading with pitch minus `orbitRotPitch` (new lever, `camera-params.ts`, `levers.ts`). `camera-rig.test.ts` "the camera over one shot": 3 new tests (the mode at each step, the held point, the start angles). `bun test src/match/camera-rig.test.ts` 18 pass.
- **Item 3.** `work/t-167/capture.ts` (scripted shot, `?match&debug&clock=manual&script=fire`): `explosion.png`, `hold.png`, `return.png` (viewed; the scripted shot lands next to the bot, so the point is near it); `capture.log` shows the camera fixed from the removal (sim ms 7872) to `starting` (12384). Not done: any comparison with the original's camera, since none of its frames show it (T-154 blanked `focusOnObject`); a Proton run that leaves `focusOnObject` alone would settle the orientation `HYPOTHESIS`es.
- **Item 4.** `work/t-167/e2e.log` PASS, `classic.log` 10/10, `lint.log` (the one error, a sort-order rule, fixed after), `typecheck.log` pass. `pnpm format:check` flagged `docs/research/match-rules.md` (another worker's, not touched). `pnpm test` (`test.log`): one failure, `match-driver.test.ts` "one scripted shot advances the turn" (a bot's health below max after the shot); the sim and that test are not touched by this task, and the working tree holds another worker's uncommitted sim changes (`packages/sim/src/player_move.rs`), so `HYPOTHESIS`: theirs.

- **Orchestrator review (2026-11-08): PASS, item 3 accepted with its gap.** Viewed `work/t-167/hold.png`: the camera holds the impact point. The target and timing are ported from the scripts and binary (strong); the orbit orientation stays `HYPOTHESIS` because no frame of the original shows its camera after impact (T-154's captures disabled `focusOnObject`); a Proton run with the camera hooks left alone would settle it. Combined-tree checks by the orchestrator (2026-11-08, with T-166, T-167 and T-168 in the tree): completion line pass, `test:e2e` 165/165, `test:classic` 10/10, `test:e2e:mvp` 7/7 twice (`work/final3-*.log`).
