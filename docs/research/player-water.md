# A bot in water, and the camera under it (T-184)

> **Status:** Built (the bot's emitters, its water sounds (T-187), the underwater camera and the sim's water drag, buoyancy and underwater speeds (T-198); the underwater filter's colour is unconfirmed in the binary)

What the original draws when a bot enters, cuts or sits in water, and what it draws when the camera is under the surface.
Scripts are `work/scripts/decompiled/base/server/`; `bin:` is `botzin.patch.exe` (SHA-256 `18a1eb2e...e46b`, Ghidra 12.1.2, a copy under
`work/t-183/`); "stock" is `vendor/tge14/$HWNDPARENT/engine/` (read, nothing copied).

## The bot's water rules (stock `Player`)

`Player::advanceTime` (`player.cc:1195`) runs, every frame, `updateSplash`, `updateFroth(dt)` and `updateWaterSounds`, then `mLastPos = getPosition()`.
The datablock fields are `DefaultShape`'s (`player.cs:637-648`; every `BotNNShape` inherits): `Splash = PlayerSplash`, `splashVelocity 4`,
`splashAngle 67`, `splashFreqMod 300`, `splashVelEpsilon 0.6`, `bubbleEmitTime 0.4`, `splashEmitter[0..2]` = `PlayerFoamDropletsEmitter`,
`PlayerFoamEmitter`, `PlayerBubbleEmitter`, the three sound velocities `10`, `20`, `5`, and `footstepSplashHeight 0.35` (the foot sound's height,
`player.cc:4012`: T-185).

| Rule                 | What                                                                                                                                                                                                                                                                                                                                                                                      | Stock            |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `updateSplash`       | speed >= `splashVelocity`, not mounted, position moved since the last frame, `pointInWater(pos)` and not `pointInWater(mLastPos)`, direction dot (0, 0, -1) >= `splashAngle / 360`, the water ray `mLastPos -> pos` hits: `createSplash` there and `mBubbleEmitterTime = 0`                                                                                                               | `player.cc:4082` |
| `createSplash`       | an `ImpactWater` sound by speed (`>= 20` hard, `>= 10` medium, else easy), then a `Splash` of `PlayerSplash` at the surface point (rings only for this locally created object)                                                                                                                                                                                                            | `player.cc:4235` |
| `updateFroth`        | `mBubbleEmitterTime += dt`; while `< bubbleEmitTime` the bubble emitter emits `mLastPos -> render position` for `dt` ms; when the box straddles the surface (`collidingWithWater`: the ray head -> feet meets the water) droplets and foam emit `mLastWaterPos -> contact` for `trunc(speed * splashFreqMod * dt)` ms (speed 0 under `splashVelEpsilon`); else `mLastWaterPos = mLastPos` | `player.cc:4115` |
| `collidingWithWater` | ray from `pos + (0, 0, box height)` down to `pos` against `WaterObjectType`; a water block of a water liquid type                                                                                                                                                                                                                                                                         | `player.cc:4219` |
| `updateWaterSounds`  | fully covered and alive: `MoveBubbles` loops while speed > 1, `WaterBreath` loops; else both stop                                                                                                                                                                                                                                                                                         | `player.cc:4150` |

A bot that is fully under water makes no foam and no new bubbles: the bubbles last 0.4 s after the splash, and only the sounds continue.

**Binary.** The field table is at `bin:0x49f2a0..` (Ghidra did not recognise it as a function; read as bytes): `splash` (`PlayerData+0xbec`, type
`0x1c`), `splashVelocity` (`0xbf4`), `splashAngle` (`0xbf8`), `splashFreqMod` (`0xbfc`), `splashVelEpsilon` (`0xc00`), `bubbleEmitTime` (`0xc04`),
`splashEmitter` (`0xc18`, 3 elements), all type `5` (F32) but the pointers; they are Player fields, not only a vehicle's (`FUN_00528a00` is the
vehicle table). The constructor `bin:0x4a8ad0` writes the stock defaults (`splashVelocity` 1.0 at `[0xbf4]`...). **`updateSplash` is `bin:0x4b0970` and equals
stock**: velocity through the vtable `+0xe8`, `>= PlayerData+0xbf4` and `isMounted` (`this+0x1b4`) first; `pointInWater` of both positions
(`bin:0x4afa60`); `dot >= PlayerData+0xbf8 / _DAT_00727960` (360); `castRay` against water (`FUN_005fbff0`, type `0x10`); `createSplash` `bin:0x4a8730`; `this+0x1d8 = 0`
(`mBubbleEmitterTime`). **Closed by a second REA pass (2026-11-09):** `updateFroth` is `bin:0x4ac3b0` and equals stock (`this+0x1d8` += dt; while `< PlayerData+0xc04` the emitter `this+0x1d7` (`splashEmitter[2]`) emits `(int)(dt * 1000)` ms from `mLastPos` to the render position `bin:0x5fb6b0` with the velocity; `collidingWithWater` false sets `mLastWaterPos` (`this+0x23d`) from `mLastPos` (`+0x23a`); speed under `+0xc00` is 0; the two other emitters emit `(int)(+0xbfc * speed * dt)` ms to the contact point; `mLastWaterPos` = contact). `collidingWithWater` is `bin:0x4a8620` and equals stock (ray from the position plus `|objBox.max.z - min.z|` down to the position, type `0x10`, `RTDynamicCast` to `WaterBlock`, its `isWater(liquidType @ +0x50c)`, the hit point out). `createSplash` is `bin:0x4a8730` and equals stock (speed `>= +0xc0c` hard sound slot `+0x410`, `>= +0xc08` medium `+0x40c`, else easy `+0x408`; a `Splash` of `+0xbec`, `player.cc` line `0x1283`). No value or rule differs from what is ported, so no fix.

### How the original draws the spray

For live reads, the `this` subscripts above index 32-bit words. The player’s three emitter pointers occupy
byte offsets `0x754`, `0x758`, and `0x75c`, followed by the bubble timer at `0x760`. The player datablock
pointer is at `0x8e4`; the previous position and previous water contact are vectors at `0x8e8` and `0x8f4`.
These addresses follow the loads and stores in `bin:0x4ac3b0`.

The authored entry fan and walking droplets use different particles. `PlayerSplashParticle` has no texture field
(`script:base/server/player.cs:428-444`). `PlayerFoamDropletsParticle` names `splash` (`:396-413`).
In the original executable, `ParticleEmitter::renderObject` (`bin:0x509a40`) walks the live particle list
at emitter byte offset `0x270`. Each record points to its particle datablock at `+0x34`. For a static
texture the renderer loads the handle at datablock offset `0x190`, then binds texture zero when that handle
is absent (`bin:0x509d3d` and the following texture bind). When instantiated, both emitters draw velocity-oriented quads
(`bin:0x507dc0`) with source-alpha additive blending. The walking droplets sample the original 16 × 16
`splash.png`. Its converted WebP decodes to the same RGBA bytes.

**Swamp memory capture, 2026-11-27.** Botzin v1.17 ran under GE-Proton10-34 in an offline local match.
The console logged `LOADING MISSION: base/data/missions/swamp.mis`. The server player was at
`0x448c970`, and the rendered player at `0x498f820`. Both player datablocks read 4, 67, 300,
0.600000024 and 0.400000006 at byte offsets `0xbf4..0xc04`. Only the rendered player had three live emitter pointers.
The table comes from direct process reads of named ParticleData objects, vtable `0x72f704`.
Raw bytes are in `work/classic-water-original/swamp-l1/run/named-particle-memory.json`.

| Particle      | Address in capture | Size keys (metres)           | Lifetime ± variance (ms) | First alpha | Texture handle |
| ------------- | ------------------ | ---------------------------- | ------------------------ | ----------- | -------------- |
| Foam droplets | `0x3e69e50`        | 0.796557, 0.296039, 0        | 576 ± 0                  | 1           | `0x4497d60`    |
| Foam          | `0x3e69aa0`        | 0.195324, 0.396753, 1.596167 | 384 ± 96                 | 0.188976    | `0x4497d60`    |
| Entry spray   | `0x3e794a0`        | 0.494415, 0.494415, 0.494415 | 576 ± 0                  | 1           | `0`            |
| Entry mist    | `0x3fe6ec0`        | 0.494415, 0.494415, 0.796557 | 384 ± 96                 | 1           | `0x4497d60`    |
| Bubbles       | `0x3fe7130`        | 0.094610, 0.296039, 0.296039 | 384 ± 96                 | 0.385827    | `0x4497d60`    |

All five read RGB (0.692913, 0.787402, 1) and middle key time 0.498039. The local connection
round-trips each datablock twice. `ParticleData::packData` (`bin:0x506d90`) and
`unpackData` (`bin:0x507120`) encode colors in 7 bits, sizes in 14 and times in 8.
`SimDataBlockEvent::process` (`bin:0x48b9f0`) serializes the received block back into the
existing local object. This explains why copying the authored colors, sizes and gravity directly
into the renderer produced different values.

**Which emitters run on landing.** `Player::createSplash` (`bin:0x4a8730`) creates a local Splash. Its constructor
(`bin:0x511900`) inherits the Ghostable flag from GameBase and leaves IsGhost clear. `Splash::onAdd`
tests bit 1 at object byte offset `0x40` (`bin:0x511aad..0x511ad1`) and skips the three emitter slots
at `0x270..0x278` when that bit is clear. The authored spray and mist datablocks resolve successfully,
but this object only produces rings. The player's own emitters for droplets, foam and bubbles run separately.
In the original standing jump on Swamp the player's feet rose from 40.019 to 41.64 before crossing
the 40.3313 surface again. The live bubble list peaked at 357. The entry frames show soft blue-white
particles around the player (`work/classic-water-original/swamp-l2/frames/f047.png` and `f048.png`).
An earlier port drew an additional solid white fan by starting the two unused splash emitter slots.

A second live read found two Splash instances with vtable `0x7306d4`, at `0x47b2600` and
`0x4358160`. Both had flags `0x100` and three null emitter slots. The player's splash datablock
pointer was valid in a separate launch (`0x3dde800`, named `PlayerSplash`). The missing fan
therefore follows the object's flag check. See `work/classic-water-original/swamp-l5/run/samples.jsonl`
and `swamp-l3/run/resolved-splash.json` under the same capture directory.

For the controlled wading reference, the capture script placed the player at (−76, −440, 40.4)
and requested 5.55 m/s horizontal velocity on the server every 32 ms for three seconds. The
first pass ended at (−76, −434.545, 40.0183). The live droplet records reached 0.796557 m
with a 576 ms lifetime. The capture includes the client player samples, particle ages, sizes,
colors, and a 30 fps recording (`swamp-l5/frames/screen.mkv` and `out/l5-particle-stats.json`).
The velocity fixture controls the route; instance counts depend on the velocity the client
actually receives and the frame at which each list is sampled.

**Normal movement input.** In the final original run (`swamp-l6`), holding forward for four
seconds moved the player from Y −439.999 to −418.850. At release it was still wading, with
feet at Z 40.0301 and forward velocity 5.44126 m/s. At 3.004 seconds the live lists held
136 foam droplets and 58 foam particles. This sample precedes the later velocity fixture
and jump. The matching original video frame is `work/classic-water-original/normal-walk.png`.
The port's walking and jump-entry frame comparisons are `walking-comparison.png` and
`jump-entry-comparison.png` in that directory. Camera framing and particle seeds differ.

## In the port

- `apps/game/src/scenes/match/player-water.ts`: the rules above for every bot of the snapshot, presentation only. The splash decision uses the tick's
  position and velocity (`getPosition()` and `getVelocity()` change once per tick; the velocity is the tick's displacement over 32 ms, `HYPOTHESIS`:
  the snapshot has no velocity); bubbles run to the interpolated position, while the two wake streams run to the surface contact. The client frame clock carries fractional browser milliseconds across frames, matching the whole-millisecond `SimTime` supplied to `advanceTime` (stock `gameProcess.cc:101,193-196`)
  (INV-PLATFORM-007). A dead bot still makes them (the original's `advanceTime` runs for a dead player); a destroyed or parked one does not.
- `datablocks.ts` gained `PlayerSplash`, five particles and five emitters (generated from `player.cs` by `work/t-184/gen.py`); `singlecannon-effects.ts`
  gives them layers (`LAYER_POOLS`) and starts a `PlayerSplash` through the same ring pool as a projectile's (`splash.ts` `spawn(point, data)`; the pool grew from 2 to 4).
- Tests: `player-water.test.ts` (every value equals the script; entering fast, slowly, level, already wet; once per tick; bubbles last 0.4 s; foam
  `trunc(speed * 300 * dt)` and the epsilon; emission at the interpolated position), `splash.test.ts`.
- Nothing here changes sim state; the sim's water physics for a bot is T-198 (below).
- The water sounds are ported since T-187 (below); `splashesInto` is `updateSplash`'s test, shared with them.

## Sounds (T-187)

Every slot below was read in the binary's `PlayerData` field table (the `addField` pushes at `bin:0x49f0e6..0x49f3e7`: offset,
type `0x21` for an `AudioProfile` pointer, name string): `FootSoftSound` `+0x3d0` .. `FootSnowSound` `+0x3dc`, `FootShallowSound` `+0x3e0`,
`FootWadingSound` `+0x3e4`, `FootUnderwaterSound` `+0x3e8`, `FootBubblesSound` `+0x3ec`, `movingBubblesSound` `+0x3f0`, `waterBreathSound` `+0x3f4`,
`impactWaterEasy` `+0x408`, `impactWaterMedium` `+0x40c`, `impactWaterHard` `+0x410`, `exitingWater` `+0x414`; the F32 fields
`mediumSplashSoundVelocity` `+0xc08`, `hardSplashSoundVelocity` `+0xc0c`, `exitSplashSoundVelocity` `+0xc10`, `footstepSplashHeight` `+0xc14`. The layout is
stock's `PlayerData::Sounds` (18 slots, `player.h:101-121`). The constructor zeroes the 18 slots (`bin:0x4a8ccc` `xor eax, eax`, then stores to
`+0x3d0..+0x414`), and `alxPlay` (`bin:0x658aa0`) returns 0 for a null profile (stock `audio.cc:926`).

| Rule                                      | Binary                                 | What                                                                                                                                                                                                                                                                                                                                                          |
| ----------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `playFootstepSound` (`player.cc:3988`)    | `bin:0x4a2a20`, equals stock           | coverage (`this+0x69c`) 0: the surface's slot (`+0x3d4` for an unknown one); `< footstepSplashHeight`: shallow; `< 1`: wading; else a left step plays underwater and bubbles, a right step nothing                                                                                                                                                            |
| `createSplash` (`:4235`)                  | `bin:0x4a8730` (T-184)                 | `>= hardSplashSoundVelocity`: hard, `>= medium`: medium, else easy                                                                                                                                                                                                                                                                                            |
| `updateMove`, ghost branch (`:1670-1679`) | `bin:0x4ad76f..0x4ad7f7`, equals stock | `inLiquid` (`this+0x8e0`) once coverage `>= 1`; under `0.8` (`bin:0x7278b8`, a double) it clears and plays `exitingWater` when the speed `>= exitSplashSoundVelocity` and not mounted (`this+0x6d0`)                                                                                                                                                          |
| `updateWaterSounds` (`:4150`)             | `bin:0x4a2c10`, equals stock           | coverage `>= 1` and `Enabled` (`this+0x6f4 == 0`): the bubble loop while the speed `> 1` (`bin:0x71c5ac`), the breath loop always (handles `this+0x894`, `+0x898`); else both stop                                                                                                                                                                            |
| `advanceTime` (`:1195`)                   | `bin:0x4b0b30`                         | order: `Parent::advanceTime`, `updateActionThread` (vtable `+0x1e0`), `updateAnimation`, `updateSplash` (`0x40d148` -> `0x4b0970`), a call stock 1.4 has not here (`0x40e0a7` -> `0x4afbb0`; `HYPOTHESIS`: the damage emitters, it reads `PlayerData+0xc40..0xc70`), `updateFroth` (`0x405eb1` -> `0x4ac3b0`), `updateWaterSounds` (`0x405943` -> `0x4a2c10`) |

**Data.** `DefaultShape` assigns only the foot slots: `FootLightShallowSplashSound`, `FootLightWadingSound` (both `footfall.ogg`, `AudioClose3d`, like the
dry `FootLightHardSound`) and `FootLightUnderwaterSound` (`footfall.ogg`, `AudioClosest3d` 5 / 15) (`player.cs:151-165`, `:665-667`), with
`footstepSplashHeight 0.35` (`:660`) and the velocities 10, 20, 5 (`:646-648`). No script assigns `impactWaterEasy/Medium/Hard`, `exitingWater`,
`movingBubblesSound`, `waterBreathSound` or `FootBubblesSound` (`water-sounds.test.ts` scans every decompiled `.cs`); the profiles
`ImpactLightWater*Sound`, `ExitingWaterLightSound`, `PlayerMoveBubblesSound`, `WaterBreathMaleSound` and `FootLightBubblesSound` are declared
(`replaceme.ogg`) and never named. **So the original plays no splash, exit, bubble or breath sound for a bot**, and a step under water differs from a
dry one only when fully covered (left foot only, `AudioClosest3d`). The G2 shapes set every foot slot to `FootSoundDefault_G2` (`:833-839`); none is in
the content.

**On `world_1`.** The surface (43.2075) is 0.1448 above the kill volume's top, so a living bot's coverage stays under `0.1448 / 1.532` = 0.095
(`research/sim-core.md`): its wet steps are shallow (the same file and description as dry). Only another mission's water can give the other cases.

**Port.** `apps/game/src/audio/water-sounds.ts`: `SHAPE_SOUNDS` (the slots per datablock, `null` where unassigned), `waterCoverage` (`waterFind`),
`footstepProfiles`, `impactWaterProfile`, and `createWaterSounds` (per tick, per bot: the exit test with the last tick's coverage, the new
coverage, the step, the splash (`splashesInto`), the loops). `match-audio.ts` runs it every tick after the foot-trigger bookkeeping and plays its
one-shots at the bot; a loop follows the bot (`trackLoop` with a `stop` flag). The velocity is the tick's displacement (`HYPOTHESIS`, as above);
a bot is never mounted; a removed bot's loops stop (`HYPOTHESIS`: stock `Player` does not stop them on removal; no slot is assigned, so nothing
hears it). Tests: `water-sounds.test.ts` (values against `player.cs`; coverage; the step, splash, exit and loop rules, with the original's table
and with a table that assigns every slot), `match-audio.test.ts` (an underwater left step at `AudioClosest3d`, a loop started and stopped,
nothing under water with the original's slots).

## In the sim: drag, buoyancy and the underwater speeds (T-198)

Stock is `ShapeBase::updateContainer` (`shapeBase.cc:1280`) and `Player::updateMove` (`player.cc:1452-1466`, `:1639-1644`);
the binary was read with REA (Ghidra 12.1.2, `work/t-183/botzin.patch.exe`, SHA-256 `18a1eb2e...e46b`) and the T-049 disassembly
(`work/t-049/full.dis`). Every rule equals stock; no Botzin change was found.

| Rule              | Binary                   | What                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `waterFind`       | `bin:0x4c2b20`           | for a water block: test point (box centre x, centre y, box bottom z) through `isPointSubmerged` (`bin:0x628a00`); coverage 1 when the shape's box top `<=` the block's world-box top (`+0x154`), else `(block top - box bottom) / (box top - box bottom)` (x87, one `f32` store); statics: liquid type `+0x50c`, density `+0x510`, viscosity `+0x514`, surface `+0x504`. Botzin zeroes the liquid type before the point test (stock does not); inert |
| `updateContainer` | `bin:0x4c2d30`           | `mDrag (+0x68c) = datablock drag (+0x6c)`, `mBuoyancy (+0x690) = 0`, `mGravityMod (+0x6ac) = 1`, applied force 0; the container query; coverage clamped to `0..=1` into `+0x69c`; from a coverage `>= 0.1` (the double `0.10000000149` at `bin:0x71c838`): `mDrag = drag x viscosity x coverage`, `mBuoyancy = (water density / datablock density (+0x70)) x coverage` (each one x87 expression, one `f32` store)                                    |
| Underwater speeds | `bin:0x4acadc..0x4acc0c` | coverage `>= 0.9` (double at `bin:0x7278d8`): `maxUnderwaterForwardSpeed` `+0x33c`, `Backward` `+0x340`, `Side` `+0x344` replace `+0x330`, `+0x334`, `+0x338`                                                                                                                                                                                                                                                                                        |
| Buoyancy          | `bin:0x4ad522..0x4ad57c` | after the up resistance: if `mBuoyancy != 0` and not (`mBuoyancy <= 1`, `isZero(velocity)` (`bin:0x42a9f0`: each square `<= 0.0001`), run surface): `vz -= mBuoyancy x mGravity x mGravityMod x TickSec`                                                                                                                                                                                                                                             |
| Drag              | `bin:0x4ad589`           | `mVelocity -= mVelocity x mDrag x TickSec` with the container's `mDrag`                                                                                                                                                                                                                                                                                                                                                                              |

`updateContainer` is called only at the end of `updatePos` (stock `player.cc:2692`), so `updateMove` reads the values of the
position the bot has at the start of its tick. Jump, gravity and `updatePos` have no water term (`mGravityMod` is 1: no map
has a `PhysicalZone`). Field offsets from the `addField` pushes: `ShapeBaseData` `drag` `+0x6c` (`bin:0x4c0a99`), `density`
`+0x70` (`bin:0x4c0aad`); `PlayerData` `maxUnderwater*Speed` `+0x33c/+0x340/+0x344` (`bin:0x49edce`, `0x49ede5`, `0x49edff`);
`WaterBlock` `density` `+0x510` (`bin:0x628217`), `viscosity` `+0x514` (`bin:0x62822e`).

**Data.** `DefaultShape` (every `Bot*Shape` inherits): `drag 0.3` (`player.cs:598`), `density 10` (`:600`),
`maxUnderwaterForwardSpeed 4.8`, `Backward 1.8`, `Side 2` (`:612-614`); `BotG201Shape` and `BotG202Shape` override the
forward speed (`:853` 4.8, `:868` 3.8; not in the content). Water blocks: `world_1` `density 1`, `viscosity 8`
(`world_1.mis:873-874`), `iceland` the same (`iceland.mis:481-482`). So a covered bot has the drag `2.4 x coverage` (8
times the dry 0.3 at full cover) and the buoyancy `0.1 x coverage`, never above 1: a bot at rest on the ground in water
does not float.

**Port.** `content-import` reads the five fields into `ArmorDef` (`density`, `max_underwater_*_speed`) and `WaterBlock`
(`density`, `viscosity`). `hazard::update_container` is `updateContainer` (the last block whose test point holds the box
sets the values, `HYPOTHESIS` on the order; every map with player water has one block); `player_move.rs` computes it per
bot at the tick's start (equal to the original's end-of-`updatePos` value unless a bot is moved between ticks: spawns are
dry, T-191; only the debug `placeBot` differs, for one tick) and gives it to `player_physics.rs` (`desired_move`, `buoyancy`,
`resist`). The `onEnterLiquid` test now reads the same container's coverage.

**Effect.** On `world_1` a living bot never reaches 0.1 (0.094 at most, `hazards.rs`), so nothing changes for it; a body that
falls into the river sinks with the water's drag and buoyancy. No `world_1` golden changed. On `iceland` a bot on the shore
band (ground between the kill top 58.1357 and the surface 59.2075) is covered by up to 0.7 and gets the water drag.

**Tests.** `src/tests/movement/water.rs` (synthetic floor, the content's values): the container at 21 depths; standing still
at four depths holds bit for bit; walking at full cover reaches `maxUnderwater*Speed x (1 - 2.4 x TickSec)` forward,
backward and sideways, waist deep the dry speed with the water drag; a sink tick by tick against the rule in `f64`; a
datablock density of 0.5 (buoyancy 2) lifts a standing bot, a changed underwater speed changes the top speed; `world_1` as
shipped: a living bot just over the kill top walks dry, a body sinks by the rule. `tests/iceland.rs` (`#[ignore]`d, reads
`work/`): the block's density and viscosity equal `I:481-482`, the container at the deepest band ground equals the rule
for every bot datablock; a bot dropped 1.5 over it falls tick by tick by the rule, lands alive and stands still in the water.

## The camera under the water

- `fluid::RunQuadTree` (`fluidQuadTree.cc:165-184`): `EyeSubmerged = eye.z < surfaceAtEye && IsFluidAtXY(eye)`, the surface at the eye being the flat height plus
  `(sin(0.05 x + t) + sin(0.05 y + t)) * waveFactor`.
- `fluid::Render` (`fluidRender.cc:133`): `glCullFace(EyeSubmerged ? GL_BACK : GL_FRONT)`, so the surface shows its other face from below, and the
  environment map is `envMapUnderTexture` (`:136`); world_1 sets none of the two textures (`sky-water.md`), so both sample the same white.
- `fluid::SetupVert` (`fluidQuadTree.cc:845-887`): within `m_Step[2]` (16) of the eye a vertex is held a quarter metre under the eye (eye above) or over it
  (eye below) when it would cross that height; fully within `m_Step[1]` (8), blended `(16 - d) / 8` between (high resolution block, `fluidSupport.cc:499-503`;
  the 512-unit block is one, `water-depth.ts`).
- `GameRenderFilters` is **`bin:0x4841d0`** (T-246; stock `game.cc:661`, `USEOLDFILTERS 1`). The earlier "not found" was a search miss: it was among the functions that hold one or two of the constants. It is called once per frame at
  `bin:0x48e83c` from `FUN_0048e770` (`GameTSCtrl::onRender`: the world through `0x56d650`, then `GameProcessCameraQuery` `0x4840e0`, then the filters, then the child controls `0x543df0`, so the HUD is not tinted). After the damage,
  whiteout and invincibility quads (`0x484255..0x4847f9`) it tests `WaterBlock::mCameraSubmerged` (`[0x9bc75c]`) and the type (`[0x9bc760]`) and calls `0x513620` (a colour-taking copy of stock `UnderLavaFX::render`, `underLava.cc`):
  water (liquid types 0 to 3, `0x628c20`): colour (0.2, 0.6, 0.6) = `[0x721f8c]` 0.2f and `[0x71c604]` 0.6f, **alpha 0.6** = `[0x71c604]` (`0x484819..0x48483a`; **stock and the earlier port: 0.3**);
  lava (types 4 to 6, `0x40e3c7`): colour (1, 0, 0), alpha 0.6 (`0x484854..0x484873`; **stock draws the `gLavaFX` texture grid instead, so lava does get a tint in the binary**); quicksand: nothing (`0x408913`).
  `0x513620`: texture 0 bound (null name when the block has no submerge texture), `GL_BLEND`, `glBlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA)` (`0x5136d0..0x5136da`), `glDepthMask(0)`, `glColor4f(r, g, b, a)`, one `GL_TRIANGLE_FAN` of (-1,-1), (-1,1), (1,1), (1,-1)
  (`0x51371b..0x513793`, `[0x71c754]` = -1.0f); a textured grid per submerge texture only if one is set (none of the 10 missions under `work/scripts` (each present twice) names `submergeTexture`). **One quad, no further underwater fog quad.**
  Check: the port's frame (one 0.3 quad) turned into the original's by `S = (port - 0.3 C) / 0.7`, `orig = 0.4 S + 0.6 C` (encoded bytes) matches `ruins-near` to a mean absolute error of 1.3 to 1.6 on terrain, wall and cliff
  (`work/t-246/predict.py`); two or three 0.3 quads (0.51, 0.657) do not (8.0, 4.6). The old fit "0.63" of T-232 was this alpha. The waterline of that shot cannot be synced (the wave phase `Sim::getCurrentTime` at the shot is unknown, T-246 attempt 1).
- Port: `render-kit/world/water-eye.ts` (the tests' rules), `water.ts` (`setEye`: the face, the `eyeAbove` uniform, the vertex node's warp, the filter quad), `environment.ts` `follow`
  (the camera position each frame). The filter stage is in the encoded `display` slot, so it blends the original's way (`underwater-filter.ts`, `water-eye.ts` `applyFilter`).

## Frames (`work/t-184/frames/`, agent-browser, 960x540, `?match&debug&clock=manual&camera=...`)

- `1-bot-entering-river-splash.png`, `2-bot-at-surface-waist-deep.png`: a bot placed at z 58 above the river (`sim.placeBot(1, [-20.5, -298, 58])`), the splash rings and mist at the
  surface and the bubble trail below it (the sim runs 64 ms per `match.advance` there: 32 ms steps did not apply the debug command).
- `3-bot-submerged-camera-underwater.png`: a camera at z 36 under the surface (43.21) looking at a sunk bot: the surface's underside, the tint.
- A bot that enters the river dies there: `KillTrigger` (`world_1.mis`, z 23 to 43) with `DeepWater`; the bot still falls and splashes.
- No frame of the original exists under `work/*/`; no Proton launch was made.

## The fluid accept mask (T-227)

Which points of a `WaterBlock`'s rectangle are water. Binary: `botzin.patch.exe` (SHA-256 `18a1eb2e...e46b`, Ghidra 12.1.2, `work/t-183/`). Stock for comparison:
`vendor/tge14/$HWNDPARENT/engine/terrain/fluidSupport.cc` (`IsFluidAtXY` `:625`, `RebuildMasks` `:262`, `SetInfo` `:365`, `FloodFill` `:200`) and `waterBlock.cc:942-962`
(`isPointSubmergedSimple`). Port: `packages/sim/src/fluid_mask.rs`, tests `packages/sim/tests/fluid_mask.rs`.

| Function (binary)                                                     | Stock                    | What it does in Botzin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------------------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WaterBlock::isPointSubmerged` `bin:0x628a00`                         | `isPointSubmergedSimple` | `false` if `+0x504` (`mSurfaceZ`) `< point.z`; with `worldSpace`, adds the float at `+0x508` to x and y (1024.0, read from memory on four blocks, T-229 below); then `bin:0x60abc0` (x, y).                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `fluid::IsFluidAtXY` `bin:0x60abc0` (no caller; reached by a thunk)   | `fluidSupport.cc:625`    | **Differs.** shift = 7 if the float at `fluid+0x10` equals `16.0` (`bin:0x739d8c`, `bin:0x60abd0`), else 6 (stock: 6 normal, 5 high resolution). `X`, `Y` `ftol`'d (`bin:0x6a5f40`), minus `squareX0 * 8` / `squareY0 * 8` (`fluid+0`, `+4`), `& (ftol(fluid+0x14) - 1)`, `>> shift`; index >= 32 returns 0, else `GetAcceptBit(5, x, y)` (`bin:0x609a90`: `!rejectBit`). **No "outside the range" test** (stock refuses x or y outside `0..2047` unless tiling), so a point below the block origin wraps to the far end of the period.                                                                                                                          |
| `fluid::SetInfo` `bin:0x60a410` (via `0x60a7d0` for `+0x10`, `+0x14`) | `fluidSupport.cc:365`    | **Differs.** `+0x10` = terrain `squareSize` and `+0x14` = `squareSize * 256` (`bin:0x60a7d0`, `bin:0x720d70` = 256.0). `squareX0 = ftol(X0 / squareSize + 0.5)` (`bin:0x71c730` = 0.5) clamped to `0 .. ftol(+0x14 - +0x10)` (2040); `squaresInX = ftol(SizeX / squareSize + 0.5)`, `(+7) & ~7`, `<= 256`, `>= 8`. **No high-resolution mode** (stock: `<= 128` squares per axis gives blocks of 4 squares, shifts 5). Stores `surfaceZ` (`+0x28`), `waveAmplitude` (`+0xc0`), `removeWetEdges` (`+0x2c`). Then `bin:0x60a140`.                                                                                                                                  |
| `fluid::RebuildMasks` `bin:0x60a140`                                  | `fluidSupport.cc:262`    | Wet grid `(squaresX + 1) x (squaresY + 1)`: `terrain[((y0 + Y) & 255) << 8 \| ((x0 + X) & 255)] < (u16) ftol((waveAmplitude * 0.5 + surfaceZ) * 32.0)` (`bin:0x71c730`, `bin:0x721310` = 32.0); this is stock. If `removeWetEdges`: `bin:0x609dc0` (stock `FloodFill`, Heckbert scanline fill) dries every wet point 4-connected to a wet point of a grid edge, started from all four edges. Then each 8 x 8-square block whose 9 x 9 grid points hold any wet one sets its level-5 reject bit to 0 (`bin:0x609b00`); `memset` of the 128-byte level-5 mask to `0xff` first (reject all). `bin:0x609bf0` builds the lower levels (the query reads only level 5). |

- **Measured (T-229, 2026-11-11):** on the live original (world_5, `Acid` WaterBlock, surface `-66.2687 + 100 = 33.7313`) the float at `WaterBlock+0x508` is `1024.0` (`0x44800000`) in both
  instances found (server `0x43fc030`, client `0x44295f0`; vtable `0x747454`, `+0x504` = 33.7313 exactly). Found by scanning the stopped process for an aligned object with a rodata
  pointer at `+0` and the surface z at `+0x504` (`work/t-229/world_5/run/water.json`). The constructor (vtable store `bin:0x62770e`) stores the constant at `bin:0x720d34`, 2048.0, into `+0x508`
  (`bin:0x6279c6`), so something later sets 1024.0 (writer not traced; `HYPOTHESIS`: the terrain-size or field-load path). The `HYPOTHESIS` of 1024.0 holds for the value read at run time.

- **Measured (T-229 attempt 2, 2026-11-11): `fluid.squareX0` and `+0x508` on world_4 and swamp (T-227 validator's question).** Same scan on two more launches (`work/t-229/world_4/run/water.json`,
  `work/t-229/swamp/run/water.json`; server and client instance of each block, same values). The fluid object sits at `WaterBlock+0x250`: its words are `squareX0` (`+0x250`), `squareY0` (`+0x254`),
  squaresInX, squaresInY (`+0x258`, `+0x25c`), the float `8.0` at `+0x260` (`fluid+0x10`, `squareSize`) and `2048.0` at `+0x264` (`fluid+0x14`, `squareSize * 256`), which is the layout `bin:0x60a410`
  / `bin:0x60a7d0` write.

  | Block                            | Position x, y (`.mis`) | `+0x250` squareX0 | `+0x254` squareY0 | `+0x258/+0x25c` | `+0x504` | `+0x508` | Squares if the offset were 1024 / 2048 |
  | -------------------------------- | ---------------------- | ----------------- | ----------------- | --------------- | -------- | -------- | -------------------------------------- |
  | `Magma_1` (`world_4.mis:515`)    | -512, -512             | 64                | 64                | 256, 256        | 192.0    | 1024.0   | x 64 / 192                             |
  | `Magma_2` (`world_4.mis:547`)    | 0, -288                | 128               | 92                | 16, 16          | 261.504  | 1024.0   | x 128 / 256 (clamped), y 92 / 220      |
  | `swamp_water` (`swamp.mis:1156`) | -336, -864             | 86                | 20                | 128, 128        | 40.3313  | 1024.0   | x 86 / 214, y 20 / 148                 |

  Every reading equals `(position + 1024) / 8`: the mask setup (`bin:0x628d00` -> `bin:0x60a410`) placed each corner with **1024**, not the constructor's 2048, and the float at `+0x508` still
  reads 1024.0 after load on all three blocks (and `Acid` on world_5, above). This settles the `HYPOTHESIS` in `packages/sim/src/fluid_mask.rs:41-42` (`FLUID_OFFSET = 1024.0` is right; also
  `isPointSubmerged`'s `+0x508` addend). The sim needs **no value change**; the doc comment can drop `HYPOTHESIS` and cite this paragraph (`work/t-229/world_4/run/water.json`, 2026-11-11).
  Magma_2's `squareX0 = 128`, `squareY0 = 92`, 16 squares per axis match the mask this document describes (`world_4_magma_2_covers_only_the_crater...`). Not traced: what writes 1024.0
  over the constructor's 2048.0 (still `HYPOTHESIS`: the field-load path).

- **Frame evidence for the mask (T-229 attempt 2, `work/t-229/world_4/frames/`).** The camera `masked-rect` (z 232.44, below `Magma_2`'s surface 261.504 and inside its 128 x 128 rectangle, outside
  its one accepted block) shows no lava tint, while `under-lava` (z 177.56, under `Magma_1`'s 192) is fully red (`bin:0x484854..0x484873`). A look check only; the code is the evidence above.

### Answers to the task's questions

- **Does the mask use `extent`, `floodFill`, `params0-3`, `seedPoints`, `textureSize`?** No. `fluid::SetInfo` (`bin:0x60a410`) takes the 23 stack arguments listed in its decompile; none is one of those fields. They
  stay editor-template-only (`sky-water.md`, "The environment map"). The importer's `WaterBlock` fields `removeWetEdges` and `waveMagnitude` (the `m_WaveAmplitude`) are the only mission inputs besides position, scale and
  `squareSize`; the content `WaterBlock` carries both since schema v7 (T-227): `world_1`/`iceland` 1 and false (`world_1.mis:875,890`, `iceland.mis:483,498`), `world_4` `Magma_1` 1 and false, `Magma_2` 1 and true. A mission
  that leaves one out gets the stock constructor value (`waterBlock.cc:55,63`: 1.0, false; `HYPOTHESIS` for Botzin's constructor; every shipped block sets both).
- **`removeWetEdges` semantics.** As stock (`waterBlock.cc:399` makes the block global for shape queries; here the flag selects the flood fill above). `Magma_2` sets it to 1, `Magma_1` and `OceanWater` to 0.
- **Terrain heights** are the `.ter` samples, raw 11.5 fixed point; `squareX0`/`squareY0` are fluid-space squares (world + 1024, divided by 8), so the grid sample is the terrain sample at the same lattice point.
- Rounding: `bin:0x6a5f40` is the CRT `_ftol` (truncation toward zero, as stock's `(s32)` casts); the port truncates in `f64`. The x87 extended precision of `X / squareSize + 0.5` is not reproduced
  (`f64`); no shipped block is within a ulp of a rounding boundary (every corner is a multiple of 8 plus 4 or less). `HYPOTHESIS`-level only for blocks off the 8-unit grid.
- `bin:0x60abc0` fetches the x87 arguments from the stack in the order (X, Y); the wrap period is read as `ftol(+0x14)` = 2048 for `squareSize 8` (every shipped terrain: `squareSize "8"` in all of `world_1`, `iceland`, `world_4`, `world_5`).

### What it means on the maps

- `world_4` `Magma_2` (`world_4.mis:547-576`, 128 x 128 at `0 -288 221.504`, surface 261.504, `removeWetEdges 1`, `waveMagnitude 1`): wet-grid level `(0.5 + 261.504) * 32 = 8384`. After the edge fill the
  mask accepts **one** block of its four: world x 0 .. 64, y -288 .. -224, which is the volcano crater (the `volcano_smoke` emitter at x 42.7, y -256, `:578`). The other three blocks hold no wet grid point after the edge fill (`HYPOTHESIS` for why: terrain at or above the level, or wet ground connected to the rectangle's edge; the heights were not plotted).
- The two `spawnpoint_9` spheres (`:191`, `20.6971 -188.13 249.504`; `:296`, `59.7791 -194.464 239.498`; radius 5) lie in the rectangle and below the surface, so the rectangle upper bound
  (`point_in_water_region`) refused **every** point of both; by the mask neither touches lava, and `Magma_1` (surface 192, `removeWetEdges 0`) is below them. So the spawn test `isPointValid`
  (`game.cs:585`) accepts them. Pinned by `world_4_magma_2_covers_only_the_crater_and_spares_the_spawn_spheres`.
- `iceland` and `world_1`: the ocean block (`OceanWater`, 1024 x 1024 and 512 x 512) is not `Lava`/`Acid`, so spawn validity is unchanged; the live sim now builds one mask per block at load (`TerrainWorld::from_content`) and `update_container`, `water_coverage` and `isPointValid` (`spawn::point_valid`) use it
  (`WorldQuery::fluid_masks`). The `world_1` (10 000 ticks) and `iceland` (4000 ticks) state hashes are unchanged by it (T-227 task, attempt 2). How much of `iceland`'s shore band the mask removes was not measured.
- Not recovered, not needed: the lower mask levels (`bin:0x609bf0`, used by the quadtree renderer only), `fluid+0x508`: 1024.0 measured at run time (T-229, above), the writer after the constructor's 2048.0 not traced.
