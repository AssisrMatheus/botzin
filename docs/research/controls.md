# In-match controls (T-140)

Source: `work/scripts/decompiled/base/client/default.bind.cs` (`moveMap.bind`, lines 580-619; handlers above), defaults in
`client/defaults.cs:10,25-26`. How script globals become a `Move` is stock `GameConnection::getNextMove`
(`vendor/tge14/*/engine/game/gameConnectionMoves.cc:183-208`); `HYPOTHESIS` that Botzin's binary matches stock (the lattice
part is verified, `move-clamp.md`). Implementation: `apps/game/src/scenes/match/controls.ts`.

| Binding                                     | Handler (`default.bind.cs`)                                                             | Effect                                                                                                             | Shell output    |
| ------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | --------------- |
| `a` / `d`                                   | `moveleft` / `moveright` (`$mvLeftAction`/`$mvRightAction` = val x `$movementSpeed`(1)) | `x = right - left`                                                                                                 | `axes[0]`       |
| `w` / `s`                                   | `moveforward` / `movebackward`                                                          | `y = forward - backward`                                                                                           | `axes[1]`       |
| `space`                                     | `jump` (`$mvTriggerCount2++` on every press and release)                                | trigger 2                                                                                                          | `jump`          |
| mouse button 0                              | `mouseTrigger` (`$mvTriggerCount0++`)                                                   | trigger 0 = charge and fire                                                                                        | `fire`          |
| mouse x / y                                 | `yaw` / `pitch` (`$mvYaw += getMouseAdjustAmount`)                                      | heading and weapon pitch deltas; amount = val x (fov/90) x 0.005 (0.002 first person) x sensitivity (1)            | `yaw`, `pitch`  |
| `1`..`0`, wheel                             | `equipItem(0..9)`; `changeWeapon` (wraps over `ClientInv` tray)                         | equip tray slot                                                                                                    | `equipSlot`     |
| mouse 1 / `e`                               | `setFirstPerson2` / `setFirstPerson` (hold)                                             | first-person camera and zoomed FOV (`camera.md`)                                                                   | view only       |
| mouse 2 / `q`                               | `setCameraBlimp2` / `setCameraBlimp` (hold)                                             | blimp camera                                                                                                       | view only       |
| `z`                                         | `toggleFreeLook` (hold)                                                                 | free look: `Move.freeLook` makes `updateMove` turn the head (`Player+0x83c`, `+0x840`), not the body (`camera.md`) | camera rig      |
| `r`                                         | `toggleZoomFOV`                                                                         | fov 90 -> 45 -> 18 -> 9 -> 90 (`< 4` resets)                                                                       | view only       |
| `t`                                         | `toggleTrajectoryHud`                                                                   | `$pref::TrajectoryMode` 0..2                                                                                       | view only       |
| `tab`                                       | `tabPlayers` (`default.bind.cs:597`; bot cycling)                                       | moves `Player` to the next filled bot slot, wrapping (`match-rules.md` row 15; T-144)                              | `equipSlot` 255 |
| `F1`, `F2`, `escape`, `u`, `y`, `ctrl 1..0` | help, player list, menu, chat, `playGr`                                                 | not in the MVP                                                                                                     | not mapped      |

Notes

- Trigger rule (`getNextMove`): held while the count is odd; an even change after an even count is a one-tick tap.
  Both triggers follow it, so a press and release between two ticks still fires or jumps.
- Look: mouse deltas accumulate between moves and are cleared after each (`mMouse` zeroed at `gameConnectionMoves.cc:191-192`).
  Positive yaw is right and positive pitch is down (`turnLeft` sets `$mvYawRightSpeed`, which subtracts).
  The keyboard turn/pan handlers (`turnLeft`, `panUp`, ...) and `$pref::Input::KeyboardTurnSpeed` (0.1) have no keyboard
  binding in `moveMap`; only the joystick (`jyaw`, `jpitch`, `default.bind.cs:561-579`) uses the speed variants. Not mapped.
- Lattice: the shell quantises like `Move::clamp` (`quantiseAxis`, `quantiseAngle`, same constants as
  `packages/sim/src/input_legality.rs`), the sim reduces again (INV-NET-008). Sim support already exists for every input
  (`player_physics.rs:83` look, `image.rs` fire, `action.rs:244` equip); no sim code was added, no golden changed.
- Camera (T-151): mouse look is routed by `CameraRig.route` (`apps/game/src/scenes/match/camera-rig.ts`): the sim gets the deltas in its own signs (negated), none while `z` is held or an orbit camera runs; the mouse amount uses `$cameraFov` (zoom only counts in first person); the canvas takes pointer lock on a click and Escape releases it. Evidence and open points: [`camera.md`](camera.md).
- Tests: `apps/game/src/scenes/match/controls.test.ts` (per binding), `packages/sim/src/tests/movement/controls.rs` (bot effect).
