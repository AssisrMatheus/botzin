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
| `r`                                         | `toggleZoomFOV`                                                                         | fov 90 -> 45 -> 18 -> 9 -> 4.5 -> 90 (`< 4` resets)                                                                | view only       |
| `t`                                         | `toggleTrajectoryHud`                                                                   | `$pref::TrajectoryMode` 0..2                                                                                       | view only       |
| `tab`                                       | `tabPlayers` (`default.bind.cs:597`; bot cycling)                                       | moves `Player` to the next filled bot slot, wrapping (`match-rules.md` row 15; T-144)                              | `equipSlot` 255 |
| `F1`, `F2`, `escape`, `u`, `y`, `ctrl 1..0` | help, player list, menu, chat, `playGr`                                                 | help, player list, match menu, chat and gestures (T-485)                                                           | HUD             |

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

## Shipped keyboard map and browser bindings (T-485)

The embedded English action map at `originals/scripts/embedded/base/client/default.bind.cs:633-693` and its decompiled DSO agree on the keyboard bindings. The map assigns WASD and Space to movement and jump, Z/E/R/Q to free look, first person, zoom and the map camera, Tab to robot selection, digits to equipment and Ctrl+digits to gestures. F1/F2 toggle help and the player list, T cycles the trajectory display, U/Y open all/team chat and Page Up/Down scroll the log. Escape opens the match menu on release. F3/F4 start and stop a connection recording.

The global map handles fullscreen on Alt+Enter release and screenshots on Ctrl+S press. The release binary returns true at `bin:0x495d60` (`isSecureBuild`), so F5, Alt+C, F7, F8 and Ctrl+tilde never register. Alt+V registers but returns immediately in `screenshot.cs:28-40`. F9's original rendering changes require a debug build (`default.bind.cs:497-537`). The port assigns F9 to its debug panels (T-161).

Playback installs a second action map after a successful `playDemo`. Escape ends playback, keypad Enter pauses/resumes, keypad multiply resets speed and keypad plus/minus move through the ten playback speeds on release (`recordings.cs:48-67,228-275`).

The port uses the OS command modifier for Ctrl commands. Gesture ten defaults to Mod+Shift+physical 0 because Mod+0 resets HUD scale (ADR 0035). The existing chat aliases /1 through /10 remain available on browsers that intercept tab-switch shortcuts. F1 opens the shortcut list. The editor accepts a chord or a sequence and stores successful changes under `botzin.keyboard.v1`.

## Recording and demo playback

The match's move map starts a recording on F3 down and stops on F4 down
(`script:base/client/default.bind.cs:630 "startDemoRecord"`, `script:base/client/default.bind.cs:631 "stopDemoRecord"`).
F3 first stops an existing recording, refuses while a demo is playing, and chooses the first free `demo000.rec`
through `demo999.rec`. F4 acts only while a recording is active (`script:base/client/recordings.cs:101 "startDemoRecord"`,
`script:base/client/recordings.cs:141 "stopDemoRecord"`). The mission end path calls the same stop function
(`script:base/client/mission.cs:33 "stopDemoRecord"`).

Successful playback adds release-only binds for Escape and the numpad Enter, Multiply, Add and Subtract keys.
Escape disconnects and returns to the main menu. Completion removes all five bindings. The keypad changes
the global time scale, clamped to ten rates from 0 to 16× and initialized to 1×
(`script:base/client/recordings.cs:28 "StartSelectedDemo"`, `script:base/client/recordings.cs:151 "demoPlaybackComplete"`,
`script:base/client/recordings.cs:208 "$DemoPlaybackText"`). Scripts save the turn clock, client and inventory
state, wind, trajectory limit and team display in fields attached to the game connection
(`script:base/client/recordings.cs:165 "saveDemoSettings"`).

The shipped script delegates file writing and reading to `GameConnection.startRecording` and
`GameConnection.playDemo` (`script:base/client/recordings.cs:49 "playDemo"`,
`script:base/client/recordings.cs:131 "startRecording"`). In stock Torque 1.2 and 1.4,
`NetConnection::startDemoRecord` and `replayDemoRecord` in `engine/sim/netConnection.cc` write a protocol
version, a length-prefixed connection start bitstream, then typed blocks whose 16-bit header holds a 4-bit
type and 12-bit length. `GameConnection::readDemoStartBlock` in `engine/game/gameConnection.cc` preloads
datablocks and restores camera and move state, script demo fields, ghosts and control-object packet data.
The exact offsets and game-specific packet layout of the Botzin 1.17 build remain unverified.
