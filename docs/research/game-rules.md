# Game rules (T-035, 2026-10-30)

> **Status:** Partial. Every rule below is read from the decompiled server scripts, which are round-trip verified
> against the shipped DSOs (`scripts.md`, T-003). The scripts decide the flow; the projectile, physics and charge
> mechanics live in the engine and are listed under [Not recovered](#not-recovered). Nothing here has been observed
> at run time yet, except what T-005 settled from a golden trace and the engine code: equipping, ammunition, the locked
> trigger, tick order, the `shuffle` and the `Move` layout (`sim-core.md`, "Engine behaviour recovered by T-005").

## Reading the citations

- `script:<path>:<line> "<token>"`: a line of `work/scripts/decompiled/<path>` that contains the quoted token.
  `tooling/cite-check` resolves every one (`pnpm --filter @botzin/cite-check start`). Inside a token, `\"` is a
  quote.
- `bin:0x<va>`: a virtual address in `work/unpacked/botzin.patch.exe` (sha256 `18a1eb2e…e46b`). Not resolved by the
  checker.
- Lines inside a function are the original source lines (restored from the DSO line table). Top-level statements have
  no line table, so their line is where the decompiler printed them (`scripts.md`, "What the text does not carry").
  The task text said `base/main.cs:32-36` for the offline bot list; in this decompile it is lines 25 to 29.
- Values are TorqueScript strings or floats. `0.5`, `"0.5"` and `5.0e-1` all compare as numbers, so the doc writes
  plain numbers. Times are in milliseconds unless stated.

## Summary

| Rule             | Value                                                                                                                                                                      | Section                                                                                          |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Model            | Server-authoritative, turn-based artillery: strictly one client acts per turn, in real time inside the turn clock                                                          | [Where the rules run](#where-the-rules-run-q5), [Turn and timer model](#turn-and-timer-model-q6) |
| Turn clock       | 15, 18 or 21 s, set in the lobby (default 15 s); 2 s "get ready" before it, 2 s after the shot                                                                             | [Turn and timer model](#turn-and-timer-model-q6)                                                 |
| Damage           | `(direct + radius) × (2 if DoubleDamage) × ST/100 ÷ HT/100`, minus drone shield, on a 100 hp bot                                                                           | [Damage](#damage)                                                                                |
| Death            | Damage reaches `maxDamage` (100), or a kill zone, or leaving the mission area at the end of a turn                                                                         | [Death and respawn](#death-and-respawn)                                                          |
| Win (DeathMatch) | Team score at the score limit (3 for one or two clients), or a lead above it, or the round limit; one team empty ends it                                                   | [Win condition and score](#win-condition-and-score)                                              |
| Score            | Kill an enemy +2 (victim −1); kill a teammate −2; self-kill −2                                                                                                             | [Win condition and score](#win-condition-and-score)                                              |
| Reset            | No round reset: bots respawn on their owner's turn; normally the match ends 10 s after the verdict and returns to the lobby; an `endTurn` verdict can cancel that deadline | [Round and match reset](#round-and-match-reset)                                                  |
| MVP content      | Map `world_1` (Brave River), bot `Bot01Shape` (G1 BABYBOY), weapon `SingleCannon` (decision below; `AssaultRifle` is the offline default)                                  | [MVP content](#mvp-content)                                                                      |

## Where the rules run (Q5)

Answer to Q5: **the server was authoritative, and it was the host's own copy of the game.** The rules are Torque
server-side scripts inside the shipped executable; there is no separate game server binary.

- Hosting a game starts a server in the same process and joins it locally:
  `script:base/main.cs:442 "createServer(\"Multiplayer\")"` then `script:base/main.cs:446 "joinGame(\"local\")"`.
- The same executable also runs headless as a dedicated server, with the same scripts:
  `script:base/main.cs:303 "$Server::Dedicated = 1"`.
- Remote players connect to it and are refused for a wrong version or a full or closed server:
  `script:base/server/clientConnection.cs:17 "CR_WRONGVERSION"`, `script:base/server/clientConnection.cs:20 "CR_SERVERFULL"`.
- The server lists itself with a master server through a heartbeat, unless the game is offline:
  `script:base/server/server.cs:71 "startHeartbeat"`.
- MASE (the meta-server, `openmase.md`) only receives results. The score packet is built when a match with more
  than one client ends and is skipped offline: `script:base/server/game.cs:1307 "MASERequestScore"`,
  `script:base/server/game.cs:1345 "if ($OfflineMode || $SinglePlayer)"`.
- The server-only scripts (`base/server/*.cs`) are the whole rule set: game flow in `game.cs` and `gamelobby.cs`,
  damage in `player.cs`, `shapeBase.cs`, `radiusDamage.cs`, `weapon.cs`, per-weapon numbers in `weapons/*.cs`.
  Clients only render and send commands (`serverCmd*`); `base/client/game.cs` is display glue
  (`script:base/client/game.cs:1 "clientCmdStartTurn"`).

For the port this means rules are a deterministic function of the host's state plus client commands, which fits the
rollback model (INV-NET-002, `netcode-models.md`): host authority is a property of the original, not something the
port invents. `HYPOTHESIS`: whether the engine C++ adds more authority-only rules (it ticks projectiles and
physics); T-005 recovered the tick order, the equip path and the locked trigger (`sim-core.md`), no other engine rule.

## MVP content

The MVP is one map, one bot and one weapon, chosen from what the original offers in OFFLINE mode.

**MVP weapon decision (orchestrator, 2026-10-30, owner suggestion):** `SingleCannon` (direct 15, radius damage 35,
radius 20), not the offline default `AssaultRifle`: its slower, artillery-style shot is easier to follow and it
exercises splash damage and push (T-038). Parity is validated from memory-read golden traces (T-042), which works for
either weapon. If the original cannot fire `SingleCannon` in offline mode, traces use it from an OpenMASE session
(T-010) instead; the rifle stays the fallback.

**Offline mode.** The command line `-mase none` sets `$OfflineMode`:
`script:main.cs:173 "$OfflineMode = 1"`. In that mode the bot list holds only bot "01" (type 17):
`script:base/main.cs:25 "$OfflineMode || $SinglePlayer"`, `script:base/main.cs:26 "$botName[$NumBotTypes] = \"01\""`,
`script:base/main.cs:27 "$botType[$NumBotTypes] = 17"`.

**Bot: `Bot01Shape`, "G1 BABYBOY" (item id 17).**

- The offline server fakes the MASE avatar reply: it lists every registered item, and only the item at index 0 is
  enabled (`SCR_PackInt(%i < 1.0)`), so no bot is flagged as selected:
  `script:base/server/clientConnection.cs:50 "if ($OfflineMode || $SinglePlayer)"`,
  `script:base/server/clientConnection.cs:60 "SCR_PackInt(%i < 1.0)"`.
- With no selected bot the server picks bot slot 0:
  `script:base/server/clientConnection.cs:142 "if (%client.selBotNum == -1.0)"`,
  `script:base/server/clientConnection.cs:146 "%client.selBotNum = \"0\""`. Bots are collected in registration
  order (`script:base/server/clientConnection.cs:120 "%client.botTypes[%client.numBotTypes] = %item"`), and the
  first bot registered is id 17: `script:base/main.cs:672 "\"Bot01Shape\""`.
- Its attributes are ST 100, DX 100, IQ 100, HT 100 and payload 10 (`registerItem(... "10", "100", "100", "100", "100" ...)`,
  `script:base/main.cs:672 "G1 BABYBOY"`). The offline avatar adds base attributes of 0
  (`script:base/server/clientConnection.cs:74 "SCR_PackInt(\"0\")"`), so `STMod`, `DXMod`, `IQMod` and `HTMod` are
  all 1.0: `script:base/server/clientConnection.cs:189 "%client.ST = %client.BaseST + %botType.ST"`,
  `script:base/server/clientConnection.cs:194 "%client.STMod = %client.ST / 100.0"`.
- Generation 1: `script:base/main.cs:672 "player/bot01/"`. The server filters items to the server's generation
  (`script:base/server/clientConnection.cs:116 "$Server::Generation == 0.0 || %item.generation == $Server::Generation"`).
- Movement values. `Bot01Shape` copies the `PlayerData` datablock `DefaultShape` and overrides only the collision box:
  `script:base/server/player.cs:755 "Bot01Shape : DefaultShape"`, `script:base/server/player.cs:757 "boundingBox = \"0.935 0.656 1.532\""`.
  The inherited numbers are mass 80 (`script:base/server/player.cs:597 "mass = \"80\""`), drag 0.3
  (`script:base/server/player.cs:598 "drag = \"0.3\""`), run force 48 × 80 = 3840
  (`script:base/server/player.cs:606 "runForce = 48.0 * 80.0"`), jump force 8.3 × 80 = 664
  (`script:base/server/player.cs:615 "jumpForce = 8.3 * 80.0"`), backward speed 1.8
  (`script:base/server/player.cs:610 "maxBackwardSpeed = \"1.8\""`) and side speed 2
  (`script:base/server/player.cs:611 "maxSideSpeed = \"2\""`). The datablock holds the numbers; how `Player` uses
  them is engine code (T-049). `tooling/content-import` reads them, with inheritance, from the decompiled script.
- Fixed tick and gravity, read from the executable by `tooling/content-import`: the image update's `dt` is an `f32`
  0.032 at `bin:0x72132c`, the projectile tick's `dt` an `f64` 0.032 at `bin:0x721020` (so 32 ms), and gravity an `f64`
  −9.81 at `bin:0x7228a8` (`physics.md`). Neither has been observed at run time.

**Weapon: `AssaultRifle` (item id 1).** It is the item at index 0, the only one enabled offline, and it is the first
`registerItem`: `script:base/main.cs:633 "\"AssaultRifle\""`, `script:base/main.cs:625 "$ItemType::Bot = 2"`.
Enabled items are equipped when a bot spawns:
`script:base/server/game.cs:680 "%this.items[%j].type != $ItemType::Bot && %this.itemsEnabled[%j]"`,
`script:base/server/game.cs:684 "%class.equipPlayer(%player)"`. `AssaultRifle::equipPlayer` gives the rifle and ammo
(`script:base/server/weapons/assaultrifle.cs:242 "%obj.setInventory(AssaultRifle, \"1\")"`,
`script:base/server/weapons/assaultrifle.cs:243 "setInventory(AssaultRifleAmmo, \"999\")"`), and the inventory clamps the
ammo to the datablock maximum of 100 (`script:base/server/player.cs:675 "maxInv[AssaultRifleAmmo] = \"100\""`,
`script:base/server/inventory.cs:165 "%value = %max"`). Payload 1 fits the bot's 10.

**Map: `world_1`, "Brave River" (list index 0, `dbIndex` 1).** It is the first entry of the mission list
(`script:base/missionList.cs:6 "file = \"base/data/missions/world_1.mis\""`) and the server's default pick: the lobby
starts with `MissionList.getObject("0")` and only moves on until the generation matches
(`script:base/server/gamelobby.cs:3 "MissionList.getObject(\"0\")"`,
`script:base/server/gamelobby.cs:9 "$Game::Mission.generation != $Server::Generation"`). World 1 is generation 1 like
Bot01 (`script:base/missionList.cs:7 "generation = \"1\""`). Facts the port needs from the `.mis`:

- Play area `-232 -480 384 384`, ceiling 150, floor 17:
  `script:base/data/missions/world_1.mis:10 "Area = \"-232 -480 384 384\""`,
  `script:base/data/missions/world_1.mis:13 "hardCeiling = \"150\""`.
- Sixteen spawn spheres, eight per team (`team = "1"` or `"2"`, from
  `script:base/data/missions/world_1.mis:87 "team = \"1\""`), under `PlayerDropPoints`
  (`script:base/data/missions/world_1.mis:73 "PlayerDropPoints"`).
- A river water block and a kill volume 600 by 600 by 20 over it with damage type `DeepWater`:
  `script:base/data/missions/world_1.mis:865 "WaterBlock(River)"`,
  `script:base/data/missions/world_1.mis:909 "damageType = \"DeepWater\""`.
- Terrain `world_1.ter` (`script:base/data/missions/world_1.mis:64 "terrainFile = \"./world_1.ter\""`) and wind 6.1, 3.4, 0
  in the sky object (`script:base/data/missions/world_1.mis:41 "windVelocity"`; the server overwrites it, see
  [Wind](#wind)).
- The terrain block's placement is in the mission file, not in the `.ter` file: 8 world units per square
  (`script:base/data/missions/world_1.mis:65 "squareSize = \"8\""`), hole runs
  (`script:base/data/missions/world_1.mis:66 "emptySquares = \"99744 443522 443778 444034\""`) and the origin
  (`script:base/data/missions/world_1.mis:71 "position = \"-1024 -1024 0\""`). The schema holds them as
  `maps.world_1.terrain` (schema v3); `TerrainWorld::from_content` builds its placement from them alone.
- Thirty-four `TSStatic` scenery shapes (bridges, platforms, trees, statues) under the `StaticShapes` group, each with
  a shape file, position, axis-angle rotation and scale:
  `script:base/data/missions/world_1.mis:369 "new SimGroup(StaticShapes)"`,
  `script:base/data/missions/world_1.mis:374 "shapeName = \"~/data/shapes/scene/woodbridge2.dts\""`. Five have no
  name. The scene is in the schema as `maps.world_1.statics` (schema v2); their lighting fields are renderer concerns.

**Why this and not another.** No computer opponent exists: a search of all 160 scripts for `AIPlayer`, `AIConnection`
and `aiConn` finds nothing, so "bot" means the player's robot. `HYPOTHESIS`: offline play is therefore a human on
each side (the offline server list queries the LAN, `script:base/client/ui/ServerListMenuGui.gui:291 "queryLanServers"`)
or a solo sandbox; T-010 and T-005 confirm it. With one client the
match never ends by score (see [Win condition](#win-condition-and-score)), so the MVP match is **one bot per client,
two clients, one team each**, which is exactly what the lobby requires for a legal start
(`script:base/server/gamelobby.cs:336 "isSecureBuild() && $Game::TeamClients[\"1\"] != $Game::TeamClients[\"2\"]"`).
`PlayersPerClient` defaults to 1 and the lobby admin may raise it to 2
(see [Lobby options](#lobby-options)); the MVP keeps 1. The other weapons, bots and maps in the scripts are
post-MVP content, listed in [Per-weapon values](#per-weapon-values).

## Lobby options

Set by the admin (the first client, `script:base/server/clientConnection.cs:159 "%client.isAdmin = \"1\""`) before the
match starts, and fixed once it runs:

| Option          | Default  | Range                                         | Evidence                                                                                                                                         |
| --------------- | -------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Turn clock      | 15 s     | 15, 18, 21 s (`(pos + 5) × 3` for pos 0 to 2) | `script:base/server/gamelobby.cs:26 "$Game::TurnTime = 15.0 * 1000.0"`, `script:base/server/gamelobby.cs:166 "return (%pos + 5.0) * 3.0"`        |
| Bots per client | 1        | 1 or 2                                        | `script:base/server/gamelobby.cs:25 "$Game::PlayersPerClient = 1"`, `script:base/server/gamelobby.cs:181 "$Game::PlayersPerClient = %value"`     |
| Wind            | on       | on or off                                     | `script:base/server/gamelobby.cs:32 "$Game::Wind = 1"`, `script:base/server/gamelobby.cs:379 "$Game::Wind = !$Game::Wind"`                       |
| Team            | balanced | at most 5 clients per team                    | `script:base/server/gamelobby.cs:67 "%client.team = getBestTeam()"`, `script:base/server/gamelobby.cs:194 "$Game::TeamClients[%newTeam] >= 5.0"` |

A match starts when every client is ready and, in a shipping build, both teams are the same size
(`script:base/server/gamelobby.cs:336 "isSecureBuild() && $Game::TeamClients[\"1\"] != $Game::TeamClients[\"2\"]"`;
`isSecureBuild()` is constant true, `scripts.md` T-020 evidence at `bin:0x495d60`). Only the admin starts it:
`script:base/server/gamelobby.cs:364 "!%client.isAdmin || !$Server::onLobby || !isLobbyAllReady()"`. Loading the
mission runs the download phases; when every playing client has sent `ClientReady`, the stage becomes running:
`script:base/server/missionDownload.cs:156 "$Game::RunStage = 1"`.

## Turn and timer model (Q6)

Answer to Q6: **the game is turn-based artillery with a real-time clock inside each turn.** Exactly one client may
fire at a time; during its clock it moves and aims its bot freely, and the turn ends when the shot lands or the
clock runs out. Rounds exist only as a counter. In one line: _a ring of clients, one active at a time: 2 s lock, a
15/18/21 s clock, a charged shot that stops the clock, projectile flight, 2 s, next client._

Constants (`script:base/server/game.cs:2 "$Game::TurnStartDelay = 2.0 * 1000.0"`,
`script:base/server/game.cs:3 "$Game::TurnEndDelay = 2.0 * 1000.0"`,
`script:base/server/game.cs:4 "$Game::StartDelay = 4.0 * 1000.0"`,
`script:base/server/game.cs:5 "$Game::EndDelay = 10.0 * 1000.0"`):
start delay 4 s, turn start delay 2 s, turn end delay 2 s, end delay 10 s.

### Who is next

`PlayingClients` is built once per match: clients are split by team, each team is shuffled, and the list alternates
teams starting from the better-balanced one (`script:base/server/game.cs:437 "%teamSet[\"1\"].shuffle()"`,
`script:base/server/game.cs:441 "%curTeam = getBestTeam()"`,
`script:base/server/game.cs:456 "%curTeam = %curTeam == 1.0 ? 2 : 1"`). `tabClients` then walks that list in order,
and each wrap-around increments the round counter:
`script:base/server/game.cs:177 "%cl = 0"`, `script:base/server/game.cs:178 "$Game::RoundNum++"`. The first call
starts from the last client, so round 1 begins with the first. A client is skipped only in a mode where it has no
bots left, and DeathMatch never skips (`script:base/server/game.cs:183 "$Game::GameType $= \"DeathMatch\""`).
`$Game::GameType` is the constant `"DeathMatch"` (`script:base/server/game.cs:7 "$Game::GameType = \"DeathMatch\""`);
the `Survival` branches have no setter in the scripts (`HYPOTHESIS`: dead code in this build).

### One turn as phases and transitions

| Phase       | Entered when                                                     | Effects on entry                                                                                                                              | Leaves when                                                                 |
| ----------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `Pending`   | Mission loaded                                                   | Wind rolled, counters zeroed, `TurnClient` set to the last client                                                                             | `StartDelay` (4 s) passes, then `nextTurn`                                  |
| `Starting`  | `nextTurn`                                                       | `TurnNum++`, `tabClients`, verdict check, respawn if the client has fewer bots than `PlayersPerClient`, bots locked, camera on the active bot | 2 s later, `startTurn`                                                      |
| `Active`    | `startTurn`                                                      | Bots unlocked, clock `TurnTime` announced (`StartTurn`)                                                                                       | Clock expires (`endTurn`), or the shot trigger is released (`onStartFire`)  |
| `Charging`  | Fire pressed and held (weapon image state `Power`)               | Power rises at `statePowerRate`                                                                                                               | Trigger released (state `StartFire`)                                        |
| `Releasing` | `onStartFire`                                                    | Clock cancelled, bots locked, camera follows the active bot                                                                                   | 1 s later, state `Fire` (`onFire`)                                          |
| `Flying`    | `onFire`                                                         | Projectiles spawned; the last one is the followed one (`follow`)                                                                              | The followed projectile is removed; then the end delay                      |
| `Ending`    | Clock expired, or followed projectile removed plus its end delay | Out-of-area bots take 9999 damage, items may spawn                                                                                            | 2 s later, `nextTurn`                                                       |
| `Over`      | `checkGameState` sets `RunStage = 2`                             | Clock cancelled                                                                                                                               | Normally 10 s later, `endMission` (lobby); see cancellation exception below |

Evidence for each row:

- `Pending`: `script:base/server/game.cs:389 "updateWind()"`, `script:base/server/game.cs:392 "$Game::TurnNum = 0"`,
  `script:base/server/game.cs:395 "$Game::TurnClient = PlayingClients.getObject(PlayingClients.getCount() - 1.0)"`,
  `script:base/server/game.cs:396 "schedule($Game::StartDelay, \"0\", \"nextTurn\")"`.
- `Starting`: `script:base/server/game.cs:199 "if ($Game::RunStage != 1.0)"`,
  `script:base/server/game.cs:203 "$Game::TurnNum++"`, `script:base/server/game.cs:208 "tabClients()"`,
  `script:base/server/game.cs:213 "checkGameState()"`,
  `script:base/server/game.cs:217 "$Game::TurnClient.numPlayers < $Game::PlayersPerClient"`,
  `script:base/server/game.cs:227 "$Game::TurnClient.lockPlayers(\"1\")"`,
  `script:base/server/game.cs:231 "$Game::StartSchedule = schedule($Game::TurnStartDelay"`.
  The same function arms the turn clock: `script:base/server/game.cs:234 "%delay = $Game::TurnTime + $Game::TurnStartDelay"`,
  `script:base/server/game.cs:235 "$Game::TurnSchedule = schedule(%delay, \"0\", \"endTurn\")"`; five seconds before it
  ends the clients are told to play the warning
  (`script:base/server/game.cs:236 "sendClockEnding"`).
- `Active`: `script:base/server/game.cs:273 "commandToAll('StartTurn', $Game::TurnNum, $Game::TurnTime)"`,
  `script:base/server/game.cs:274 "$Game::TurnClient.lockPlayers(\"0\")"`. Locking is `disableMove`
  (`script:base/server/game.cs:1172 "%player.disableMove = %locked"`). A shot is accepted only while the turn clock is
  pending and it is the sender's turn: `script:base/server/game.cs:359 "isEventPending($Game::TurnSchedule) && $Game::TurnClient == %client"`,
  used at `script:base/server/weapon.cs:85 "if (!isClientTurn(%obj.client))"`.
- `Charging`, `Releasing`, `Flying` are the weapon's image states. For the rifle: `Ready` goes to `Power` on trigger
  down (`script:base/server/weapons/assaultrifle.cs:266 "stateTransitionOnTriggerDown[\"2\"] = \"Power\""`), `Power`
  charges at `script:base/server/weapons/assaultrifle.cs:271 "statePowerRate[\"3\"] = \"0.3333\""` and goes to
  `StartFire` on trigger up (`script:base/server/weapons/assaultrifle.cs:273 "stateTransitionOnTriggerUp[\"3\"] = \"StartFire\""`);
  `StartFire` runs `onStartFire` and lasts one second
  (`script:base/server/weapons/assaultrifle.cs:306 "stateTimeoutValue[\"10\"] = \"1\""`,
  `script:base/server/weapons/assaultrifle.cs:307 "stateScript[\"10\"] = \"onStartFire\""`), then `Fire` runs `onFire`
  (`script:base/server/weapons/assaultrifle.cs:275 "stateScript[\"4\"] = \"onFire\""`).
  `onStartFire()` stops the clock, locks the bots and arms a 2 s fallback to the next turn:
  `script:base/server/game.cs:367 "processStageEnd()"`, `script:base/server/game.cs:368 "$Game::FireClient = $Game::TurnClient"`,
  `script:base/server/game.cs:369 "schedule($Game::TurnEndDelay, \"0\", \"nextTurn\")"`;
  `processStageEnd` cancels the clock (`script:base/server/game.cs:380 "cancel($Game::TurnSchedule)"`) and locks the bots
  (`script:base/server/game.cs:350 "$Game::TurnClient.lockPlayers(\"1\")"`). `onFire()` cancels the fallback
  (`script:base/server/game.cs:374 "cancel($Game::MiscSchedule)"`), and the weapon spawns its projectiles
  (`script:base/server/weapon.cs:143 "shootFrom"`). The last projectile follows the shot and the camera is handed to it
  800 ms later: `script:base/server/weapon.cs:134 "%follow = %i == %nshots - 1.0 && !%this.disableEndTurn"`,
  `script:base/server/weapon.cs:172 "%p.client.schedule(\"800\", \"controlObject\", %p)"`.
- `Ending`: when the followed projectile is removed, `endTurn` is scheduled after `endTurnTime` or the 2 s default:
  `script:base/server/weapon.cs:215 "%endwait = %this.endTurnTime ? %this.endTurnTime : $Game::TurnEndDelay"`,
  `script:base/server/weapon.cs:217 "schedule(%endwait, \"0\", \"endTurn\")"`. `endTurn` kills any bot of the active
  client outside the mission area, ends the stage, schedules `nextTurn` and may spawn an item:
  `script:base/server/game.cs:332 "!%player.isInMissionArea()"`,
  `script:base/server/game.cs:333 "%player.Damage(\"0\", \"0 0 -1\", \"9999\", \"MissionArea\")"`,
  `script:base/server/game.cs:338 "schedule($Game::TurnEndDelay, \"0\", \"nextTurn\")"`,
  `script:base/server/game.cs:339 "respawnItems()"`.
- `Over`: `script:base/server/game.cs:1304 "schedule($Game::EndDelay, \"0\", \"endMission\")"`,
  `script:base/server/game.cs:1311 "$Game::RunStage = 2"`. If out-of-area damage inside `endTurn` causes a
  verdict, `processStageEnd` cancels the `endMission` deadline, leaving the match over (the cancellation chain is
  cited in [simulation core](sim-core.md#findings)).

Weapons flagged `disableEndTurn` (the engineering tools, for example `WallPistol`) never call `onStartFire` or
`onFire` and do not follow a shot, so they do not end the turn
(`script:base/server/weapon.cs:92 "if (!%this.disableEndTurn)"`,
`script:base/server/weapons/wallpistol.cs:342 "disableEndTurn = \"1\""`).

Not stated by the scripts: how long full power takes (the rate is a field of the engine's image states), whether a
shot can be aborted, and how projectile flight ends besides `lifetime`
(`script:base/server/weapons/assaultrifle.cs:98 "lifetime = \"15000\""`). See [Not recovered](#not-recovered).

### Aiming limits and wind

- The trajectory HUD ceiling is set per mission type and per player: `baseTraj` is 1.0, 0.5 or 0.0 for mission type 1,
  2 or 3, plus the player's `IQMod − 1`, clamped to the range `baseTraj` to 1 and sent as `SetMaxTrajectory`
  (`script:base/server/game.cs:414 "if ($Server::MissionType == 1.0) %baseTraj = 1.0"`,
  `script:base/server/game.cs:425 "%traj = %baseTraj + (%client.IQMod - 1.0)"`,
  `script:base/server/game.cs:432 "commandToClient(%client, 'SetMaxTrajectory', %traj)"`). It is an aiming aid, not a
  rule on the shot (`script:base/client/game.cs:74 "TrajectoryHud.maxpercent = %traj"`); `HYPOTHESIS`.
- <a id="wind"></a>Wind. When wind is on, the server rolls a direction in the XY plane and an integer speed 1 to 7 at
  the start and again every 2 to 5 minutes, and tells the clients the speed:
  `script:base/server/game.cs:1486 "if (Sky.noWind == 1.0 || !$Game::Wind)"`,
  `script:base/server/game.cs:1493 "%dir = VectorNormalize("`, `script:base/server/game.cs:1497 "%ST = getRandom(\"1\", \"7\")"`,
  `script:base/server/game.cs:1498 "%wind = VectorScale(%dir, %ST)"`,
  `script:base/server/game.cs:1507 "$Game::WindMinChangeTime * 60000.0"`. Each projectile scales how much it feels the wind
  with `windMod` (rifle `script:base/server/weapons/assaultrifle.cs:112 "windMod = \"1\""`). With wind off, or in a sky
  with `noWind`, the wind is zero (`script:base/server/game.cs:1488 "Sky.setWindVelocity(\"0 0 0\")"`). The roll is the only one at match start plus one every 2 to 5 minutes (nothing else calls `updateWind`; with wind off there is one
  roll and no reschedule), and the direction and the vector are `%g`-rounded strings: recovered by T-086, see `physics.md` "Flight,
  explosion and wind (T-086)".

## Damage

The pipeline is data in, data out: an event carries `{source, position, amount, type}` and ends as a change to the
target's damage level.

### Sources

- **Direct hit.** A projectile that touches a `ShapeBase` damages it by its `directDamage`, type `<damageType> TAB Direct`:
  `script:base/server/weapon.cs:231 "if (%col.getType() & $TypeMasks::ShapeBaseObjectType)"`,
  `script:base/server/weapon.cs:232 "%col.Damage(%obj, %pos, %this.directDamage, %this.damageType TAB \"Direct\")"`.
- **Explosion.** When the projectile explodes it calls `radiusDamage` with `radiusDamage` over `damageRadius`:
  `script:base/server/weapon.cs:237 "radiusDamage(%obj, %pos, %this.damageRadius, %this.radiusDamage, %this.damageType TAB \"Radius\", %this.radiusImpulse)"`.
  For each shape in the radius (`script:base/server/radiusDamage.cs:16 "initContainerRadiusSearch"`) that is not fully
  shielded (`script:base/server/radiusDamage.cs:27 "calcExplosionCoverage"`, skipped at coverage 0,
  `script:base/server/radiusDamage.cs:28 "if (%coverage == 0.0)"`):

  `scale = 1 if dist < 1, else 1 − (dist − 1) / radius`, then `damage × coverage × scale`
  (`script:base/server/radiusDamage.cs:18 "%minRadius = 1"`,
  `script:base/server/radiusDamage.cs:40 "%distScale = %dist < %minRadius ? 1.0 : 1.0 - (%dist - %minRadius) / %radius"`,
  `script:base/server/radiusDamage.cs:44 "%damage * %coverage * %distScale"`). The impulse on the target is
  `normalize(targetCenter − explosion) × impulse × scale`
  (`script:base/server/radiusDamage.cs:50 "VectorScale(%impulseVec, %impulse * %distScale)"`).

- **Impact (falling).** `Damage(0, …, speed × speedDamageScale, "Impact")`, with `speedDamageScale` 0.4:
  `script:base/server/player.cs:1331 "%vecLen * %this.speedDamageScale"`, `script:base/server/player.cs:622 "speedDamageScale = \"0.4\""`.
  The engine decides when to call it (`minImpactSpeed` 45, `script:base/server/player.cs:621 "minImpactSpeed = \"45\""`).
- **Kill volumes and the mission edge.** A `KillTrigger` deals 9999 of the volume's damage type to any shape that
  enters it (`script:base/server/fxdata.cs:2446 "%obj.Damage(\"0\", \"0 0 0\", \"9999\", %trigger.damageType)"`); leaving
  the mission area does the same at the end of the turn (`MissionArea`, above).
  The volume is a box (z 23.06 to 43.06) that a bot enters when a face of its box reaches it, tested every tick; the
  water block is only a surface (z 43.2075) and never hurts `OceanWater` bots (T-083, `research/sim-core.md`, "Water
  and kill volumes").
- Items: a booby trap is `radiusDamage(…, 2, 40, …)` with an impulse of `30 × 80`
  (`script:base/server/item.cs:234 "radiusDamage(%obj, %obj.getTransform(), \"2\", \"40\""`); lava is 200 per 50 ms tick
  (`script:base/server/player.cs:108 "$DamageLava = 200"`, `script:base/server/shapeBase.cs:36 "setDamageDt"`).

### The armour step

`Armor::Damage` turns an event into the number applied. Steps in order
(`script:base/server/shapeBase.cs:22 "%this.getDataBlock().Damage("` forwards `ShapeBase::Damage` to it):

1. Dead targets and amounts of 0 or less are ignored: `script:base/server/player.cs:1238 "%obj.getState() $= \"Dead\" || %damage <= 0.0"`.
2. If the source is a projectile with an owner: `×2` while the owner holds a `DoubleDamage` item, then `× STMod` of
   the owner's client: `script:base/server/player.cs:1246 "%damage *= 2.0"`, `script:base/server/player.cs:1249 "%damage *= %sourceObject.client.STMod"`.
3. `÷ HTMod` of the target's client: `script:base/server/player.cs:1253 "%damage /= %obj.client.HTMod"`.
4. A shield drone subtracts 2 (generation 1) or 4 (generation 2), never below 0:
   `script:base/server/player.cs:1258 "%damage -= 2.0"`, `script:base/server/player.cs:1264 "%damage -= 4.0"`.
5. A decoy dies from any hit: `script:base/server/player.cs:1270 "%damage = 100"`.
6. The result is recorded as the last hit (amount, source, client, type) for the kill message and the score, then
   applied: `script:base/server/player.cs:1272 "%obj.lastDmg[amount] = %damage"`,
   `script:base/server/player.cs:1279 "%obj.applyDamage(%damage)"`. If the target is now dead, its client's `onDeath` runs
   (`script:base/server/player.cs:1282 "%obj.client.onDeath(%obj)"`).

`ST` and `HT` come from the bot plus the account (`ST = BaseST + bot.ST`, `STMod = ST / 100`); in the MVP both are 1.
A bot has 100 hit points (`script:base/server/player.cs:601 "maxDamage = \"100\""`). `applyDamage` and the
transition to the dead state are engine functions: the console method names exist
(`bin:0x729cd8` `applyDamage`, `bin:0x729c48` `setDamageLevel`, `bin:0x729ce8` `applyRepair`) and stock TGE adds the amount to
the damage level, clamps it to `[0, maxDamage]` and disables the player at `maxDamage`
(stock `ShapeBase::applyDamage`, `ShapeBase::setDamageLevel`, `Player` damage-state update in
`vendor/tge14/…/engine/game/shapeBase.cc` and `player.cc`). `HYPOTHESIS`: Botzin keeps those semantics; T-005 confirms.

### Worked example, MVP weapon

The rifle projectile has `directDamage` 10, `radiusDamage` 20, `damageRadius` 25 and `radiusImpulse` 80
(`script:base/server/weapons/assaultrifle.cs:85 "directDamage = \"10\""`,
`script:base/server/weapons/assaultrifle.cs:86 "radiusDamage = \"20\""`,
`script:base/server/weapons/assaultrifle.cs:87 "damageRadius = \"25\""`,
`script:base/server/weapons/assaultrifle.cs:88 "radiusImpulse = \"80\""`). A direct hit on a bot with ST = HT = 100 and
full coverage deals 10 (direct) plus 20 × 1 × 1 (radius, `dist < 1`) = up to 30. An explosion 13 units from a bot deals
`20 × (1 − 12/25) = 10.4`, and one 25 or more units away deals nothing. So about four direct hits kill a bot.
`HYPOTHESIS`: the direct hit and the explosion both apply for one impact (the engine calls `onCollision`, then
`onExplode`, as stock `Projectile` does); T-005 traces show it.

## Death and respawn

- **Dead state.** A bot whose damage reaches `maxDamage` becomes `Dead` (engine, see [Damage](#the-armour-step)).
  `Armor::onDisabled` then plays the death cry and animation, flashes, stops the weapon trigger, and after 1 s
  switches the shape to `Destroyed` with the explosion sound:
  `script:base/server/player.cs:1353 "%obj.playDeathCry()"`,
  `script:base/server/player.cs:1361 "%obj.schedule(\"1000\", \"setDamageState\", \"Destroyed\")"`,
  `script:base/server/player.cs:1370 "%obj.setImageTrigger(\"0\", \"0\")"`.
- **Removal.** 5 s after death the bot is removed from its client:
  `script:base/server/player.cs:1376 "%this.schedule(\"5000\", \"onRemove\", %obj)"`, and `Armor::onRemove` calls
  `script:base/server/player.cs:1232 "%obj.client.removePlayer(%obj)"`. The respawn mode is `Hide`, so the dead bot is
  parked for reuse instead of deleted: `script:base/server/game.cs:8 "$Game::RespawnMode = \"Hide\""`,
  `script:base/server/game.cs:762 "if ($Game::RespawnMode $= \"Hide\")"`,
  `script:base/server/game.cs:763 "%this.removedPlayers[%i] = %player"`.
- **Respawn.** A client with fewer bots than `PlayersPerClient` gets one back at the start of its own next turn
  (`script:base/server/game.cs:217 "$Game::TurnClient.numPlayers < $Game::PlayersPerClient"` then `addPlayer`), or at once
  when its last bot is removed during its own turn in DeathMatch
  (`script:base/server/game.cs:774 "if (!%this.tabPlayers() && $Game::TurnClient == %this)"`,
  `script:base/server/game.cs:778 "%this.addPlayer()"`). `addPlayer` reuses the parked bot with `reset()` and fades it
  in over 500 ms (`script:base/server/game.cs:669 "%player.reset()"`,
  `script:base/server/game.cs:670 "%player.startFade(\"500\", \"100\", \"0\")"`), or creates a new one and re-equips the
  enabled items; then it moves it to a spawn point and plays a teleport effect
  (`script:base/server/game.cs:706 "%spawnPoint = %this.pickSpawnPoint()"`,
  `script:base/server/game.cs:708 "spawnTeleportEffect(%spawnPoint)"`).
- **Spawn choice.** Team mixing is rolled once per match (`script:base/server/game.cs:508 "$Game::TeamMix = getRandom(\"0\", \"100\") > 50.0"`).
  The scripted client term (`script:base/server/game.cs:1092 "%score += (1.0 - %spawn.tmpNumCLSpawns[%this] / %this.numSpawns) * 2.0"`)
  is inactive because the script increments `numSpaws` instead of `numSpawns`; only the global term contributes
  (`script:base/server/game.cs:1096 "%score += (1.0 - %spawn.tmpSpawnCount / $Game::NumSpawns) * 1.0"`).
  Zero best scores are replaced by each candidate; otherwise near ties use a random draw
  (`script:base/server/game.cs:1107 "if (getRandom(\"100\") > 50.0)"`). The point is jittered and tested up to 20 times
  (`script:base/server/game.cs:611 "while (%retries < 20.0)"`). The crowd check at radius 1.2
  (`script:base/server/game.cs:628 "%chkrad = 1.2"`) runs only in the last-resort case; see the
  [script citations for the counter and crowd check](sim-core.md#findings). With no valid spawn it falls back to
  `0 0 300` (`script:base/server/game.cs:1163 "return \"0 0 300 1 0 0 0\""`).
- **Kill messages and credit.** The killer is the client that last damaged the bot, else the client that last pushed
  it (`lastImpulse`); a bot killed by the environment with no pusher is a suicide:
  `script:base/server/game.cs:881 "%impulseClient = %obj.lastImpulse[client]"`,
  `script:base/server/game.cs:882 "%dmgClient = %obj.lastDmg[client]"`,
  `script:base/server/player.cs:1533 "%this.lastImpulse[client] = %sourceObject ? %sourceObject.client : \"0\""`.
  The 20 hp threshold only picks which message text is shown (`script:base/server/game.cs:921 "%obj.lastDmg[amount] < 20.0"`).

## Win condition and score

### Score

Per client, applied in `GameConnection::onDeath` (`script:base/server/clientConnection.cs:351 "%this.score += %delta"`):

| Event                                                            | Killer                                             | Victim | Evidence                                                                                                                                                                         |
| ---------------------------------------------------------------- | -------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kills an enemy (direct or radius damage)                         | +2, `numKills` +1                                  | −1     | `script:base/server/game.cs:958 "%dmgClient.incScore(\"2\")"`, `script:base/server/game.cs:959 "%dmgClient.numKills++"`, `script:base/server/game.cs:960 "%this.incScore(-1.0)"` |
| Kills a teammate                                                 | −2                                                 | none   | `script:base/server/game.cs:954 "if (%dmgClient.team == %this.team)"`, `script:base/server/game.cs:955 "%dmgClient.incScore(-2.0)"`                                              |
| Enemy's impact kills (knocked into a kill volume or off the map) | same as the two rows above, credited to the pusher |        | `script:base/server/game.cs:963 "else if (isObject(%impulseClient) && %impulseClient != %this)"`                                                                                 |
| Self-kill or no killer                                           | none                                               | −2     | `script:base/server/game.cs:979 "%this.incScore(-2.0)"`                                                                                                                          |

A team's score is the sum of its clients' scores, including clients who dropped
(`script:base/server/game.cs:1227 "%teamscore[%client.team] += %client.score"`,
`script:base/server/game.cs:1239 "%teamscore[%client.team] += %client.score"`).
Experience and credits are MASE's business: after a match with more than one client the server sends kills and bots
left and MASE answers with points and credits (`script:base/server/game.cs:1387 "SCR_PackInt(%client.numKills)"`); offline
there is none (`script:base/server/game.cs:1345 "if ($OfflineMode || $SinglePlayer)"`), so the MVP has no meta score.

### Limits

Computed once the mission loads, from the number of clients `N` (`PlayingClients`) and the turn clock `T` (ms):

- **Score limit.** 3 for one or two clients, 4 for three or four, 5 for five or six, 7 for seven or eight, 9 for nine or
  ten: `script:base/server/game.cs:471 "$Game::ScoreLimit = 3"`, `script:base/server/game.cs:473 "$Game::ScoreLimit = 4"`,
  `script:base/server/game.cs:475 "$Game::ScoreLimit = 5"`, `script:base/server/game.cs:477 "$Game::ScoreLimit = 7"`,
  `script:base/server/game.cs:479 "$Game::ScoreLimit = 9"`.
- **Round limit.** A match is sized to about 21 minutes:
  `avg = ((4000 + 2000) × 0.8 + T × 0.9 + 2000 + 2000) / 1000` seconds per turn, `RoundLimit = floor(21 × 60 / (avg × N))`
  (`script:base/server/game.cs:486 "%avgTurnDelay = (4000.0 + $Game::TurnEndDelay) * 0.8"`,
  `script:base/server/game.cs:487 "%avgTurnDelay += $Game::TurnTime * 0.9"`,
  `script:base/server/game.cs:491 "$Game::RoundLimit = mFloor(21.0 * 60.0 / (%avgTurnDelay * $Game::InitialNumClients))"`).
  Worked values: `N = 2` gives 28 rounds at 15 s, 25 at 18 s and 22 at 21 s; `N = 1` at 15 s gives 56.

### Verdict (DeathMatch)

`checkGameState` runs after every death, bot removal, client leave and turn start
(`script:base/server/game.cs:982 "checkGameState()"`, `script:base/server/game.cs:787 "checkGameState()"`,
`script:base/server/game.cs:213 "checkGameState()"`, `script:base/server/game.cs:835 "checkGameState()"`). The match ends
when any of these holds (`script:base/server/game.cs:1255 "$Game::RoundNum > $Game::RoundLimit"`,
`script:base/server/game.cs:1258 "%teamscore[\"1\"] >= $Game::ScoreLimit || %teamscore[\"2\"] >= $Game::ScoreLimit"`,
`script:base/server/game.cs:1261 "mAbs(%teamscore[\"1\"] - %teamscore[\"2\"]) > $Game::ScoreLimit"`,
`script:base/server/game.cs:1266 "%teamsize[\"1\"] == 0.0 || %teamsize[\"2\"] == 0.0"`):

1. The round counter exceeds the round limit.
2. A team's score reaches the score limit.
3. The score gap exceeds the score limit.
4. One team has no clients left (only when the match started with more than one client).

The [English FAQ](../../originals/website/en_faq.html#6.2) and [Portuguese FAQ](../../originals/website/br_faq.html#6.2)
give the same frag limits for equal teams of one through five players (3, 4, 5, 7 and 9), and the same enemy kill
and death values (+2 and −1). Both say the match ends when the score difference reaches the limit.
The shipped script’s two score checks above produce a different result on the boundary. In a 1v1, the first
enemy kill puts the scores at 2 and −1. The FAQ predicts a win at that three-point lead. The script continues
play because neither team has scored 3 and the lead is exactly 3. The port follows the decompiled script for this boundary.

With a single client the multi-client block is replaced: the match ends only when the client has no bots, and
otherwise the verdict is forced to "not finished", which also cancels the three conditions above
(`script:base/server/game.cs:1264 "if ($Game::InitialNumClients > 1.0)"`,
`script:base/server/game.cs:1271 "} else if (%total == 0.0)"`). Since a lone client respawns, a solo match does not end
by itself. The winner is the higher team score; ties go to the team with more kills, then to the larger team, then at
random: `script:base/server/game.cs:1277 "if (%teamscore[\"1\"] == %teamscore[\"2\"])"`,
`script:base/server/game.cs:1282 "$Game::WinnerTeam = getRandom(\"1\", \"2\")"`,
`script:base/server/game.cs:1287 "$Game::WinnerTeam = %teamkills[\"1\"] > %teamkills[\"2\"] ? 1 : 2"`,
`script:base/server/game.cs:1290 "$Game::WinnerTeam = %teamscore[\"1\"] > %teamscore[\"2\"] ? 1 : 2"`.
On a verdict the clock stops, the stage becomes `Over` (`RunStage = 2`, so `nextTurn` and further verdicts are ignored,
`script:base/server/game.cs:199 "if ($Game::RunStage != 1.0)"`) and the match ends 10 s later; clients show "Fim de jogo" offline
(`script:base/server/game.cs:1309 "Fim de jogo"`).

## Round and match reset

- **No round reset.** Completing a round only increments `RoundNum` (`script:base/server/game.cs:178 "$Game::RoundNum++"`).
  Bots keep their damage from turn to turn (no per-turn healing, apart from repair items and drones), and the world
  is not rebuilt.
- **Match end.** `endMission` runs `onMissionEnded` (clock, wind and item timers cancelled,
  `script:base/server/game.cs:154 "cancelClock()"`, `script:base/server/game.cs:156 "cancel($Game::ItemSchedule)"`,
  `RunStage` back to 0, `script:base/server/game.cs:498 "$Game::RunStage = 0"`), deletes the mission and its cleanup group and
  returns every client to the lobby:
  `script:base/server/missionLoad.cs:110 "MissionGroup.delete()"`, `script:base/server/missionLoad.cs:111 "MissionCleanup.delete()"`,
  `script:base/server/missionLoad.cs:116 "startServerGameLobby()"`.
- **Lobby defaults per client.** Score, kills, bots and ready flag reset:
  `script:base/server/gamelobby.cs:54 "%client.lobbyReady = \"0\""`, `script:base/server/gamelobby.cs:57 "%client.score = \"0\""`,
  `script:base/server/gamelobby.cs:58 "%client.numKills = \"0\""`. A new match re-picks teams' order, spawns, wind and scores.
- `resetMission` and `onMissionReset` exist (`script:base/server/missionLoad.cs:118 "function resetMission()"`) but no
  script calls them: a grep over all 160 scripts finds only their definition. They are dead code here.

## Items on the field

Out of the MVP, but part of the original turn loop. At the end of every turn, `respawnItems` adds one item while fewer
than 4 exist (`script:base/server/game.cs:6 "$Game::MaxItems = 4"`,
`script:base/server/game.cs:1540 "if ($Game::NumItems >= $Game::MaxItems)"`), chosen among `BoobyTrap` (0.2),
`DoubleDamage` (0.2) and `HealthPack` (0.6) at a random spawn sphere
(`script:base/server/game.cs:1547 "%itemTypes[\"0\"] = \"BoobyTrap\"; %itemProb[\"0\"] = 0.2"`,
`script:base/server/game.cs:1549 "%itemTypes[\"2\"] = \"HealthPack\"; %itemProb[\"2\"] = 0.6"`). A health pack repairs 25
(`script:base/server/item.cs:306 "%user.applyRepair(\"25\")"`). Double damage doubles the next shot's damage and is
consumed when that shot ends (`script:base/server/weapon.cs:221 "%obj.Player.setInventory(\"DoubleDamage\", \"0\")"`).
A repair drone is meant to heal every drone-equipped bot at every `nextTurn`
(`script:base/server/game.cs:239 "activateRepairDrones()"`), but the loop applies `$Game::RepairDroneAmount`, which no script ever
sets (`script:base/server/game.cs:263 "%player.applyRepair($Game::RepairDroneAmount)"`), so the original drone repair
heals nothing (`HYPOTHESIS`: the computed `%amount` of 2 or 4 was meant to be used; T-005 confirms). By owner decision (2026-11-27) the port heals that computed amount ([match rules](match-rules.md#repair-drones-row-61-fixed-by-owner-decision)). Match "Cataclysm" water
rise exists but is off in every shipped mission (`script:base/server/game.cs:282 "if ($Game::Mission.useCataclism == 0.0)"`,
`script:base/missionList.cs:41 "useCataclism = \"0\""` is the only value set); world 1 does not use it.

## State and content as data (INV-DATA-001)

The rules fit a pure function `tick(content, state, inputs) -> state'` (INV-DATA-001). Content is immutable data
recovered above; state is plain data a rollback can snapshot. Suggested shapes (a design note, not a recovered fact):

- **Ruleset content:** `turnTimesMs [15000, 18000, 21000]`, `delays {start 4000, turnStart 2000, turnEnd 2000, end 10000}`,
  `scoreLimitByClients [3,3,4,4,5,5,7,7,9,9]`, `roundLimit = floor(1260 / (avg × N))`, `score {kill 2, death −1, teamKill −2, self −2}`,
  `maxDamage 100`, `respawnMode "hide"`.
- **Bot content:** `maxDamage`, `ST/DX/IQ/HT` (100 each for Bot01), `payload`. **Weapon content:** the projectile fields
  (`directDamage`, `radiusDamage`, `damageRadius`, `radiusImpulse`, `muzzleVelocity`, `gravityMod`, `windMod`, `lifetime`,
  `endTurnTime`) and the image fields (`numProjectiles`, `shotInterval`, `powerRate`, state times, `disableEndTurn`).
  **Mission content:** area, spawns `{pos, radius, team}`, kill volumes `{box, damageType}`, water and terrain references.
- **Match state:** `{runStage, turnNum, roundNum, turnClient, phase, phaseTicksLeft, wind {dir, speed},
clients [{id, team, score, kills, bots [{hp, pos, vel, alive, respawnTicks}]}], projectiles [...], lastHit per bot, rng seed}`.
  The phases are the table in [Turn and timer model](#turn-and-timer-model-q6); every `schedule` in the scripts is a
  countdown in `phaseTicksLeft` or a per-object timer (`respawnTicks`, the 5 s removal, the 800 ms camera hand-off).
  Random draws (wind, spawn tie-breaks, tie verdict) come from the seed so rollback replays match (INV-NET-002).

## Not recovered

None of these appear in the scripts; each lives in the engine or needs a run. Resolve them before the rules are
frozen as golden data.

| Gap                                          | What is known                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Next step                                                                                             |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Charge curve                                 | The state `Power` charges at `statePowerRate` (0.3333 for the rifle) and the shot scales muzzle velocity by `getImageLastPower` (`script:base/server/weapon.cs:149 "getImageLastPower"`, `script:base/server/weapon.cs:155 "%projectile.muzzleVelocity * %perc"`). The field name is at `bin:0x72a0e8`, the console method name at `bin:0x729a78`, registered at `bin:0x70939e` (a push sequence `6a 03 6a 03 68 ed c9 71 00 68 30 81 4c 00 68 78 9a 72 00`: max and min argument counts, usage string, handler `bin:0x4c8130`, name, objdump of the image). Neither is in stock TGE 1.4 or Marble Blast Gold. `HYPOTHESIS`: power rises by the rate per second to a cap of 1 | Decompile the handler and the image-state update (task needed); T-005 trace of power versus hold time |
| Projectile flight                            | `isBallistic`, `gravityMod`, `windMod`, `velInheritFactor`, `lifetime` per datablock; the integrator and gravity are engine code                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Decompile `Projectile`; T-005 trajectory trace                                                        |
| Explosion coverage                           | `calcExplosionCoverage` is an engine function (`script:base/server/radiusDamage.cs:27 "calcExplosionCoverage"`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Decompile; MVP may use 1 inside the radius                                                            |
| Dead threshold, `reset()`, `isInMissionArea` | Console names exist (`bin:0x727a14` `isInMissionArea`); stock TGE disables a player at `maxDamage`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Decompile or trace                                                                                    |
| Movement                                     | `runForce`, speeds, jump, `minImpactSpeed` are datablock numbers (`script:base/server/player.cs:609 "maxForwardSpeed = \"5.6\""`); `Player` physics is engine code                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Player physics task                                                                                   |
| Tick length                                  | **Recovered (T-005 (d)).** One object tick per 32 ms: the engine adds 32 to the process list's `lastTick` after each tick, and the T-005 trace's `tick` column advances in steps of 32 (`sim-core.md`, "Tick order").                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `HYPOTHESIS`; check against a trace                                                                   |
| Equipping                                    | **Recovered (T-005 (a)).** A weapon enters the tray when its inventory goes to 1 (`script:base/server/inventory.cs:146 "%this.setSlot(%slot, %data)"`) and is mounted only by `use` (`script:base/server/inventory.cs:53 "return %data.onUse(%this)"`) from the client's `EquipItem` command (`script:base/server/game.cs:1190 "%control.equipItem(%num)"`); nothing mounts it at spawn (trace `work/traces/t-005-run3`, `sim-core.md`).                                                                                                                                                                                                                                      | T-005 trace                                                                                           |
| Solo play                                    | One client never reaches a verdict (above); how the offline UI exits, and whether any bot-less opponent exists, is not in the scripts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | T-010 offline run                                                                                     |

## Per-weapon values

Every weapon script in `base/server/weapons/` that defines a projectile. `Direct`, `Radius dmg` and `Radius` are the
`directDamage`, `radiusDamage` and `damageRadius` of the datablock (each on its own line, cited). `Shots` is
`numProjectiles` of the image (a volley of one shot per `shotInterval` ms). Payload is the second number after the
item id; the bot's payload (10 for Bot01) caps the sum of enabled items
(`script:base/server/gamelobby.cs:301 "%curLoad <= %maxLoad"`). Weapons with `(no registerItem)` are scripted and executed
but have no item entry in `base/main.cs`, so no player can equip them (`CyclonePistol` is not even executed: its script
is missing from the `exec` list in `script:base/server/game.cs:92 "exec(\"./weapons/assaultrifle.cs\")"` to line 119).
Not every row follows the stock path of [Damage](#sources): `WallPistol`, `TeleportGun` and `GuidedTeleport` replace the
projectile's `onCollision` and `onExplode` (`script:base/server/weapons/wallpistol.cs:89 "function WallPistolProjectile::onCollision"`,
`script:base/server/weapons/teleportgun.cs:69 "function TeleportGunProjectile::onCollision"`,
`script:base/server/weapons/guidedteleport.cs:46 "function GuidedTeleportProjectile::onCollision"`), so their datablock damage
numbers are not applied as above; the sub-flak weapons replace `onExplode` to spawn their sub-projectiles
(`script:base/server/weapons/subflakcannon.cs:257 "function SubFlakCannonProjectile::onExplode"`); `DecoyProducer` has no
projectile and its own `onFire` (`script:base/server/weapons/decoyproducer.cs:151 "function DecoyProducerImage::onFire"`).
`HYPOTHESIS`: those overrides build a wall, teleport the owner or spawn a decoy; the bodies are not analysed here.

| Weapon (item id, payload)         | Direct | Radius dmg | Radius | Shots | Citations                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------- | ------ | ---------- | ------ | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AssaultPistol (32, 1)             | 10     | 20         | 25     | 1     | `script:base/server/weapons/assaultpistol.cs:51 "directDamage = \"10\""` `script:base/server/weapons/assaultpistol.cs:52 "radiusDamage = \"20\""` `script:base/server/weapons/assaultpistol.cs:53 "damageRadius = \"25\""` `script:base/main.cs:655 "\"AssaultPistol\""` `script:base/server/weapons/assaultpistol.cs:267 "numProjectiles = \"1\""`                              |
| AssaultRifle (1, 1)               | 10     | 20         | 25     | 1     | `script:base/server/weapons/assaultrifle.cs:85 "directDamage = \"10\""` `script:base/server/weapons/assaultrifle.cs:86 "radiusDamage = \"20\""` `script:base/server/weapons/assaultrifle.cs:87 "damageRadius = \"25\""` `script:base/main.cs:633 "\"AssaultRifle\""` `script:base/server/weapons/assaultrifle.cs:312 "numProjectiles = \"1\""`                                   |
| CyclonePistol (no registerItem)   | 28     | 30         | 13     | 1     | `script:base/server/weapons/cyclonepistol.cs:85 "directDamage = \"28\""` `script:base/server/weapons/cyclonepistol.cs:86 "radiusDamage = \"30\""` `script:base/server/weapons/cyclonepistol.cs:87 "damageRadius = \"13\""` `script:base/server/weapons/cyclonepistol.cs:310 "numProjectiles = \"1\""`                                                                            |
| DualCannon (6, 3)                 | 15     | 35         | 20     | 2     | `script:base/server/weapons/dualcannon.cs:84 "directDamage = \"15\""` `script:base/server/weapons/dualcannon.cs:85 "radiusDamage = \"35\""` `script:base/server/weapons/dualcannon.cs:86 "damageRadius = \"20\""` `script:base/main.cs:637 "\"DualCannon\""` `script:base/server/weapons/dualcannon.cs:324 "numProjectiles = \"2\""`                                             |
| DualCannonG2 (36, 3)              | 20     | 40         | 20     | 2     | `script:base/server/weapons/dualcannong2.cs:51 "directDamage = \"20\""` `script:base/server/weapons/dualcannong2.cs:52 "radiusDamage = \"40\""` `script:base/server/weapons/dualcannong2.cs:53 "damageRadius = \"20\""` `script:base/main.cs:659 "\"DualCannonG2\""` `script:base/server/weapons/dualcannong2.cs:277 "numProjectiles = \"2\""`                                   |
| FlakCannon (13, 2)                | 15     | 35         | 50     | 1     | `script:base/server/weapons/flakcannon.cs:82 "directDamage = \"15\""` `script:base/server/weapons/flakcannon.cs:83 "radiusDamage = \"35\""` `script:base/server/weapons/flakcannon.cs:84 "damageRadius = \"50\""` `script:base/main.cs:643 "\"FlakCannon\""` `script:base/server/weapons/flakcannon.cs:312 "numProjectiles = \"1\""`                                             |
| GluePistol (no registerItem)      | 4      | 6          | 3      | -     | `script:base/server/weapons/gluepistol.cs:85 "directDamage = \"4\""` `script:base/server/weapons/gluepistol.cs:86 "radiusDamage = \"6\""` `script:base/server/weapons/gluepistol.cs:87 "damageRadius = \"3\""`                                                                                                                                                                   |
| GrenadeLauncher (2, 1)            | 10     | 40         | 15     | 1     | `script:base/server/weapons/grenadelauncher.cs:85 "directDamage = \"10\""` `script:base/server/weapons/grenadelauncher.cs:86 "radiusDamage = \"40\""` `script:base/server/weapons/grenadelauncher.cs:87 "damageRadius = \"15\""` `script:base/main.cs:634 "\"GrenadeLauncher\""` `script:base/server/weapons/grenadelauncher.cs:317 "numProjectiles = \"1\""`                    |
| GuidedMissile (3, 3)              | 20     | 30         | 20     | 1     | `script:base/server/weapons/guidedmissile.cs:84 "directDamage = \"20\""` `script:base/server/weapons/guidedmissile.cs:85 "radiusDamage = \"30\""` `script:base/server/weapons/guidedmissile.cs:86 "damageRadius = \"20\""` `script:base/main.cs:635 "\"GuidedMissile\""` `script:base/server/weapons/guidedmissile.cs:311 "numProjectiles = \"1\""`                              |
| GuidedTeleport (33, 3)            | 0      | 0          | 20     | 1     | `script:base/server/weapons/guidedteleport.cs:18 "directDamage = \"0\""` `script:base/server/weapons/guidedteleport.cs:19 "radiusDamage = \"0\""` `script:base/server/weapons/guidedteleport.cs:20 "damageRadius = \"20\""` `script:base/main.cs:656 "\"GuidedTeleport\""` `script:base/server/weapons/guidedteleport.cs:240 "numProjectiles = \"1\""`                           |
| LightDualCannon (27, 3)           | 8      | 17         | 20     | 2     | `script:base/server/weapons/lightdualcannon.cs:84 "directDamage = \"8\""` `script:base/server/weapons/lightdualcannon.cs:85 "radiusDamage = \"17\""` `script:base/server/weapons/lightdualcannon.cs:86 "damageRadius = \"20\""` `script:base/main.cs:648 "\"LightDualCannon\""` `script:base/server/weapons/lightdualcannon.cs:324 "numProjectiles = \"2\""`                     |
| LightDualCannonG2 (37, 3)         | 10     | 20         | 20     | 2     | `script:base/server/weapons/lightdualcannong2.cs:51 "directDamage = \"10\""` `script:base/server/weapons/lightdualcannong2.cs:52 "radiusDamage = \"20\""` `script:base/server/weapons/lightdualcannong2.cs:53 "damageRadius = \"20\""` `script:base/main.cs:660 "\"LightDualCannonG2\""` `script:base/server/weapons/lightdualcannong2.cs:276 "numProjectiles = \"2\""`          |
| LightFlakCannon (28, 2)           | 8      | 17         | 60     | 1     | `script:base/server/weapons/lightflakcannon.cs:82 "directDamage = \"8\""` `script:base/server/weapons/lightflakcannon.cs:83 "radiusDamage = \"17\""` `script:base/server/weapons/lightflakcannon.cs:84 "damageRadius = \"60\""` `script:base/main.cs:649 "\"LightFlakCannon\""` `script:base/server/weapons/lightflakcannon.cs:312 "numProjectiles = \"1\""`                     |
| LightRocketLauncher (29, 3)       | 10     | 7          | 10     | 3     | `script:base/server/weapons/lightrocketlauncher.cs:78 "directDamage = \"10\""` `script:base/server/weapons/lightrocketlauncher.cs:79 "radiusDamage = \"7\""` `script:base/server/weapons/lightrocketlauncher.cs:80 "damageRadius = \"10\""` `script:base/main.cs:650 "\"LightRocketLauncher\""` `script:base/server/weapons/lightrocketlauncher.cs:311 "numProjectiles = \"3\""` |
| LightRollingGrenade (30, 2)       | 5      | 20         | 15     | 1     | `script:base/server/weapons/lightrollinggrenade.cs:85 "directDamage = \"5\""` `script:base/server/weapons/lightrollinggrenade.cs:86 "radiusDamage = \"20\""` `script:base/server/weapons/lightrollinggrenade.cs:87 "damageRadius = \"15\""` `script:base/main.cs:651 "\"LightRollingGrenade\""` `script:base/server/weapons/lightrollinggrenade.cs:317 "numProjectiles = \"1\""` |
| LightSniperRifle (31, 2)          | 5      | 0          | 0      | 1     | `script:base/server/weapons/lightsniperrifle.cs:59 "directDamage = \"5\""` `script:base/server/weapons/lightsniperrifle.cs:60 "radiusDamage = \"0\""` `script:base/server/weapons/lightsniperrifle.cs:61 "damageRadius = \"0\""` `script:base/main.cs:652 "\"LightSniperRifle\""` `script:base/server/weapons/lightsniperrifle.cs:308 "numProjectiles = \"1\""`                  |
| LightSubFlakCannon (39, 3)        | 8      | 15         | 20     | 1     | `script:base/server/weapons/lightsubflakcannon.cs:59 "directDamage = \"8\""` `script:base/server/weapons/lightsubflakcannon.cs:60 "radiusDamage = \"15\""` `script:base/server/weapons/lightsubflakcannon.cs:61 "damageRadius = \"20\""` `script:base/main.cs:662 "\"LightSubFlakCannon\""` `script:base/server/weapons/lightsubflakcannon.cs:347 "numProjectiles = \"1\""`      |
| LightSubFlakCannon sub-projectile | 5      | 8          | 12     | -     | `script:base/server/weapons/lightsubflakcannon.cs:94 "directDamage = \"5\""` `script:base/server/weapons/lightsubflakcannon.cs:95 "radiusDamage = \"8\""` `script:base/server/weapons/lightsubflakcannon.cs:96 "damageRadius = \"12\""`                                                                                                                                          |
| LightVulcanGun (35, 2)            | 6      | 0          | 1      | 11    | `script:base/server/weapons/lightvulcangun.cs:44 "directDamage = \"6\""` `script:base/server/weapons/lightvulcangun.cs:45 "radiusDamage = \"0\""` `script:base/server/weapons/lightvulcangun.cs:46 "damageRadius = \"1\""` `script:base/main.cs:658 "\"LightVulcanGun\""` `script:base/server/weapons/lightvulcangun.cs:263 "numProjectiles = \"11\""`                           |
| MachineGun (9, 2)                 | 0      | 10         | 1      | 10    | `script:base/server/weapons/machinegun.cs:59 "directDamage = \"0\""` `script:base/server/weapons/machinegun.cs:60 "radiusDamage = \"10\""` `script:base/server/weapons/machinegun.cs:61 "damageRadius = \"1\""` `script:base/main.cs:639 "\"MachineGun\""` `script:base/server/weapons/machinegun.cs:306 "numProjectiles = \"10\""`                                              |
| NovaGun (26, 3)                   | 5      | 10         | 20     | 10    | `script:base/server/weapons/novagun.cs:70 "directDamage = \"5\""` `script:base/server/weapons/novagun.cs:71 "radiusDamage = \"10\""` `script:base/server/weapons/novagun.cs:72 "damageRadius = \"20\""` `script:base/main.cs:647 "\"NovaGun\""` `script:base/server/weapons/novagun.cs:312 "numProjectiles = \"10\""`                                                            |
| RocketLauncher (25, 3)            | 5      | 5          | 10     | 10    | `script:base/server/weapons/rocketlauncher.cs:78 "directDamage = \"5\""` `script:base/server/weapons/rocketlauncher.cs:79 "radiusDamage = \"5\""` `script:base/server/weapons/rocketlauncher.cs:80 "damageRadius = \"10\""` `script:base/main.cs:645 "\"RocketLauncher\""` `script:base/server/weapons/rocketlauncher.cs:311 "numProjectiles = \"10\""`                          |
| RollingGrenade (14, 2)            | 10     | 40         | 15     | 1     | `script:base/server/weapons/rollinggrenade.cs:85 "directDamage = \"10\""` `script:base/server/weapons/rollinggrenade.cs:86 "radiusDamage = \"40\""` `script:base/server/weapons/rollinggrenade.cs:87 "damageRadius = \"15\""` `script:base/main.cs:644 "\"RollingGrenade\""` `script:base/server/weapons/rollinggrenade.cs:317 "numProjectiles = \"1\""`                         |
| SingleCannon (5, 1)               | 15     | 35         | 20     | 1     | `script:base/server/weapons/singlecannon.cs:86 "directDamage = \"15\""` `script:base/server/weapons/singlecannon.cs:87 "radiusDamage = \"35\""` `script:base/server/weapons/singlecannon.cs:88 "damageRadius = \"20\""` `script:base/main.cs:636 "\"SingleCannon\""` `script:base/server/weapons/singlecannon.cs:311 "numProjectiles = \"1\""`                                   |
| SniperRifle (12, 2)               | 10     | 0          | 0      | 1     | `script:base/server/weapons/sniperrifle.cs:70 "directDamage = \"10\""` `script:base/server/weapons/sniperrifle.cs:71 "radiusDamage = \"0\""` `script:base/server/weapons/sniperrifle.cs:72 "damageRadius = \"0\""` `script:base/main.cs:642 "\"SniperRifle\""` `script:base/server/weapons/sniperrifle.cs:308 "numProjectiles = \"1\""`                                          |
| SubFlakCannon (38, 3)             | 15     | 30         | 35     | 1     | `script:base/server/weapons/subflakcannon.cs:59 "directDamage = \"15\""` `script:base/server/weapons/subflakcannon.cs:60 "radiusDamage = \"30\""` `script:base/server/weapons/subflakcannon.cs:61 "damageRadius = \"35\""` `script:base/main.cs:661 "\"SubFlakCannon\""` `script:base/server/weapons/subflakcannon.cs:347 "numProjectiles = \"1\""`                              |
| SubFlakCannon sub-projectile      | 10     | 12         | 16     | -     | `script:base/server/weapons/subflakcannon.cs:94 "directDamage = \"10\""` `script:base/server/weapons/subflakcannon.cs:95 "radiusDamage = \"12\""` `script:base/server/weapons/subflakcannon.cs:96 "damageRadius = \"16\""`                                                                                                                                                       |
| TeleportGun (11, 2)               | 28     | 30         | 13     | 1     | `script:base/server/weapons/teleportgun.cs:42 "directDamage = \"28\""` `script:base/server/weapons/teleportgun.cs:43 "radiusDamage = \"30\""` `script:base/server/weapons/teleportgun.cs:44 "damageRadius = \"13\""` `script:base/main.cs:641 "\"TeleportGun\""` `script:base/server/weapons/teleportgun.cs:281 "numProjectiles = \"1\""`                                        |
| VulcanGun (34, 2)                 | 6      | 0          | 1      | 22    | `script:base/server/weapons/vulcangun.cs:44 "directDamage = \"6\""` `script:base/server/weapons/vulcangun.cs:45 "radiusDamage = \"0\""` `script:base/server/weapons/vulcangun.cs:46 "damageRadius = \"1\""` `script:base/main.cs:657 "\"VulcanGun\""` `script:base/server/weapons/vulcangun.cs:262 "numProjectiles = \"22\""`                                                    |
| WallPistol (8, 2)                 | 28     | 30         | 13     | 1     | `script:base/server/weapons/wallpistol.cs:56 "directDamage = \"28\""` `script:base/server/weapons/wallpistol.cs:57 "radiusDamage = \"30\""` `script:base/server/weapons/wallpistol.cs:58 "damageRadius = \"13\""` `script:base/main.cs:638 "\"WallPistol\""` `script:base/server/weapons/wallpistol.cs:337 "numProjectiles = \"1\""`                                             |
