# Bot01Shape with SingleCannon: reading the original, matching the port (T-028)

One Proton launch of the original in offline `world_1` (`-mase none`), `Bot01Shape` holding `SingleCannon`; the port set
to the same camera, pose and thread positions through two dev-only seams. Provenance of the launch and every memory
write: `work/t-028/run/provenance.md`. Raw reads: `work/t-028/run/stops.json`; decoded: `work/t-028/original.json`.

## What the original printed

Frame F2 of the capture (`work/t-028/run/stop-6.png`; the frame pairing rule is in the provenance file):

| Quantity                       | Original                                                                                                                     | Evidence                                                                                                                                                                                                                                        |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Camera position (Torque)       | `(14.595293, -328.420624, 62.960739)`                                                                                        | `GuiTSCtrl` instance `0x23019c0`, `this+0x1c0` matrix translation, read at `bin:0x56d686`                                                                                                                                                       |
| Camera rotation                | identity (looking along +Y), no roll                                                                                         | the same matrix. Read before the draw it is the camera transform, not its inverse: its translation is 4.5 units behind the bot; `work/t-087/original/provenance.md` read the inverse after the frame (the in-place inversion at `bin:0x56d89c`) |
| FOV, near, far                 | 1.5707964 rad (90 degrees, horizontal), 0.1, 500                                                                             | `this+0x1bc`, `+0x1b4`, `+0x1b8`; horizontal by `bin:0x56d73a-0x56d78a` (T-087)                                                                                                                                                                 |
| Bot (the control object ghost) | ghost flag set (`+0x40 = 0x2`), datablock name `Bot01Shape`; matrix identity, position `(14.345316, -323.897583, 61.729862)` | `[this+0x1b0]`, matrix at `+0x9c` (translation at `+0xa8/+0xb8/+0xc8`, as `tooling/trace-capture/src/addr.rs` `POSITION`); the render matrix at `+0x168` is equal                                                                               |
| Root thread                    | sequence index 10 = `shotrifleroot`, position 0.5024011, time scale 1                                                        | `Player+0x8ac` thread, `+4` shape instance, `+8` sequence, `+0xc` position; index = (sequence - `[[I+0xc4]+0xb0]`) / 0x140 (T-101 `capture-plan.md`); `script:base/data/shapes/player/bot01/player.cs:13 "shotrifleroot"`                       |
| Arm thread                     | index 11 = `shotriflelook`, position 0.5, time scale 0                                                                       | `Player+0x8c0`; `script:base/data/shapes/player/bot01/player.cs:14 "shotriflelook"`; stock `player.cc:1772-1777` sets its position from the look pitch                                                                                          |
| A third thread                 | index 1 = `look`, position 0.5, time scale 0                                                                                 | `Player+0x8c4`. The port plays it since attempt 2 (see "The `look` thread")                                                                                                                                                                     |
| Mounted image                  | slot 0, datablock `0x403ca10`, state data `0x403da98`: `Ready` by its transitions                                            | `+0x32c`, `+0x330`; `transitionOnNoAmmo` -> 8 and `transitionOnTriggerDown` -> 3 (`script:base/server/weapons/singlecannon.cs:264 "Ready"`); the state name string was not read                                                                 |
| Image thread                   | position 1.0, time scale 2.6666665 (= `Activate` 1.6 s over its 0.6 s timeout)                                               | slot `+0x370` thread; `script:base/server/weapons/singlecannon.cs:261 "0.6"`; `weapon.glb` `activate` lasts 1.6 s. The sequence index was not resolved                                                                                          |

The bot stood still (identity rotation) and the camera was still settling by about 0.02 units a frame, so the numbers
are per frame, not a pose that repeats.

## Equal numbers

`work/t-028/compare-numbers.py` (output `PASS`) compares `original.json` with what the port prints at the same camera,
pose and thread positions (`work/t-028/port/final-state.json`), within 1e-4 on positions, 1e-6 on thread positions and
scales, 1e-4 degrees on the FOV. `apps/game/e2e/pose.ts` pins the same read as constants. The port side uses two dev
seams behind `?debug` (no production code, `DEV_POSE_MARKER` and `DEV_CAMERA_MARKER` are absent from the build):

- `?pose=<bot>;x,y,z;yaw;sequence;rootPos;imagePos` or `match.pose(text|null)`, read back with `match.poseState()`
  (`apps/game/src/renderer/dev-pose.ts`, `apps/game/src/scenes/match/animation-driver.ts` `pin`);
- `?camera=` of T-096, with `horizontalFovDegrees` added to `match.cameraState()`.

## Defects found and fixed in the port

1. **The bot was upside down whenever its animation ran.** `look` and `shot*look` are blend sequences. The converter
   stored every root-node rotation key as `Z_UP_TO_Y_UP * q`, which is right for a sequence that sets a rotation. A blend
   sequence holds a delta that the engine post-multiplies (`TSShapeInstance::handleBlendSequence`, stock
   `ts/tsAnimate.cc:558` `mNodeTransforms[nodeIndex].mul(mat)`), and `Z * (base * delta) = (Z * base) * delta`, so the delta needs
   no map. The converted `shotriflelook` had Pelvis keys `(0, 0.7071, 0.7071, 0)` (the map times the identity), which three.js
   added on top of the root pose: a half turn about `(0, 1, 1)`. **Attempt 2 moved the fix into the converter**
   (`tooling/dts-to-gltf/src/animation.ts`: root rotation keys of a sequence with the `blend` flag are written unmapped; tests
   `tooling/dts-to-gltf/src/animation.test.ts`), regenerated the asset pack (`pnpm --filter @botzin/dts-to-gltf start convert work/assets`,
   then `pnpm --filter @botzin/asset-pack start`: `PASS`, same 140 `.glb` files), and removed the load-time workaround
   (`undoRootAxisMapOnBlends` in `match-model.ts` and its test). Checked on the new `player.glb`: `look` and `shotriflelook`
   `Bip01 Pelvis` rotation keys are `(0, 0, 0, 1)` and every blend translation key on `Bip01 Pelvis` and `Bip01 Spine` is 0, so blend translations
   need no map either. (T-155 replaced the three.js additive mode that stood here: the renderer now post-multiplies each blend
   delta in the node's own frame like the engine, `thread-pose.ts`; see `bot-animation.md` "Thread composition".) Pose 1 still prints `PASS` and is upright.
2. **The mounted cannon was drawn as a white block, standing on end.** (a) `weapon.glb` keeps `Col-Collision-1`, a
   collision hull with no material; the loader dropped only smaller visual details. Collision and line-of-sight
   details are not rendered (`ts/tsShape.cc:650-651`, `ts/tsShapeInstance.cc:1399`). Fix in `match-model.ts`
   `loadShape`: every node whose converter role is not `visual` is removed. (b) The weapon's own root nodes carry the same
   axis map as the bot's, and the bot's `Mount0` node already has it in its world transform, so the weapon was
   mapped twice. The engine places the weapon shape's origin on the mount node: `getRenderImageTransform`
   (`game/shapeImage.cc:1109`) is the node transform times `mountTransform`, which starts as the image's `mountOffset`
   and is multiplied by the inverse of the weapon's own `mountPoint` node when it has one (`shapeImage.cc:269-283`);
   `SingleCannonImage` sets no offset and `weapon.dts` has no such node (`script:base/server/weapons/singlecannon.cs:247 "0"`
   is the mount point index only). Fix: the weapon is mounted in a holder that undoes the map once.
3. **The image thread could start with the wrong time scale.** The weapon shape loads after the bot; a thread whose
   `Activate` start waited for it was scaled by the timeout of the state current at load (`ready`, none), so it ran
   at scale 1. `ImageThread.sequenceState` now keeps the state that selected the sequence (`scenes/match/data/image-animation-table.ts`, test in
   `scenes/match/data/image-animation-table.test.ts`; stock `shapeImage.cc:1595`).

## The `look` thread (attempt 2)

The original's player has two paused look threads, not stock's one arm thread. `Player::onNewDataBlock` (`bin:0x4a3af0`) creates
a thread at `Player+0x8c4` on the datablock's `lookAction` (the sequence `look`, `script:base/data/shapes/player/bot01/player.cs:2 "baseShape = \"./player.dts\""` names the shape, whose `look` sequence the datablock's `lookAction` selects)
with time scale 0, then the arm thread at `+0x8c0`, and a `head` thread (`+0x8c8`) and a `headside` thread (`+0x8cc`) only when the
shape has those sequences (stock `player.cc:948-964`; `+0x8c8` and `+0x8cc` read 0 in the capture, so `Bot01Shape` runs neither).
`updateLookAnimation` (`bin:0x4a4180`, called with the look pitch) does this, with `tp = clamp((pitch - min) / delta, 0, 1)` over
the stock range of 80 degrees (`bin:0x8fbabc`, `0xbfb2b8c2` and `0x4032b8c2`) and the constant `0.5f` at `bin:0x71c89c`:

| `Player+0x8a8` (action thread's action index) | arm thread `+0x8c0` | `look` thread `+0x8c4` |
| --------------------------------------------- | ------------------- | ---------------------- |
| 0 (root action)                               | `tp`                | 0.5                    |
| anything else (run, fall, a gesture)          | 0.5                 | `tp`                   |

(`+0x89c`, a control-object field, makes `tp` 0 in the first branch: the static read of `bin:0x71c730` is `0.0`; the port has no such
field.) The read of the moving bot confirms the second row: arm 0.5, `look` 0.6074256897 with a pitch of 0.2999891 (`(0.2999891 + 1.3962634)
/ 2.7925268`). The pitch read is `Player+0x7c4` (also `+0x834`), not `+0x68c`, which holds the injected `0.3` exactly: the engine's `look` position
is the formula applied to `+0x7c4` to 1e-7 and not to `0.3` (4e-6 apart); `HYPOTHESIS`: `+0x7c4` is the render-interpolated head pitch
(stock `mDelta.head`). Port: `scenes/match/data/image-animation-table.ts` `lookPositions` (test `scenes/match/data/image-animation-table.test.ts`); `scenes/match/animation-driver.ts` holds the `look` and arm threads as two
blend threads of `thread-pose.ts` (the arm may also play `look`, `setNormalAnim`: two threads, one sequence). The binary creates `look` (`+0x8c4`, `bin:0x4a3b6b`) before
the arm thread (`+0x8c0`, `bin:0x4a3bc6`); the port's thread list order after the engine's sort is in `bot-animation.md` "Thread composition".

## Poses captured in attempt 2

Two launches, provenance in `work/t-028/run2/provenance.md`; numbers in `work/t-028/original-move.json` and `original-fire.json`;
checks `work/t-028/compare-poses.py move` (pose 3) and `compare-fire-entry.py` (pose 2, partial).

**Pose 3, the bot running** (original frame `move3`, picture `work/t-028/run2/move-move3.png`, port `work/t-028/port/move.png`, side by side
`work/t-028/compare-move-full.png`): the action thread plays sequence index 2 (`run`, `script:base/data/shapes/player/bot01/player.cs:5 "sequence2 = \"./player_forward.dsq run\""`) at position
0.2636 scale 1; arm `shotriflelook` (index 11) 0.5 scale 0; `look` (index 1) 0.6074257; the mounted image is in the state whose name string is `Moving`
(index 7), its thread on sequence index 2 (`Deactivate`, `script:base/server/weapons/singlecannon.cs:291 "stateSequence[\"7\"] = \"Deactivate\""`) at position 1.0, scale 1.
Sequence names come from the thread's own shape: index `(sequence - [[instance+0xc4]+0xb0]) / 0x140`, read for the bot (table order = the
`TSShapeConstructor` order, indices 1, 2, 10, 11 agree with the script) and for the weapon (DTS order: activate, fire, deactivate, reload; the scale
`1.6 / 0.6` of attempt 1 and the Fire read below agree with it). `compare-poses.py move` prints `PASS`: camera (position, forward, 90 degree
horizontal FOV), bot matrix, root, arm and `look` threads, weapon, image state, sequence, position and scale, and all 41 bot node matrices (the
original's `TSShapeInstance::mNodeTransforms`, vector at `instance+0x28`, stock `ts/tsShapeInstance.h:207`) agree to 2.3e-4 (positions 1e-4 and
thread positions 1e-6 as in attempt 1; nodes 2e-3, the difference between the engine's normalised lerp and three.js' slerp between two keys). The
port side of the node check is `apps/game/src/render-kit/animation/torque-nodes.ts` (a node's matrix in Torque's model space, the axis map undone). The `Moving`
image state was not in the snapshot's `ImageStateName` in attempt 2 (the pose seam takes it as a pin, `moving`, sequence `Deactivate`); T-106 added it and
the simulation enters it now (below).

- **The weapon's node array is one frame stale in the original read.** The same array equals the port's Activate-end pose to 1.5e-4
  (`work/t-028/port/weapon-activate-state.json`), not its Deactivate-end pose: the engine animates a mounted image's shape when it draws it, after the
  stop at `bin:0x56d686`. `compare-poses.py` prints that row as `NOTE`, not counted.
- **Visual difference found: in `Moving` the original draws no weapon**, the port drew the Deactivate-end pose (a barrel poking out behind the
  shoulder). Fixed in T-106 (below).

**Pose 2, the Fire state (attempt 2: partial; attempt 3: PASS, below).** Attempt 2 read the image slot at the control ghost's `StartFire -> Fire`
transition (`bin:0x4d49f0`, state 4 on slot 0): name string `fire`, image thread sequence index 1 (`fire`), time scale 1.6666667 (0.3333 s /
0.2 s, `singlecannon.cs:278-281`), delay 0.2. It did not read the bot's own frame, because the `GuiTSCtrl` was already on an `Observer` camera
(picture `work/t-028/compare-fire-full.png`, original left: the explosion view).

## Pose 2 in attempt 3: why the camera was gone, and the PASS

**Why.** The camera does not switch at the shot or at `Fire`; it switches at `StartFire`, a second earlier. `WeaponImage::onStartFire`
(`script:base/server/weapon.cs:78 "function WeaponImage::onStartFire"`, lines 78-93, the `onStartFire` script of `StartFire`, `singlecannon.cs` state 10) calls `onStartFire()`, which calls
`processStageEnd()` (`script:base/server/game.cs:364 "function onStartFire()"`, `script:base/server/game.cs:341 "function processStageEnd()"`); that runs `focusOnObject(Player)` (`script:base/server/game.cs:850 "function GameConnection::focusOnObject"`:
`Camera.setOrbitMode(...)`, `setControlObject(Camera)`). Then `WeaponImage::shootFrom` schedules `client.controlObject(%p)` 800 ms after the shot
(`weapon.cs:172`, `game.cs:1040-1061`), which moves the camera onto the projectile. So no stop at the Fire entry can see the bot's camera.

**How it was captured.** Two launches (`work/t-028/run3/provenance.md` lists every write). A `Con::evaluate` script redefines
`GameConnection::focusOnObject` and `controlObject` as empty functions, so the control object stays the bot through the whole shot; the trigger is
held 3.2 s and released with the look pitch set upward (negative `$mvPitch`), so the explosion is seconds away. At the ghost's Fire entry the delay is
held and the image thread is set to position 0.5, scale 0 (engine calls `0x651730`, `0x64fec0`); the bot is read through the object pointer taken before
the trigger, and the first frame after the entry (`fire1`) is the capture. The seam gained an optional tenth field, `imageScale`
(`dev-pose.ts`), because the capture froze the thread: the port is told the scale the original was written with, as it is told every other number.

**Result.** `cd work/t-028 && python3 -I compare-poses.py fire` prints `PASS` (every row `ok`): camera position, forward and 90 degree horizontal FOV,
bot matrix, root thread `shotrifleroot` at 0.0874 scale 1, arm `shotriflelook` at 0.3747 (follows the pitch: action index 0, the first row of the
`lookPositions` table), `look` at 0.5, image `fire` / `Fire` at 0.5 scale 0, all 41 body node matrices within 2.7e-4 (launch 1: 2.9e-4) and the weapon's four within 1.2e-4.
The pitch is `Player+0x7c4` = -0.34993938 (float32). The same check passes for launch 1's close view (`python3 -I compare-poses.py fire-close`;
camera 0.68 units from the bot looking up 57 degrees, pitch -0.99996). Pictures: `work/t-028/run3/a3b-fire-fire1.png` (original) and
`work/t-028/port/fire.png`, side by side `work/t-028/run3/compare-fire-full.png`; the close view `work/t-028/run3/a3l1-fire1.png`, `port/fire-close.png`,
`run3/compare-fire-close-full.png`. `apps/game/e2e/pose.ts` pins launch 2's numbers (`FIRE`).

**Detail levels read in the same frames (new).** `TSShapeInstance+0xb8` (`mCurrentDetailLevel`) and `+0xbc` (`mCurrentIntraDetailLevel`), read per frame
(`capture-a3b.json`, `capture-a3.json`):

| Frame, camera                                             | Bot (`Bot01Shape`)                   | Cannon                            |
| --------------------------------------------------------- | ------------------------------------ | --------------------------------- |
| launch 2 idle, chase camera 4.5 units behind (`idle1..4`) | level 2, intra 1.0                   | level 0, intra 0.565 to 0.572     |
| launch 2 Fire, same camera (`fire1`; `fire2..4`)          | level 2, 1.0                         | level 0, 0.739; then level 2, 1.0 |
| launch 1 Fire, camera 0.68 from the bot (`fire1..4`)      | level 0 (frame before); level 2, 1.0 | level 0, 1.0                      |

`player.glb` has eight visual details, sizes 145, 80, 60, 30, 18, 12, 6, 3 (`bodymesh-Detail145` .. `bodymesh-Detail3`, the converter's
`dtsDetailSize`), so level 2 is size 60. `weapon.glb` has sizes 64, 32, 16, 2. `$pref::TS::detailAdjust` 1, `screenError` 5, `skipRenderDLs` 0
(`echo` of launch 2). The bot is at level 2 at both 4.5 and 0.68 units, so its level does not follow the camera distance as stock
`TSShapeInstance::selectCurrentDetail` would (`ts/tsShapeInstance.cc:1294-1446`): `HYPOTHESIS` that the original forces or caps the bot's detail
(not traced in the binary). The port draws only the largest detail (`match-model.ts` `loadShape`), so the original's bot is drawn from a coarser mesh
than the port's: visible as flat facets on the helmet and the shoulders in `compare-fire-full.png` and `compare-fire-close-full.png`.

## The cannon's size and position (attempts 2 and 3)

Attempt 2 measured pose 1 (`work/t-028/run/stop-6.png` against `work/t-028/port/a2-pose1.png`, same camera, bot, thread positions): the cannon's orange
pixels (r - g > 35, r > 100, b < g) were 250 (original) and 347 (port), centroids 1 px apart; geometry inputs equal (camera and bot 1e-4, every bot node
including `Mount0` 2.3e-4, weapon nodes 1.5e-4).

**Settled in attempt 3: shading, not detail level and not geometry.**

1. _Detail level._ The cannon is at level 0 (the largest, size 64) in every frame at pose 1's camera (`idle1..4`: level 0, intra 0.565 to 0.572, launch 2,
   `capture-a3b.json`) and in the close Fire view; the port draws the largest. The stock render draws the current level whole while intra is above
   `alphaIn + alphaOut` (`ts/tsShapeInstance.cc:539-546`); the shape's `alphaIn` and `alphaOut` were not read (`HYPOTHESIS`: 0, the stock default).
2. _Silhouette._ In the close Fire view the cannon fills 300 by 250 px, on the sky: a mask by hue and saturation (s > 0.5, hue 28 to 46 degrees, away
   from the bot's blue and grey) covers 51916 px in the original and 50814 px in the port, extents x 627-922 in both (IoU 0.965; the port's dev overlay
   hides the top-right 1100 px). Same geometry.
3. _Brightness._ The same mask averages RGB (61, 46, 23) in the original and (123, 93, 43) in the port: the original's cannon is about half as bright
   (ratio 0.50, 0.50, 0.53). The orange criterion thresholds `r > 100`, so it counts fewer of the darker original's pixels: in the close view the
   criterion gives 1236 against 11478 for silhouettes that match within 2 percent. Pose 1's 250 against 347 is the same effect at a smaller brightness
   difference. The bot's body is darker too, by orientation (blue patches 0.67 and 0.46 of the port's), so it is the lighting of bot and weapon, not the
   cannon alone. Crops: `work/t-028/run3/cannon-pose1-crops.png` (original left), masks `cannon-mask-original.png`, `cannon-mask-port.png`.

Attempt 3 left the renderer as it was; T-107 settled the cause below (the original lights a player from the terrain lightmap under it, not with the scene's
single sun and ambient terms).

## Open for the reviewer

- **Fixed in T-107: lighting of bot and weapon.** The original's bot and cannon were darker than the port's by 0.46 to 0.70 depending on the
  surface; section below.
- **Defect, needs a task: detail level.** The original draws `Bot01Shape` at detail level 2 (size 60) at both 0.68 and 4.5 units and the cannon at
  level 0 to 2; the port draws the largest detail only. Needs the binary's selection traced first (`HYPOTHESIS`: the bot's level is forced).
- In `Moving` the original draws no weapon: fixed in T-106 (section below).
- `head` and `headside` threads: none for `Bot01Shape` (pointers 0), and the port plays none; the recoil thread (`Player+0x8d0`) is 0 too.
- The HUD of the original (top bar, tray, timer, blimp view) has no counterpart in the port's dev overlay; fog and terrain are other tasks' scope.
- The port's label reads `Bot 2` for entity 1 (the label is the team, not the entity id).
- In the original's Fire frame the projectile and its smoke trail are visible (right of the bot in `compare-fire-full.png`); the port's dev pose shows none.

## T-106: the weapon in `Moving`

**Simulation.** The `Moving` state is entered and left by the rules recovered in `docs/research/sim-core.md` (g): the moving flag of the
image slot (`image + 0x2c`) is set when the player's action thread leaves the root action and cleared four updates after it returns to it, and
`updateImageState` checks it after ammo and before the trigger (`bin:0x4d51f0`, `bin:0x4d49f0`, `bin:0x4a4de0`, `bin:0x4b0712`). The replay
`packages/sim/tests/image_moving_golden.rs` runs the capture `work/t-101/capture2` (per-tick action samples and `image_tick` / `image_state`
records, three stays in `Moving`, 44 `Moving` ticks of 4660) and matches the engine's state on every tick; the countdown values 3 and 5 fail it.

**Renderer.** The weapon is drawn in every image state except `moving` (`scenes/match/data/image-animation-table.ts` `weaponVisible`, applied to the weapon's holder in
`scenes/match/animation-driver.ts`; tests `scenes/match/data/image-animation-table.test.ts` and `scenes/match/animation-driver.visibility.test.ts`, which mount a weapon on a rig, enter `Moving` and
`Activate`, and read the holder's `visible`; the dev pose's `moving` pin hides it too). Its image thread still runs: `Moving` selects `Deactivate`
(`stateSequence["7"]`, all 29 datablocks), so the weapon is not at the end of `Activate` when it reappears: `Moving` -> `Activate` restarts `Activate`.

**What is read and what is not.** That the original draws no weapon in `Moving` is the observation of T-028 pose 3 (the same frame shows the image slot
in the state named `Moving` and a bot without a weapon, `work/t-028/compare-move-full.png`); it is not read from code. The binary's mounted-image
render (`bin:0x4c73f3`, the `renderMountedImage` of `shapeBase.cc:2404`) tests the datablock, the shape instance and the detail level only, as stock does,
and the weapon's `Deactivate` sequence has no visibility track (`work/converted/data/shapes/weapons/singlecannon/weapon.glb`: `extras.dts.visibility`
is empty for all four sequences; the end pose turns the `holder` node about the X axis, `(0, 0.741, 0.671, -0.001)`). `HYPOTHESIS`: what hides the
weapon is in the detail selection (`DetailManager::selectCurrentDetail`, `bin:0x40dc60`) or in a Botzin change to `prepRenderImage` that was not found;
T-107 (detail level) may settle it. The rule is therefore an observation-based one, to be replaced if the mechanism turns out to depend on more than
the state.

## T-107: bot and weapon brightness

The cause is the light, not the material or the mount: the original installs, for the player and the image it mounts, one light in the sun's
direction whose diffuse is 0.8 X and ambient 0.2 X, with X the terrain lightmap colour under the object (read live; `docs/research/world-lighting.md`,
"T-107"). T-028's two poses stand on very different ground (lumel 27 at pose 1, 13 at pose 2), which is why the port's single sun/ambient pair was right
at one and twice too bright at the other. The port now matches the original to within 2% over the bot's body and 5% over the cannon at both poses
(table in `world-lighting.md`): `shape-light.ts` (lumel lookup, light terms, tests in `shape-light.test.ts`), `scene-lighting.ts` `dynamicShapeColor`,
`node-materials.ts` (kind `dynamic` for bot and weapon, `static` unchanged), `match-model.ts`. The original's draw level, seen at the light hooks, was
level 0 for the bot (intra 0.277) and the cannon (0.57), not level 2 as the earlier read said: for T-108.

The factor 2 in the lit texel is no longer fitted: the original's texture unit 0 is `GL_COMBINE`, `GL_MODULATE`(texture, previous) with `GL_RGB_SCALE` 2.0
at the bot's and the cannon's draws (`bin:0x63a722`), set by `bin:0x65c570`, called from the tail of `bin:0x633b10` (`bin:0x6347d1`)
(`world-lighting.md`, "T-107", attempt 2). The port's constant is `SHAPE_TEXENV_RGB_SCALE` in `shape-light.ts`.

## T-108: the detail level of the bot and the cannon

**The original draws `Bot01Shape` at level 0 at both of T-028's cameras (0.68 and about 4.5 units), and the cannon at level 0.** Level 2 was what a
read between frames saw: the shadow pass writes it after the bot's draw. The two reads (T-028 attempt 3: level 2; T-107 attempt 1: level 0) were both
right, at different moments of the same frame. Evidence is a launch that logs every level write of the bot's and cannon's `TSShapeInstance` in
order (`work/t-108/run/capture.json`, `work/t-108/summary.txt`, provenance `work/t-108/provenance.md`; one memory write, listed there).

### The per-frame sequence (frame 2 of the capture, unmodified)

| Step | Call (`bin:`)                                                              | Bot                                               | Cannon                          |
| ---- | -------------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------- |
| 1    | `DetailManager::selectPotentialDetails` `0x5cc0d0` (from `0x47e497`)       | distance 4.6948, `invScale` 1                     | the same distance (the owner's) |
| 2    | `selectCurrentDetail(F32)` `0x647360` (from `0x64a25d`)                    | pixel size 184.46                                 | pixel size 100.52               |
| 3    | `setCurrentDetail` `0x645250` (from `0x5cb943`, the draw), then `0x633b10` | level 0, intra 0.272 (drawn twice)                | level 0, intra 0.571            |
| 4    | `Shadow::selectShapeDetail` `0x4beb10` (from `0x4cb15b`, `0x4cb1db`)       | `0x647360` again, then `setCurrentDetail(2, 1.0)` | the same, level 2               |
| 5    | the cannon's draw (`0x5cb943`) comes after the shadow pass                 | stays 2                                           | back to level 0, intra 0.571    |

The read at the next `GuiTSCtrl` render (`bin:0x56d686`, T-028's read) therefore finds the bot at level 2, intra 1.0 (the shadow's value) and the cannon
at level 0 (its draw came last). Frame 0, before any shadow pass, reads the bot at level 0, intra 0.268.

- **The shadow pass is stock.** `bin:0x4beb10` is `Shadow::selectShapeDetail` (`shadow.cc:155`, stock Marble Blast Gold source, same body): select by
  the pixel size, and when the level is above `detailMin` (argument -1, so `Shadow::smShapeDetailMin`, `[bin:0x8fc27c]` = 2, `smShapeDetailScale`
  `[bin:0x8fc278]` = 1.0) call `setCurrentDetail(min(detailMin, mSmallestVisibleDL), 1.0)`. The caller is `ShapeBase::renderShadow` (`bin:0x4cae90`;
  stock `shapeBase.cc:2539-2560`): the bot, then each mounted image. It runs only when the shadow needs a bitmap (`[shadow+0xd0]`).
- **The draw rule is the statics rule.** `bin:0x647360` printed 184.4629 for the bot at distance 4.694849 with radius 1.7320508 (`player.dts` header
  word 20): 1.7320508 / 4.694849 * 500 = 184.46, so the combined projection scale is 500 (`worldToScreenScale` 400 times `pixelScale` 1.25 for the
  logical 800-pixel width, T-100). The cannon: radius 0.9438460 gives 100.519 at the same distance, so **a mounted image is sized at its owner's
  distance** (the owner's distance reproduces the printed size to 5 digits; stock `shapeBase.cc:2178` passes the owner's `dist` and `invScale` to the image as well). Both shapes use
  the old pixel-size scheme (`bin:0x64a1b0`, T-100): `Bot01Shape` details 145, 80, 60, 30, 18, 12, 6, 3; the cannon 64, 32, 16, 2.
- **At 0.68 units the draw is level 0 as well.** In frames 3 to 5 the distance argument of `bin:0x5cc0d0` was overwritten with 0.68: pixel sizes 1273.57
  (bot) and 694.00 (cannon), draw level 0, intra 1.0, both draws. T-028's close view therefore drew level 0 too.
- `$pref::TS::skipRenderDLs` is 0 (T-028 attempt 3 echo: `adj=1 err=5 skipDL=0`), so no level is raised by the cutoff in `setCurrentDetail`.
- The first-person camera exemption of `ShapeBase::prepRenderImage` (`smScreenError` 0.001) only matters for shapes with the new error scheme; both of
  these use the old one, so it does not enter.

### The port

`apps/game/src/renderer/shape-detail.ts` (tests `shape-detail.test.ts`): `selectShapeLevel` is the rule (`staticPixelSize` and `selectDetailSize` of
`static-detail.ts`, projection scale from the camera's field of view and aspect at the logical 800-pixel width); `createShapeDetail` is an `LOD` node whose
per-frame `update(camera)` shows the meshes of one level and hides the rest. A bot's holder is the owner (`SHAPE_OWNER_KEY`); the cannon's node finds it
through its ancestors, so a mounted image is sized at the bot's distance and scale. `match-model.ts` keeps every visual level for a shape with known
header facts (`SHAPE_FACTS`: `bot01`, `singlecannon`, `assaultrifle`, read from the `.dts` headers; a test re-reads them) and still keeps only the largest
level of any other shape. At the original's 4.69 and 0.68 units the port selects level 0 for both shapes, the level the original drew; at larger distances
it selects the coarser levels (test: 4.7, 8.66, 12.4, ... 4000 units give levels 0 to 7 for the bot). The shadow pass's write of level 2 has no port
counterpart (the port's shadow is not a re-render of the shape).

Not read: the original's draw level at a distance beyond 4.7 units for the bot (the rule is the one `bin:0x64a1b0` computes for 32 statics, T-100, and the
bot's two reads agree with it at 4.7 and, by overwrite, 0.68). `HYPOTHESIS`: T-028's Fire frames 5 to 7 read the cannon at level 2, intra 1.0 (the
shadow's value) because the cannon was not drawn in that frame's main pass; not traced.
