# What a destroyed bot and a booby trap do (T-183)

> **Status:** Built (the explosion visuals; bot splash T-184 and foot effects T-185 are separate)

What the original plays when a bot dies and when a field item is destroyed, on land and in water, and where the port
draws it. Scripts are `work/scripts/decompiled/base/server/`; `bin:` is `botzin.patch.exe` (SHA-256 `18a1eb2e...e46b`,
Ghidra 12.1.2, a copy under `work/t-183/`).

## The order, from `Armor::Damage`

`Armor::Damage` (`player.cs:1235-1283`) -> the engine disables the bot -> `Armor::onDisabled` (`:1343-1377`):

| Step                        | At       | What                                                  | Result for `Bot01Shape`                                                             |
| --------------------------- | -------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `playDeathCry`              | death    | `playAudio(0, DeathCrySound)` (`:1353`, `:1426`)      | silent: no datablock `DeathCrySound` in any script, no file in `data/sound/player/` |
| `playDeathAnimation`        | death    | `setActionThread("die1")` (`:1354`, `:1415`)          | no thread change: Bot01 has no `die1` (`bot-animation.md`, `bin:0x4a1a60` misses)   |
| `setDamageFlash(0.75)`      | death    | first-person overlay of the control object            | not part of this task                                                               |
| `setDamageState(Destroyed)` | +1000 ms | the client's `ShapeBase::blowUp` (below)              | the explosion                                                                       |
| `PlayerExplosionSound`      | +1000 ms | `AudioClose3d`, `bot_explosion.ogg` (`:1362`, `:111`) | plays (`audio-table.ts` `killed`, `delayMs` 1000)                                   |
| `delete` or `onRemove`      | +5000 ms | `:1373-1376`                                          | `respawn.rs::remove_player`                                                         |

There is no underwater sound variant: the scripts set no `AudioEnvironment` or filter (grep over `work/scripts/**`), and
`AudioClose3d` is the same in water.

## `blowUp`

`ShapeBase::blowUp` runs on the client when the damage state turns to `Destroyed` (stock `unpackUpdate`,
`vendor/tge14/$HWNDPARENT/engine/game/shapeBase.cc:3060`). The binary's function is `bin:0x4cf040` (xref of the string
`ShapeBase(%s)::explode: couldn't register explosion`, `0x729864`, at `0x4cf1e3`) and **equals stock** (`shapeBase.cc:1414`):

- centre = half of (`objBox.min + objBox.max`) plus the position (`+0x128`/`+0x134` halves, then `thunk_FUN_005fb680` = position);
- `pointInWater(centre)` (`bin:0x4cea00`): when true and the datablock's `underwaterExplosion` (`+0x60`) is set, that
  explosion; else `explosion` (`+0x58`); axis `damageDir`, which is (0, 0, 1) (constructor, `shapeBase.cc:680`; the binary
  writes `0, 0, 1.0f` back at its end);
- debris only from a datablock `debrisShape` (`+0x54`, then `+0x38`): none for `Bot01Shape` or `BoobyTrap`.

**Water.** No MVP datablock sets `underwaterExplosion` (`player.cs:581-870`, `item.cs:175-190`), so a bot or booby trap
destroyed in water makes the same `BotG1Explosion` / `BoobyTrapExplosion` as on land. The `WeaponSubWater*` datablocks
(`fxdata.cs:1809-1850`) belong to projectiles' `underwaterExplosion` (`singlecannon.cs:55,92`). Debris has `ignoreWater = 1`
(`fxdata.cs:910-933`). The port keeps the engine's pick (`blow-up.ts` `blowUpExplosion`) and tests both branches.

## The explosions

- `BotG1Explosion` (`player.cs:556-580`): lifetime 1200, `WeaponSubExplosion1` and `2` (`fxdata.cs:1773-1784`: offsets 0 and 1,
  emitters `WeaponExplosionSmokeEmitter1` and `WeaponExplosionSparkEmitter1`), camera shake (10/11/10 Hz, 0.5 s, radius 10),
  `Debris = WeaponExplosionDebris4` (`fxdata.cs:910`: `dualcannon/debris.dts`, trail `WeaponDebrisTrailEmitter1`, explosion
  `WeaponDebrisExplosion1`), 20 +- 2 pieces, theta 0..60, 1 +- 0.5 m/s, light 6 to 3 m `0.5 0.5 0`. No shape, no sound.
- `BoobyTrapExplosion` (`item.cs:122-173`): the same sub-explosions, debris, shake and light, plus `sphere.dts` (10 x 10 x 10,
  play speed 1.5), `particleEmitter = WeaponExplosionFireEmitter4` (75 in radius 2), `emitter[0] = WeaponExplosionSmokeEmitter5`,
  `emitter[1] = WeaponExplosionSparkEmitter1`, and `BoobyTrapExplosionSound`.

The eight registered G1 bots inherit `BotG1Explosion`. Both G2 bots inherit `BotG2Explosion`
(`base/server/player.cs:791–808,830–869`). It uses the same light, sub-explosions and camera shake.
Each G2 PlayerData also supplies `debrisShapeName` and `PlayerG2DebrisDefault`.
The converted G201 debris model has 34 mesh objects and G202 has 25. At destruction,
`bin:0x4cf040` launches the objects from the box centre within 50 degrees of the upward axis. Ghidra 12.2 on `work/bin/botzin.patch.exe`
(SHA-256 `18a1eb2e67ffddffa8e3a70b68331c98cbb6c4d93c4f26dbdb7c14ecd393e46b`)
shows the subshape-zero split at `bin:0x63da60` and one call to `bin:0x5a4a30` per part,
with the 50° and 360° float bounds at `bin:0x725558` and `bin:0x727530`.
The datablock supplies speed 6 with variance 2, three bounces with variance one, a 60-second base lifetime with variance 5, a flat orientation on the last bounce,
and a fade during the last second (`base/server/player.cs:809–828`, stock `Debris::renderObject`).

## `impulseRadius` and `impulseForce` (resolved)

`BotG1Explosion` and `BoobyTrapExplosion` set them (`player.cs:575-576`, `item.cs:158-159`). They are **not** fields of the
binary's `ExplosionData`: the string `impulseRadius` occurs 30 times in `botzin.patch.exe`, every one inside embedded script text
from file offset 4488517 (VA `0x848945`), and not once in the engine's field table (where `camShakeFalloff` is, offset
3325792); stock `explosion.cc` has no impulse either. The script assignment is an ignored dynamic field. **No impulse moves
sim state.** The sim's pushes come from the projectile's `radiusImpulse` and `radiusDamage()`; a booby trap's own push is
`radiusDamage` at `item.cs:234`, already ported.

## In the port

- Sim: `GameEvent::Destroyed { botId, position }` (event code 12, `set_destroyed`, the tick the 1000 ms schedule falls due,
  position = bot position + half the `boundingBox` height); `BoobyTrapExploded` gained `itemId` and now reports the box centre.
- Shell: `blow-up.ts` picks the datablock by the entity's `defId` and places the explosion at the entity's position
  interpolated at the frame's alpha, keeping the centre offset (INV-PLATFORM-007); `singlecannon-effects.ts` spawns it through the
  explosion director, whose emitters, debris and shape advance by frame time; a second debris system for `WeaponExplosionDebris4`
  (48 bodies), a `sphere.dts` pool, five more emitter layers (`LAYER_POOLS`); the movie module's slot bound went from 16 to 64
  so each of 22 pieces keeps its own trail.
- Tests: `packages/sim/src/tests/rules.rs` (`a_destroyed_bot_reports_its_explosion_once_at_its_box_centre`), `field_items.rs`,
  `frame.rs` (round trip of both events); `apps/game/src/scenes/match/data/blow-up.test.ts` and `singlecannon-data.test.ts` (every new
  datablock equals its script).
- `sphere.dts` is loaded from the WebP GLB (`/__dev/particles/sphere.glb`): the asset pack made no KTX2 copy of it.
- Not done: the first-person damage flash and a frame of the
  original's destroyed bot (no capture; the values are from scripts and the binary).
