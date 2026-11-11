# T-224: Content pipeline and map loading take every mission stem

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** PASS when `content-import` imports the nine terrain missions of `MissionList` (every stem but `world_2`) with every
  object class either in a typed schema block or in the generic environment list, and zero unknown fields; `world_2` is
  refused with an error that names its missing `TerrainBlock` and T-239; `asset-pack --mission <stem>` and `sim-derive
derive --map <stem>` run on each of the nine; the stems come from `MissionList` (`base/missionList.cs`), with no list of
  map names in tooling, routes or app code; `world_1` and `iceland` outputs are byte-identical to before; Rust and
  TypeScript tests pass.
- **Attempts:** 1/3
- **Depends on:** none

## Objective

Remove the remaining per-map lists so a new mission needs data only: the stems, sources and datablock files the
importer reads, the dev routes, the environment reader's assumptions, and the bot water volume. Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md).

## Done when

- [x] `content-import`: stems from `MissionList` (no `MVP_MAPS`, `mission_path` match or per-map `sources.rs` entries);
      `chimneyfire.cs` and `fxdata.cs` datablocks (`ParticleData`, `ParticleEmitterData`, `ParticleEmitterNodeData`,
      `LightningData`, `ActorData`, `StaticShapeData`) captured; optional `emptySquares` (deadcolony)
- [x] Schema: per-map terrain `detailTexture` (absent when the `.mis` has none); schema version bumped, fixture regenerated
- [x] `asset-pack --mission <stem>` for any stem (the `Islands` capital, `Rocks/Rock1` case on Linux)
- [x] `sim-derive --map <stem>` for any stem
- [x] Dev routes (`apps/game/astro.config.mjs`): terrain, sky manifests and faces, shapes, movies, sounds resolved by
      pattern from the pack, not per-map allow lists
- [x] Renderer reader: `WaterBlock` optional, every `WaterBlock` read (drawing several is T-226), detail texture from the
      content (`TERRAIN_DETAIL_TEXTURE` constant gone), the bot water volume (`match-engine.ts:1167`) built from the map's
      water blocks on every map
- [x] `world_1` and `iceland` byte-identical (pack, sim-derive blobs, environment tests)

## Notes / evidence

- Hard-wired sites (2026-11-11): `content-import` `lib.rs:50` `MVP_MAPS`, `mission.rs:144-145`, `sources.rs:25-26`;
  `asset-pack` `lib.rs:39` `MISSION`; `sim-derive` `cli.rs:71`, `synthetic.rs:33` (`world_1` default may stay as a default);
  `astro.config.mjs:8-12,21,23,29,80-87`; `map-environment.ts:18` detail texture; `match-engine.ts:1167` water volume.
- This task owns `tooling/content-import`, `tooling/asset-pack`, `tooling/sim-derive` and `packages/game-schema` while it runs.

## Questions

## Attempt log

### Attempt 1 (2026-11-11)

- **Tried:** everything under "Done when".
  - `content-import`: stems from `MissionList` (`mission::stems`, `Sources::load` loads every listed `.mis`); `MVP_MAPS`, the `mission_path` match and the
    per-map `sources.rs` entries removed. `world_2` is refused (`ImportError::NoTerrain`, text names `TerrainBlock` and T-239) and listed in
    `Imported::refused`. `emptySquares` optional; an absent `KillTrigger.damageType` (`Islands.mis:836`) reads `""`. `chimneyfire.cs` added to the sources
    (`fxdata.cs` was there); datablock capture is a table of links (`LightningData`, `ParticleEmitterNodeData`, `ParticleEmitterData`, `ParticleData`, `ActorData`
    with `emitter[N]`, `StaticShapeData`), nested objects included, parents first, earlier entries keep their positions.
  - Schema v6 (`game-schema/src/content.rs`): `environments.<map>.terrainDetailTexture`, absent when the `.mis` has none (`swamp`). I put it in `environments`, not
    `TerrainDef`, so `maps.world_1` still equals `fixtures/map.world_1.t190-golden.json` (an oracle of T-190, not editable here); the sim never reads it.
    Fixture regenerated, `content.schema.json` regenerated.
  - `asset-pack`: `--mission <stem>` already took any stem and resolves `Islands` and `Rocks/Rock1` by case-insensitive lookup; the one thing it could not
    do was `deadcolony`'s `warzone5.jpg` (37.7 dB at q90, under the 38 dB bar), so a failing JPEG now retries at q95, q98, q100 (passing images keep q90 and their bytes).
  - `sim-derive`: no change needed; `--map <stem>` ran on all nine.
  - Dev routes by pattern (terrain by stem, collision `.dts` and `.ktx2.glb` by path, movies, sounds, particles, environment files searched in the pack's folders,
    lightmap list from the files present). Reader: `WaterBlock` optional and all read (`waters`), detail texture from the content (constant gone, no detail
    pass when absent), bot water volume from `waters` on every map (`createWaterVolume` takes a list), `environment.ts` and the dev inspector tolerate no water.
- **Result:** PASS on every item of the oracle.
  - `content-import check`: 5843 values read, nine maps, `world_2` refused; tests `every_mission_list_stem_is_imported_but_world_2`, `optional_terrain_fields_stay_absent`,
    `particle_actor_lightning_and_shape_datablocks_are_captured`, `every_value_has_an_origin`.
  - `asset-pack build` of all nine (scratch `work/t-224/pack-all`, ktx 4.4.2): the 122 files `world_1` and `iceland` already had are byte-identical to `work/converted`; the KTX2
    manifest's 34 old entries are unchanged. `list --mission <stem>` and `sounds --mission <stem>` PASS on each. The build's last line is `FAIL` for reasons outside this task
    (see the research note: the plain `.glb` verify of `world_1`'s own shapes, T-012 DIF waits).
  - `sim-derive derive --map <stem>` PASS on the nine; `terrain.ter` and `shapes.blob` of `world_1` and `iceland` have the same SHA-256 as before; `content.json` and
    the manifest differ because the pack grew (they hold its hash).
  - `maps.world_1` and `maps.iceland` equal the old values; their `environments.*.objects` and `track` equal, `datablocks` extended at the end.
  - Rust and TypeScript tests pass under `pnpm test` (42 tasks); `pnpm lint` passes in every workspace, but its root docs lint fails on `docs/tasks/done/T-227-fluid-accept-mask.md:21`
    (another worker's file, label reference `~`).
- **Learned:** [`research/content-pipeline-every-mission.md`](../../research/content-pipeline-every-mission.md). Open for the map tasks: movie JSON per map (`asset-headers movie`), sim handling of
  `Islands`' empty damage type, `metalworld_2` still refused by `readSky` (T-204).
- **Next:** T-225 onward.

### Validation (2026-11-11, Opus re-architect)

Independent re-run of the oracle at `97923e0` (post) against `e8f0c9b` (`ec06a55^`, pre), each `git archive`d into
`work/t-224-validate/{post,pre}` with `work/{scripts,unpacked,assets,lang}` linked in; tools built per tree.

- **Import, nine maps, `world_2` refused: PASS.** `content-import check --root post`: `PASS ... (5843 values read)`, line
  `refused world_2: world_2.mis has no TerrainBlock ... T-239`. `facts`: 5845 lines, the only new declared value is
  `Islands` `killVolumes/0/damageType` (absent field read as `""`, cited to Torque `getDataField`, no binary address).
- **Every class lands, none dropped: PASS.** `grep -oE 'new [A-Za-z]+\('` census of the ten `.mis` against the fixture:
  every non-wrapper class of the nine maps is in `environments.<map>.objects` with all fields, or typed
  (`TSStatic`, `SpawnSphere`, `KillTrigger`, `TerrainBlock`, `MissionInfo`), counts equal per map (e.g. `world_4`
  2 `WaterBlock`, `deadcolony` 8 `InteriorInstance` + 2 `fxShapeReplicator`). Field census of the typed classes:
  no map has a field `world_1` lacks except on `WaterBlock` (`raiseLevelAmount`, `envMapOverTexture`, ...) and
  `MissionInfo.useCataclism`, both kept (generic object list, `useCataclysm`).
- **No per-map name lists: PASS.** Remaining names outside tests and comments are defaults (`asset-pack`
  `MISSION`, `sim-derive --map`, `DEFAULT_MAP_ID`, astro `MISSION` and `/world_1.ter` default route) and the
  cited reference table `audio/ambient-table.ts` (read by tests only). No `=== '<map>'` branch left.
- **`world_1` / `iceland` identity: PASS.** `maps.world_1` and `maps.iceland` equal the pre fixture (and the T-190
  golden); `objects`, `track` equal; `datablocks` pre is a prefix (4 -> 8, 5 -> 9). Pre and post `asset-pack build
--mission iceland` into fresh dirs: `diff -rq` identical (107 files, 34 KTX2 entries), same report table.
  `sim-derive derive` pre vs post: `terrain.ter`, `shapes.blob` identical; `content.json` and `manifest.json` differ only
  by the content pack's hash (expected, the pack grew).
- **`asset-pack` and `sim-derive` on each of the nine: PASS** (`list --mission <stem>` PASS on all nine;
  `derive --map <stem>` PASS on all nine).
- **`asset-pack build` FAIL predates T-224: CONFIRMED.** The pre binary into a fresh dir ends with the same
  `FAIL ... 47 missing`. The worker's stated cause is wrong: `dts-to-gltf verify` checks every `.dts` of the source
  directory, and a fresh output dir lacks the unlisted siblings (`no windarrow.glb`, `no player_view.glb`), so the
  `.glb` rows and their `.dsq` merges fail; it is not `KHR_texture_basisu`. Into `work/converted` (siblings present)
  it passed in T-192.
- **Tests: PASS.** `cargo test -p botzin-content-import -p botzin-game-schema -p botzin-asset-pack` with
  `BOTZIN_REQUIRE_SOURCES=1`: 54 ok, the four T-224 tests included. `apps/game` `tsc --noEmit`: exit 0;
  `map-environment`, `water-volume`, `environment` tests: 19 pass, 1 skip (no pack in the archive). Full `bun test src`
  in the archive: 798 pass, 14 fail, all from the missing `packages/sim/dist/botzin_sim.wasm` and `agent-browser`
  in the archive (environment, not the change).
- **Invariants: no breach found.** Schema change is additive and renderer-only (`terrainDetailTexture` outside
  `TerrainDef`); validator data stays derived (INV-NET-010). The multi-block `createWaterVolume` is presentation
  (audio, effects), not sim state; its first-block `surfaceZ` is labelled `HYPOTHESIS` for T-226.

**Verdict: PASS.** To correct, not reopen: the research note's explanation of the `asset-pack build` FAIL (and its
"two waiting on T-012": the nine-map log says six); a follow-up task should scope `dts-to-gltf verify` to the shapes
the pack converted so a fresh-dir build can PASS.
