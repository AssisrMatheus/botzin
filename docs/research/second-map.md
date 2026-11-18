# The second map: `iceland.mis` (T-189 phase 1)

> **Status:** Plan (nothing implemented). Every line number is from `work/scripts/decompiled/base/data/missions/iceland.mis`
> (`I:`) or `world_1.mis` (`W:`); code lines are the working tree of 2026-11-09.

## How the original picks the mission

`MissionList` is built in `base/main.cs:505-528` from `*/missions/*.mis`; `base/missionList.cs:74-83` is the iceland entry
(`dbIndex 8`, `num 7`, `file = "base/data/missions/iceland.mis"`). The lobby sets `$Game::Mission = MissionList.getObject(n)`
(`server/gamelobby.cs:3`) and `loadMission($Game::Mission.file, "1")` (`gamelobby.cs:371`, `server/missionLoad.cs:2`).
So the map is the mission file chosen by the room (map field); the port's equivalent is `setup.mapId` (the mission stem).

## Where `world_1` is hard-wired today

Sim (`packages/sim`): already data-driven. `ffi.rs:185` does `pack.maps.get(&document.map_id)`; the terrain bytes and the
content pack are inputs (`ffi.rs:168-198`, `TerrainWorld::from_content`, `terrain_world.rs:80-87`). Every `world_1` hit in
`packages/sim/src` outside `tests/` is a doc comment. Tests use `maps["world_1"]` (fine, kept).

Content tooling (the real hard-wiring):

- `tooling/content-import/src/lib.rs:49` `MVP_MAPS = ["world_1"]`; `mission.rs:142-149` `mission_path` accepts only `world_1`;
  `sources.rs:23` lists only `world_1.mis`. Output `packages/game-schema/fixtures/content.mvp.json` (`maps.world_1`).
- `tooling/asset-pack/src/lib.rs:39` `MISSION` and `:131-135` (`/maps/world_1/statics`), `cli.rs:33,39`, `plan.rs:49`: the asset
  list roots at one mission; `lighting.rs` decodes a world_1 `.ml` (T-195: and iceland's, the same layout).
- `tooling/sim-derive` (`cli.rs:22,68`, `record.rs:25`, `synthetic.rs:27-33`): the validator's derived terrain and statics are
  per `--map` with a `world_1` default (INV-NET-010 data; a second map needs its own derived blob).
- `apps/game/astro.config.mjs:8` `MISSION = .../world_1.ter`, `:112` route `/world_1.ter`; `:59` foliage texture;
  `terrains/world_1_light.webp` served via `/__dev/textures/`.

Renderer and app (`apps/game/src`):

- `renderer/match-engine.ts:376` `hotSeatSetup('world_1', seed)` (the only map choice); `:346` `fetchDevBytes('/world_1.ter')`;
  `:218-245` reads `maps.world_1`'s placement (comment only; the lookup takes the setup's id); `:425` `world_1_light.webp`;
  `:435` detail texture; `:497-500` foliage; `:1004` `WORLD_1_VISIBLE_DISTANCE`; `:126,148`.
- `renderer/dev-assets.ts:87-101` (`/world_1.ter`), `renderer/demo-terrain.ts:13` (dev demo, may stay).
- `render-kit/world/world-environment.ts:10-152`: `WORLD_1_SKY`, `_SUN`, `_WATER`, `_EMPTY_SQUARES`, `_SQUARE_SIZE`; its test re-reads
  `world_1.mis`. Users: `environment.ts:24-26,76,165-186`, `world-fog.ts:22-65`, `scene-lighting.ts:48,59`
  (`MATCH_LIGHTING`), `water-depth.ts:7,91`, `dev-inspector.ts:36,582`, `match-scene-objects.ts:47`.
- `render-kit/world/world-foliage.ts` (`WORLD_1_FOLIAGE`, used `foliage.ts:34,91-121`, `foliage-placement.ts:9`).
- `scenes/match/world/world-effects.ts:8` `WORLD_1_SUN_FLARE`, `scenes/match/world/world-scene-objects.ts:7,53` (`WORLD_1_MOVIE`,
  `WORLD_1_STATIC_SHAPES`), `match-scene-objects.ts:50-51,173-331`.
- `scenes/match/hud/nameplate-rules.ts:26` `WORLD_1_VISIBLE_DISTANCE = 500` (same value in iceland, `I:29`; still map data).
- `scenes/match/sim/match-setup.ts:40` takes `mapId` (good); `scenes/match/sim/shape-blob.ts:7`, `renderer/match-statics.ts:99,320` take `mapId`.
- No `?map=` exists; `shell/Game.tsx:58` already parses `bots` and `difficulty` params (add `map` there).

## What `iceland.mis` needs

| Need            | iceland (`I:`)                                                                                                                                                                                     | Differs from world_1                                                                                                                   | Asset state                                                                                                                                                                                                                                                                                                  |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Terrain         | `terrainFile ./iceland.ter` (:63), `squareSize 8` (:64), `position -1024 -1024 0` (:70), `emptySquares` (:65) identical to W:66                                                                    | none                                                                                                                                   | `work/assets/data/missions/iceland.ter` (393639 B, v3, 3 alpha maps; `asset-headers file`): materials `snow`, `snow_rock`, `icecrack` (`terrains` pack has only detail1, dirty, sand, stone). Convert `snow.png`, `snow_rock.png`, `icecrack.png` (present in `work/assets/data/textures`) with `asset-pack` |
| Terrain light   | baked `.ml` cache                                                                                                                                                                                  | new                                                                                                                                    | done (T-195): `iceland_95f9a6e5.ml`, written by the original at the T-185 load, decoded by `asset-pack lighting` to `iceland_light.webp`, equal to the live bitmap                                                                                                                                           |
| Sky             | `Sky` :18-47, `sky_iceland.dml` (:22), 7 entries iceland_01..06 + cloud1, no cloud layers (HYPOTHESIS, as W)                                                                                       | materialList; `windVelocity` (:41); fog volume `300 0 71`, `fogStorm1 1`, fogDistance 300, visible 500, fogColor .82 all equal W:29-35 | `iceland_01..06.png` and `cloud1` in `work/assets/data/skies`; pack has only sky_0N. Needs `sky_iceland.json`                                                                                                                                                                                                |
| Sun             | `Sun` :49-54: azimuth 20, elevation 15, color .8 .8 .9, ambient .4 .4 .4                                                                                                                           | all four values                                                                                                                        | data only                                                                                                                                                                                                                                                                                                    |
| Sun flare       | `fxSunLight` :416-471: same bitmap `corona`, `SunAzimuth 0`, `SunElevation 35`, `LockToRealSun 1`, Brightness .7, FlareSize .7                                                                     | position and angles; W has other values                                                                                                | corona converted                                                                                                                                                                                                                                                                                             |
| Water           | one `WaterBlock(ocean)` :473-509: pos `-208 -416 9.2075`, scale `1024 1024 50`, `OceanWater`, `ShoreDepth 2`, `DepthGradient .5`, `MinAlpha .3`, `envMapTexture fps/data/skies/sunset_0007` (:505) | position, scale, shore depth, gradient, min alpha, env map named (`sky-water.md` notes the missing env map)                            | `water2` converted; `sunset_0007` is a `day_0007.jpg`-like name, HYPOTHESIS, not converted                                                                                                                                                                                                                   |
| Kill volume     | `Trigger(KillTrigger)` :511-518, scale `600 600 66.673`, pos `-316.532 -7.863 -8.5373`, `DeepWater`                                                                                                | values                                                                                                                                 | content-import `kill_volumes` already generic                                                                                                                                                                                                                                                                |
| Spawns          | 20 `SpawnSphere` under `PlayerDropPoints` :72-372 (`SpawnSphereMarker`)                                                                                                                            | W has its own                                                                                                                          | content-import `spawns` generic                                                                                                                                                                                                                                                                              |
| Mission area    | `Area -176 -408 320 320`, `hardCeiling 300`, `bottom 53`, `flightCeiling 300` :9-16                                                                                                                | all                                                                                                                                    | generic                                                                                                                                                                                                                                                                                                      |
| Statics         | 3 `TSStatic` :376-414: `woodbridge2.dts`, 2 x `woodbridge.dts` (rotated)                                                                                                                           | W has 34                                                                                                                               | `woodbridge.dts`, `woodbridge2.dts` and `Woodbridge.png` exist in `work/assets/data/shapes/scene`; **not converted** (`work/converted/data/shapes/scene` has no woodbridge): `dts-to-gltf convert`; collision meshes via `sim-derive`                                                                        |
| Foliage         | `new SimGroup(Foliage);` :374 is empty                                                                                                                                                             | none                                                                                                                                   | nothing to place                                                                                                                                                                                                                                                                                             |
| Interiors/DIF   | none (`grep Interior` empty)                                                                                                                                                                       | none                                                                                                                                   | T-012 is NOT needed                                                                                                                                                                                                                                                                                          |
| Items           | no `Item` objects (field items come from `fieldItems` rules, map independent)                                                                                                                      | none                                                                                                                                   | none                                                                                                                                                                                                                                                                                                         |
| Weather         | `Precipitation(Rainz)` :640-657, `HeavyRain` (`server/environment.cs:1`: `data/environment/rain`, `water_splash`), 1500 drops, box 50x50, no collision                                             | world_1 has none                                                                                                                       | **new renderer feature**; textures under `data/environment` not converted. Position (1140, -1875) is far outside the block, so the box follows the camera (stock `Precipitation`, HYPOTHESIS)                                                                                                                |
| Movie/blimp     | `Movie(dirigible8)` :659-676 (`dirigible8.mv`, `MoviePivot` 76.46 -227.09 59.21, Actor at -175.5 -278.9 114.05, length 1200)                                                                       | W uses `dirigible2.mv`                                                                                                                 | `dirigible8.mv` needs `asset-headers movie` decode; recovered `Actor::advanceTime` rule exists (`scene-objects.md`)                                                                                                                                                                                          |
| Emitters/shapes | 5 `AudioEmitter` (SND_BG, 3 x SND_Wind, SND_Water) + 2 `SND_OUTDOOR`/`outdoorflash` StaticShape :519-740                                                                                           | different set                                                                                                                          | sounds are T-187-adjacent; outdoorflash already handled                                                                                                                                                                                                                                                      |
| Music           | `track base/data/sound/bgm/world_1.ogg` :7                                                                                                                                                         | same as W                                                                                                                              | present                                                                                                                                                                                                                                                                                                      |

## The sim on `iceland` (T-191)

No sim rule changed: `packages/sim/src` is untouched and the sim WASM hash is the T-190 one (`09e4b33c...`). The same
`TerrainWorld`, `StaticsWorld`, spawn and hazard code runs on `maps.iceland`. Oracle tests: `packages/sim/tests/iceland.rs`
(9 tests, `#[ignore]`d, they read `work/`) and `iceland_derives_and_its_replays_validate` in `tooling/sim-derive/src/tests.rs`.

- **Terrain.** `iceland.ter` loads with `maps.iceland.terrain` (`I:63-71`). At all 41 x 41 grid vertices of the mission area
  the ground height equals the file's sample / 32; the area holds the sea floor (0) and hills (above 80); the
  `emptySquares` runs (`I:65`, 19 squares, all outside the area) are holes. Three oblique casts hit points that lie on the
  ground the height query reports, with unit normals that point up.
- **Kill volume and water.** The content equals `I:511-518` and `I:473-476`. The kill box is x `-316.532..283.468`, y
  `-607.863..-7.863`, z `-8.5373..58.1357`; it covers the mission area. The water surface is `59.2075`; the block's
  rectangle (x `-208..816`, y `-416..608`) covers the area.
- **Spawns.** The 20 spheres equal `I:72-372`. Every point `getTerrainLevel` can pick (81 whole offsets per sphere of
  radius 4, `game.cs:613-620`) finds ground under the centre, at least `59.71` (`spawnpoint_16`), so the bot placed 1 unit
  up (`game.cs:1139`) and the bot at rest are out of the kill volume and out of the water. Many spheres stand on the flat
  shore at exactly `60` (raw 1920), `0.79` above the water.
- **Statics.** `Platform_3` (`woodbridge2.dts`) and `bridge_6`, `bridge_5` (`woodbridge.dts`, about 91 degrees about a
  near-vertical axis) load from the original DTS; the platform's top is `67.6744 + 0.5449`; along `y = -187.5` from
  x `-35` to `-1` the world answers with a static everywhere and no step exceeds the bot's `maxStepHeight` (1).
- **Match.** Starts are deterministic over 64 seeds (bots on a team sphere, on the surface plus 1, dry); a 4000-tick
  match with shots (10 explosions) replays with a rollback every tick to the same hashes, twice.
- **Validator data.** `sim-derive derive --map iceland`: terrain 393 639 -> 196 625 bytes, 65 536 heights equal;
  `woodbridge2.dts` 6 and `woodbridge.dts` 11 hull planes equal (`work/t-191/iceland-derived`). `fixtures` takes `--map`;
  the iceland replays of native and `.wasm` peers agree at every one of 4000 ticks and both validators accept them.
  `world_1` replays are unchanged: `setup_json("world_1", seed)` is byte for byte the old document.

**Finding (rule gap, not fixed here).** The water surface is `1.0718` above the kill volume's top on `iceland`; on
`world_1` the gap is `0.1448` (`hazards.rs`). A `Bot01Shape` (`boundingBox` z `1.532`) standing in that band is alive
and covered by up to 0.7, above the `0.1` at which `updateContainer` starts the water drag and buoyancy
(`bin:0x4c2d30`). 1371 of 102 400 one-unit samples of the mission area have ground in the band (the shore slopes).
The sim does not model player water drag, buoyancy or the underwater speeds (`player_move.rs` scope,
`player_physics.rs` "the bot is never in water"), which was safe on `world_1` only. `HYPOTHESIS`: the block's fluid mask
(`bin:0x60abc0`, not recovered) covers that ground; `point_in_water_region` is its upper bound. Pinned by
`iceland_has_ground_where_the_water_physics_acts`; porting the player's water physics needs its own task.

## Renderer environment (T-193)

`?map=<stem>` (`scenes/match/sim/map-param.ts`, absent: `world_1`) becomes `hotSeatSetup(map, seed)`; the renderer reads the map's
environment from the content with `readMapEnvironment` (`apps/game/src/render-kit/world/map-environment.ts`): `environments.<map>`
for `Sky`, `Sun`, `fxSunLight`, `WaterBlock`, `fxFoliageReplicator`, and `maps.<map>` for the terrain placement and
`terrainFile`. The `WORLD_1_*` constants stay as the cited reference: `map-environment.test.ts` checks that world_1 read
from the content equals them field for field, and re-reads both `.mis` files for every value read. Iceland's values and
their lines (`I:`):

| Object                | Line        | Values the renderer uses                                                                                                                                                                                                                                                                               |
| --------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Sky`                 | `I:18-47`   | `materialList ~/data/skies/sky_iceland.dml` (`I:22`), `visibleDistance 500` (`I:29`, also the nameplate range), `fogDistance 300` (`I:30`), `fogColor .82` (`I:31`), `fogStorm1 1` (`I:32`), `fogVolume1 300 0 71` (`I:35`), `useSkyTextures 1`, `renderBottomTexture 0`, `noRenderBans 0` (`I:44-46`) |
| `Sun`                 | `I:49-58`   | `azimuth 20` (`I:50`), `elevation 15` (`I:51`), `color .8 .8 .9` (`I:52`), `ambient .4 .4 .4` (`I:53`)                                                                                                                                                                                                 |
| `TerrainBlock`        | `I:59-70`   | `detailTexture ~/data/terrains/detail1` (`I:62`), `terrainFile ./iceland.ter` (`I:63`), `squareSize 8` (`I:64`), `emptySquares` (`I:65`), `position -1024 -1024 0` (`I:70`)                                                                                                                            |
| `fxSunLight`          | `I:416-471` | the same corona and channels as world_1; `SunAzimuth 0`, `SunElevation 35`, `LockToRealSun 1`, so the flare follows the `Sun`                                                                                                                                                                          |
| `WaterBlock(ocean)`   | `I:473-509` | `position -208 -416 9.2075`, `scale 1024 1024 50`, `ShoreDepth 2`, `DepthGradient .5`, `MinAlpha .3`, `surfaceTexture ~/data/textures/water2`                                                                                                                                                          |
| `fxFoliageReplicator` | none        | `I:374` is an empty `SimGroup(Foliage)`: no foliage is drawn                                                                                                                                                                                                                                           |

- Terrain textures resolve from the `.ter` header: `base/data/textures/snow` is pack path `data/textures/snow.webp` (T-192
  wrote them there), served at `/__dev/data/textures/`; `base/data/terrains/*` keeps `/__dev/textures/`.
- **Lightmap (T-195, done).** The dev manifest lists the maps whose `<map>_light.webp` exists (`lightmaps`). iceland's is
  decoded from `iceland_95f9a6e5.ml` (same two-chunk layout as world_1) and checked byte for byte against the original's
  live terrain bitmap (`research/world-lighting.md`, "iceland's terrain lightmap"; `work/t-195/provenance.md`). A map
  without one still gets `neutralLightmap()` (`scene-lighting.ts`): one lumel of 16, the blender's unity (`bin:0x603e02`).
- **Hooks.** `movie`, `staticShapes` (drawn since T-194, below) and `precipitation` with its `PrecipitationData` (drawn since
  T-196, below) come out of the reader. `hasWiredScenery` keeps world_1's blimp and `outdoorflash` shapes and starts iceland without them (the
  flare still draws). The TSStatic bridges draw already: `loadStatics` was generic.
- Audio: `createMatchAudio` gets `mission: null` for a map `ambient-table.ts` has not recorded (iceland), so no world_1
  emitters or music play there (T-187).
- **Flare box (fixed by T-199).** On iceland's frame a lighter box lay near the sun: the remote flare's quad (`sun-flare.ts`,
  T-110) added `1` to the frame's alpha where the sky's fog bans had left it below 1, and the canvas is composited
  premultiplied. The flare now leaves the alpha alone; cause and evidence in `research/scene-objects.md`, "Frame alpha
  (T-199)". world_1's sun is at elevation 25, so its quad stays over open sky and the box never showed there.
- Frames: `work/t-193/frames/iceland.png` against the original's `work/t-185/original/frames/snow-real.png`.

## Statics and scene objects (T-194)

- **Bridges.** The three `TSStatic`s (`I:376-414`: `Platform_3` `woodbridge2.dts` at `-16.3516 -187.446 67.6744`,
  `bridge_6` and `bridge_5` `woodbridge.dts`) are drawn by `loadStatics` from `maps.iceland.statics`, as on world_1
  (T-097); the dev route already allowed `woodbridge|woodbridge2` and T-192 converted `woodbridge*.ktx2.glb`.
- **Movie and shapes from data.** `readMapEnvironment` reads the `Movie` with its `MoviePivot` and its single `Actor`
  (`fileName`, `autoPlay`, pivot `position`/`rotation`/`scale`, actor `dataBlock`, `id`, `length`, `cyclic`) and every
  `StaticShape` (`dataBlock`, `position`, `rotation`, `scale`). The `Actor`'s own transform (`I:668-669`) is not read:
  `Actor::advanceTime` overwrites it at the first tick (`scene-objects.md`). `map-scenery.ts` `sceneryOf` resolves the
  datablocks through cited tables (`DirigibleActorData` -> `scene/dirigible.dts`, `fxdata.cs:69`; `outdoorflash` ->
  `scene/outdoor.dts`, `fxdata.cs:87`), and refuses an unknown datablock or `autoPlay 0`. `hasWiredScenery` is gone;
  world_1 read from the content equals `WORLD_1_MOVIE` and `WORLD_1_STATIC_SHAPES` field for field (`map-scenery.test.ts`).
- **iceland's values.** `Movie(dirigible8)` `I:659-676`: `base/data/movies/dirigible8.mv`, `autoPlay 1`, pivot
  `76.4639 -227.085 59.2075` identity, actor `DirigibleActorData` `id 0`, `length 1200` (38.4 s), `cyclic 1`.
  `outdoorflash` at `112.675 -375.667 110` rotated `0 0 -1 45` (`I:702-708`) and `-117.649 -150.242 110` rotated
  `0 0 1 135` (`I:733-739`).
- **`dirigible8.mv` differs from `dirigible2.mv`** (`work/converted/data/movies/dirigible8.json`, decoded by T-192): nine
  transform keys at ticks 0, 145, 300, 446, 600, 745, 900, 1048, 1200, all at z `54.8442` (a level circle about the pivot,
  so the blimp flies at about z 114), and three script keys: `enableEmitter(0|1|2, true)` together at tick 0,
  `PlayAudio(0, SFX_Dirigible)` at tick 1, and two empty scripts (ticks 303, 469). No `playThread(0, "ambient")`.
  The port reads these script keys (`movieScriptEvents`) instead of world_1's constants, so the trail starts at 0 ms and
  the engine loop at 32 ms on iceland; world_1 still gives 96/64/32 ms and 128 ms (pinned against the constants).
- **Pose rule.** The same Rust `Actor::advanceTime` port (`packages/movie`) plays both movies; at every key tick the
  iceland pose equals pivot plus key and one loop later the pose repeats (`map-scenery.test.ts`). The scene objects
  advance it by the renderer's frame clock (INV-PLATFORM-007), as for world_1.
- Dev route: `/__dev/movies/(dirigible2|dirigible8).json` (`astro.config.mjs`), from `Movie.fileName` (`movieJsonRoute`).

## Precipitation (T-196)

Botzin's `Precipitation` is stock Torque: `vendor/tge14/$HWNDPARENT/engine/game/fx/precipitation.cc` and `.h` (the
Marble Blast copy differs only in formatting and the console-type macro). `bin:` addresses are
`work/t-183/botzin.patch.exe` (Ghidra through REA for the strings, `objdump -d` for the bodies;
`work/t-196/dis.txt` is the dump).

| What               | Binary evidence                                                                                                                                                                                                                                                                                                                                                                                                          | Stock                                                   |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| Object field table | `bin:0x50c350` (`initPersistFields`): groups `Movement`, `Turbulence`; `addField` for `minSpeed 0x50c`, `maxSpeed 0x510`, `minMass 0x514`, `maxMass 0x518` (type 5, F32), `maxTurbulence 0x524`, `turbulenceSpeed 0x528`, `rotateWithCamVel 0x52d`, `useTurbulence 0x52c` (type 3, bool), `numDrops 0x504` (type 1, S32), `boxWidth 0x51c`, `boxHeight 0x520`, `doCollision 0x52e`; name strings at `0x7303f8..0x730348` | `precipitation.cc:216-241`, same names, types and order |
| Datablock fields   | `bin:0x50d78b..0x50d7f5` push `dropTexture`, `dropSize`, `useTrueBillboards`, `splashMS` (strings `0x7304f8`, `0x7304dc`, `0x7304b4`, `0x7304a8`)                                                                                                                                                                                                                                                                        | `:48-64`                                                |
| Drop count         | `fillDropList` `bin:0x50d990`: `$pref::precipitationDensity` (string `0x730580`) read with default `fld1` = 1.0, times `numDrops` (`+0x504`) times the percentage (`+0x508`, 1.0 from the constructor). No script sets the pref or calls `setPercentage`/`modifyStorm` (grep of `work/scripts/decompiled`)                                                                                                               | `:402-403`                                              |
| `spawnDrop`        | `bin:0x50c9b0`: speed `r*(max-min)+min`, x and y `r*boxWidth - boxWidth*0.5` (`ds:0x71c730` = 0.5), tile `(U32)(r*15.5)` (`ds:0x730410` = 15.5), valid, phase `r*2pi` (`ds:0x71faf8`), mass                                                                                                                                                                                                                              | `:471-486`                                              |
| Wind               | `getWindVelocity` `bin:0x50c8f0`: the client sky (`ds:0x9b28ec + 0xe8`), if `Sky + 0xeeb` (`windEffectPrecipitation`, registered at `bin:0x60b4d9`) is set, returns the sky's wind with `fchs` on each axis, else zero                                                                                                                                                                                                   | `:392-396`                                              |
| Tick               | `processTick` `bin:0x50f5a0`: `fov / 180` (`ds:0x720e58` = 180), box `camPos +- size/2` moved by `camDir * size * 0.25` (`ds:0x7252b0`), `position += wind / mass`, `z -= speed`, `wrapDrop` (`bin:0x50f360`)                                                                                                                                                                                                            | `:630-736`, `.h:185-227`                                |
| Drawing            | `renderPrecip` `bin:0x50dc80`: blend `0x302, 0x303` (`SRC_ALPHA, ONE_MINUS_SRC_ALPHA`), a `0` to the import at `ds:0x901f38` (the depth mask, `HYPOTHESIS` from the stock order), three `1.0` to `ds:0x901e00` (`glColor3f`), velocity `wind / mass`, `rotateWithCamVel` (`+0x52d`) tilt `camVel / max(dist, 2.0) * 0.3` (`ds:0x71c7cc`, `ds:0x723008`), true billboards at datablock `+0x58`                            | `:799-932`                                              |
| Collision          | `findDropCutoff` `bin:0x50eed0`: ray `+100`/`-500` along the velocity (`ds:0x72b6a0`, `ds:0x72db60`), only when `doCollision`                                                                                                                                                                                                                                                                                            | `:496-527`                                              |

**iceland's values.** `Precipitation(Rainz)` `I:640-657`: `dataBlock HeavyRain`, `minSpeed 0.1`, `maxSpeed 0.3`,
`minMass 35`, `maxMass 45`, `maxTurbulence 0.1`, `turbulenceSpeed 0.2`, `rotateWithCamVel 1`, `useTurbulence 0`,
`numDrops 1500`, `boxWidth 50`, `boxHeight 50`, `doCollision 0`. `PrecipitationData(HeavyRain)`
(`script:base/server/environment.cs:1-8`): `dropTexture ~/data/environment/rain`, `splashTexture
~/data/environment/water_splash`, `dropSize 0.75`, `splashSize 0.2`, `useTrueBillboards 0`, `splashMS 250`, no
`soundProfile`. The sky has `windEffectPrecipitation 1` (`I:42`) and the wind is the match's (`Sky.setWindVelocity`,
`script:base/server/game.cs:1500`), so the drops drift against it (the negation above), by `wind / mass` per tick.

**Why it looks like snow.** `rain.png` (128 x 128, `work/assets/data/environment/rain.png`) is a 4 x 4 atlas
(`DROPS_PER_SIDE 4`, `.h:13`) of soft round dots, white in every texel (all 16384 RGB values are 255; only the alpha
differs). The quads are 1.5 units square (`dropSize 0.75` is the half-size) and fall 0.1 to 0.3 units a tick (3 to 9
units a second), so the "rain" reads as snow, as in the T-185 capture (`work/t-185/original/frames/snow_rock-real.png`).
`doCollision 0` means no ray and no splash; `water_splash` is never drawn.

**The port** (`apps/game/src/scenes/match/world/precipitation.ts`, `precipitation.test.ts`):

- `readMapEnvironment` reads each `Precipitation` with its datablock into a rule (`PrecipitationDesc`); an absent field
  keeps the stock constructor's value (`:31-43`, `:115-139`). world_1 has none, so nothing is built there.
- One `InstancedBufferGeometry` quad, `numDrops` instances, two `StorageBufferAttribute`s of `vec4` per drop
  (`x, y, z, speed`; `mass, tile, phase, respawns`) owned by the geometry. A TSL compute node, dispatched once per
  frame, advances every drop by the frame's time in ticks (`ms / 32`) and wraps it as `wrapDrop` does (whole box
  sizes; under the box it spawns again with x and y offset by the box minimum, as the engine does). The vertex stage
  builds the quad of `renderPrecip` (axis-aligned to the drop's velocity tilted to the eye, or camera-facing with
  `useTrueBillboards`), hides drops that fail `dot(position - eye, viewDir) > fov / 180`, and picks the tile UV
  (`texCoords`, `x1` on the `+right` corners, `y1` on the `+up` ones).
- Material: `MeshBasicNodeMaterial`, `colorNode = materialColor` (white, as `glColor3f(1,1,1)` times the white texel),
  `opacityNode` = the tile's alpha, normal blending, no depth write, `renderOrder 999` (`EndSort`). It keeps the scene
  fog so the Classic row 2 audit accepts it; the engine sets no fog here, but every drop is within about 50 units of the
  eye and the port's fog is 0 below `fogDistance` 300 (`world-fog.ts` `fogFactorOf`), so the result is the same.
- Randomness: the first fill (`spawnNewDrop` order: speed, x, y, tile, phase, mass, z) uses a seeded mulberry32, the
  respawns a GPU PCG hash of drop index, respawn count and the seed; the engine's `Platform::getRandom` sequence is not
  reproduced (owner rule: random effects pass on code and data parity).
- Port choices, `HYPOTHESIS` until checked against the original: the camera object's velocity for `rotateWithCamVel`
  is the eye's motion over the frame, and a jump of over half a box in one frame is a cut (velocity 0); the field of
  view is the match camera's horizontal one (90, `MATCH_HORIZONTAL_FOV`). `doCollision 1` would only log a warning.
- Dev route: `/__dev/environment/rain.webp` (`astro.config.mjs`, `MAP_ENVIRONMENT`). Debug seam:
  `window.botzin.match.precipitation()` (pool size, this frame's box and wind, steps).

## Frame comparison (T-197)

Port frames on `?map=iceland` beside the T-185 captures of the original (`work/t-185/original/frames/`, provenance in
`work/t-185/original/provenance.md`), scored by `tooling/frame-compare` (tolerance 24 per channel, shift 0). Scripts:
`work/t-197/capture.ts` (frames), `compare.ts` (scores, masks), `attribute.py` (where the failures are), `footprint.ts`,
`alpha.ts` and `alpha-blimp.ts` (frame alpha), all stopping what they start. Frames, diffs and side-by-sides:
`work/t-197/frames/`.

**State.** One manual-clock match per spot; the active turn's bot at the T-185 start, heading +y, 1500 ms, then `W` to the
original's bot y at the frame; the camera at the original's `cam` record (identity rotation, 90 degrees horizontal) or,
for `snow-real` and `icecrack-real` whose records are not usable, the port's chase camera, whose offsets equal the
original's records within 0.15; the blimp held at the original's movie time (`match.sceneTime`).

**Masks.** HUD rectangles only (top bar, Debug tab, player list, radar, speed gauge, chat text lines, bottom bar,
nameplate; on `snow-real` the original's centre print), 261 466 px of 786 432. The chat panel stays compared (the prints
lie under it). A speck mask for the random snowflakes is reported apart because it also removes bright terrain glints.

| Spot             | HUD masks | HUD and specks | Largest failing shares (of compared pixels)           |
| ---------------- | --------- | -------------- | ----------------------------------------------------- |
| `snow-real`      | 66.92%    | 71.42%         | terrain 30.0, bot 1.6, sky 1.4                        |
| `snow-pink`      | 67.06%    | 73.66%         | terrain 25.4, bot 3.9, blimp 2.2, sky 1.6             |
| `snow_rock-real` | 65.13%    | 69.45%         | terrain 25.9, wire wall 4.2, bot 2.8, sky 2.0         |
| `snow_rock-pink` | 65.49%    | 69.75%         | terrain 25.8, wire wall 4.1, bot 2.8, sky 1.8         |
| `icecrack-real`  | 60.17%    | 63.56%         | terrain 17.7, water 12.8, bot 3.3, sky 3.2, blimp 2.9 |
| `icecrack-pink`  | 72.32%    | 76.32%         | terrain 12.9, water 9.3, bot 2.9, sky 2.3, items 0.3  |

All FAIL at 95%. Sky and mountains pass (grid cells 96-100%). The gaps:

- **Near terrain.** The port is brighter near the camera (snow ground luma 204 against 180, snow_rock slope 123 against
  103; ice cliffs +8), and blurring both frames lifts the terrain band only from 46% to 52-56%. In `snow-pink` the
  original draws the crest on the grid line y = -280 about 0.4 lower than the heightfield (`iceland.ter`: x 56 75.12,
  x 64 74.78) that the port's mesh follows; `HYPOTHESIS`: the original terrain renderer's LOD near the camera.
- **Water.** At sun elevation 15 the port's specular pass draws a broad glint on the water beyond the icecrack ledge
  (luma 234 against 152); `water.ts` draws the null specular mask as white (`HYPOTHESIS` there).
- **Mission-area wall.** The original draws `MissionArea.Texture` (`wire.png`, `I:15`) as a green grid wall on the area's
  edge (x = 144, `I:10`), visible in `snow_rock-*.png`; the port draws no `MissionArea`. `Texture` is not one of the
  binary's `MissionArea` fields (stock ones plus `hardCeiling`, `bottom`), so what draws it is open.
- **Bot, blimp, items.** The walking pose and a 10-17 px offset of the bot, the blimp's place (anchored on one frame),
  and a field item the original happened to spawn: 2-7% together.

**Footprints.** Same texture (`footprint.png`, texels about 8 grey, alpha up to 191), blend and placement (T-185). Print
core over ground, original against port: snow_rock 0.32 against 0.30; icecrack ledge 0.39 against 0.57 (port fainter,
cause open).

**The cropped "nd" at the left edge** (`work/t-195/frames/iceland.png`) is "Green Land" on the `advertise` texture of the
`outdoorflash` at `-117.649 -150.242 110` (`I:733-739`), just past the frame's left edge from the spawn camera
(`match.screenOf`: ndc -1.042, 0.216); it stays with the HUD hidden. Scenery the original also draws, not a bug.

**Frame alpha (T-200 follow-up).** Black and white page shots give A = 1 - (white - black) / 255. The trajectory aid's
`SrcAlpha, OneMinusSrcAlpha` blend with no alpha factors lowers A to 0.749 and darkens 790 px by 16 luma on average (max 29) against an opaque framebuffer like the original's (`bin:0x5c9f30`). The additive SingleCannon trail (700-6000 ms) and
the blimp's smoke trail on iceland leave A at 1 (0 px below 0.99). Explosion smoke with `useInvAlpha = "1"` takes the
aid's path (`particle-layer.ts`, `smoke-trail.ts`) but was not in frame.

## Near terrain (T-206)

Diagnosis of the near-camera terrain gap on the T-197 spots (T-206 attempt 1). Scripts and frames: `work/t-206/`
(`model_render.py`, `lod_variant.py`, `cam_variant.py`, `score.ts`; `frames/*-model4*.png` put the port, the original, the
reference base pass and the reference with the detail pass side by side).

- **The port matches the binary-derived reference.** The T-103 reference of the level-0 chunk texel
  (`work/t-103/ref_base.py`: blend `bin:0x603190`, lumel step `bin:0x603b2b`, RGBA5551 pack `bin:0x603cbd-0x603d1a`), fed
  with `iceland.ter`, the material PNGs and T-195's live lumel dump (`work/t-195/original-terrain.rgb5551`), then the detail
  pass of `terrain-detail.ts` with `detail1.jpg` (the file T-099 settled, `bin:0x8f9758`), ray-cast over the full
  triangulated heightfield from the recorded `snow-pink` camera, gives luma 214.6 in the 41 x 41 window at (650, 580);
  the port draws 216.3, the original 173.3. At (800, 620) 213.1 / 213.6 / 190.1; at (700, 560) 184.2 / 185.4 / 205.9.
  The base saturates there (255), so the port's colour terms are not where it differs.
- **Level of detail is stock and full resolution here.** `emitTerrChunk` at `bin:0x620010` is stock `terrRender.cc:426-458`:
  `squareDistance < 1` gives level -1 (`bin:0x620124-0x620151`), otherwise the loop from level 2 with
  `heightDeviance * 0.03125` (`bin:0x7232d0`) over `mPixelError` (`bin:0x9b4f00`), clamp factor 0.75 (`bin:0x722ea8`),
  morph `(d - clamp) / (0.25 * sub)` (`bin:0x7252b0`), start 1e6 (`bin:0x73062c`). The chunk under the `snow-pink` and
  `icecrack-pink` cameras (grid 132, 92) holds heights from 0 to 75.125, deviance 43.3 at every level, so it and its
  neighbours are level -1 with no morph (`work/t-206/lod_probe.py`, T-105 model). Forcing level 0 on it
  (`lod_variant.py`) does not reproduce the original's near crest either.
- **The original frames are not at the recorded camera.** `snow-pink.png` shows a magenta print at x 397-447, y 542-593.
  The only prints ahead of the camera are print 5 (`work/t-185/original/prints.csv`, y -284.367, 1.19 units ahead, below
  the frame) and print 6 (61.763, -280.170, 74.855), which `DecalManager::addDecal` logged at wall 1794267342.50, after the
  `mid` camera record at 1794267342.36 (`run/records.jsonl`). The frame therefore shows a moment after that record, with
  the bot at least 0.75 units further along the walk (print 6's `bot_y` -280.170 against -280.923). From the recorded
  camera print 6 projects to (499, 517). `W` stays held for 500 ms after `mid` (`t185.txt`). All three pink originals
  show 22 km/h and the bot's standing pose, where the port's captures show 36 km/h mid-stride (`HYPOTHESIS`: the
  frames were cut after the walk key was released). The recording (`run/play.mkv`) is gone, so the cut time is unknown.
- **Moving the reference camera along the walk closes most of the gap.** With the camera 0.9 units further on
  (`cam_variant.py`, height following the ground), the reference's near crest drops to rows 520-540, as in the original,
  and the windows above read 180.3, 185.0 and 196.4 against the original's 173.3, 190.1 and 205.9. The print's screen x
  does not fit a straight walk along +y, so this is not a measured camera: it only shows the size of the effect.

Open, not measurable until the camera matches: the original's near texture looks blurrier, with larger blobs, than the
port's (`HYPOTHESIS`: the blender's per-chunk texture level near the camera, `blender.cc`).

## Design (minimal, data-driven)

One **map description** per mission stem, produced by `content-import` from the `.mis` (every field cited by line), carried
in the content pack the sim already reads (`maps.<id>`), extended with the renderer-only blocks (schema bump with the
`deny_unknown_fields` structs):

- Sim part (exists): `missionArea`, `terrain`, `spawns`, `killVolumes`, `water`, `statics`, `skyWind`.
- Environment part (new, optional to the sim, ignored by it): `sky` (materialList, fog, visibleDistance, noRenderBans...),
  `sun` (azimuth, elevation, color, ambient), `sunFlare`, `waterVisual` (the unread `WaterBlock` fields),
  `precipitation`, `movie`, `foliage` (list, empty for iceland). The TypeScript `WORLD_1_*` constants become reads of that
  block. The world_1 values must come out byte-identical, so the existing `world-environment.test.ts`-style tests read the new
  block against `world_1.mis` and `iceland.mis`.
- Selection: `?map=<stem>` in `shell/Game.tsx` (beside `bots`, `difficulty`) -> `hotSeatSetup(mapId, seed)`; default
  `world_1`. For rooms the setup's `mapId` is the room's map field (original: `$Game::Mission.file`, `gamelobby.cs:371`).
  Asset URLs derive from the stem (`/__dev/missions/<stem>.ter`, `<stem>_light.webp`, `terrain` textures from the `.ter`
  header, sky from the `.dml`); `astro.config.mjs` routes get a stem pattern with an allow list (`world_1|iceland`).
- Rust needed: (a) `content-import` accepts a list of maps (`mission_path`, `sources.rs`, a `MVP_MAPS` entry), regenerates
  the pack with `maps.iceland`, schema fields above (tests: fixture check, cited lines); (b) sim tests on iceland:
  `TerrainWorld::from_content` accepts `iceland.ter` plus its `TerrainDef`, ground-height samples and a ray, spawn points
  inside terrain and above water, `kill_volumes`/water from the content, a deterministic match start and replay on `iceland`
  (the `world_1` suite unchanged and still on `maps["world_1"]`); (c) `sim-derive` blob for iceland (validator, INV-NET-010);
  (d) `asset-pack` takes a mission argument. No new sim rules: the sim has no map-specific code.
- Shell-only: URL param, asset routes, environment from data, sky/sun/water/fog constants, `Precipitation`, woodbridge shapes,
  the dirigible8 movie, terrain light cache.

## Split

1. **T-189a map data model** (Rust, content-import + game-schema): `iceland` in the pack, environment block, `world_1` pack
   byte-identical outside the new keys. Needs nothing else.
2. **T-189b terrain and collision** (Rust sim + derive): iceland terrain/collision/spawn/water tests; woodbridge collision
   meshes (needs b0 below).
3. **T-189c asset conversion** (tooling, `work/`): iceland terrain textures (`snow`, `snow_rock`, `icecrack`), `sky_iceland`,
   `woodbridge*.glb`, `dirigible8` movie, `rain`/`water_splash`, `sunset_0007` check; asset-pack mission argument.
4. **T-189d renderer environment** (TS shell): `?map=`, replace `WORLD_1_*` by data (sky, sun, fog, water, flare, nameplate range),
   parity tests that world_1 stays identical.
5. **T-189e statics and scene objects**: woodbridge statics, dirigible8, outdoorflash positions.
6. **T-189f snow lightmap**: obtain `iceland_<hash>.ml` from the original (written when the mission loads; the capture worker
   already runs it; copy from the Wine prefix with a provenance note), decode with `asset-pack lighting`. Without it the
   terrain falls back to unlit vertex light (HYPOTHESIS: visibly off).
7. **T-189g precipitation** (`HeavyRain`): GPU particle box per stock `Precipitation` (read `precipitation.cc`; check
   `bin`), not needed for the footprint comparison, so it can come last.
8. **T-189h frame comparison** at 95% against the capture of the original.

Order: a, c in parallel; then b, d, e; f when the `.ml` exists; g, h last. DIF/T-012 is not on the path.

## Mission audio from data (T-221)

- The music track and the `AudioEmitter` objects come from the content pack for every map, not from
  `apps/game/src/scenes/match/data/ambient-table.ts` (kept as the cited reference of what `world_1` plays; its test
  `mission-audio.test.ts` pins the pack-read values to it).
- Schema v5: `environments.<map>.track` is `MissionInfo.track` (`iceland.mis:7`, `world_1.mis:7`: both
  `base/data/sound/bgm/world_1.ogg`); `environments.<map>.datablocks` also holds the `AudioProfile`s the emitters name
  (`script:base/server/audioProfiles.cs:77-96,138-143`). `apps/game/src/audio/mission-audio.ts` turns them into the
  sound player's input; `type` 1/2 is the music/sim channel (`base/client/audioProfiles.cs:1-2`).
- iceland has 7 emitters (`iceland.mis:519`, `:543`, `:567`, `:591`, `:615`, `:678`, `:709`): `SND_BG` (SFX_WindLow, 2D,
  0.05), three `SND_Wind` (SFX_Wind, 3D, 0.3, ref 3, max 100), `SND_Water` (SFX_River, 3D, 0.5, ref 3, max 50) and two
  `SND_OUTDOOR` (SFX_Outdoor, 3D, 0.5, ref 25, max 50). All four profile files are the ones world_1 already packs, so the
  pack and the dev route need no new sound.
- The bots' water sounds (`createWaterVolume`) still exist for `world_1` only (T-187); iceland's water block is not wired
  to them yet.
- Browser check: `bun run e2e/run.ts --mode mission-audio` (`e2e/mission-audio.ts`), muted, reads the Web Audio graph.
