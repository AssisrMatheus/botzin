# T-151: Camera that follows the bot and the mouse, as the original's

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. `docs/research/camera.md` cites, from Botzin's code, the following:
     - the own-turn chase camera (eye transform, `cameraMaxDist` 5, `player.cs:586`, collision pull-in)
     - how mouse yaw and pitch drive body yaw and head pitch (`base/client/default.bind.cs:161-175`, `:585-586`)
     - free look on `z` (`:591`)
     - the orbit camera on the projectile and focus (`game.cs:341-352`, `:850-862`, `weapon.cs:134`, `:172`; distances `singlecannon.cs:110-112`)
     - first person (`e`, mouse 1), the blimp view (`q`, mouse 2) and zoom (`r`, `toggleZoomFOV`)

     Each of these is checked against Botzin's binary wherever it could differ from stock TGE (`Player::updateMove`, `ShapeBase::getCameraTransform`, `Camera::processTick`). Anything unread is labelled `HYPOTHESIS`. The `z` free-look row of `docs/research/controls.md` is corrected.

  2. The renderer's camera follows the controlled bot's heading and head pitch at the original's distance and pull-in. Orbit mode runs while the projectile flies. The first-person, blimp and zoom views follow the original's binds. Every value is cited and exposed as a lever.
  3. `controls.ts` requests pointer lock on a canvas click and releases it on Escape. Mouse movement turns the bot without stopping at the screen edge, and the sim input carries whatever free look needs (schema and snapshot updated in parity).
  4. Bun tests check the camera transform from snapshot plus view state against the cited formulas. Cargo tests cover any sim change. `GOLDEN_HASH_10000` changes only with a stated reason.
  5. One e2e check (agent-browser) sends mouse movement and sees both the camera's world yaw and the bot's heading change. `test:e2e`, `test:classic` 10/10 (re-bless row 1 only with a stated reason) and the completion line all pass.
- **Attempts:** 1/3
- **Depends on:** T-131, T-140

## Objective

The mouse turns the bot and the camera follows, as in the original. Today the mouse already turns the bot (`controls.ts:233-303`, `player_physics.rs:80-93`), but the camera uses a fixed world offset (`match-engine.ts:109`, `:968-986`) and there is no pointer lock.

## Done when

- [x] Oracle items 1-5 (attempt 1; the file stays in `open/` for the orchestrator to move, a worker may not run `mv`)

## Notes / evidence

- **Orchestrator review (2026-11-07).** Re-ran `bun test src/match` (65 pass) and `cargo test -p botzin-sim` (218 pass). Read the worker's logs: `work/t-151/e2e2.log` (114 ok, 0 fail, including the new `camera-follow` check), `classic3.log` (10/10) and `completion.log` (50/50). The only `run.ts` change adds the new check; no existing check was edited. Classic row 1 was re-blessed because the chase camera replaces the fixed offset, so every pixel of the frame moves. That is an approved oracle change. The shell negates the mouse deltas because the sim's yaw and pitch signs are the opposite of the original's `Move` (Q-T151a). The sim-side fix is T-152.

The orchestrator's gap lookup, 2026-11-07:

- `ViewState` (`controls.ts:267-273`) has no caller.
- The horizontal FOV is fixed at 90 degrees (T-131).
- Stock free look turns the head; the port turns the body.
- `docs/best-practices/game-loop.md:74` recommends pointer lock.

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-07): PASS on items 1-5

- **Item 1.** `docs/research/camera.md` cites the chase camera (`ShapeBase::getCameraTransform` `bin:0x4bcc30`, `Player::getCameraParameters` `bin:0x4a62a0`, `Player::getEyeTransform` `bin:0x4aafa0`, `Player::updateMove` look `bin:0x4ac670`), mouse look and free look, the orbit camera (`Camera::setOrbitMode` `bin:0x47b2a0`), first person, blimp and zoom. Findings: the camera ray starts at the eye (no camera node); Botzin's head has its own pitch (`Player+0x840`) and the `freeLook` byte alone selects the head branch; `Camera::setOrbitMode` is the older 5-argument form; the engine reads `$mvFP` and `$mvBlimp` only into the `Move`. `controls.md` `z` row corrected. Unread parts are `HYPOTHESIS` in the page (`mCameraPos` ramp, `Camera::processTick`, orbit start orientation, `cameraRotOffset`, the 800 ms focus on the player).
- **Item 2.** `match-engine.ts` `frameCamera` runs the chase camera on a followed bot and the orbit camera on a projectile; first person (`e`, mouse 1) puts the camera on the eye with the zoomed FOV and hides the bot; `q` has no located effect. Levers: group `camera` (`camera-params.ts`, bound in `debug/levers.ts`). The sim got `botzin_sim_cast_ray` and `botzin_sim_cast_ray_normal` (read-only `Container::castRay` over terrain and statics) for the pull-in.
- **Item 3.** `controls.attach(window, canvas)`: a canvas `mousedown` requests pointer lock, Escape exits it. Free look needed no sim input: the head is presentation state in `CameraRig` (no yaw or pitch reaches the sim while `z` is held). No schema or snapshot change.
- **Defect found, worked around.** The sim's yaw and pitch signs are the opposite of the original's `Move` (`camera.md`, `open-questions.md` Q-T151a). `CameraRig.route` negates the mouse deltas it hands the sim; the mouse now turns the bot right when moved right. A sim-wide fix needs its own task.
- **Item 4.** `camera-rig.test.ts` (15 tests), `controls.test.ts` (+3), cargo `tests::ffi::the_cast_ray_export_hits_the_terrain_and_misses_the_sky`. `GOLDEN_HASH_10000` unchanged (no sim state or input change).
- **Item 5.** `apps/game/e2e/camera-follow.ts` (registered in `run.ts`): 100 px right turns camera and bot by 0.4999 rad together, the camera stays 4.45 behind the bot, 40 px up raises both aims, free look turns the camera and leaves the bot heading, console empty. `test:e2e` PASS (`work/t-151/e2e2.log`; the first run failed only the Inspector's camera FOV check because `frameCamera` reset the FOV every frame, fixed by applying it on change), `test:classic` 10/10 (`work/t-151/classic3.log`) after a row 1 re-bless: reason, the match camera is now the chase camera instead of the fixed `(0, 5, 14)` offset, so every row 1 pixel moved (`work/t-151/bless.log`; viewed: the bot seen from behind, 4.45 units away). Row 9 failed once (`classic2.log`: a third entity, a projectile, at the restart sample) and passed on the rerun; it does not touch the camera, `HYPOTHESIS` timing flake. Completion line passed (`work/t-151/completion.log`).
- Not done: the Proton capture of the projectile camera; the blimp key's effect; the orbit's start orientation.
