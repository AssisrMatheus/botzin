# Simulation core

> **Status:** Partial

T-045 implements match rules in `packages/sim`. This page separates script evidence from the port's assumptions;
original engine behavior still needs the named recovery tasks.

## Module map and tick order

`setup` starts matches; `turn` and `score` handle turns, verdicts and scoring; `respawn` and `spawn` handle
players and placement; `damage` and `image` handle armor and weapon images. `tick` dispatches events,
`rng` supplies deterministic draws, and `hash` and `rollback` support sync testing. `WorldQuery` supplies
world queries; `ProjectileStep` supplies projectile stepping. These are port interfaces, not claims about the
original's structure. The script schedules turns and weapon follow-up independently
(`script:base/server/game.cs:235 "$Game::TurnSchedule = schedule"`,
`script:base/server/weapon.cs:217 "$Game::MiscSchedule = schedule"`).

The port runs the object tick first (image updates, then movement, then projectile steps, `flight::BallisticFlight`,
T-047) and the scheduled events due by the tick's time after it, as the engine does (T-005 (d), "Tick order" below).
Kept as `HYPOTHESIS` with their reasons: the fixed tie order of events due at the same millisecond (the engine pops
them last-posted-first), the creation of a shot in the object phase (the engine creates it in the event phase), and
the interleaving of projectile steps between the bots' ticks. The script itself schedules the post-flight transition
(`script:base/server/weapon.cs:217 "$Game::MiscSchedule = schedule"`).

## Findings

- The miscellaneous schedule slot holds several deadlines; `cancelClock` cancels its current event
  (`script:base/server/game.cs:236 "$Game::MiscSchedule = schedule"`,
  `script:base/server/game.cs:338 "$Game::MiscSchedule = schedule"`,
  `script:base/server/weapon.cs:217 "$Game::MiscSchedule = schedule"`,
  `script:base/server/game.cs:1304 "$Game::MiscSchedule = schedule"`,
  `script:base/server/game.cs:379 "cancel($Game::MiscSchedule)"`). A verdict caused by the out-of-area damage
  in `endTurn` schedules `endMission`, then `processStageEnd` cancels it, leaving the match over
  (`script:base/server/game.cs:333 "%player.Damage"`, `script:base/server/game.cs:337 "processStageEnd()"`,
  `script:base/server/game.cs:354 "cancelClock()"`, `script:base/server/game.cs:1311 "$Game::RunStage = 2"`).
- The client spawn count is initialized as `numSpawns` but incremented as `numSpaws`; the client score term
  therefore stays inactive, while global spawn counts contribute (`script:base/server/game.cs:527 "numSpawns"`,
  `script:base/server/game.cs:1142 "numSpaws"`, `script:base/server/game.cs:1091 "numSpawns"`,
  `script:base/server/game.cs:1096 "$Game::NumSpawns"`).
- The normal spawn search passes zero to the crowd check; the last-resort search passes one
  (`script:base/server/game.cs:1119 "%ignoreCrowd = 0"`, `script:base/server/game.cs:1129 "%ignoreCrowd = 1"`,
  `script:base/server/game.cs:1139 "%ignoreCrowd)"`, `script:base/server/game.cs:625 "if (%checkEmpty)"`).
- A zero best score causes each candidate to replace the previous best
  (`script:base/server/game.cs:1098 "if (%bestScore == 0.0)"`).
- SingleCannon initializes five rounds (`script:base/server/weapons/singlecannon.cs:242 "SingleCannonAmmo"`).
  **Recovered** (T-005 (b), "Ammunition between turns" below): nothing refills ammunition between turns.

## Engine behaviour recovered by T-005

> **Status:** Built (T-005, attempt 3). `bin:` is `work/unpacked/botzin.patch.exe` (sha256 `18a1eb2e…e46b`).
> **Trace** is `work/traces/t-005-run3`: the unmodified executable under GE-Proton10-34 (`umu-run`), offline `world_1`,
> recorded by `trace-events capture` (`tooling/trace-capture/src/evcapture.rs`, recorder `evrec.rs`); its `run.txt` lists
> the command, every memory write and every state change of the injected scripts (`work/t-005/actions`).
> "Record N" is the `order` column of its `events.txt`. Static items (e) and (f) were read from the decompiled code
> (REA, Ghidra 12.1.2) and have no trace. A function is stock Torque unless said otherwise.

### (a) First weapon mount

**Recovered.** No weapon is mounted at spawn; the only path to a mounted weapon is the client's `EquipItem` command.

- Scripts: `setInventory` stores the datablock name in the tray, nothing more
  (`script:base/server/inventory.cs:146 "%this.setSlot(%slot, %data)"`). The client sends the tray slot
  (`script:base/client/inventory.cs:3 "commandToServer('EquipItem', %num)"`), the server runs
  `script:base/server/game.cs:1190 "%control.equipItem(%num)"`, then `Player::equipItem`
  (`script:base/server/player.cs:1436 "function Player::equipItem"`), `use`
  (`script:base/server/inventory.cs:53 "return %data.onUse(%this)"`) and `Weapon::onUse`
  (`script:base/server/weapon.cs:53 "%obj.mountImage(%data.image, \"0\")"`), which is the only script that mounts slot 0.
  Engine side: console `mountImage` `bin:0x4ccbd0` -> `0x4c7e20` -> `ShapeBase::mountImage` `bin:0x4d17a0`.
- Trace: both bots' four image slots are empty at their first tick (`mount_state` records 1952 and 13136, read at
  `bin:0x4b0120+0x32c/0x3f8/0x4c4/0x590`). Each bot is equipped by its own command, after its first lock-to-unlock edge
  (records 13333 and 13393) and while it is the connection's control object: the equip actions are records 13394 and
  13466, the dispatches `command_in serverCmdEquipItem` (`bin:0x5168fe`) are records 13458 and 13626 with the control object
  equal to the bot, and the slot-0 `mount_call` of each (records 13459 and 13627) lies between that `command_in` and its
  `command_out` (records 13463 and 13630). Each mount is followed by `Ready`. The tray slot of `SingleCannon` was 1, not 0
  (the capture's `getSlotFor`), so `equipItem(0)` would have mounted another item.
- The 31 `stateName` strings read from the datablock (`image + 0x48`, `bin:0x4cfb8e..0x4cfb97`, record 13460) are
  `Preactivate Activate Ready Power Fire Reload Deactivate Moving NoAmmo DryFire StartFire` and 20 nulls, equal to
  `script:base/server/weapons/singlecannon.cs:255 "stateName[\"0\"] = \"Preactivate\""` and the lines after it.
- `StateData.name` (offset 0 of the state record, `bin:0x4d1cce`) is the engine's own interned spelling, **not** the
  datablock's: `Activate`, `Fire` and `Reload` read back as `activate`, `fire`, `reload` (the string table is case-insensitive
  and keeps the first spelling interned, here the shape's sequence names). Scripts are unaffected (`$=` ignores case).
  `Preactivate`, `Ready`, `Power`, `StartFire`, `DryFire`, `NoAmmo`, `Moving` read back as the script writes them.
- Sim: `/bots/0/mountedWeapon` stays empty until an `equipSlot` input; the port's input is that command, not a move bit.

### (b) Ammunition between turns

**Recovered.** Ammunition never refills between turns.

- Sources are scripts only: `script:base/server/weapons/singlecannon.cs:242 "SingleCannonAmmo"` at spawn (5), pickups and
  one teleport weapon; the turn functions do not touch inventory (T-035, `game-rules.md`).
- Trace: bot A fires 5 times (`fire` records 18154, 21478, 25283, 28392, 31485), each in a separate turn, with 5 lock-to-unlock
  edges between its first shot and the `DryFire`; `set_image_ammo` (console `bin:0x4c83b0`) sets 1 on each of the first four shots
  and 0 on the fifth (record 31291) and is never set again. A trigger press in the next turn enters `DryFire` (record 33068,
  `NoAmmo` -> `DryFire`, timeout 1 s), no projectile follows, and the `DryFire` -> `NoAmmo` return has no `fire` after it.

### (c) A held trigger while `disableMove`

**Recovered.** `Player::processTick` (`bin:0x4b0120`) clears the axes and all six triggers of the move it uses and keeps
the angles (`bin:0x4b01ec..0x4b0221`: `memset(trigger, 0, 6)` on a local copy; `ESI` at `bin:0x4b022c` is that copy).
`disableMove` is a `Player` field (not stock; offset `0x830`, `bin:0x4a2e70`), set by
`script:base/server/game.cs:1172 "%player.disableMove = %locked"` from `lockPlayers("1")` at the turn start
(`script:base/server/game.cs:227 "$Game::TurnClient.lockPlayers(\"1\")"`) and `lockPlayers("0")` in `startTurn`
(`script:base/server/game.cs:274 "$Game::TurnClient.lockPlayers(\"0\")"`).

- Trace: 44 of 3487 locked `move_in` records had a trigger down, 27 of them with slot 0 in `Ready` (first at record 16170);
  every `move_used` had axes and triggers cleared and angles kept, and no `Power` entry came two locked ticks in a row (5
  entries; the first, record 16962, is after the unlock): a trigger held through the lock starts `Ready -> Power` on the first
  unfiltered tick after it, as the unfiltered key is still down.
- The sim hypothesis "`disableMove` blocks the trigger" is right; it also blocks jump and movement, not aim.

### (d) Tick order, ties and timeouts

**Recovered.**

- **Frame.** `bin:0x4966c0` runs `serverProcess` (`ProcessList::advanceServerTime` `bin:0x48df70`: `target = (lastTime +
delta) & ~31` at `bin:0x48dfff`, one `advanceObjects` `bin:0x48dd60` per 32 ms tick, `lastTick += 32` at `bin:0x48e01b`)
  **before** `Sim::advanceTime` (`bin:0x450190`). Trace: 1894 `frame` records (up to 32 ticks in one frame, for example
  record 2061 with delta 1024); in every frame all object ticks precede all `event` records (69 frames have both), and the
  `move_in` ticks of a frame are exactly `last_tick + 32 i` for the number of ticks the arithmetic gives. The port
  now runs the object tick, then the events due by its time (`packages/sim/src/tick.rs`, test
  `the_trigger_is_ignored_while_the_bots_are_locked`, and `tests/t005_order.rs` over this trace).
- **Inside a bot's tick:** `move_in` (`bin:0x4b0120`), `move_used` (`bin:0x4b022c`), then `ShapeBase::processTick`
  (`bin:0x4cd830`) advances every mounted image by `dt = 0.032f` (`updateImageState` `bin:0x4d51f0`; empty slots are
  skipped by the caller, `bin:0x4cdc06`). The three come in that order in every tick of the trace.
- **Process-list order.** Objects tick in list order. `GameBase::onAdd` appends a new object at the tail
  (`bin:0x48605f push 0x93c5b8; call 0x402973` -> `plLinkBefore(head)` `bin:0x485bc0`); `GameBase::processAfter`
  (`bin:0x4860a0`) sets a link and the dirty byte `0x93c835`; `ProcessList::orderList` (`bin:0x48dbd0`) is the stock reverse
  topological sort. Trace: 16 recorded reorders equal the model (snapshot, adds, removes, recorded `processAfter` calls, stock
  sort) and 30427 object-tick rows follow the list. **A projectile ticks right after its shooter and before the bots
  that come after the shooter in the list:** `Projectile::onAdd` calls `processAfter(shooter)` and the camera calls
  `processAfter(projectile)` at creation, so the list reads shooter, projectile, camera, other bot (records 21487 and 21730: positions
  20, 23, 24, 25) and the second bot ticks after the shell. The camera is bound to the shell at creation (records 21480 and 21483), not
  by the 800 ms `controlObject` of `script:base/server/weapon.cs:172 "%p.client.schedule(\"800\", \"controlObject\", %p)"`,
  which makes no `processAfter` call in any of the five shots. A later `focusOnObject(projectile)` (injected into shot 2 as a
  scheduled event, record 21719) re-links the camera and the order is unchanged. The port does not model this
  interleaving (`HYPOTHESIS` kept in the `tick_with` docs).
- **Event ties are last-posted-first.** `Sim::postEvent` `bin:0x450020` inserts before the first event with `time >= new`
  (`bin:0x450063 cmp [eax+8],esi; jae`). Trace: 417 dispatches follow that rule; the two `schedule(100, ...)` calls of one injected
  evaluate (S7, action record 13946) got seq 162 and 163 at the same time and popped 163 then 162 (records 14021 and 14022). The
  sim keeps a fixed tie order (the state has no posting order): `HYPOTHESIS`.
- **Image timeouts** are per-tick `f32` subtractions, `delay = f32(delay - 0.032f)` (`bin:0x4d5217..0x4d5228`), and the timeout
  transition fires on the first call with `delay <= 0` (`bin:0x4d531b..0x4d5329`), no extra tick for exact multiples. Trace:
  `0.2 s` (Fire) 7 ticks (5 samples), `0.6 s` (Activate) 19 (10), `0.8 s` (Reload) 25 (4), `1 s` (StartFire, DryFire) 32 (7); each
  equals the `f32` model. `schedule` timers are milliseconds, not rounded to ticks.
- **Shots.** `shootFrom` is a scheduled event (`script:base/server/weapon.cs:143 "shootFrom"`), so the shell exists after the
  frame's ticks; the trace's `fire` record (`getImageLastPower`, `bin:0x4c8130`) comes after the `Fire` state's `set_image_ammo`.

### (e) `SimSet::shuffle` is not a uniform Fisher-Yates

**Recovered (static).** Not stock: `shuffle` is in no `SimSet` of Marble Blast Gold or TGE 1.4. Registered at `bin:0x70581e`
(name `bin:0x71efac`, callback `bin:0x44fa10`, two arguments) with body `bin:0x44f910` (`ESI` the set: count at `+0x34`, array at
`+0x3c`). From `bin:0x44f910..0x44f964`: for `p` from the front while `p != begin + size` (the size is re-read): `obj = *p`
(`bin:0x44f929`); `r = gRandGen.randI() % 3` (`bin:0x44f930 call [vtbl+4]`, `bin:0x44f939 div 3`, unsigned); `r == 0` -> `reOrder(obj,
NULL)` (to the back); `r == 2` -> `reOrder(obj, list[0])` (before the current first); `r == 1` -> nothing; then `p++` over the _changed_
list. One draw per element, also for one element. `reOrder` is the stock `SimSet::reOrder` (`bin:0x40adbc -> 0x44f740`; MBG
`console/simBase.cc:1159`). `gRandGen` is a stock `MRandomLCG` (`bin:0x99715c`; constructor `bin:0x5aadd0`, `randI`
`bin:0x5aacb0`, Park-Miller 16807 with Schrage `q = 0x1f31d`, `r = 0xb14`), seeded from the clock by
`script:base/main.cs:148 "setRandomSeed()"`. Called by `script:base/server/game.cs:437 "%teamSet[\"1\"].shuffle()"`.

Distribution (enumerated, and pinned by `packages/sim/src/setup.rs` tests): two elements `[0,1]` 5/9 and `[1,0]` 4/9; three give
5/27, 5/27, 8/27, 2/27, 2/27, 5/27 for `[0,1,2] [0,2,1] [1,0,2] [1,2,0] [2,0,1] [2,1,0]`; four reach 21 of 24 orders. The port
(`setup.rs`) runs this walk with `randI() % 3` drawn from its `turnOrder` stream: the distribution matches, the sequence does not
(the original draws from one global stream). This changed the playing order of every seeded match and so
`GOLDEN_HASH_10000` of `packages/sim/src/tests/sync.rs`, together with the event order of (d).

### (f) The client `Move` layout behind `TickInputs`

**Recovered (static).** Botzin's `Move` differs from stock. Size `0x44` (`NullMove` at `bin:0x723bd0`, `rep movs 0x11`):
`+0x00 px,py,pz` (u32, 6 bits), `+0x0c pyaw,ppitch,proll` (u32, 16 bits), `+0x18 x,y,z` f32, `+0x24 yaw,pitch,roll` f32, `+0x30 id`,
`+0x34 sendCount`, `+0x38 freeLook`, **`+0x39 mvFP`**, **`+0x3a mvBlimp`** (two new bools, strings `bin:0x723ce4`, `bin:0x723cd8`),
`+0x3b..0x40 trigger[6]`. Read at `getNextMove` `bin:0x48d000` (`0x48d058..0x48d0cf`), clamp `bin:0x48c870`, unclamp `bin:0x48c7e0`.

- `Move::pack` `bin:0x48ced0`: **`writeFlag(!isNull)` first** (new; `isNull` `bin:0x48ce40`; a null move is one bit), then for
  `pyaw, ppitch, proll` `writeFlag(v != 0)` + `writeInt(v, 16)`, `writeInt(px/py/pz, 6)`, `writeFlag` of `freeLook`, `FP`, `Blimp` and
  `trigger[0..5]`. `Move::unpack` `bin:0x48c9f0` mirrors it and runs `unclamp` after `pz`. Axis `0` below -1, `32` above 1, else
  `ftol((v + 1) * 16)`, decoded `(p - 16) / 16` (`bin:0x48c790`; constants `bin:0x71c754`, `bin:0x723d68`, `bin:0x723d78`); angles
  `ftol(a * 10430.378350470453) & 0xffff`, decoded `(s16) * 9.587379924285257e-05` (`bin:0x723d98`, `bin:0x723d88`).
- Framing is stock: `moveWritePacket` `bin:0x48d270` (`writeInt(start, 32)`, `writeInt(count, 5)`, `count <= 30`, skips moves with
  `sendCount >= 4`, stride `0x44`), `moveReadPacket` `bin:0x48d480`, queue limit 45 (`bin:0x48d003`).
- Mapping to `ClientInput`: `axes` = `x,y,z` quantised to 1/16; `yaw`, `pitch` are per-tick deltas (the client zeroes them after each
  read) quantised to `2 pi / 65536`; `fire` = `trigger[0]` (`script:base/client/default.bind.cs:219 "$mvTriggerCount0++"`),
  `jump` = `trigger[2]` (`script:base/client/default.bind.cs:209 "$mvTriggerCount2++"`), `trigger[1]` is the alternate image trigger
  (`Player::updateMove` `bin:0x4ac6ad..0x4ac6c6`). **`equip_slot` is not in the `Move`**: it is the `EquipItem` network command.
  `firstPerson` and `freeLook` carry the two held buttons. The remaining unrepresented fields are roll, blimp and triggers
  1 and 3 to 5. `lockMove` (`bin:0x93c4bb`) swaps in `NullMove` (`bin:0x48d117..0x48d12d`). The first-person byte
  selects the controlling connection's camera position before the image update. [Camera and muzzle evidence](camera.md#first-person-blimp-and-zoom).

### (g) The `Moving` image state (T-106)

**Recovered.** Botzin's image state machine has a moving flag that stock Torque lacks; `SingleCannonImage` uses it in six states.

- **Datablock.** `stateTransitionOnMoving` is set on `Activate`, `Ready`, `Power`, `NoAmmo`, `DryFire` and `StartFire`
  (`script:base/server/weapons/singlecannon.cs:263 "stateTransitionOnMoving[\"1\"] = \"Moving\""`, `:267`, `:271`, `:298`, `:303`, `:309`);
  `Moving` (state 7) plays `Deactivate` and has `stateTransitionOnIdle` -> `Activate`
  (`script:base/server/weapons/singlecannon.cs:292 "stateTransitionOnIdle[\"7\"] = \"Activate\""`, and `:290-291`). `Fire`, `Reload` and `Deactivate` have no moving transition. The datablock fields are Botzin's:
  `stateTransitionOnMoving` at image `+0x4a4`, `stateTransitionOnIdle` at `+0x520` (`bin:0x4cfc6a`, `bin:0x4cfc81`), copied by
  `ShapeBaseImageData::preload` into the state record at `+0x30` (moving, `bin:0x4d2502`, read from datablock `+0x4a4`) and `+0x2c` (idle, `bin:0x4d24f1`, from `+0x520`).
- **Engine rule.** `updateImageState` (`bin:0x4d51f0`) and the entry check of `setImageState` (`bin:0x4d49f0`) read the slot's
  byte `+0x2c` (the moving flag) as the index into that pair, **after** ammo, target and wet and **before** the trigger:
  loaded `+0x4`, ammo `+0xc`, target `+0x14`, wet `+0x24`, moving `+0x2c`, trigger `+0x1c`, then the timeout `+0x38`; the first
  set transition wins, and all of it is under the stock `delay <= 0 || !waitForTimeout` gate. Flag 0 selects the idle slot, so
  entering `Moving` with the flag already clear leaves it in the same `setImageState` call. Stock has no moving step
  (`vendor/tge14/.../shapeImage.cc:1660` order: loaded, ammo, target, wet, trigger, timeout). The port's
  `image::flag_transition` has this order.
- **Charge.** Entering any state other than the charge state clears `power` and the charging byte; the charge is copied to
  `lastPower` only when the entered state is the fire state (`bin:0x4d49f0`: tests against datablock `+0xf60`, `+0xf64`). A `Power` -> `Moving`
  edge therefore drops the charge without a `getImageLastPower` copy; the port's `Power` branch did copy on any exit before T-106.
- **Who sets the flag.** `ShapeBase::setImageMovingState(slot, flag)` is `bin:0x4d1e10` (thunk `bin:0x40341d`): it writes `+0x2c` and `+0x34`
  and sets the image's network mask only when an image datablock is mounted in the slot (`bin:0x4d1e1f..0x4d1e2f`). Its callers:
  - `Player::setActionThread` (`bin:0x4a4de0`), after a successful change: new action 0 and old not 0 -> the stop callback `bin:0x4a2e60`
    (`Player+0x82c = 4`, the **idle countdown**); new not 0 and old 0 -> the start callback `bin:0x4a2df0` (countdown = 0 and, when
    `Player+0x6f4` (damage state) is 0, `setImageMovingState(0, true)` and `(1, true)`, then the script `onMove`) (`bin:0x4a4f52..0x4a4f74`). The old
    action 511 (the thread's constructor value) is neither.
  - The jump launch in `updateMove` calls the start callback itself after `setActionThread` (`bin:0x4ad348`).
  - `Player::processTick` (`bin:0x4b0712..0x4b0746`): while `Player+0x82c` is above 0 it drops by 1 each update, after `updateAnimation`
    (`bin:0x4b054a`) and before the action selector; the update that takes it to 0, for an enabled player (`+0x6f4 == 0`), calls
    `setImageMovingState(0, false)` and `(1, false)` and the script `onIdle`.
- **Equipping during movement.** Both branches of the setter store the flag on the shape itself at +0x27e
  (`bin:0x4d1e50`, `bin:0x4d1e61`). Mounting calls the slot reset before installing the new image
  (`bin:0x4d5762..0x4d576f`). The reset copies the shape's flag into slot +0x2c (`bin:0x4d2d21..0x4d2d27`).
  Starting a gesture with an empty slot therefore blocks a newly equipped weapon in the same way as an already mounted one.
- **Timing.** The image updates first in a tick (`ShapeBase::processTick`, `bin:0x4b0318`), so a flag set by the selector at the end of tick `A`
  is seen by the image of tick `A + 1`. After the action returns to root at the end of tick `B`, the countdown reaches 0 in the update
  of tick `B + 4`, and the image sees the clear flag in tick `B + 5`.
- **Trace.** `tests/image_moving_golden.rs` replays `work/t-101/capture2` (a capture with per-tick action samples and `image_tick` /
  `image_state` records, 4660 image ticks, three stays in `Moving`, 44 `Moving` ticks): every tick's final state equals the engine's, which
  fixes the countdown at exactly 4 (3 and 5 fail on the first stay) and the flag order of operations. `work/traces/t-005-run3`
  has the same three-and-six pattern (`Ready -> Moving -> activate`, 8 ticks) but no per-tick action samples, so it is not replayable.
  The jump path and a `Moving` entry from a state other than `Ready` are not in either trace (`HYPOTHESIS`: they follow the same code). T-174 (`physics.md` "Player movement, jump and speed against the original") captured the jump physics: positions and velocities of three standing and four running jumps replay with error 0.0000; the capture has no image words, so the `Moving` flag on a jump launch stays read from the decompilation only (`bin:0x4ad348` calls the start callback `bin:0x4a2df0` after `setActionThread`).
- **Port.** `game-schema`: `ImageStateName::Moving` (appended), `ImageState.moving`, `ActionPlayback.idleCountdown`, `pendingMoving`.
  `sim`: `action::{set_action edges, start_moving, tick_idle, apply_moving}`, `image::{Flags, flag_transition, advance_image}`,
  `player_move.rs` (`tick_idle` after `advance`, `apply_moving` at the end of the step), `player_physics.rs` (jump).
  `GOLDEN_HASH_10000` became `0xe592_d88a_0c8e_9601`: the three new fields are hashed; the same hash results with the flag's application
  disabled, because that scripted match has no moving bot.
- **A test world.** The 10 000-tick ballistic test (`tests/sync.rs`) runs on `FlatWorld`, where a pushed bot is never slowed (about 13 u/s for the rest of
  the run); with the flag it stays `Moving` for good and stops firing (2 explosions instead of at least 10), so that test turns the
  explosion impulse off.

## Water and kill volumes (T-083)

> **Status:** Built for the kill volume; the water mask is open and inert on `world_1`. Code: `packages/sim/src/hazard.rs`,
> wired in `player_move::step_players` and `spawn::point_valid`. Tests: `packages/sim/src/tests/hazards.rs`.

`world_1` places one `Trigger(KillTrigger)` and one `WaterBlock(River)`
(`script:base/data/missions/world_1.mis:903 "new Trigger(KillTrigger)"`, `script:base/data/missions/world_1.mis:865 "new WaterBlock(River)"`).
Stock check: `Trigger`, `TriggerData`, `WaterBlock` and `ShapeBase::updateContainer` are stock TGE 1.4
(`vendor/tge14/$HWNDPARENT/engine/game/trigger.cc`, `terrain/waterBlock.cc`, `game/shapeBase.cc:1227`); the binary's copies
read the same (below). Botzin's script is the only game-specific part.

- **The killing volume is the trigger's box, not the water.** The polyhedron `0 0 0 | 1 0 0 | 0 -1 0 | 0 0 1` is an
  origin and three edges (stock `setDataTypeTriggerPolyhedron`), scaled by `600 600 20` and placed at
  `-316.532 -26.463 23.0627`: x `-316.532 .. 283.468`, y `-626.463 .. -26.463`, z `23.0627 .. 43.0627`
  (`hazard::kill_volume_box`). The mission area (x `-232 .. 152`, y `-480 .. -96`) lies inside it.
- **"In" is a face of the bot's box reaching the volume.** `Player::findContact` (`bin:0x4aa7c0`) calls
  `Trigger::potentialEnterObject` (`bin:0x4df8e0`) for every trigger of the player's working set, unconditionally and
  every tick (it runs inside `updateMove`). That calls `Trigger::testObject` (`bin:0x4ddae0`): the player's
  `buildPolyList` (vtable `bin:0x727170` to `bin:0x4a1fc0`: its object box at its position, no yaw) is clipped by the
  trigger's six planes and the test is that a polygon is left (stock `ClippedPolyList::end`: vertices on a plane are
  inside, so touching the top plane counts). `hazard::box_in_volume`. The test sees the position the bot had at the
  start of the tick, and `Armor::Damage` disables the bot before the rest of that `updateMove`.
- **What happens.** `KillTrigger::onEnterTrigger` runs `%obj.Damage("0", "0 0 0", "9999", %trigger.damageType)`
  (`script:base/server/fxdata.cs:2446 "%obj.Damage(\"0\", \"0 0 0\", \"9999\", %trigger.damageType)"`): the ordinary
  `Armor::Damage` with no source object, so `/ HTMod`, the clamp to `maxDamage` 100, the last-hit record (`DeepWater`,
  environment) and `GameConnection::onDeath` all run, and the victim scores as a self kill (-2) or as a push kill
  credited to the last pusher. A dead bot returns at `Armor::Damage`'s first test, so a body lying in the volume is not
  killed twice. No damage per tick, no turn change: the bot is destroyed after 1 s and removed after 5 s, and
  `removePlayer` then gives the client whose turn it is a new bot (`respawn::remove_player`, already ported).
- **The water block is a surface over a rectangle, not a box.** `isPointSubmerged` (`bin:0x628a00`) is false above
  `mSurfaceZ = position.z + scale.z` = 43.2075 and otherwise asks the fluid mask for the point's x and y
  (`bin:0x60abc0`); there is no lower bound. `removeWetEdges = 0` gives the block global bounds (stock
  `waterBlock.cc:399`), so every `findObjects` finds it and that point test decides. `ShapeBase::updateContainer`
  (`bin:0x4c2d30`, callback `bin:0x4c2b20`) tests (box centre x, centre y, box bottom z), computes the coverage
  `(surface - box.min.z) / height` clamped to 1 and, only from 0.1 (`bin:0x71c838`), sets `drag = drag x viscosity x
coverage` and the buoyancy. `OceanWater` is liquid type 1: `Armor::onEnterLiquid` is empty for types 0 to 3 and starts
  200 damage per 50 ms only for lava (`script:base/server/player.cs:1388 "%obj.setDamageDt($DamageLava, \"Lava\")"`), so
  the water never hurts a bot and only the kill volume kills it. `isPointValid` refuses a spawn point only in a `Lava`
  or `Acid` block (`script:base/server/game.cs:596 "if (%obj.liquidType $= \"Lava\" || %obj.liquidType $= \"Acid\")"`).
- **Why the water physics is not ported.** The surface is 0.1448 above the kill volume's top. A bot not in the volume has
  its bottom above 43.0627, so its coverage is at most `0.1448 / height` < 0.1 for every bot of the content (heights
  1.532 to 2.0; pinned by `a_bot_above_the_kill_volume_is_covered_by_less_than_a_tenth`): the drag and buoyancy never
  change, and a bot in the volume is dead. The water extends past the volume to x 400 (the volume ends at 283.468), but
  that is 130 units beyond the mission area's east edge (152). `HYPOTHESIS`: a bot never walks there; if one can,
  `updateContainer`'s drag and buoyancy and the swim branch of `updateMove` are needed.
- **Open.** (1) The fluid mask: stock 1.4 consults one accept bit per 32-unit block (high resolution) that is set
  when any of its lattice points lies under the fluid level `(surface + waveMagnitude / 2) x 32` in raw terrain heights
  (stock `fluidSupport.cc:269` `RebuildMasks`). Botzin's lookup shifts by 7 or 6 where stock shifts by 5 or 6
  (`bin:0x60abc0`, the compare against the float at `bin:0x739d8c` = 16.0 reads a struct member that stock keeps as an
  integer) and the mission's `waveMagnitude`, `viscosity`, `density` and `removeWetEdges` are not in the content schema, so
  `hazard::point_in_water_region` is the surface test plus the block's rectangle (an upper bound of the mask). Needed only
  for a `Lava` or `Acid` block, which no shipped `world_1` has. (2) The order in which several triggers are entered.
  (3) A trigger's rotation is not in the schema (`world_1`'s is the identity).

## Open hypotheses

These are port assumptions, not established behavior. Citations identify the script context, not proof of the assumption.

| Task          | HYPOTHESIS                                                                                                                                                                                                                                                | Script context                                         |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| T-037         | Recovered: the charge adds `statePowerRate x 0.032` per tick (bit-exact against every recorded power) and `getImageLastPower` returns the release charge (`physics.md` "Rifle launch and charge").                                                        | `script:base/server/weapon.cs:149 "getImageLastPower"` |
| T-042 / T-005 | Recovered by T-005 (a) to (f): see "Engine behaviour recovered by T-005". What stays open from it: fixed tie order, shot creation phase and projectile interleaving (`tick_with` docs).                                                                   | `script:base/server/game.cs:235 "$Game::TurnSchedule"` |
| T-038         | ~~reset clears damage, state, velocity, hit records and timers and restarts image; box emptiness is point-in-cube~~ **Corrected in T-047** (see "Projectile, explosion and damage"). Settled in T-083: water is not a box (see "Water and kill volumes"). | `script:base/server/game.cs:625 "%checkEmpty"`         |
| T-048         | Mission area is an XY rectangle without a height check.                                                                                                                                                                                                   | `script:base/server/game.cs:332 "isInMissionArea"`     |
| T-049         | Recovered: bots move (`Player` movement, ported and replayed by T-049, `physics.md` "Player movement"); `TickInputs` yaw, pitch, axes, jump and fire are applied. Nothing is left open here.                                                              | `script:base/server/game.cs:706 "pickSpawnPoint"`      |

Items, drones, decoys, multi-bot clients, equipping, lobby and meta score remain outside the implemented scope. The sync
tests check rollback and re-simulation, not original-engine parity; the golden replay below checks parity.

## Projectile, explosion and damage (T-047)

> **Status:** Built for the MVP weapon. Code: `packages/sim/src/flight.rs` (`BallisticFlight`), `ballistics.rs` and
> `damage_model.rs` (ported from `packages/ballistics-ref` and `packages/damage-ref`, which now re-export them: one
> implementation, because `ballistics-ref` depends on the sim for `WorldQuery` and so cannot be a dependency of it).
> Oracle: `packages/sim/tests/flight_golden.rs`.

- **What a shot does.** `fire` launches `front x (muzzleVelocity x lastPower) + shooterVelocity x velInheritFactor` from
  `muzzle - 0.05 x front` (`script:base/server/weapon.cs:132 "VectorScale(%front, -0.05)"`, `:155`); `step` runs one
  `bin:0x4b5a90` tick per projectile (counter, `MissionArea` clamp, lifetime in ticks = `lifetime / tickMs`, gravity, wind,
  drag, segment cast through `WorldQuery`). An armed hit moves the shell to `hit + 0.1 x normal`, zeroes its velocity and runs
  `radiusDamage` (`script:base/server/weapon.cs:237 "radiusDamage(%obj, %pos"`): search, coverage, falloff, `Armor::Damage`, push.
  Wind is `direction x speed` with every value `%g`-rounded as the script's strings are (T-086 (d): re-rolled at the start and every
  2 to 5 minutes, nowhere else); the drag `0.1`, gravity reduction `0` and scale `1` (object `+0x68c/+0x690/+0x6ac`) are constants
  (read the same in all 8 shots; their source is not identified).
- **Per-projectile state** gained `counter` (object `+0x79c`, raised by the clamp) and `explodedAtMs`. An exploded shell stays,
  hidden, and is deleted `DELETE_WAIT_MS` = 500 ms later (recovered, T-086: `Projectile::explode` `bin:0x4b5360` posts the
  delete event for `getCurrentTime() + 500`, `bin:0x4b548f`; the golden `t-005-run3` has all five). The deletion runs
  `Projectile::onRemove` and so `ProjectileData::onRemove`, which arms `endTurn` 2000 ms later: the turn ends 2500 ms after the
  explosion (`tests::delete`).
- **Bit-exactness needs the x87 model.** The original runs the flight and the cast on the x87 stack: temporaries stay in
  extended precision and are rounded to `f32` only when stored. Three facts, from `objdump` of `work/unpacked/botzin.patch.exe`:
  gravity is the **double** `-9.81` (`bin:0x7228a8`, `1f85eb51b89e23c0`) and the tick the double `0.032f32` (`bin:0x721020`);
  `a x dt + vz` is one expression stored once (`bin:0x4b5d65..0x4b5d95`); `PlaneF::intersect` (`bin:0x5729d0`) and the plane
  distance are one extended-precision expression per store, and `Container::castRay` interpolates the hit point with
  `m_point3F_interpolate` (`bin:0x5a62a0`: `1 - t` stored as `f32`, products and sum extended). An `f64` stands in for the
  extended registers. With this, all 8 golden shots replay with every sampled position error 0 (was 2.4e-4 per tick) and 7 of 8
  impacts bit-exact (the 215-tick arc 7e-5 when launched from the sim's own aim vector, 0 when launched from the recorded one).
- **T-101 correction to the muzzle sample.** The engine reads the muzzle on `Power -> StartFire` (`bin:0x4c53c9`, `script:base/server/weapon.cs:88 "%obj.getMuzzlePoint"`), not on the later `StartFire -> fire` event. The prior 31-tick phase-origin discrepancy came from using the latter event's tick. `tests/action_origin_old.rs` predicts all six old root launches from the `setNormalAnim` write and pending player update, without a fitted phase. `ImageState.muzzle_sample` now retains the muzzle point and vector through `onFire` for rollback; the T-101 recapture validates the observed reset paths and no-fit launch replay.
- **Muzzle point (T-086 and T-101).** The original reads the `Mount0` node of the animated player shape and the cannon's
  `muzzlepoint` node (`bin:0x4a5e30`, `bin:0x4d1fe0`). The sim tracks the observed action selector, sequence and position,
  including equipment and returning to root; `action_origin_capture` matches the recorded player-update samples to `1e-4`
  and four root launches to `0.003`, and `action_origin_old` matches the six old launches without a fitted phase. The second capture directly samples every live player on each global server tick; its per-tick action-thread replay passes to `1e-4`. The replay feeds recorded motion
  observations to the picker; it does not establish full movement replay parity. Scripted actions above index 8 and unsupported
  sequence durations are outside the current implementation. `setNormalAnim` on an unchanged root is a no-op (`bin:0x4a1bb0`).
  The stateless `flight::muzzle_point` (key 93, calibrated) remains for `tests/muzzle_golden.rs`. Details: `physics.md`
  "Flight, explosion and wind (T-086)". The aim vector is `(-sin yaw cos pitch, cos yaw cos pitch, sin pitch)`.
  The golden replay overwrites the launch position with the recorded one and asserts the estimate within 0.15;
  `tests/muzzle_golden.rs` asserts 0.045 against the launch positions themselves.
- **Corrections to T-045's assumptions** (T-038): `reset()` (`bin:0x4a2ec0`) clears only the damage level and the damage state
  (`respawn::reset_bot`); velocity, last-hit and last-push records and the weapon image survive it. `containerBoxEmpty`
  (`bin:0x5fdb10`) is a cube-against-collision-polygons test, ported as cube-against-bot-box overlap (`spawn::box_empty`,
  `HYPOTHESIS`: the player's polygons are its box). `apply_damage` takes a script number (`f64`) and runs the verified
  `armour_step` (`%g` rounding) and `apply_damage`/`set_damage_level` of `damage_model`.
- **Golden replay** (`cargo test -p botzin-sim --test flight_golden -- --ignored --nocapture`): T-042 golden-1a shots 1-3 and
  T-054 golden-2 shots 1-5 through `tick_with`: released power bit-exact, impact within 0.001 (7 shots 0.000000, shot 5 0.00007),
  impact counter equal, the 8 `applyDamage` calls in order with bit-exact amounts and levels (including the kill 99 -> 100, the
  clamp 66.3425 -> 100 and the dead target left alone), push credited to the shooter. Only the trigger hold (the number of
  ticks that yields the recorded power) and the launch position are inputs the traces lack.
- **Player direct hits (T-077):** the player vtable `bin:0x7270ec` slot `+0x8c` points via `bin:0x40976e` to
  `bin:0x4a6360`. It intersects a segment with the player's local box only while enabled, then returns the normalized
  reverse segment as its normal, transformed to world space; the closest container hit wins (`bin:0x5fbff0`). The source
  is excluded during its first seven casts; the original clears the source after incrementing the counter past 7
  (`bin:0x4b5a90`). `ProjectileData::onCollision` applies direct damage first (`script:base/server/weapon.cs:232 "this.directDamage"`),
  then the explosion applies splash (`:237`). The golden-3 tick replay loads terrain and statics, seeds the recorded
  launch position and velocity and uses coverage-time positions where the earlier bot reads are stale. It compares all
  six `applyDamage` arguments bit for bit, in order, and their final levels, across all six shots. Shot 1 supplies the
  direct hit and splash; shot 2 supplies blocked coverage. The trace does not verify rotated-player collision.
- **Damage formatting (T-077):** `getWorldBoxCenter` is registered at `bin:0x713089` to `bin:0x5fbaa0`, which calls
  `bin:0x5fa3b0`; that function formats the centre using `%g %g %g` (`bin:0x5fa418`, format `bin:0x724b60`).
  Coverage's three ray decisions are at `bin:0x4ed800`, `bin:0x4ed843`, and `bin:0x4ed886`.
- **Not modelled:** a bounce before arming and spread for multi-projectile volleys (`SingleCannon` has neither:
  `script:base/server/weapons/singlecannon.cs:101 "bounceElasticity = \"0\""`, `:312 "spreadPitch = \"0\""`), `DoubleDamage`, shield drones
  and decoys. Bot yaw in the explosion box is modelled since T-086 (`WorldBox::player_yawed`, a port of the writer chain `Player::setTransform` -> `SceneObject::resetWorldBox` `bin:0x5face0` -> `m_matF_x_box3F_C` `bin:0x5a7350`: the axis-aligned box of the turned
  box); the kill-volume and spawn-box checks still use the unturned box. The push is integrated by the player movement (T-049).
