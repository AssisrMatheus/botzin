# SingleCannon's effects: projectile, explosion, debris, splash, shake and sounds

> **Status:** Built (T-150). Code: `apps/game/src/render-kit/effects/` (the kits) and `apps/game/src/scenes/match/` (the data and the triggers, T-386); wiring in `apps/game/src/renderer/match-engine.ts`; two sim events
> in `packages/sim` (`explosion.normal`, `weaponEquipped`); the Rust emitters gained `burst`, `restart` and an oriented
> record in `packages/movie`. Scope: SingleCannon only (owner, 2026-11-07).

Evidence paths: `script:` is `work/scripts/decompiled/base/server/` (the decompiled game scripts), `bin:` is a virtual
address in `work/unpacked/botzin.patch.exe`, `tge:` is `vendor/tge14/$HWNDPARENT/engine/` (stock Torque 1.4, read only,
no code copied). A value is read from the script and, where a field is missing, is the stock constructor's default.

## Stock check

The effect classes are stock Torque 1.4; only the datablocks and a few call sites are Botzin's.

| Rule                                                                | Stock source                    | Botzin check                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Explosion` (shape, emitters, sub-explosions, debris, light, shake) | `tge:game/fx/explosion.cc`      | Field strings `explosionShape`, `subExplosion`, `shakeCamera`, `camShakeFalloff`, `debrisThetaMax`, `particleDensity` are in the binary's field tables (file offsets 3326252, 3325960, 3325884, 3325792, 3326092; `work/unpacked/botzin.patch.exe`). `HYPOTHESIS` that the bodies equal stock. |
| `Debris`                                                            | `tge:game/debris.cc`            | `explodeOnMaxBounce` at file offset 3283296. `HYPOTHESIS` for the bodies.                                                                                                                                                                                                                      |
| `Splash`                                                            | `tge:game/fx/splash.cc`         | `ringLifetime`, `ejectionFreq`, `texWrap` at 3341344, 3341376, 3341404. `HYPOTHESIS` for the bodies.                                                                                                                                                                                           |
| `ParticleEmitter` and `PEngine`                                     | `tge:game/fx/particleEngine.cc` | Already ported for the dirigible (T-110, `packages/movie/src/particles.rs`); `orientOnVelocity` at 3338272.                                                                                                                                                                                    |
| `CameraShake`                                                       | `tge:game/fx/cameraFXMgr.cc`    | The shake is applied by `Player::interpolateTick` (`tge:game/player.cc:1176`). `HYPOTHESIS` that Botzin's equals stock.                                                                                                                                                                        |
| `Projectile::explode` client branch                                 | `tge:game/projectile.cc:643`    | **Differs in layout, equal in rule**, see below.                                                                                                                                                                                                                                               |
| `Weapon::onUse`                                                     | none (script)                   | `script:weapon.cs:16-54`.                                                                                                                                                                                                                                                                      |

**`Projectile::explode`** is `bin:0x4b5360`. Its client branch (`bin:0x4b54a4..0x4b5548`) reads two datablock pointers: when
`pointInWater(p)` (`bin:0x402a4f`) is true and `[ProjectileData + 0x60]` is set it makes the explosion of that pointer,
otherwise `[ProjectileData + 0x58]`; it then `new Explosion` (size `0x304`), `onNewDataBlock` (vtable `+0xd8`), sets the transform
(`+0x74`) and calls `setInitialState(p, n, 1.0)` (`bin:0x40b33e`) with the hit point and normal. That is stock
(`tge:game/projectile.cc:670-690`). What differs is the field table: Botzin's `ProjectileData::initPersistFields`
(`bin:0x4b26a1..0x4b2a66`) registers `particleEmitter` (offset `0x3c8`), `particleWaterEmitter` (`0x3d0`), `projectileShapeName`
(`0x30c`), `scale` (`0x340`), `sound` (`0x380`), `splash` (`0x378`), `hasLight` (`0x310`), `lightRadius`, `lightColor`,
`hasWaterLight`, `waterLightColor`, `isBallistic`, `windMod`, `velInheritFactor`, `muzzleVelocity`, `lifetime`, `armingDelay`,
`fadeDelay`, `bounceElasticity`, `bounceFriction`, and no `explosion` or `waterExplosion`. Its offsets begin at `0x30c`, so the
datablock derives from `ShapeBaseData`, whose `explosion` and `underwaterExplosion` fields (`tge:game/shapeBase.cc:314-315`; the
string `underwaterExplosion` is pooled once, file offset 3310500, and has a single push at `bin:0x4c0a1a`) are the `+0x58` and `+0x60`
pointers the script's `Explosion =` and `underwaterExplosion =` set (`script:weapons/singlecannon.cs:91-92`). So the port
chooses the water explosion by the same rule (`ShapeBase::pointInWater`, `bin:0x402a4f`, stock
`tge:game/shapeBase.cc:2842`). `HYPOTHESIS`: `bin:0x402a4f` is `pointInWater`; its use here and the stock water test
(`WaterBlock::isPointSubmergedSimple`, `tge:terrain/waterBlock.cc:949`) are matched by shape, not read.

## The projectile

`script:weapons/singlecannon.cs:84-114` `SingleCannonProjectile` (every row is cited by `datablocks.ts` `PROJECTILES`):

| Field                                               | Value                            | What the renderer does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------------------------------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `projectileShapeName`                               | `projectile.dts`                 | Drawn as `work/converted/data/shapes/weapons/singlecannon/projectile.ktx2.glb`: a blue self-illuminated sphere (node scale 1 to 79.6 over the `activate` sequence, so a sphere of about 0.5 m radius) and `lenz`, an additive translucent quad of 1.85 m, `maintain` loops. **Materials (T-154, read from the shape):** `blue` flags 99 = SelfIlluminating, SWrap, TWrap (`blue.png`, opaque, depth write, unlit); `lenz` flags 79 = Additive, Translucent, SWrap, TWrap (`lenz.png`, `GL_SRC_ALPHA, GL_ONE`, no depth write). No Subtractive, NeverEnvMap or IFL bit. No billboard: the visual detail `detail2` (size 2) has standard meshes, the objects are named `Sphere`/`lenz` with no `BB::` prefix, and the mesh types are standard (0) (`work/converted/.../projectile.glb` extras `dtsFlags`, `dtsDetail`). The converter kept all of it; the defect was in `effect-shapes.ts`, which copied the map only from a `MeshBasicMaterial` while GLTFLoader gives `lenz` (no unlit extension) a `MeshStandardMaterial`, so the lens lost its texture and drew as an opaque-looking white quad (`unlitEffectMaterial` now reads map and colour from either). The collision box is not drawn. |
| animation                                           | `activate` once, then `maintain` | `tge:game/projectile.cc:885-901`: `activate` runs until it would pass its end, then a `maintain` thread loops. Done by `singlecannon-effects.ts` `advance`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| orientation                                         | nose along the velocity          | `Projectile::interpolateTick` (`tge:game/projectile.cc:900`): `createOrientFromDir(velocity)`, `+Y` along it, straight up when still. `orientFromDirection`; the snapshot's yaw and pitch are the velocity's (`render.rs` `projectile_pose`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `particleEmitter`                                   | `WeaponBoltEmitter5`             | The trail, below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `particleWaterEmitter`                              | `WeaponBoltBubbleEmitter1`       | The trail while the segment is in water.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `Splash`                                            | `WeaponSplash1`                  | The splash, below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `hasLight`, `lightRadius`, `lightColor`             | 1, 4, `0.5 0.5 0.25`             | A point light of radius 4 at the projectile (`Projectile::registerLights`, `tge:game/projectile.cc:535-555`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `hasWaterLight`, `waterLightColor`                  | 1, `0 0.5 0.5`                   | The light's colour while the projectile is in water.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `fadeDelay`, `lifetime`                             | 14000, 15000                     | The fade is `1 - (time - fadeDelay) / lifetime` after `fadeDelay` ticks (`projectile.cc:924-930`): over the whole 15 s life the fade never goes below 0.93, so the port draws no fade (`HYPOTHESIS`: the original's tick units equal the datablock's ms / 32, `IRangeValidatorScaled(TickMs)`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `cameraMaxDist`, `cameraMinDist`, `cameraRotOffset` | 18, 2, `0.2 0 0`                 | The orbit camera (T-151, `camera.md`), not an effect.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| flight sound                                        | none                             | No `sound` field in the datablock (the field exists, `bin:0x4b2769`); SingleCannon plays nothing in flight.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

**The light.** The original installs the light as a GL light (`LightManager::addLight`). The port adds two `PointLight`s
(one for the projectile, one for the explosion) whose intensity is 0 when unused, so the scene's light count and pipelines never
change. `distance` is the datablock radius, the colour is the datablock's. The intensity is the lever `effects.lightGain`
(default 3): the original's intensity scale is not recovered (`HYPOTHESIS`, `effects-params.ts`). The scene's terrain and
statics are baked and take no dynamic light in the port; the lights act on the shapes that use three.js lighting (bots, debris).

### The trail

`script:fxdata.cs` `WeaponBoltEmitter5` (line 389) and `WeaponBoltParticle5` (line 366):

- emitter: `ejectionPeriodMS` 4, `ejectionVelocity` 0.1 (`velocityVariance` 0.05), `ejectionOffset` 0.25, theta 0 to 90, no lifetime
  (emits while the projectile flies). Particle: `smoke4`, additive (`useInvAlpha` 0), lifetime 5000 +- 300 ms, gravity coefficient
  -0.1, spin -30 to 30, colours `0 0 0 0`, `0.2 0.2 0.2 1`, `0.2 0.2 0.6 1`, `0.2 0.2 0.2 0` over times `0 0 0.5 1`, sizes
  `0.5 1 3 6`.
- Emission: each simulation tick `Projectile::processTick` calls `emitParticles(prev, next, vel, 32)` (`tge:game/projectile.cc:861`);
  the port's `onTick` does the same from the snapshot's `prev` and `curr` positions. Axis is `-velocity` normalised, `+z` when still
  (`:561-570`). In water (`pointInWater` of both ends) `WeaponBoltBubbleEmitter1` emits instead, and a segment that crosses the
  surface emits each emitter over its part and makes a splash at the crossing (`:581-630`).
- Pool: one Rust emitter slot per live projectile, four slots, 6144 particles (a 4 s flight holds about 1250).

## The explosion

`script:weapons/singlecannon.cs:16-52` `SingleCannonExplosion` and, for each emitter, `fxdata.cs`:

| Field                                                                             | Value                                                              | What happens                                                                                                                                                                                                                                    |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `explosionShape`                                                                  | `shockwave.dts`                                                    | `shockwave.ktx2.glb`: one translucent (`selfIlluminating`, `translucent`) disc whose `ambient` sequence (1.0 s) scales it to 42x and fades it by its `visibility` track. Drawn at the point, `+Y` along the normal.                             |
| `sizes[0..1]`, `times[0..1]`                                                      | `6 1 6`, `6 1 6`; 0, 1                                             | The shape's object scale `6 1 6` over the whole life (`setCurrentScale`, `explosion.cc:824`).                                                                                                                                                   |
| `playSpeed`                                                                       | 2                                                                  | The sequence runs twice as fast; with a shape the lifetime is `U32(duration * 1000 / playSpeed)` = **500 ms** (`explode`, `explosion.cc:1086-1087`), not `lifetimeMS` 1200. The explosion ends at the first 32 ms tick at or past it: 16 ticks. |
| `lifetimeMS`                                                                      | 1200                                                               | Used only until the shape sets the lifetime (so a shape-less explosion with this field would live 1200 ms; this one does not).                                                                                                                  |
| `soundProfile`                                                                    | `SingleCannonExplosionSound`                                       | `weapons/singlecannon_explosion.ogg`, `AudioDefault3d` at the explosion point (T-079).                                                                                                                                                          |
| `particleEmitter`, `particleDensity`, `particleRadius`                            | `WeaponExplosionFireEmitter2`, 75, 2                               | One burst of `75 * fade` particles in the hemisphere of radius 2 above the normal, each leaving away from the centre (`emitParticles(center, normal, radius, vel, count)`, `particleEngine.cc:1317`).                                           |
| `emitter[0..2]`                                                                   | `WeaponExplosionSmokeEmitter8`, `...Smoke3`, `...SparkEmitter2`    | Each emits at the point along the normal every frame for its own `lifetimeMS` (250, 250 and 100 ms).                                                                                                                                            |
| `subExplosion[0..1]`                                                              | `WeaponSubExplosion3` (offset 0), `WeaponSubExplosion4` (offset 1) | Two more explosions with no shape, each with the same three emitters, living the default `lifetimeMS` 1000 ms. The offset-1 one is moved 1 m along a random direction in the explosion's frame (`explosion.cc:668-681`).                        |
| `Debris`, `debrisNum`, `...Variance`, `debrisVelocity`, `...Variance`, theta, phi | `WeaponExplosionDebris2`, 6 +- 2, 1 +- 0.5, 0..60, 0..360          | 4 to 8 debris leave 0.5 m above the point in a cone of 60 degrees about the normal at 0.5 to 1.5 m/s (`launchDebris`, `explosion.cc:987`).                                                                                                      |
| `shakeCamera`, `camShakeFreq`, `Amp`, `Duration`, `Radius`                        | 1, `10 11 10`, `1 1 1`, 0.5 s, 10 (falloff 10, the default)        | Camera shake, below.                                                                                                                                                                                                                            |
| `lightStartRadius`, `lightEndRadius`, colours                                     | 6, 3, `0.5 0.5 0` to `0 0 0`                                       | A point light whose radius and colour go linearly from start to end over the explosion's age.                                                                                                                                                   |
| `impulseRadius`, `impulseForce`                                                   | 2, 2                                                               | Not drawn: an impulse field with no renderer meaning (the simulation's own push is `radiusImpulse` of the projectile).                                                                                                                          |

**Particle datablocks** (all additive unless noted; `fxdata.cs`, cited per datablock in `datablocks.ts`): `WeaponExplosionFire2`
(`fire1`, lifetime 2000 +- 300, `constantAcceleration` 0.2, spin +-80, colours `0.8 0.4 0 0.8`, `0.2 0 0 0.8`, then clear,
sizes `1 2 5 4` over `0 0.25 0.5 1`); `WeaponExplosionSmoke8` and `Smoke3` (`smoke4`, lifetime 2200 +- 300, `constantAcceleration` -0.3,
inherited velocity 0.25, sizes `0.5 1 2 2` over `0.1 0.4 0.7 1`, blue-tinted and brown-tinted colour ramps);
`WeaponExplosionSparks1` (`spark`, lifetime 500 +- 350, drag 1, size 0.25 to 0.15, oriented along the velocity).
Emitter fields: `WeaponExplosionSmokeEmitter8`/`3` period 1 ms, velocity 4 +- 0.5, offset 2, theta 25 to 50, lifetime 250;
`WeaponExplosionSparkEmitter2` period 3 ms, velocity 5 +- 1, theta 0 to 180, `orientParticles`, lifetime 100;
`WeaponExplosionFireEmitter2` (the burst's emitter) velocity 0.8 +- 0.5, theta 10 to 15, lifetime 250, period 10.
**The script misspells two fields** (`dragCoeffiecient` in the fire and smoke particles, `overrideAdvances` in several emitters):
the engine's table has `dragCoefficient` and `overrideAdvance` (file offsets 3337324 and 3338312; the misspellings occur only inside
script text, from 4373773 and 4488227), so those fields are ignored and the drag stays 0 (the fire and smoke drift on their
constant acceleration alone). `datablocks.ts` holds the field the engine reads.

**Time.** `processTick` runs every 32 ms (the age grows, the explosion ends, a delayed one explodes when its age passes the
delay); `advanceTime` runs every frame (every emitter emits for the frame's whole milliseconds, the shape animation advances).
`explosion-director.ts` runs both loops. A explosion with `delayMS` 0 explodes inside `onAdd`.

**Pools.** 64 explosions, one layer per emitter datablock (a layer is one Rust `Effects`, one storage buffer and one instanced
draw), four shockwave shapes, the table `LAYER_POOLS` of slots and capacity per layer: each slot's share (`cap / slots`) is at least
what one emitter makes, which `particle-layer.test.ts` checks against the datablocks.

### Debris

`WeaponExplosionDebris2` (`fxdata.cs:860`): shape `debris.dts` (14 vertices, lit), elasticity 0.6, friction 0.5, `numBounces`
1 +- 1, `explodeOnMaxBounce` 1, spin 0 to 700 deg/s, `lifetime` 4 s, `lifetimeVariance` 0.4, `velocity` 5 +- 0.5 (note: the explosion's
`debrisVelocity` gives the launch vector, then `onAdd` renormalises it to this datablock's speed, `debris.cc:520`), `useRadiusMass` 1 with
`baseRadius` 0.3, `gravModifier` 0.5, `terminalVelocity` 6, `ignoreWater` 1, `fade` 0. Trail: `WeaponDebrisTrailEmitter2` (period 30 ms,
particles `fire1` with `useInvAlpha` 1, lifetime 800 +- 100, sizes `0.2 0.3 0.4`). On the last bounce it explodes into
`WeaponDebrisExplosion1`, whose emitter is `WeaponDebrisSparkEmitter1` (period 20, lifetime 300; particle `fire`, lifetime 500 +- 50,
colour `0.8 0.2 0 1` to clear).

The physics is `Debris::advanceTime` (`debris.cc:596`): spin, gravity `-9.81 * 0.5` with the speed cap, a ray cast from the last position
to the next plus the radius, reflection, friction on the tangent and elasticity on the speed. **Two stock quirks are kept:** the life
is `lifetime + (variance * 2 * randF(-1, 1) - variance)` (2.8 to 4.4 s, not 3.6 to 4.4), and the bounce moves the body by `t * movePercent`.
The cast is the simulation's own ray (`botzin_sim_cast_ray`, terrain and statics), the one the camera uses. This is a CPU loop with
a reason: the cast is a call into WebAssembly and the pool is at most 16 bodies. The Euler order of the spin (`Rz Rx Ry`) is a
`HYPOTHESIS` (`mMath_C.cc:203` was read, not each case).

### Camera shake

`CameraShake` (`tge:game/fx/cameraFXMgr.cc`): started by `Explosion::onAdd` when the control object is within `camShakeRadius`, with the
amplitude `camShakeAmp / (1 + 10 d / radius)^2`; it fades with `1 / (1 + (elapsed / duration) * camShakeFalloff)^2`; each axis is
`amp * sin(2 pi (offset + t) * freq)` with the offsets 0 and two draws; the transform is that translation and the Euler rotation of
`offset * 10 degrees`. **It is applied only in first person:** `Player::interpolateTick` multiplies the shake into the control
object's render transform only while `connection->isFirstPerson()` (`mCameraPos == 0`, `tge:game/gameConnection.h:299`) and the
object is the control object, and `Player::advanceTime` ages the shakes only for the control object. So the chase camera does not
shake; `match-engine.ts` applies `applyShake` when the followed entity is a bot and `rig.pos() === 0`. The port sums several
shakes' translations and angles instead of multiplying matrices (`HYPOTHESIS`: each is below 1 m and 0.2 rad). The control
object is taken to be the followed bot (`HYPOTHESIS`; `snapshot.camera.follow`).
The water explosion: frequency `8 9 7`, amplitude 3, 1.3 s, radius 20.

## The water variant

`SingleCannonWaterExplosion` (`singlecannon.cs:54-83`): no shape (so the default 1000 ms), `soundProfile` the same explosion sound,
`particleEmitter` `WeaponExplosionBubbleEmitter1` with density 375 and radius 2, emitters
`WeaponExplosionBubbleEmitter1`, `WeaponExplosionWaterSparkEmitter1`, sub-explosions `WeaponSubWaterExplosion1` (delay 100 ms,
offset 1.2) and `2` (delay 50 ms, offset 1.2), the same debris at 0.5 +- 0.2 m/s, light 6 to 3 with colour `0 0.5 0.5`, shake `8 9 7` /
`3 3 3` for 1.3 s within 20. The bubble and spark particles use the `bubble` texture. The water test is
`createWaterVolume(WORLD_1_WATER)` (`water-volume.ts`): at or below the block's surface (`position.z + scale.z` = 43.2075) and inside the
fluid footprint. **The simulation has no water interaction for a projectile** (a shell flies through water as through air, as in the
original, whose explosion alone checks `pointInWater`), so the water variant appears when a shell's point is in the block.

`WeaponSplash1` (`fxdata.cs:160`, stock `Splash`): `numSegments` 15, `ejectionFreq` 15, `ejectionAngle` 40, `ringLifetime` 0.5,
`lifetimeMS` 300, `velocity` 4, `startRadius` 0, `acceleration` -3, `texWrap` 5, texture `splash`, colour keys `0.7 0.8 1.0` with alphas
`0 0.3 0.7 0` over `0 0.4 0.8 1`, emitters `WeaponSplashEmitter1` (oriented, period 1 ms, lifetime 100; particles without a texture,
drawn as white quads, `HYPOTHESIS`) and `WeaponSplashMistEmitter1` (`splash` texture, period 5 ms, lifetime 250). `splash.ts` is the
ring rule; it is a CPU loop with a measured reason: a full pool (2 splashes of 12 rings of 16 points) advances and writes in
about 0.02 ms (`splash.test.ts` prints it).

## Sounds

| Cue                     | Original                                                                                                                                                                                                                                                 | Port                                                                                                                                                                                                                                                                           |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Fire                    | `stateSound["4"] = SingleCannonFireSound` in the `Fire` state (`singlecannon.cs:279`), `singlecannon_firing.ogg`, `AudioClose3d`                                                                                                                         | `shotFired` event (T-079).                                                                                                                                                                                                                                                     |
| Explosion               | `SingleCannonExplosionSound` of both explosion datablocks (`:23`, `:55`), `singlecannon_explosion.ogg`, `AudioDefault3d`                                                                                                                                 | `explosion` event (T-079).                                                                                                                                                                                                                                                     |
| Equip (`weapon_switch`) | `Weapon::onUse` (`script:weapon.cs:16-54`): `serverPlay3D(WeaponUseSound, %obj.getTransform())` **only when** `getMountedImage("0") != %data.image.getId()`, then `mountImage`. `WeaponUseSound` is `weapons/weapon_switch.ogg`, `AudioClose3d` (`:1-5`) | New sim event `weaponEquipped` (`action.rs` `equip_item`), emitted when the mounted weapon changes to a weapon; `audio-table.ts` `FIXED_EVENT_SOUNDS.weaponEquipped`: `WeaponUseSound` at the bot, no delay. An unequip (`unmountImage`) and the same weapon again are silent. |
| Dry fire                | `SingleCannonFireEmptySound` is declared (`:6`) and no state names it (`DryFire` and `NoAmmo` have no `stateSound`)                                                                                                                                      | Silent; `audio-table.test.ts` reads the script to prove it.                                                                                                                                                                                                                    |
| Flight, hit, splash     | no `sound` on the projectile, none on `WeaponSplash1`                                                                                                                                                                                                    | Silent.                                                                                                                                                                                                                                                                        |

**Does match start mount the weapon (and play `weapon_switch`)?** No automatic mount exists: a bot spawns with nothing mounted and the
only path is the `EquipItem` command (`research/sim-core.md` "First weapon mount"; `script:inventory.cs:40-53`, `player.cs:1436`), so the
sound plays when a player (or the scripted test) presses tray slot 0 for the first time, and again after an unequip, never at spawn.

## Simulation changes

- `GameEvent::Explosion` carries `normal` (the hit surface's normal from `FlightTick::Impact`, `flight.rs`): `Projectile::explode`'s `n`.
  Test: `tests::delete::the_shell_is_deleted_...` asserts the normal on a flat plane is `(0, 0, 1)`. No golden moved (the events are not
  part of the state hash, and all 228 sim tests pass).
- `GameEvent::WeaponEquipped { bot_id, weapon_id }` from `action::equip_item`. Test:
  `tests::action_thread::weapon_equipped_is_reported_when_the_mount_changes_to_a_weapon`.
- `packages/movie`: `Effects::restart`, `emit_burst` (stock `emitParticles(center, normal, radius, vel, count)`, including its use of the
  normal as the theta axis) and `render_oriented_into` (11 floats with the velocity); test `a_burst_fills_the_hemisphere`.
- Snapshot schema JSON regenerated (`packages/game-schema/schema/snapshot.schema.json`).

## What the port draws, and what it does not

Drawn: the projectile shape with its light and its trail, the explosion (shockwave, fire burst, smoke and spark emitters, the two
sub-explosions, 4 to 8 debris with their trails and spark explosions, the light), the water variant with its splash, the camera
shake in first person, and the three sounds. Not drawn: the impulse, the projectile fade (never below 0.93), terrain decals, and the
shape fog of the particles (the stock particle draw does not fog). The lights act on lit shapes only.

## Levers

`effects` group (`effects-params.ts`, bound in `debug/levers.ts`): `debris`, `particles`, `shapes`, `trail` (what is drawn), `lightGain`
(`HYPOTHESIS`, default 3) and `shakeScale` (1 is the datablock). No datablock value is a lever: they are the original's.

## Checks

`bun test` (`apps/game/src/scenes/match/data/*.test.ts`, `scenes/match/*.test.ts`, `render-kit/effects/*.test.ts`, `audio-table.test.ts`, `match-audio.test.ts`): every datablock field against the decompiled
script (`singlecannon-data.test.ts`); the explosion's counts, timing and sizes (`explosion-director.test.ts`); debris, shake, splash,
water volume, generator; the layers over the real Rust emitters (`particle-layer.test.ts`, 75 and 375 burst particles, 250 ms of smoke);
the cues. `bun run e2e/run.ts --mode effects` (and the `dev` pass): a shot draws the projectile (2 visual meshes, light 4), the
shockwave, 3 explosions, debris, particles and the explosion light, everything ends, and after a restart the renderer counts and every
pool equal the first shot's.

## Trail and wind (T-154 attempts 3 and 4)

The streak seen in the original in flight is the trail of `WeaponBoltEmitter5`, saturated white by additive blending in the original's 8-bit sRGB
framebuffer. The port adds the encoded colour of additive layers to its linear target (`encodedAdditive` lever, `particle-layer.ts`; an approximation,
chosen and bounded in ADR 0021).

**Wind, from Botzin's binary** (`work/unpacked/botzin.patch.exe`, Ghidra through REA and `objdump`):

- `Sky::setWindVelocity` is `bin:0x60b090` (reached from the console method registered at `bin:0x71351e` with the name `setWindVelocity`
  at `0x746a48`, through `bin:0x60f970` -> `bin:0x60b1c0` -> `bin:0x40bbf9`). It copies the vector to `Sky + 0xed8` and to the global
  `ParticleEngine::windVelocity` at `ds:0x94488c..0x944894` unchanged (stock `tge14 terrain/sky.cc:207-210` inlined), then sets the wind mask.
- The global's only reader is `bin:0x508410` (`PEngine::updateSingleParticle`, stock `particleEngine.cc:1569`): `a = acc - vel * drag`
  (`fsub` at `0x508475`), then **`a += windVelocity * windCoefficient`** (`fld ds:0x94488c` at `0x50849c`, `fadd` at `0x5084ca`), then
  `a += (0, 0, -9.81) * gravityCoefficient` (doubles `0.0` at `0x71c5a0`, `-9.81` at `0x72fbc8`). Stock (`tge14` `:1578`, Marble Blast Gold
  `:1473`) subtracts the wind; Botzin adds it. The frames agree: with wind `(-6, -3, 0)` the puffs stream to -X, screen left
  (`work/t-154/run/p-*.png`, camera forward +Y).
- The mission sets the wind at match start and on its timer (`script:base/server/game.cs:1480-1503`, `Sky.setWindVelocity(%wind)`), so every
  particle with `windCoefficient` != 0 drifts with it. `WeaponBoltParticle5` takes the stock default 1.

Port: `packages/movie/src/particles.rs` `Effects::set_wind` and `update_particle` (test `wind_pushes_particles_along_itself`); the shell
feeds `hud.windDirection * hud.windSpeed` (the sky's wind, `docs/research/play-gui.md`) every tick (`singlecannon-effects.ts` `onTick`).
Captures: `work/t-154/run-wind1/` (wind -2, 4.583, 0), `work/t-154/run/` (wind -6, -3, 0); port after the fix: `work/t-154/a4/`.

## Trail start, puffs and the capture's frames (T-154 attempt 5)

From Botzin's binary (`work/unpacked/botzin.patch.exe`):

- `ParticleData`'s constructor (`bin:0x506970`) sets `dragCoefficient` (`+0x34`) to 0, `lifetimeMS` (`+0x48`) to 1000 and
  **`windCoefficient` (`+0x38`) to 1.0** (`fld1` at `bin:0x5069c1`, `fst [esi+0x38]` at `0x5069c6`): stock
  (`particleEngine.cc:459`). `WeaponBoltParticle5` sets none of them, so its wind coefficient is 1.
- Botzin's projectile tick is `bin:0x4b5a90` (wind through the sky at `bin:0x60b100`, the datablock's wind and drag
  factors). It ends in `bin:0x4b57c0`, which on a **client** object only (flag bit 1 of `+0x40`) calls
  `Projectile::emitParticles` (`bin:0x4b4e70`) from the current position to the new one with **32 ms**, then stores the
  new position. A second caller, `bin:0x48f330`, steps a correction over a few ticks and also ends in `bin:0x4b57c0`. So
  the trail is emitted per tick, along the path, as stock `projectile.cc:861`; the port already does this.
- **Superseded by attempt 8 (memory read):** attempt 5 started the trail one frame late, reasoning from the stock frame
  order. The original's own particles (below) show the trail starts at the launch point, one tick of flight before the
  first position the snapshot shows; the frame delay is removed.
- **Separate puffs are the capture's long frames, not a different emitter.** Each frame runs its ticks (emitting) and
  then ages every particle by the whole frame (`gameProcess.cc:186-198`, `ParticleEmitter::advanceTime`). The capture's
  gdb stops made frames of about 345 ms (`T154P` times), so each frame's particles share one age and drift as a block in
  the wind, and the blocks separate. At 60 frames per second the same rule draws a continuous streak. The port follows
  the same rule; driven with the capture's frame lengths it draws the puffs too (`work/t-154/a5/pairs-w6.png`). The port
  caps a frame at 250 ms (`match-engine.ts` `MAX_FRAME_MS`; the original caps at 1024 ms, `main.cc:622`), so a 345 ms
  frame becomes two blocks.
- The port's darker bot in attempt 3 was its spawn point (seed 2, in a static's shadow). At seed 5, 7 m from the
  original's spawn, the suit measures (101, 128, 159) against the original's (101, 129, 162) (`a5/g-w6-2091.png`,
  `run/p-09.png`): no lighting difference.

## Play-speed reference (T-154 attempt 6)

A capture with no debugger stops (`work/t-154/a6/run/play.mkv`, 60 fps x11grab, one injected script listed in the task)
shows the trail as one continuous white streak with a blue-violet edge, confirming that the separate puffs of the earlier
captures came from their 345 ms frames. Placed at the port's seed-5 spawn with the port's wind, the original's projectile
path equals the port's to 4 decimals. The port's trail is in the right place but smaller and dimmer (about half the white
area at 0.7-1.4 s, about 10% less at 2-3.2 s); the cause (billboard size or blend) is open.

## The trail read from memory (T-154 attempt 8)

Four play-speed launches (`work/t-154/a8/run-*/`), one debugger stop each at about 0.65, 0.95, 1.40 and 1.93 s of flight:
a breakpoint at `bin:0x4b57c0` until a client object hits it, then reads of the projectile (+0x758 trail emitter,
+0x764 position) and the emitter's particle list (+0x270, next +0x38; position +0x0, velocity +0xc, lifetime +0x30, age
+0x3c, colour +0x48, size +0x58). Against the port's Rust emitters driven headless with the same calls
(`work/t-154/a8/port-dump.ts`):

- Count, centroid, spread and sizes agree within a batch (168/168, 360/352, 488/488 particles; centroids within 0.4 m;
  spreads within 5%; median sizes within 0.06 m). The wind, drag, gravity, size and colour rules are right.
- **The difference was the start:** the original's oldest batch of eight lies between the muzzle and the first position
  the snapshot shows (drift-corrected y -315.6 to -314.2 against the first position -313.96), one tick of flight back.
  Ported: on a projectile's second tick the emitters start at `prev - (curr - prev)` and emit the launch segment, then
  the tick's segment (`singlecannon-effects.ts` `onTick`; a new projectile's snapshot has `prev = curr`, `render.rs`).
- The original's ages are equal within a tick's batch and lag the flight by about 3%: particles age by the frame's
  truncated milliseconds (`bin:0x509f44` `(U32)(dt x 1000)`), as the port does with whole-millisecond frames.
- The client's datablock copy is quantised (`bin:0x507120`): lifetimes 4704-5280 ms read back, against 4700-5300 in
  the port; not visible.

## Exact additive accumulation (T-154 attempt 10, ADR 0022)

The additive particle layers now draw on camera layer 7 into their own MSAA half-float target that shares the scene's
depth, and the scene stage composites `L(min(1, E(scene) + S))`, the original's 8-bit add. Against the play-speed
original (a6 moments) it passes at 250, 700, 1000 ms (pixels) and 3200 ms (area); 1400 ms is 7.5% too white and 2000
ms 5.5% short (`work/t-154/a10/`).

## The explosion's smoke on the original (T-172, memory read)

One Proton launch (`work/t-172/capture_aid.py`, `work/t-172/cap/stops.json` E1): a SingleCannon shell that hits the ground 5 m from the bot, the emitters' particle lists read at a render stop (`ParticleEmitter` list at `+0x270`, next `+0x38`, age `+0x3c`, lifetime `+0x30`, colour `+0x48`, size `+0x58`). Findings: each of the six smoke emitters (`WeaponExplosionSmokeEmitter3` x3, `...Emitter8` x3) holds 223 particles at an emitter age of 223 ms, one per millisecond (`emitParticles` `bin:0x50b1e0` equals stock); the fire burst holds 75. A smoke particle at age 10 ms has colour (0.353, 0.353, 0.554, 0.997), size 0.5, at 223 ms (0.315, 0.315, 0.608, 0.926), size 0.614, lifetime 2157-2430 ms: the key interpolation with `times[0] = 0` (`a = t / 0.4`), as the port. **The emitters' lifetimes read back quantised, as stock `ParticleEmitterData::packData` sends `lifetimeMS >> 5`**: 224 ms for the smoke and fire emitters (250), 96 for the sparks (100), 4992 for the debris trail (5000); the port uses the unquantised values (a 10% longer smoke emission). The counts, keys and per-particle values equal the port's, so the dense early white of the port against the original's yellow (`work/t-172/variants.png`) is not a data or emission difference found here; open for attempt 2 (the timing of the sub-explosions' and the primary's emitters against the light, and the render order of the layers).

### The particle render path is stock (T-172 attempt 2)

`ParticleEmitter::renderObject` is `bin:0x509a40`: `glEnable(GL_BLEND)` and `GL_TEXTURE_2D` (`0x509b82`), `glTexEnvi(GL_TEXTURE_ENV, GL_TEXTURE_ENV_MODE, GL_MODULATE)` (`0x509b98`), `glBlendFunc(GL_SRC_ALPHA, GL_ONE)` (`0x509bad`), `glDepthMask(GL_FALSE)` (`0x509bba`), then `glBlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA)` only when the datablock of the first particle has `useInvAlpha` (`[datablock + 0x5c]`, `0x509bd0`); no alpha test, no fog call, no depth-test change. The billboard (`bin:0x507b90`) draws `glColor4f(colour)`, half-width `size * 0.5` (double `0.5` at `0x71c730`) and spin `age * spinSpeed * pi/180000`. The port's layer (`particle-layer.ts`) does the same per datablock, so lead (a) found no difference. Lifetimes: both datablocks send `lifetimeMS` and `lifetimeVarianceMS` as `>> 5` in 10 bits: `ParticleEmitterData` pack `bin:0x506e6c/0x506e7a`, unpack `0x50719a/0x5071a9`; `ParticleData` pack `bin:0x508f9d/0x508fad`, unpack `0x509849/0x509858`. The capture agrees: smoke particles 1893 to 2464 ms (2176 +- 288), fire 1703 to 2270 (1984 +- 288), sparks 215 to 795 (480 +- 320). Ported as `clientLifetime` in `singlecannon-effects.ts` (test `client-lifetime.test.ts`). In the live capture (`work/t-172/cap`) the smoke particles sit at `origin + 2 * velocity direction` (std 0.04 m), as the port's `add_particle`.
**Timing (T-172 attempt 2).** The explosion's particles appear in one frame at 20.983 s of `work/t-169/run/play.mkv` (`work/t-172/orig-first.png`, frame 8); the pale ground glow of frames 3 to 7 (20.90 s) is the shell's own light, the shell head still being drawn. T-169 and attempt 1 took 20.90 s as the impact, so the port was compared 83 ms too late. `updateEmitters` is `bin:0x510710` (stock: `(U32)(dt * 1000)` ms per frame, no server gate; the 1.4 SDK's `!isServerObject()` return is not in this binary, `bin:0x5131e0`). Aligned frames `work/t-172/pair-e0.png` (+0.10 s) and `pair-e1.png` (+0.45 s): the port's white is still about 1.3x wider and hides the fire the original shows below and around its smaller white dome; positions match (port distance from origin 2.06 to 3.01, mean 2.50; original 1.99 to 2.91, mean 2.43), so the cause is not yet found.
