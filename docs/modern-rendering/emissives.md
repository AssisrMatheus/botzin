# Emissives

> **Status:** Partly built (T-463, 2026-11-20): the scan, the decisions, the fogged and self-lit `emissive` attachment, the
> local lights' sink and static emitters. Not built: particles in bloom, the hot rock mask and lava on `world_4`, the
> level-limited sources, the probe GI and fog consumers. See "Emissive pass as built (T-463)".

Which things in the game glow, and how a glowing surface feeds the rest of the Modern frame: bloom, indirect light,
local lights, fog and reflections. Owner request, 2026-11-11, verbatim: "Emissives. Lava, lights, projectiles,
thunder, particles etc, things may be emissive, which means it affects GI, lighting etc. We should do a pass to figure
out what should have emissive materials in it when implementing the modern graphics."

This page is the spec of that pass. It gives what "emissive" means in the frame, a first inventory of candidate sources
from the original's data, and the steps and oracle of the pass. Tier values stay on [`quality-tiers.md`](quality-tiers.md);
the frame's buffers on [`frame.md`](frame.md).

## Reasoning

- **Classic has no emissives and keeps none.** The original draws a glowing thing in one of three ways: a
  self-illuminated material (the stock `TSMaterialList::SelfIlluminating` flag turns GL lighting off for that
  material, `vendor/tge14/$HWNDPARENT/engine/ts/tsMesh.cc:885`), an additive blend (`GL_SRC_ALPHA, GL_ONE`,
  `tsMesh.cc:850`, `particleEngine.cc:972`, `lightning.cc:452`), or a GL point light on nearby lit shapes. None of them
  lights the world, and the original's terrain and statics are lit from a baked lightmap
  ([`research/world-lighting.md`](../research/world-lighting.md)). Classic stays as it is (ADR 0018 Decision 3).
- **Modern asks more of the same things.** A glowing thing should also bloom, light the ground and the bots near it,
  tint the fog around it, show in the water and feed the bounce. That is a Modern look value, not an original value
  (the same status as bloom, `features/bloom-params.ts`).
- **What comes from the original, and what does not.** From the original's data: _which_ things glow (a material flag,
  a blend mode, a datablock's `hasLight` or `lightType`, a `liquidType`), _where_ (the mission), _what colour_ (texture,
  `lightColor`, particle colour ramps), _how it moves_ (animation, sequences, light radius and time curves). Not in the
  original: the HDR _gain_ that turns an LDR texel into light. The original's pixel never exceeds 1.0, so a gain is a
  look value, tuned once against the reference frames and exposed as a lever, like every other look value
  ([`quality-tiers.md`](quality-tiers.md), "Reasoning").
- **Nothing feeds the simulation.** Emissive light is presentation (INV-LEVERS-001); it never reads back.

## What "emissive" means in the Modern frame

One definition: an **emissive surface** has a radiance of its own, added to the scene colour after lighting, written to
the `emissive` attachment, and optionally offered to the consumers below. Each consumer is separate and has its own
quality setting, so a surface can bloom without lighting anything.

### How three.js r187 carries it (read from the installed source)

- **The property.** `emissive` is a `vec3` property node (`PropertyNode.js:188`). `NodeMaterial.setupLighting` assigns
  it from the material's `emissiveNode`, or `materialEmissive` (`emissive x emissiveIntensity x emissiveMap`,
  `MaterialNode.js:218-229`) when the material has an `emissive` colour, and **adds it to the outgoing light after the
  lighting model** (r187 `NodeMaterial.js:1128-1135`; r186 cited 1115-1119). It never goes through the lights, so by itself it lights nothing.
- **The attachment.** `scenePass.setMRT( mrt( { emissive, output } ) )` writes that property as a second colour
  attachment ([`frame.md`](frame.md), "A sketch of the whole graph"; `features/scene-pass.ts`). It is the value
  **before fog** (fog replaces `output` in `setupFog`, `NodeMaterial.js:1131-1141`; the property is not touched).
- **Bloom.** `bloom( emissiveTexture, strength, radius, threshold )` blurs that attachment; `BloomNode.js:34-48`
  documents this selective use (built, T-132).
- **Unlit materials write nothing.** `MeshBasicMaterial` has no `emissive` field (no hit in `MeshBasicMaterial.js` or
  `MeshBasicNodeMaterial.js`), so a `MeshBasicNodeMaterial` leaves the property unassigned (`HYPOTHESIS` that the
  attachment then holds zero; a frame readback settles it). The port's shape material (`render-kit/stack/shape-light.ts`,
  `ShapeMaterial extends MeshBasicNodeMaterial`) is of this kind, so **today the
  converter's `unlit` glTF materials (the original's self-illuminated ones) do not reach bloom.**

### The consumers

| Consumer                | How an emissive surface feeds it                                                                                                                                                                                                                                                                                                                                | r186 mechanism (read)                                                                                                                                                                     | Cost by tier (all `HYPOTHESIS` until measured)                                                                                                                                                                                       |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Bloom                   | The `emissive` attachment, as built. Needs the fog fix and the unlit fix below.                                                                                                                                                                                                                                                                                 | `bloom()`, `BloomNode.js`; `mrt( { emissive, output } )`                                                                                                                                  | No new pass. One MRT attachment already exists (frame.md "Buffers"); a custom `mrt` node for unlit materials adds one multiply per fragment. Bloom's own cost follows the Effects setting (Off, Low half size, High full size)       |
| Indirect light, probes  | A probe-GI ray that hits an emissive prop or terrain texel adds its radiance to the hit shading ([`global-illumination.md`](global-illumination.md) "Tracing" step 4). Per shape: one average emissive colour at load, next to the average albedo. Terrain: an emissive mip beside the albedo mip. Static emitters only.                                        | Compute, ours; the shading side is `builtinGIContext` or `IrradianceNode` (`builder.context.irradiance.addAssign`, `IrradianceNode.js`)                                                   | `high`, `ultra` only (where probes exist): ALU in the existing hit shading, one more texture read per terrain hit, no extra rays. Moving emitters (projectiles, explosions) never enter probes: they use the light pool              |
| Indirect light, screen  | Free where the screen-space bounce exists: it reads **last frame's lit scene colour**, which already contains every emissive pixel, so a bright lava pixel bounces onto its neighbours with no extra input.                                                                                                                                                     | `ssgi()` reads `getPreviousTextureNode( 'output' )` ([`global-illumination.md`](global-illumination.md) section 4; `SSGINode.js`)                                                         | `ultra` only, no added cost. Limit: light vanishes when the source leaves the screen ([`global-illumination.md`](global-illumination.md) section 4 "Known limits"); probes carry the far field                                       |
| Local lights            | An emitter with a datablock light (projectile, explosion, item) is a pool light, as already specified. A **static** emitter (a lava pool, a lamp) is a separate list of fixed lights built at load and never stolen by events. A large surface is covered by a few lights placed over it, not one per texel (`HYPOTHESIS`).                                     | The light buffer (instanced rectangles, [`lighting-shadows.md`](lighting-shadows.md) section 5); `DynamicLighting` on `low`. `RectAreaLightNode` exists but needs the LTC lookup textures | Each light costs the screen area it covers, one draw for all. Static emitters add to the tier's `lights.maxLocal` (4, 8, 16, 32): a budget line, decided in the pass. `RectAreaLight` is not planned (LTC tables, per-fragment cost) |
| Fog in-scatter          | A static emitter injects a point or area term into the fog volume's inject step, so the haze near lava and over a lamp glows. Static emitters leave **no trail**, which is the objection to short-lived lights in the volume ([`volumetrics.md`](volumetrics.md) "Pitfalls"). Lightning keeps its own path (the flash term).                                    | Our compute inject kernel ([`volumetrics.md`](volumetrics.md) "The fog volume")                                                                                                           | `high`, `ultra`: one more term per cell within the emitter's radius in the inject dispatch. `low`, `medium`: the per-fragment evaluator adds a closed-form glow for at most 2 emitters, as [`fog.md`](fog.md) does for flashes       |
| Reflections             | A screen-space reflection ray hits the scene colour, so a lava pixel reflects with no change; the sky-only water tier does not show it. The planar tier (`ultra`) draws the scene again, so emissive materials appear in it, but the reflection pass is a separate render with no `emissive` attachment (`HYPOTHESIS`), so reflected lava does not bloom twice. | `reflector()` or our march ([`reflections.md`](reflections.md))                                                                                                                           | Free on the screen-space and planar tiers. Not on sky-only                                                                                                                                                                           |
| Water and other liquids | The water surface sees an emissive neighbour through reflection (above) and through the pool lights it takes (`DynamicLighting`, cap 4, [`lighting-shadows.md`](lighting-shadows.md)). A **lava or acid liquid is itself the emitter**, and `water.md` covers `OceanWater` only (no lava, magma or acid hit in the Modern pages).                               | The water module ([`water.md`](water.md))                                                                                                                                                 | A lava surface skips refraction, depth absorption and foam: cheaper than water. Its flow and distortion come from the `WaterBlock` fields                                                                                            |
| Terrain and statics lit | The sun and ambient do not light an emissive texel; the emissive term is added after. Where a self-illuminated texel sits in a lit, shadowed texture, shadow and AO must not darken it.                                                                                                                                                                         | AO scales the indirect term only (`builtinAOContext`); emissive is added after the lighting model (`NodeMaterial.js:1119`), so it is already exempt                                       | None                                                                                                                                                                                                                                 |

### Pitfalls found by reading the source

1. **The attachment is unfogged.** `emissive` is the property before `setupFog`, so a distant lava field blooms at full
   strength through thick fog. Proposal: write `emissive x fog transmittance` into the attachment with a custom `mrt`
   node (the port's fog node is `renderer/world-fog.ts` in Classic, the layer list in Modern, [`fog.md`](fog.md)).
2. **Unlit materials write zero** (above). The Modern shape and particle materials need an `emissiveNode`, or the `mrt`
   entry must read the unlit colour. This changes Modern materials only; Classic's `unlit` materials are untouched.
3. **Additive particles are composited outside the scene pass.** `render-kit/stack/features/additive-pass.ts` (ADR 0022) draws them into
   their own half-float target and composites `L(min(1, E(scene) + S))` afterwards, so their light never enters the MRT
   attachment. A glowing particle is bloom input only if the pass adds its target `S` (scaled) to the bloom input.
   Open question 4.
4. **Additive does not mean glowing.** The original draws smoke additively (`useInvAlpha = "0"`). A grey additive puff
   is not a light source; making every additive pixel bloom turns smoke into fog lamps. The decision is per datablock
   (table below), never per blend mode.
5. **The encoded-domain blend.** Classic blends encoded bytes (ADR 0022); Modern's emissive is linear HDR above 1.0.
   The two never share a frame (the preset decides), so there is no conversion, but a ported colour ramp is read as a
   linear radiance, not an encoded one, in Modern: a value to check in the pass.
6. **Temporal AA.** Bloom reads the emissive attachment before the resolve ([`frame.md`](frame.md) steps 9 and 10): a
   thin bright detail (a spark, a lightning bolt) shimmers in it. `HYPOTHESIS`; the pass checks it with a still camera.

## Inventory of candidate sources

Evidence is the original's scripts (`script:` = `work/scripts/decompiled/base/`), the missions
(`work/scripts/decompiled/base/data/missions/`), the converted shapes (flags read from `work/converted/data/shapes/**/*.glb`
`extras.dtsFlagNames`, which the converter copies from the DTS material flags, [`research/asset-formats.md`](../research/asset-formats.md)),
the textures in `work/assets/data/`, and existing research pages. "Classic today" names the port's file where it draws
the thing. The port loads `world_1` and is bringing up `iceland` (T-189, T-195, T-197); every other map is not yet in the
port, so a candidate on those maps has no Classic file. **Owner descriptions are not evidence in this table.**

### Glowing terrain and liquids

| Source                                   | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Classic today                 | Candidate                                                                                                                 |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Lava pools, `world_4`                    | `world_4.mis:515-546` `WaterBlock(Magma_1)` (2048 x 2048, z 90) and `:547-575` `Magma_2` (128 x 128 at z 221.5): `liquidType = "Lava"`, `surfaceTexture = "~/data/textures/lavapool"`, `surfaceOpacity 1`, `envMapIntensity 0`. `lavapool.png` is orange and yellow flecks on dark (`work/assets/data/textures/lavapool.png`). `Lava` is a stock liquid type (`vendor/tge14/$HWNDPARENT/engine/terrain/waterBlock.cc:697`). `script:server/game.cs:596` and `:892` give it damage rules. | None: `world_4` is not loaded | Yes. The strongest source in the game; no Modern page covers a lava surface                                               |
| Hot rock terrain, `world_4`              | `world_4.ter` lists `base/data/terrains/hotrock` (and `sand2`, `rock`) in its material script (strings in `work/assets/data/missions/world_4.ter`); `world_4.mis:61` `detailTexture = "~/data/terrains/lavadetail"`. `hotrock.png` is bright orange veins on near-black rock (`work/assets/data/terrains/hotrock.png`).                                                                                                                                                                  | None                          | Yes, as an **emissive mask on the terrain texture** (the veins), if the terrain blend lets one layer carry it. Question 1 |
| Acid pools, `world_5` and `metalworld_2` | Both name a `WaterBlock(Acid)` with `surfaceTexture = "~/data/textures/water_green"` and `liquidType = "OceanWater"` (`world_5.mis:530-538`, `metalworld_2.mis:297-305`); `AcidSmoke` is green additive smoke (`script:server/chimneyfire.cs`, colour `0 1 0 0.1`). The name says acid; the data does not say it glows.                                                                                                                                                                  | None                          | `HYPOTHESIS`; ask the owner. The texture is a green water, not a glow                                                     |
| Swamp and Islands water                  | `water_brown`, `water2`, `OceanWater` (`swamp.mis:1156-1164`, `Islands.mis:311-319`)                                                                                                                                                                                                                                                                                                                                                                                                     | Water module                  | No                                                                                                                        |
| Ice crack, `iceland`                     | `iceland.ter` lists `base/data/textures/icecrack`                                                                                                                                                                                                                                                                                                                                                                                                                                        | Terrain                       | No (a texture detail; no glow evidence)                                                                                   |

### Lights placed on maps

| Source                              | Evidence                                                                                                                                                                                                                                                                                                                                                 | Classic today                                                           | Candidate                                                                                                   |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `sgUniversalStaticLight`, `world_2` | One object `light` at `-505.593 -177.913 167.321` with only `Enable`, `IconSize`, `ParticleColorAttenuation` (`world_2.mis:893-900`): no colour, radius or datablock is in the mission. Synapse's lighting pack bakes such lights (`research/engine-version.md`).                                                                                        | None (`world_2` not loaded)                                             | `HYPOTHESIS`: baked into lightmaps, so no run-time emitter. Question 2                                      |
| Interiors with baked light          | `InteriorInstance` on `deadcolony` (8), `metalworld_2` (5), `world_2` (1): `bda`, `bdb`, `bdc`, `bdd`, `pier`, `platform`, `spacemap.dif` (`interiorFile` lines in the missions). Interior lightmaps and any light entities in the `.dif` are unread.                                                                                                    | None                                                                    | Open. Needs a read of the `.dif` light and material data before any decision (`research/asset-formats.md`)  |
| `fxSunLight` flare                  | Six maps place one `fxSunLight` (`deadcolony`, `iceland`, `Islands`, `world_1`, `world_3`, `world_4`; `world_1.mis:821`, `world_4.mis:312-337`): `corona` bitmap, `Brightness 0.7`, `FlareSize 0.7`, `BlendMode 0` (`GL_SRC_ALPHA, GL_ONE`). Stock `fxSunLight.cc`, binary `bin:0x5004e0` ([`research/scene-objects.md`](../research/scene-objects.md)). | `scenes/match/world/sun-flare.ts`, rules in `packages/movie` `flare.rs` | Yes, as bloom input only: it is a lens flare, not a light. The Modern sky draws its own sun disc (ADR 0025) |
| `outdoorflash` panels               | Two `StaticShape`s on nine maps (all but `deadcolony`; `world_1.mis:1098`, `:1129`): `outdoor.dts`, materials `fx_base` (self-illuminated, translucent), `fxscan` and `ray_01` (additive, self-illuminated), `advertise` (additive) (flags from `outdoor.glb`). Animated `ambient` sequence.                                                             | `scenes/match/world/match-scene-objects.ts`                             | Yes: the light rays and scan lines. Whether the `advertise` face glows or is just additive: question 3      |
| Dirigible                           | `dirigible.dts` (`DirigibleActorData`, `script:server/fxdata.cs:68-77`); three engine emitters of `DirigibleParticle`, additive grey to blue (`colors` `0 0 0 1`, `0.3 0.3 0.3 0.5`, `0.3 0.3 0.8 0.1`, `fxdata.cs:40-66`). No glow in the shape's materials.                                                                                            | `render-kit/effects/smoke-trail.ts`                                     | No (smoke; the same kind as the SingleCannon trail). `HYPOTHESIS` that the exhaust needs nothing            |
| Terrain, statics (`TSStatic`)       | The converted shapes' materials list no self-illumination or additive flag: `woodbridge`, `moai`, `alientree`, `ribon`, `skull`, `column`, `palmtree`, `ironbridge`, `pipe1`, `reserv`, `station_*`, `steelship*`, `tomb*`, `tree` (scan of `work/converted/data/shapes/scene`).                                                                         | `renderer/match-statics.ts`                                             | No                                                                                                          |

### Projectiles, explosions, trails

| Source                       | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                               | Classic today                                                                               | Candidate                                                                                                  |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Projectile core, six weapons | Self-illuminated opaque materials: `blue` (SingleCannon), `yellow` (MachineGun), `purple` (GrenadeLauncher), flags 99; `lenz` quad (additive, translucent, flags 79) on those and on AssaultRifle, LightRocketLauncher and RocketLauncher (`work/converted/data/shapes/weapons/*/projectile.glb`; SingleCannon in [`research/singlecannon-effects.md`](../research/singlecannon-effects.md))                                           | `scenes/match/singlecannon-effects.ts`, `render-kit/shapes/node-materials.ts` (unlit)       | Yes. Core and flare are the clearest "projectile is emissive" case in the data                             |
| Projectile light             | `script:server/weapons/*.cs` (29 files, 28 `datablock ProjectileData` matches): 30 `lightColor = "0.5 0.5 0.25"` lines (26 with `lightRadius 4`, 4 with `10`, for example `dualcannon.cs:104`) and 30 `waterLightColor = "0 0.5 0.5"` lines; the 30 against 28 is not reconciled. SingleCannon: `hasLight 1`, radius 4 (`singlecannon.cs:84-114`)                                                                                      | A `PointLight`, intensity lever `effects.lightGain` (`effects-params.ts:24`)                | Yes: a pool light; already in M-11. The emissive pass only checks its colour agrees with the core's colour |
| Explosion light              | `lightStartRadius 6`, `lightEndRadius 3`, colour `0.5 0.5 0` to `0 0 0` on 19 `lightStartColor` lines, `0 0.5 0.5` on 27 (water explosions) (`script:server/weapons/*.cs`, `fx/*.cs`), `singlecannon.cs:16-52`                                                                                                                                                                                                                         | A `PointLight` per explosion                                                                | Yes: pool light with the datablock's ramp                                                                  |
| Shockwave disc               | `shockwave.dts`: `selfIlluminating, translucent` (`work/converted/data/shapes/particles/shockwave.glb`); `sphere.dts` the same (booby trap, [`research/death-effects.md`](../research/death-effects.md))                                                                                                                                                                                                                               | `render-kit/effects/effect-shapes.ts`                                                       | Yes, bloom only (a fast expanding ring; it should not light the ground)                                    |
| Fire and spark particles     | `WeaponExplosionFire2` (`fire1`, additive, `0.8 0.4 0 0.8` to `0.2 0 0 0.8`), `WeaponExplosionSparks1` (`spark`, additive), debris `WeaponDebrisSparkEmitter1` (`fire`, `0.8 0.2 0 1`) (`script:server/fxdata.cs`; [`research/singlecannon-effects.md`](../research/singlecannon-effects.md)). Overall 70 particle datablocks have `useInvAlpha = "0"` and 67 `"1"` (grep over `fxdata.cs`, `fx/`, `weapons/`, `player.cs`, `item.cs`) | `render-kit/effects/particle-layer.ts` through `render-kit/stack/features/additive-pass.ts` | Yes for flame, spark, `explosion` and `fire` textures; per-datablock decision. Pitfalls 3 and 4            |
| Smoke particles              | `smoke4` is additive on 5 datablocks and alpha on 5; `smoke01` additive on 2 and alpha on 11 (count of `textureName` against `useInvAlpha` over `fxdata.cs`, `fx/`, `weapons/`, `chimneyfire.cs`)                                                                                                                                                                                                                                      | `render-kit/effects/particle-layer.ts`                                                      | No (they receive light, they do not emit)                                                                  |
| Weapon muzzle flash          | None in the data: no `stateEmitter` or `stateEmitterNode` in any of the 29 files of `script:server/weapons/`, and the images set only recoil and sequences (`singlecannon.cs:244-330`). The original has no muzzle flash.                                                                                                                                                                                                              | None                                                                                        | No. A Modern muzzle flash would be an invention, not a recovery: out of scope unless the owner asks        |
| `wall` weapon                | `weapons/wall/wall.glb`: `iflMaterial, selfIlluminating` (flags from the converted shape)                                                                                                                                                                                                                                                                                                                                              | None                                                                                        | `HYPOTHESIS` yes; not in the MVP                                                                           |
| Debris trail                 | `WeaponDebrisTrailEmitter2`, `fire1`, `useInvAlpha 1` (alpha, not additive) ([`research/singlecannon-effects.md`](../research/singlecannon-effects.md))                                                                                                                                                                                                                                                                                | `render-kit/effects/particle-layer.ts`                                                      | No                                                                                                         |

### Weather and sky

| Source                | Evidence                                                                                                                                                                                                                                                                                                                                                                         | Classic today                         | Candidate                                                                                                      |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Lightning bolt        | `Lightning(LightBoltz)` on `swamp.mis:1323` and `deadcolony`: `strikesPerMinute 5`, `color 1 1 1`, `fadeColor 0.1 0.1 1`, `strikeTextures lightning.dml`, three frame images (`work/assets/data/environment/lightning1frame1..3.png`). Stock `Lightning::renderObject` blends `GL_SRC_ALPHA, GL_ONE` (`vendor/tge14/$HWNDPARENT/engine/game/fx/lightning.cc:452`).               | None (T-203, open)                    | Yes: the bolt is a bright additive strip, and a flash is the largest emissive event in the game. Follows T-203 |
| Lightning flash light | The flash map, the light buffer's two reserved slots and the fog term are already specified ([`time-of-day-weather.md`](time-of-day-weather.md) section 4.4, [`lighting-shadows.md`](lighting-shadows.md) section 5). Stock `lightning.cc` has no ambient-light or screen-flash code (grep for "flash" finds none), so the flash light is Modern's, `HYPOTHESIS` for the binary. | None                                  | Already covered; this pass only checks the bolt's emissive and the flash light use one colour and envelope     |
| Rain                  | `HeavyRain`, alpha-blended (`SRC_ALPHA, ONE_MINUS_SRC_ALPHA`, `scenes/match/world/precipitation.ts`)                                                                                                                                                                                                                                                                             | `scenes/match/world/precipitation.ts` | No                                                                                                             |
| Sun disc and stars    | Modern sky (ADR 0025), not original data                                                                                                                                                                                                                                                                                                                                         | Sky                                   | Owned by the sky page; the sun disc is an emissive input to bloom there                                        |

### Smoke and glow emitters placed on maps

| Source                                 | Evidence                                                                                                                                                                                | Classic today | Candidate                                                                                             |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ----------------------------------------------------------------------------------------------------- |
| `VolcanoSmoke`, `MagmaSmoke`           | `world_4.mis` `volcano_smoke` (`:567`) and two `MagmaSmoke` nodes: additive, colour `1 0.2 0.2 0.26` to `0` (red), sizes 30 to 50 m, lifetime 7 s (`script:server/chimneyfire.cs:1-75`) | None          | Yes, `HYPOTHESIS`: a red additive plume over lava reads as glow, tinted by the lava below. Question 1 |
| `swampSmoke`, `ExaustSmoke`, `Bubbles` | Grey, blue and white additive puffs on `swamp`, `metalworld_2`, `world_5`, `world_2`, `world_3` (`chimneyfire.cs`; mission `ParticleEmitterNode`s)                                      | None          | No (smoke, exhaust: the exhaust under Dirigible above)                                                |
| `RealFire*`, `ChimneyFire*`            | Defined (`chimneyfire.cs`, `RealFireParticle`, `ChimneyFire1`) but no mission places them (no match in the ten `.mis`)                                                                  | None          | No data to place; skip                                                                                |

### Items and markers

| Source                                                | Evidence                                                                                                                                                                                                                                                                                                                                                                         | Classic today                                                                                                            | Candidate                                                                                                                                                                                                |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Field items                                           | `BoobyTrap`, `DoubleDamage`, `HealthPack`: `lightType = "PulsingLight"`, `lightColor 1.0 0.0 0.0`, `lightRadius 3`, `LightTime 500` (`script:server/item.cs:185-188`, `:253`, `:287`); stock `Item::registerLights` pulses `0.5 + 0.5 sin(pi t / lightTime)` (`vendor/tge14/$HWNDPARENT/engine/game/item.cc:255-273`). The shape `itempack_g2` has no self-illuminated material. | The shape (`renderer/match-model.ts` `loadItemModel`); **no light**: `lightType` is not read anywhere in `apps/game/src` | Yes: a small pulsing red pool light. Classic gap too: no code in `apps/game/src` reads `lightType`. `HYPOTHESIS` that the original draws it (stock registers it, `item.cc:255`; the binary is unchecked) |
| Mission-area wire wall (`wire.png`)                   | `MissionArea.Texture` (`mission-area-wall.ts`, `bin:0x497cc0`), alpha-blended green wire lines within 40 units of the eye                                                                                                                                                                                                                                                        | `render-kit/world/mission-area-wall.ts`                                                                                  | Yes (owner 2026-11-21): bloom only (`markEmittedColour`, linear texel times alpha times `missionAreaWall.emissiveGain`, times `emissive.gain`); never casts shadows (`SHADOWLESS`)                       |
| Spawn marker, wind arrow, trajectory dots, footprints | `octahedron` is editor-only; `windarrow` is a HUD view; the dots are alpha-blended (`scenes/match/hud/trajectory-aid.ts`); footprints are decals (`render-kit/effects/decals.ts`)                                                                                                                                                                                                | Various                                                                                                                  | No (HUD or alpha-blended; no glow evidence)                                                                                                                                                              |

### What the inventory does not cover

The inventory is built from `world_1`'s datablocks, the weapons' scripts and a scan of the converted shapes. Not yet
read: every other weapon's own shapes (`weapon.dts`) and debris, bot shapes with lights or lamps, the interiors, the
other maps' scenery (a placed `TSStatic` whose DTS carries a self-illuminated sub-mesh), and the `.ifl` animated
materials. The pass (below) starts by making this scan exhaustive and mechanical.

## The emissive pass

Run once when Modern is implemented, before the GI and local-light tasks wire emitters in (it feeds M-11, M-14, M-10
and M-20). It is a task, not a sketch of one: the steps and the oracle are what a worker follows.

1. **Enumerate by machine, not by eye.** A test-time scan (a tool under `tooling/`, Rust, INV-STRUCTURE-006) lists every
   candidate class in the data: DTS materials with `SelfIlluminating`, `Additive` or `Translucent` flags (all shapes under
   `work/assets/data/shapes`, every map's `TSStatic`/`StaticShape` shapes); `ProjectileData.hasLight`,
   `ExplosionData.light*`, `ItemData.lightType`; `WaterBlock.liquidType` other than `OceanWater`; `ParticleData` with
   `useInvAlpha = 0` and their emitters; `Lightning`, `fxSunLight`, `sgUniversalStaticLight` and interior light
   entities per mission. The output is a table of `source, class, evidence path:line, maps`.
2. **Decide each row once**, recorded as content (JSON, INV-DATA-001) beside the preset: `emits` (yes or no), and for a
   yes the _consumers_ it feeds (bloom, probe GI, local light, fog, reflection) and the _source of its colour_ (a
   material's albedo, a texture, a datablock colour or ramp). The decision cites its evidence.
3. **Derive, never paint.** A colour or mask comes from the data: a self-illuminated material's emissive colour is its
   albedo texture; `lightColor`, `lightRadius`, ramps and `LightTime` come from the datablock; a terrain mask is a pure
   function of the layer's texels (for example, luminance above a recorded threshold on `hotrock.png`) built at load.
   What the data cannot give (the HDR gain, the bloom threshold, the fog glow strength) is a look value with a lever
   and a stated starting point (a proposal), never presented as an original value.
4. **Wire the consumers' inputs** the owning tasks need: per-shape average emissive (probes), a terrain emissive mip,
   the static emitter list (local lights, fog), the `mrt` entry that writes fogged emissive (pitfalls 1 and 2), and the
   additive pass's contribution to bloom (pitfall 3).
5. **Check each consumer's tier cost** against its budget ([`frame.md`](frame.md), "GPU budget"); a consumer that does not
   fit is moved up a tier, not tuned down.
6. **Update this page's tables** with every decision (the inventory becomes the record), and the open questions with the
   owner's answers.

### Oracle

PASS when all of the following hold. None edits an existing oracle.

1. **Completeness test.** A parity test, in the style of `scenes/match/world/scene-objects.test.ts` (parse the original's data
   independently, fail when a class is unaccounted for), fails when any row the scan in step 1 produces has no recorded
   decision. A planted new row must fail it (the check bites).
2. **Derived, not painted.** A test recomputes each emissive colour and each datablock light from the data and compares it
   with the preset's content; a value with no source and no `HYPOTHESIS` label fails. Look values are listed as look
   values with levers (INV-LEVERS-001).
3. **Classic is unchanged.** `apps/game/e2e/readback.ts compare` is within 1 LSB before and after; the Classic to Modern to
   Classic memory check passes three times; no emissive module loads in Classic ([`frame.md`](frame.md), "Oracles every
   feature task carries", 1 to 3).
4. **A frame check per consumer** (numeric, inspected by eye once, per the owner's rule on re-blessed frames): the
   emissive attachment's mean luminance over a lava region is positive and over a lava-free region is zero; a floor
   patch a few metres from a lava pool is brighter with GI emission on than off and shifted toward the lava's hue; fog
   near a static emitter is brighter on than off; a distant emissive field blooms less through thick fog than near
   (pitfall 1).
5. **`test:perf`** records each consumer's on-minus-off GPU time per tier, inside the tier's budget.

## Emissive pass as built (T-463)

**Step 1, the scan** (`features/emissive/emissive-scan.ts`, run by its Bun test, never by the app): it reads the
decompiled server scripts (datablocks, parents merged), the ten missions (objects, nested in groups) and the converted
shapes' DTS flags (`extras.dts.dtsFlagNames`), and the `.ter` headers, and lists 209 rows of eleven classes: 19 shape
materials flagged `selfIlluminating` or `additive`, 24 projectile lights (`hasLight 1`), 49 explosion lights, 3 item
lights, 87 additive particles (`useInvAlpha 0`), 4 liquids (every `WaterBlock` by type and texture, so the acid's
`water_green` is a row), 1 lightning, the `fxSunLight` flare, 1 `sgUniversalStaticLight`, 7 interiors and 16 terrain
materials. The inventory's "30 lightColor lines against 28 datablocks" is reconciled: 24 projectile datablocks have
`hasLight 1`. A DTS image list counts once for the material slot bound to the geometry. Its replacement frames share
that slot’s emission decision.

**Step 2, the decisions** (`features/emissive/emissive-decisions.json`, content, one entry per row): `emits`, the
consumers, the colour's source, the levels when limited, the cited evidence, a `hypothesis` where the data is not read
(interior lights, the item light in the binary, the `wall` weapon, `WeaponG2FlameParticle` by its name). Particles: the
`explosion`, `spark`, `flame01`, `flame02`, `fire`, `fire1`, `burst`, `lenz`, `lenz1` textures emit (owner answer 4),
smoke, splash, bubble and `waterblast` do not, and `MagmaSmoke` and `VolcanoSmoke` do (owner answer 1). Lights copy the
datablock values (colour, radius, ramps, pulse time).

**Step 3, derived not painted.** The attachment's self-lit value is the material's own colour (its texture); the lava's
static emitters take the mean linear colour of the `lavapool` texels over a luminance mask of 0.35 (the `lights` scene
reads it at load: 1,704 of 65,536 texels, colour `(0.874, 0.346, 0.008)`); the item, projectile and explosion lights
come from the decisions, which the test re-reads from the scripts. The look values are levers: `emissive.gain` (1),
`emissive.lavaGain` (4).

**Step 4, the inputs wired.**

- **The attachment** (`features/emissive/emissive-output.ts`, the scene pass's MRT `emissive` entry, built per
  material): a lit material's `emissive` property as before; a self-lit material (a converted shape material with the
  `selfIlluminating` or `additive` flag, or one marked by `markSelfLit`, the lava) writes its own colour times its mark
  and `emissive.gain` (pitfall 2); under the Modern layer fog the value is times the fog's transmittance at the fragment
  (`world-fog-layers-node.ts` `layerFogTransmittance`, pitfall 1). The value carries the material's alpha and the
  attachment blends with the material's own blending (`setBlendMode('emissive', MaterialBlending)`): an MRT entry other
  than `output` defaults to no blending in r187 (`MRTNode.js:123`), so a translucent or additive emitter overwrote what
  lay behind it in flat quads (seen on `world_4`, T-463). It exists only while Bloom intensity is above 0, so Classic
  draws nothing new.
- **Particles in bloom** (pitfall 3): the particle layers whose datablock emits into bloom
  (`emissive-decisions.ts` `particleFeedsBloom`, by datablock name: the `particle:*` rows, owner answers 1 and 4) carry
  their linear colour as an emitted colour (`particle-layer.ts` `emits`, `emissive-output.ts` `markEmittedColour`),
  since their drawn colour is the encoded value the original blends. In the scene pass they write it to the `emissive`
  attachment; in the exact additive pass (ADR 0022), which draws them outside the scene pass, the pass writes an
  `emissive` attachment of its own while bloom is on (`additive-pass.ts` `setEmissive`), and bloom blurs the sum of
  the two (`bloom.ts` `BloomContext.emissive`, `pipeline.ts` `setFeatures`). The frame view `particleEmissive` shows the
  second one. Measured on `world_4`'s `emitter` pose (`work/t-463/fix/w4-emitter-pe2.png`, gain 4): the red
  `MagmaSmoke` and `VolcanoSmoke` plumes, red 87 to 145 of 255 over the view; `emissive.gain` 0 gives 0.
- **The static emitters** (`pipeline.localLights.setStatics`, read every frame): fixed lights in the local lights' own
  budget ([`lighting-shadows.md`](lighting-shadows.md#local-lights-as-built-t-463)), placed at load by
  `static-emitters.ts` from the decisions whose consumers include `local-light` and that record a `glow`: a grid over
  each `liquid:Lava` block where its surface is above the terrain, and over the `hotrock` layer where it covers the
  ground (the row's consumers now include `local-light`, T-463). The `glow` (mean linear colour of the texels over a
  0.35 luminance mask, and their share) is recorded in the decision and recomputed from `lavapool.png` and
  `hotrock.png` by `static-emitters.test.ts`. Published for probe GI and the fog volume as `pipeline.localLights.statics()`, with the
  light buffer as the frame input `localLights`.
- **Local lights** from the effects (projectile, every live explosion) and the field items (`sharedItemLight`: the three
  `item-light` rows agree, so the frame needs no datablock name; stock `Item::registerLights` pulse).

**Not built** (each needs its owner or a decision):

- `world_4`: the lava surface's own glow in bloom is T-461's (liquids); the `hotrock` veins in bloom need the terrain
  material (`packages/terrain-view`, outside this milestone's write paths) to carry a per-layer emissive term. The
  static lights of both are built.
- The SingleCannon explosion's particles in the bloom input are not seen on a frame (the `world_4` sink's explosion was
  not in view at the poses tried); the plumes are.
- The look of a dense red plume at Bloom intensity 1 (the `world_4` `emitter` pose, inside a plume, washes the frame
  toward white) is a tuning question for T-466 (`emissive.gain`, `bloom.*`).
- The acid's emission is pending. The outdoor panel uses [Shadow quality](#outdoor-panel).
- Probe GI (T-464) and the fog in-scatter (T-462): their inputs are published, nothing consumes them.
- Oracle 3 (Classic readback, memory three times) and oracle 5 (`test:perf`) are left to the batch run; oracle 4 is
  covered for the attachment (lava above the floor, smoke and ground below) by the `lights` scene's check, not for GI,
  fog or the far-field fog falloff.
- T-457's question (an HDR `emissiveNode` on a `MeshStandardNodeMaterial` draws light blue in the real-time model) was
  not reproduced or fixed here.

## Weapons' projectiles and explosions (T-463)

Owner, 2026-11-20: "Make sure that the projectile and its particles are emissive. Also for explosions." Modern only; at
every setting `classic` nothing here is built or read.

**The rows.** The scan (`emissive-scan.ts`) walks the scripts from every `ProjectileData` and `GuidedProjectileData`
through `particleEmitter`, `particleWaterEmitter`, `explosion` and `waterExplosion`, from every `ExplosionData` through
`particleEmitter`, `emitter[0..3]`, `debris` and `subExplosion[0..4]`, and from every `DebrisData` through
`emitters[0..1]`, to the `ParticleData` of each emitter's `particles`. Four classes: `projectile:` (30: the 28 weapon
images' projectiles and the two flak sub-projectiles, each row naming the weapons that fire it), `explosion:` (108),
`debris:` (10) and `effect-particle:` (38, whatever their blend). Every one is decided to emit; the completeness test
fails on a new source without a decision (`emissive-decisions.test.ts`). The decisions were generated by rule from the
scan (`work/t-463/gen/gen-weapon-decisions.test.ts`) and are content:

- **Projectile:** consumers bloom and local light; the light is the datablock's `lightColor` and `lightRadius`
  (`waterLightColor` recorded too), for `hasLight 1` and, as a Modern addition, `hasLight 0` (the flak cannons).
- **Explosion:** consumers bloom and local light; the light is the datablock's ramp (`lightStartColor` to
  `lightEndColor`, `lightStartRadius` to `lightEndRadius`, over `lifetimeMS`) where it has one, else a flash of its first
  particle's `colors[0]` fading to zero over `lifetimeMS` at the `localLights.flashRadius` look value (6). A missing
  `lifetimeMS` is the stock default 1000 ms (`HYPOTHESIS`, labelled per row).
- **Effect particle:** `gainClass` from its datablock (`emissive-scan.ts` `gainClassOf`, pinned by the test against the
  colour keys re-read from the script): `trail` for a particle of a projectile's own `particleEmitter`; `fire` when a
  colour key is saturated and bright (saturation at least 0.6, largest channel at least 0.5); `smoke` otherwise (grey,
  dust, vapour). The scan reads `colors["0"]`-style keys and `emitter["0"]` since round 2 (before, the quoted index was
  dropped: no colour key and no explosion `emitter[n]` was read, so every flash was white and 81 particles were missed);
  119 effect particles: 45 fire, 61 smoke, 13 trail.

**The paths.** The port draws SingleCannon's projectile, trail and explosions (T-150) and every other weapon's
projectile as a plain ball with no explosion; each gets what exists of it:

- Projectile and explosion shapes (`effect-shapes.ts` `unlitEffectMaterial`, the plain ball in `scene.ts`) carry the
  `effect` self-lit mark: their own colour into the `emissive` attachment at `emissive.effectGain`. The mark is a class
  name, which survives `Material.clone()` (a node in `userData` did not: `clone` copies it through JSON, and the
  attachment's build failed with `bNode.getNodeType is not a function`).
- Particle layers take their datablock's class (`particleEmissionOf`): `fire`, `trail`, `smoke` from the effect rows;
  `plume` for the other emitting particles (world emitters). In the scene pass their linear colour times the class's
  gain, divided by the emitter's expected overdraw (the square root of the particle lifetime over the ejection period,
  1 to 16), reaches the `emissive` attachment. In the exact additive pass (ADR 0022) the bloom input is derived from the
  pass's own sum (`additive-pass.ts` `bloomInput`: its linear light over `emissive.additiveThreshold`, times
  `additiveGain`), with no second target.
- Modern draws a smoke particle at `emissive.smokeSceneGain` of its colour, so smoke stays darker than the fire.
- **The composite (T-517 Part G, `additive-composite.ts`).** Modern adds to the unclamped linear HDR scene the light
  the original's per-channel clip gives the particles, `L(min(1, d + S)) - L(d)` with `d` the encoded clamped scene,
  so a dense stack has the original's hues: a white core where every channel clips and the authored colour at the edge
  (the bolt trail's pale-blue rim, an explosion's orange fire round a white core). Where every channel of `d + S` is past
  1, a neutral lift of up to `emissive.additiveCore` (1.5) fades in over the next half unit (`CORE_SPAN`), so the core
  reads white through Khronos PBR Neutral's shoulder; nothing else is lifted. The scene term is never clamped (a value
  above 1 reaches the curve unchanged; `additive-composite.test.ts`). T-463's hue-kept knee (`additiveKnee`) is gone: it
  held a dense blue stack's chroma at full strength, which read as a lavender veil over a wide area
  (`work/look-pass/validate/fx-world_5.jpg`). Classic (every setting `classic`) keeps the original's `min(1, d + S)`
  exactly.
- **The bloom input of the sum** is the clipped sum's linear light weighted by how white it is (its smallest channel
  from 0.6 to 1), so only the white core glows, tightly; a coloured skirt feeds no bloom and cannot tint the frame.
- Lights: SingleCannon's projectile and explosions submit their datablock lights (T-463 attempt 1); every other weapon's
  ball submits its projectile light (`driver.ts`), and its impact starts its explosion's light
  (`scenes/match/explosion-flashes.ts`, 16 fixed slots, from the tick's `explosion` event).
- They are unlit (`MeshBasicNodeMaterial`), so sun and ambient never darken them; under the Modern fog their emission is
  multiplied by the fog's transmittance (pitfall 1).
- The bloom input passes a soft knee, `x / (1 + luminance(x) / emissive.knee)`, so a pile of emitters approaches a
  ceiling instead of washing the frame white.
- The additive pass draws once per pipeline render (`markFresh`): bloom's quads read it, and three.js drew the pass
  again for each of them (measured: two draws a frame).
- Cost, world_1 sink `fx` pose with the held trail (worst case), 2560x1440: the additive pass's emissive MRT (attempt 3)
  took the frame from 2.07 to 6.06 ms at bloom 1; with the bloom input derived from the sum the additive pass is 1.1 to
  2.2 ms at every bloom level (it varies with the explosion's phase) and bloom adds its own 0.17 ms
  (`work/t-463/weapons/mixes4/`).
- **Half resolution (T-450 final validator).** With every setting at its highest level and the sink's effects on, the
  additive pass was the frame's costliest (1.8 to 3.4 ms at 2560x1440: world_1, swamp, metalworld_2, iceland;
  `work/t-450/fix-b/fx1/`). While the particles fade against the pre-pass depth (`particles.halfAdditive()`: Particle
  quality `high` and up; the dev lever `particles.fullResAdditive` keeps it whole for an A/B), the pass draws at half the scene pass's resolution with no depth attachment and no
  multisampling (`additive.setHalf`, set by the pipeline each frame): additive sums are order-independent and the layers
  write no depth, and an occluded fragment's soft fade is 0, so it adds nothing. The composite and the bloom input read
  the half-resolution sum filtered. Classic never turns it on: its sum stays the original's exact full-resolution
  `min(1, d + S)`.

**Gains** (`emissive` levers, look values for the look agent to balance): `gain` 1, `effectGain` 1.2, `trailGain` 0.6,
`smokeGain` 0, `smokeSceneGain` 0.45, `plumeGain` 0.3, `additiveCore` 1.5, `additiveThreshold` 0.25, `additiveGain` 2,
`knee` 8, `lavaGain` 4; `localLights.flashRadius` 6.

**Against bloom's threshold (T-517).** Bloom now cuts its input with a soft threshold near display white (0.9 linear,
[`lens-effects.md`](lens-effects.md#bloom-as-an-accent-t-517)), so these gains decide what clears it: a self-lit texel at
`gain` 1 reaches the threshold only where it is near white and glows faintly inside its own outline; an additive core
(linear light near 1, over `additiveThreshold` 0.25, times `additiveGain` 2) clears it with a tight glow while the
sprites' skirts stay under it; the soft `knee` 8 keeps a single core above the threshold and still bounds a pile.

**Validation scene.** Every sink holds a static projectile and a looping explosion (`sink-fx.ts`,
[`validation.md`](../specs/game/scenes/validation.md#the-kitchen-sink-scene)), framed by the `fx` pose.

## Parameters

| Parameter                 | Kind                                  | Start                                          | Notes                                                              |
| ------------------------- | ------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------ |
| `emissive.gain`           | look value (lever)                    | `HYPOTHESIS`: 1 for self-illuminated materials | The HDR scale of an LDR texel; the one number the data cannot give |
| `emissive.fogged`         | rule, not a parameter                 | on                                             | Pitfall 1                                                          |
| per-source consumer flags | content (JSON)                        | from the pass's decisions                      | Which of bloom, GI, light, fog, reflection each source feeds       |
| `emissive.giGain`         | look value (lever)                    | follows `gain`                                 | How much emitted radiance a probe hit adds                         |
| Static emitter budget     | tier value (shares `lights.maxLocal`) | decided in the pass                            | [`quality-tiers.md`](quality-tiers.md) lights table                |

Emissive adds no new setting: each consumer follows the setting that owns it (Effects for bloom, Global illumination
for probes, Local lights, Fog and volumetrics, Reflections).

## Owner answers (2026-11-11)

1. **Lava on `world_4`:** yes. The lava pools and the `hotrock` veins glow, and the red `MagmaSmoke` and `VolcanoSmoke`
   plumes may bloom. Colours and masks still come from the data (the pass, step 3).
2. **Baked lights** (`world_2`'s `sgUniversalStaticLight`, the interiors' lights): the owner asked for what performs
   best. Decision: read them from the data once at load and bake them into the static lighting (lightmap and GI probes);
   no per-frame light for a static source. (2026-11-14: "baked" now means at load and on each lighting change event,
   entries 13 and 16 of [`lighting-rebakes.md`](lighting-rebakes.md); a static source still costs nothing per frame.) A static light costs nothing per frame this way, where a runtime light costs
   every frame at every tier. Only short-lived sources (projectiles, explosions, lightning, item pulses) use pool lights.
3. **`outdoorflash` `advertise` panel and the acid pools:** they glow at High and Ultra; at Low and Medium they stay
   additive and green with no emissive output (a per-tier setting, for performance).
4. **Particles:** flame, spark, explosion and fire particles may bloom; smoke does not.
5. **Item `PulsingLight`:** if the original engine draws it, it is a Classic fidelity task; if not, Modern only. Filed
   as [T-222](../tasks/open/T-222-item-pulsing-light.md), which checks the binary first.
6. **Muzzle flash:** not now. Recorded as a later idea: the original has none (no `stateEmitter` in any weapon), so a
   Modern muzzle flash would be an addition, not a port, and needs an owner decision before any task.

## Outdoor panel

The Green Land Studios panel uses the `advertise` material in `outdoor.dts`. At High and Ultra Shadow quality it
feeds selective bloom and contributes one restrained local light per placement through the Modern local-light buffer.
The light sits at the face's world-space centre. Its green colour comes from the alpha-weighted linear RGB of
`advertise.png`. Because a billboard is a self-lit sign rather than a floodlight (T-517 Part F), its cutoff is `0.55`
of the face diagonal (`shapeEmitterOf`) and its intensity is `2 x share` (independent of face area, so a 45 m sign
does not tint characters or terrain across the map), and `isSignEmitter` excludes `shape-material:*` signs from the
fog volume's `volumeLamps` list so they never light the horizon haze wider than the sign itself.

The opaque `checkpoints` mesh casts the panel's sun shadow. The translucent face, scan line, and side rays render
with their existing materials and animation. These surfaces are excluded from shadow passes. The moving
`ray_01` and `fxscan` materials are also excluded from the bloom attachment so their phase does not change the
screen-space halo over the terrain. The panel face still feeds bloom.

## Covers

- `apps/game/src/render-kit/stack/features/emissive/emissive-scan.ts` the scan (step 1)
- `apps/game/src/render-kit/stack/features/emissive/emissive-decisions.json` the decisions (step 2), with the glows
- `apps/game/src/render-kit/stack/features/emissive/emissive-decisions.ts` reading them: item lights, levels, glows,
  `particleFeedsBloom`
- `apps/game/src/render-kit/stack/features/emissive/emissive-output.ts` the attachment's entry, the self-lit and
  emitted-colour marks and the `emissive` levers
- `apps/game/src/render-kit/stack/features/scene-pass.ts` the MRT `emissive` entry and its blending
- `apps/game/src/render-kit/stack/features/additive-pass.ts` the particles' `emissive` attachment and the white-core bloom input
- `apps/game/src/render-kit/stack/features/additive-composite.ts` the Modern composite of the additive sum (T-517 Part G)
- `apps/game/src/render-kit/stack/features/bloom.ts` bloom over the summed emissive input
- `apps/game/src/render-kit/effects/particle-layer.ts` the emitting layers' colour
- `apps/game/src/render-kit/stack/world-fog-layers-node.ts` `layerFogTransmittance`, `isLayerFogNode`
- `apps/game/src/render-kit/stack/features/local-lights/static-emitters.ts` the glows and the static emitters
- `apps/game/src/render-kit/effects/effect-shapes.ts` the effect shapes' self-lit mark
- `apps/game/src/scenes/match/explosion-flashes.ts` every other weapon's explosion light
- `apps/game/src/scenes/match/driver.ts` every other weapon's projectile light
