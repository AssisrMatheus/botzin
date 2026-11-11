# Content pipeline for every mission (T-224)

> **Status:** Built (2026-11-11). The importer, the schema (v6), the dev routes and the environment reader take every
> `MissionList` stem. Inventory this builds on: [`all-maps.md`](all-maps.md).

## What changed

- **Stems.** `content-import` reads the stems from `MissionList` (`base/missionList.cs`, `file = "base/data/missions/<stem>.mis"`);
  `Sources::load` loads each `.mis`. No map name is left in the importer (`MVP_MAPS`, the `mission_path` match and the
  per-map `sources.rs` entries are gone). The pack now holds nine maps: `Islands`, `deadcolony`, `iceland`, `metalworld_2`, `swamp`,
  `world_1`, `world_3`, `world_4`, `world_5`. `world_2` has no `TerrainBlock` (`world_2.mis` is interior-only), so `mission::map`
  returns `ImportError::NoTerrain`, whose text names T-239; `import` skips it and lists it in `Imported::refused` (printed by
  `facts`, `check` and `generate`).
- **Optional fields.** `emptySquares` absent gives no holes (`deadcolony.mis:56-66`, `TerrainDef.emptySquares` is `[]`).
  A `KillTrigger` with no `damageType` (`Islands.mis:836`) reads the empty string: `KillTrigger::onEnterTrigger` passes
  `%trigger.damageType` (`base/server/fxdata.cs:2446`) and an absent dynamic field is `""` in Torque (`SimObject::getDataField`).
  What the sim does with an empty damage type is not checked here (`kill_volumes[].damage_type` is `""` for `Islands`;
  T-232 owns it).
- **Detail texture.** `environments.<map>.terrainDetailTexture` holds `TerrainBlock.detailTexture` as written
  (`~/data/terrains/detail1`, `detail2` on `world_5` and `metalworld_2`, `lavadetail` on `world_4`), and is absent when the
  mission sets none (`swamp.mis:57-67`). It lives in `environments`, not in `TerrainDef`, because the simulation never reads it and
  so `maps.world_1` stays equal to `fixtures/map.world_1.t190-golden.json`. `HYPOTHESIS` (T-235): the original draws no detail
  pass for a missing field. Stock `TerrainBlock` starts `mDetailTextureName = NULL` (`terrain/terrData.cc:62`) and binds a
  texture handle only for a non-empty name (`:854`, `terrRender.cc:2019`); whether Botzin's patched engine keeps that is not read.
  The renderer therefore skips the detail pass when the field is absent and invents no default.
- **Datablocks.** `environments.<map>.datablocks` also captures, per object: `Lightning.dataBlock` -> `LightningData`
  (`environment.cs:33`); `ParticleEmitterNode.dataBlock` -> `ParticleEmitterNodeData` and `.emitter` -> `ParticleEmitterData`
  (`chimneyfire.cs`); an emitter's `particles` (a `TAB`-separated list, `chimneyfire.cs:281`) -> `ParticleData`; `Actor.dataBlock` ->
  `ActorData` with its `emitter[N]` -> `ParticleEmitterData` (`fxdata.cs:68`); `StaticShape.dataBlock` -> `StaticShapeData`
  (`fxdata.cs`, `chimneyfire.cs`). Nested objects (a `Movie`'s `Actor`) are included; a datablock's parent is captured before it. The
  existing entries (`PrecipitationData`, `AudioProfile`) keep their positions, so `world_1` and `iceland` only gain entries at the end.
- **Dev routes** (`apps/game/astro.config.mjs`) are patterns over the pack: `/<stem>.ter`; `/shapes/<path>.dts` and `/<path>.ktx2.glb` (under
  `scene/`, then `data/shapes/`: `Rubble/ChunkOBars/chunkobars`); `/movies/<name>.json`; `/sound/<dir>/<file>.ogg`; `/particles/<file>`;
  `/environment/<file>.(json|webp|ktx2)` searched in `data/skies` (and its sub folders: `deadcolony`'s faces sit in `data/skies/deadcolony/`),
  `lighting`, `textures`, `shapes/particles`, `environment`. `manifest.json`'s `lightmaps` is the `*_light.webp` files that exist.
- **Reader.** `WaterBlock` is optional; every one is read (`waters`, the first is `water`, still the only one drawn until T-226).
  The bot water volume (`match-engine.ts`) and the effects' volume are built from `waters` on every map (none: no water).
  `readSky`'s refusal of fog volumes 2 and 3 is unchanged (T-204; `metalworld_2` is still refused by it).

## Evidence

- `content-import generate` on the nine: 5843 values read, every leaf has an origin (test `every_value_has_an_origin`).
- `world_1` and `iceland`: `maps.*` equal to the old fixture, `environments.*.objects` and `track` equal, `datablocks` a strict prefix
  extension (the `DirigibleActorData` chain and `outdoorflash` appended). `sim-derive derive` on all nine passes; `terrain.ter` and
  `shapes.blob` of `world_1` and `iceland` have the same SHA-256 as before (`content.json` and the manifest differ because the content
  pack grew: they hold its hash).
- `asset-pack build` of all nine (`work/t-224/pack-all`): the 122 files `world_1` and `iceland` already had are byte-identical to
  `work/converted`, and the KTX2 manifest's 34 entries are unchanged (84 now).

## Open for the map tasks

- `deadcolony`'s `warzone5.jpg` is 37.7 dB at WebP q90, under the 38 dB bar. `asset-pack` now retries a failing JPEG at 95, 98 and 100;
  an image that passes at 90 is encoded as before.
- The converted movie JSON for each new map's `Movie` (`dirigible4`..`6`, `whale1`, `whale2`) is made with `asset-headers movie`; the route
  serves any `/movies/<name>.json` that exists.
- `world_2` needs terrain-less loading in the sim (T-239, T-228).
- `asset-pack build` into a fresh output folder ends `FAIL`, and did before T-224 (validator, 2026-11-11: the pre-task binary
  fails the same way, 47 missing). Cause: `dts-to-gltf verify` expects a `.glb` for every `.dts` in the source folder, so
  shapes the pack never lists (`windarrow`, `player_view`) and the `.dsq` merges that need them fail; the build passed into
  `work/converted` (T-192) only because those files already lie there. Follow-up: T-240. The nine-map build also lists six
  rows `waiting` on T-012 (DIF) and `fps/data/skies/sunset_0007`, absent from the install for `world_1` and `iceland` too.
