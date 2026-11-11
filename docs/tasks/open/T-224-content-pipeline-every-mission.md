# T-224: Content pipeline and map loading take every mission stem

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** PASS when `content-import` imports the nine terrain missions of `MissionList` (every stem but `world_2`) with every
  object class either in a typed schema block or in the generic environment list, and zero unknown fields; `world_2` is
  refused with an error that names its missing `TerrainBlock` and T-239; `asset-pack --mission <stem>` and `sim-derive
derive --map <stem>` run on each of the nine; the stems come from `MissionList` (`base/missionList.cs`), with no list of
  map names in tooling, routes or app code; `world_1` and `iceland` outputs are byte-identical to before; Rust and
  TypeScript tests pass.
- **Attempts:** 0/3
- **Depends on:** none

## Objective

Remove the remaining per-map lists so a new mission needs data only: the stems, sources and datablock files the
importer reads, the dev routes, the environment reader's assumptions, and the bot water volume. Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md).

## Done when

- [ ] `content-import`: stems from `MissionList` (no `MVP_MAPS`, `mission_path` match or per-map `sources.rs` entries);
      `chimneyfire.cs` and `fxdata.cs` datablocks (`ParticleData`, `ParticleEmitterData`, `ParticleEmitterNodeData`,
      `LightningData`, `ActorData`, `StaticShapeData`) captured; optional `emptySquares` (deadcolony)
- [ ] Schema: per-map terrain `detailTexture` (absent when the `.mis` has none); schema version bumped, fixture regenerated
- [ ] `asset-pack --mission <stem>` for any stem (the `Islands` capital, `Rocks/Rock1` case on Linux)
- [ ] `sim-derive --map <stem>` for any stem
- [ ] Dev routes (`apps/game/astro.config.mjs`): terrain, sky manifests and faces, shapes, movies, sounds resolved by
      pattern from the pack, not per-map allow lists
- [ ] Renderer reader: `WaterBlock` optional, every `WaterBlock` read (drawing several is T-226), detail texture from the
      content (`TERRAIN_DETAIL_TEXTURE` constant gone), the bot water volume (`match-engine.ts:1167`) built from the map's
      water blocks on every map
- [ ] `world_1` and `iceland` byte-identical (pack, sim-derive blobs, environment tests)

## Notes / evidence

- Hard-wired sites (2026-11-11): `content-import` `lib.rs:50` `MVP_MAPS`, `mission.rs:144-145`, `sources.rs:25-26`;
  `asset-pack` `lib.rs:39` `MISSION`; `sim-derive` `cli.rs:71`, `synthetic.rs:33` (`world_1` default may stay as a default);
  `astro.config.mjs:8-12,21,23,29,80-87`; `map-environment.ts:18` detail texture; `match-engine.ts:1167` water volume.
- This task owns `tooling/content-import`, `tooling/asset-pack`, `tooling/sim-derive` and `packages/game-schema` while it runs.

## Questions

## Attempt log
