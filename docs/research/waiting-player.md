# What a waiting player sees and controls (T-177)

Static research from the decompiled scripts (`work/scripts/decompiled`, cited `script:<path>:<line>`), stock TGE 1.4
(`vendor/tge14/$HWNDPARENT/engine/game/camera.cc`, read as a reference, no code copied), and the earlier camera findings in
[`camera.md`](camera.md) (T-151, T-167, T-169, binary addresses there). No Proton launch was made. A "waiting player" is a
client that is not `$Game::TurnClient`.

## Answer

A waiting player does **not** get a mirror of the acting player's camera, and cannot leave the live action. Every client,
the acting one included, has its own `Camera` object (`script:base/server/game.cs:523`), and a waiting client's control
object is that camera. The server scripts put the camera into **orbit mode** on whatever the turn is about (the acting
bot, the followed projectile, the impact point, the new item). The camera is the player's own: the mouse orbits it round
that target. There is no key, command or script path that gives a waiting player a free-fly camera, a view from one of
their own bots, or a choice of target. Nothing needs a "return to live": the server moves the camera on the next event.

## 1. View

| Moment                               | Waiting client's camera                                                                              | Driver                                                                                                                   | Evidence                                                                                                                                                                                                           |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Spawn (before the first `nextTurn`)  | orbit mode 2 on its own `Player`                                                                     | script `clientSpawn`                                                                                                     | `game.cs:517-540` (`new Camera() { dataBlock = Observer; }`, `setControlObject(Camera)`, `focusOnObject(%client.Player)`)                                                                                          |
| `nextTurn` (turn start, "Get Ready") | orbit mode 2 on the acting client's `Player`                                                         | script `nextTurn` -> `controlPlayer` -> `controlObject`                                                                  | `game.cs:227-228`, `:1021-1038`, `:1040-1062`: the acting client gets `setControlObject(Player)`; `controlObject` calls `focusOnObject(%obj)` on every client for which `%data.isControllable && %client != %this` |
| the acting player's turn             | the same orbit on the acting bot; the bot's own aim moves under it                                   | none new                                                                                                                 | no script touches a waiting camera between `nextTurn` and the shot                                                                                                                                                 |
| acting player starts the shot        | unchanged (orbit on the bot)                                                                         | `processStageEnd` only refocuses the acting client                                                                       | `game.cs:340-354` (`$Game::TurnClient.focusOnObject`, no other client)                                                                                                                                             |
| 800 ms after the followed shot       | orbit mode 2 on the projectile                                                                       | `client.schedule(800, controlObject, %p)`; a projectile is not controllable, so `controlObject` focuses **every** client | `weapon.cs:171-172`, `game.cs:1040-1062`                                                                                                                                                                           |
| impact and explosion                 | still orbiting the projectile; no camera call                                                        | none                                                                                                                     | `camera.md` "sequence from the shot" (T-167), measured T-169                                                                                                                                                       |
| projectile deleted                   | orbit mode 3 at the last position (stock `Camera::onDeleteNotify` turns object mode into point mode) | engine                                                                                                                   | stock `camera.cc:242-250`; observed on the original, `camera.md` T-169                                                                                                                                             |
| `endTurn`                            | orbit mode 2 on a newly spawned item (while `$Game::NumItems < $Game::MaxItems`)                     | `respawnItems` -> `ShapeBase::focusAllClients`, every client                                                             | `game.cs:1534-1572`, `:837-848`                                                                                                                                                                                    |
| decoy swap                           | orbit on the decoy, when the roll hands the turn client's control to it                              | `controlPlayer(%decoy)` -> `controlObject`                                                                               | `weapons/decoyproducer.cs:272-273`, `game.cs:1040-1062` (`HYPOTHESIS`: `isControllable` of the decoy datablock was not read)                                                                                       |
| the shot and the explosion           | the orbit on the projectile (above); the explosion is world effects only                             | engine                                                                                                                   | no camera call in `onCollision`/`onExplode` (`weapon.cs:222-224`)                                                                                                                                                  |

Who drives it: **server scripts** choose the mode and target (`GameConnection::focusOnObject`, `game.cs:850-864`:
`Camera.setOrbitMode(obj, obj.getEyeTransform(), min, max)` or, with no object, `setOrbitMode(0, transform, min, max)`,
then `setControlObject(Camera)` and `commandToClient(HideInv)`). **Engine code** (`Camera::processTick`, `bin:0x47aac0`)
places the camera each tick from the target's eye transform, the camera's own `mRot` and the distance `max - min`
(measured: 4.8 for the bot, 16 for the projectile, 7.8 for an item; `camera.md` T-169). The camera object is ghosted
to its own client only (`scopeToClient`, `game.cs:525`) and is the client's control object, so the client's mouse moves
it; nothing mirrors the acting player's camera. `HYPOTHESIS`: the acting player's own camera (after the shot it is also
a `Camera` on the same target) shows the same picture only because the same scripts focus both.

## 2. Control

The moveMap is bound once for everyone (`script:base/client/default.bind.cs:556-640`); the gates are on the server and
in what the control object is.

| Input                                    | Key                                                                    | What it does for a waiting player                                                                                                                                                                                                                                                                         | Gate                                                                                                                                                                                                |
| ---------------------------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mouse look                               | mouse `xaxis`, `yaxis` (`default.bind.cs:585-586`)                     | **orbits the camera** (0.005 rad per px, pitch +-1.3962; follows the target again after about 5 s idle in mode 2)                                                                                                                                                                                         | the control object is the Camera; engine `Camera::processTick` (`camera.md`, T-169)                                                                                                                 |
| Move, jump                               | `w a s d`, `space` (`:570-574`)                                        | nothing: orbit mode ignores `move->x/y/z` (the fly branch is the `else` of the orbit test, stock `camera.cc:186-226`)                                                                                                                                                                                     | control object is not a bot; for a bot the move is also zeroed by `disableMove` (`game.cs:1165-1173`)                                                                                               |
| Fire                                     | mouse 1 (`mouseTrigger`, `:587`)                                       | nothing; no image is fired                                                                                                                                                                                                                                                                                | `WeaponImage::onStartFire` needs `isClientTurn(%obj.client)` (`weapon.cs:85`, `game.cs:356-362`); the camera has no image                                                                           |
| Weapon slot                              | `1`..`0`, wheel (`:620-629`, `changeWeapon` binds)                     | client calls `equipItem`: sends `EquipItem` and resets the FOV (`client/inventory.cs:1-6`); the server ignores it                                                                                                                                                                                         | `serverCmdEquipItem` runs only if the control object is a `Player` (`game.cs:1184-1190`); `serverCmdUse` calls `use` on the control object, the Camera has no inventory (`server/inventory.cs:1-9`) |
| Switch bot                               | `Tab` (`tabPlayers`, `:597`; `serverCmdTabPlayers`, `game.cs:1200`)    | **changes `%client.Player` only**: the bot this client will control on its next turn. It does **not** change the camera: `switchControl` is `getControlObject() == Player`, false for a waiting client                                                                                                    | `tabPlayers` (`game.cs:984-1019`) refuses with no bots, while the client is `$Game::FireClient`, and while the bot's image is in `Power`; `controlPlayer` is not reached                            |
| Zoom, first person, blimp                | `r`, `e`/mouse 1, `q`/mouse 2 (`default.bind.cs:588-594`)              | The lens FOV can change while the observer camera keeps its target. The blimp raises and tilts that orbit.                                                                                                                                                                                                | [Camera trace](camera.md#first-person-blimp-and-zoom), `bin:0x47aace`, `0x47a5e0`, `0x4833a0`                                                                                                       |
| Free look                                | `z` (`:591`)                                                           | nothing visible: `Move.freeLook` only matters to `Player::updateMove` (`camera.md` "Free look")                                                                                                                                                                                                           | control object                                                                                                                                                                                      |
| Chat                                     | `u`, `y` (`:603-604`, `messageHud.cs:115,128`), `serverCmdMessageSent` | works at any time                                                                                                                                                                                                                                                                                         | no turn check (`message.cs:51-65`, spam limit only)                                                                                                                                                 |
| Gestures                                 | `ctrl 1`..`ctrl 0` (`:609-618`), `serverCmdPlayGr`                     | **works**: plays the gesture on `%client.Player` and its sound; not gated by turn or control object                                                                                                                                                                                                       | `game.cs:1175-1183` (only `isObject(%client.Player)` and, in `playGrAnimation`, not dead, `player.cs:1401-1410`)                                                                                    |
| Player list, help, trajectory HUD, menus | `F2`, `F1`, `t`, `escape` (`:596-598`, `:640`)                         | client UI, any time                                                                                                                                                                                                                                                                                       | none                                                                                                                                                                                                |
| Free-fly camera, drop player or camera   | `alt c`, `F7`, `F8` (`:600-602`)                                       | **unreachable**: the binds exist only when `!isSecureBuild()`, and `isSecureBuild()` is `mov al,1; ret` at `bin:0x495d60` (`scripts.md:216`); `serverCmdToggleCamera` repeats the check (`server/editor.cs:56-76`) and the drop commands need `$Server::ServerType $= "SinglePlayer"` (`editor.cs:78-95`) | `isSecureBuild()`                                                                                                                                                                                   |
| Spectator or other-bot view              | none                                                                   | **no code path**: nothing calls `focusOnObject` with a chosen target; the only callers are `clientSpawn`, `processStageEnd`, `focusAllClients`, `controlObject` (`rg focusOnObject`, listed in the table above)                                                                                           | absent                                                                                                                                                                                              |

## 3. States

The camera is a **server-driven state machine with no player-driven transitions**. Each state is an orbit (mode 2
object, mode 3 point); the engine moves it, the mouse only changes its angles.

| State                             | Entered by                                                   | Left by                                                                                                                |
| --------------------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| Orbit own bot (spawn)             | `clientSpawn`                                                | the first `nextTurn` (`focusOnObject` of every other client)                                                           |
| Orbit acting bot                  | `nextTurn`'s `controlObject`                                 | the shot's 800 ms hand-over (or `endTurn` when no projectile is followed, which re-runs `focusAllClients` on the item) |
| Orbit projectile (mode 2, object) | `controlObject(%p)` 800 ms after the last followed shot      | the projectile's deletion (`Camera::onDeleteNotify`, stock `camera.cc:242-250`)                                        |
| Orbit point (mode 3)              | the deletion, or `focusOnObject(0, ...)` for the turn client | `focusAllClients` on the new item at `endTurn`, else `nextTurn`                                                        |
| Orbit item (mode 2)               | `endTurn` -> `respawnItems`                                  | `nextTurn` (back to the acting bot of the next turn, which may be this client's own)                                   |

There is no fly, free or own-other-bot state, so a waiting player never leaves the live view and has nothing to return
from. The one thing the player can do is turn the camera round its target; the follow resumes in mode 2 after the idle
count (`camera.md`). `HYPOTHESIS`: a target bot that dies stays a valid orbit object until it is deleted; the bot's
removal then puts the camera in point mode through the same `onDeleteNotify`.

## 4. Port gap

The port builds one camera mode from the snapshot alone (`createCameraDirector`, `apps/game/src/scenes/match/camera-rig.ts:225-290`;
`rigTarget`, `apps/game/src/renderer/match-engine.ts:835-900`), and the sim names the **acting bot** as `camera.follow`
(`packages/sim/src/render.rs:196-214`). Neither takes the local client into account (the engine's `localClient` is read only
for the network panel, `match-engine.ts:1002`, `:2582`). So a waiting player gets the **own-turn chase camera** on the
acting bot: the third-person camera behind the eye (`thirdPersonPose`, `match-engine.ts:1395-1412`), the acting bot's
aim pitch, free look and first person (`z`, `e`) as for the acting player. The sim already gates what a waiting client
can _do_: movement is zeroed unless the client holds the turn (`packages/sim/src/player_move.rs:490-500`), equip is
refused (`action.rs:385-388`), `Tab` runs at any time and changes only `Player` (`players.rs:32`). From the shot on, the
port's modes (`botOrbit`, `object`, `point`, `item`) are already the original's orbit states for every client.

Differences, each a follow-up text in `work/t-177/followups.md`:

1. Before the shot, a waiting player's camera is the chase camera (distance `(5 - 0.2) * pos` behind the eye, bot pitch,
   free look, first-person) instead of the orbit on the bot (`botOrbit`: centre = the bot's eye, distance 4.8, mouse orbit
   with the idle follow).
2. The mouse of a waiting player is routed into the sim as look (`CameraRig.route` kind `bot`); the original's mouse only
   moves the camera. The sim ignores it for a non-acting client, so no state is touched, but the head decay and free
   look run on the acting bot's rig state.
3. `z` and `e` on a waiting player change the view of the acting bot in the port; the original ignores free look and,
   `HYPOTHESIS`, first person (no bot is controlled).
4. The inventory tray: `focusOnObject` ends with `HideInv` for every client (`game.cs:864`); the port's HUD for a waiting
   player is out of this task (covered by T-176/T-177 notes in `play-gui.md:334`).
5. Gestures (`ctrl 1..0`) are open to a waiting player in the original; the port has no binding (`rg playGr apps/game/src`
   found no match in `apps/game/src` or `packages/sim/src`).

The later [camera trace](camera.md#first-person-blimp-and-zoom) locates the inherited blimp tick and the observer
transform, plus the connection's FOV update. The decoy datablock's `isControllable` remains open here.
