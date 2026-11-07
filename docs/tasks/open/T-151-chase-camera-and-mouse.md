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
- **Attempts:** 0/3
- **Depends on:** T-131, T-140

## Objective

The mouse turns the bot and the camera follows, as in the original. Today the mouse already turns the bot (`controls.ts:233-303`, `player_physics.rs:80-93`), but the camera uses a fixed world offset (`match-engine.ts:109`, `:968-986`) and there is no pointer lock.

## Done when

- [ ] Oracle items 1-5

## Notes / evidence

The orchestrator's gap lookup, 2026-11-07:

- `ViewState` (`controls.ts:267-273`) has no caller.
- The horizontal FOV is fixed at 90 degrees (T-131).
- Stock free look turns the head; the port turns the body.
- `docs/best-practices/game-loop.md:74` recommends pointer lock.

## Questions

## Attempt log
