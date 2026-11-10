# T-190: Content pack carries `iceland` and a per-map environment block

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when `content-import check` and `generate` produce `maps.iceland` (spawns, kill volume, water, statics, mission area, terrain placement) and an environment block (sky, sun, sun flare, water visuals, precipitation, movie, foliage list) for both maps, each field cited to a `.mis` line, the schema and its JSON schema regenerated, the `world_1` entries byte-identical to today's apart from the new keys, and `cargo test` of `content-import`, `game-schema` and `sim` passes.
- **Attempts:** 1/3
- **Depends on:** T-189 phase 1

## Objective

Make the mission the unit of map data: the importer reads every mission of a list, not only `world_1`.

## Done when

- [x] The oracle passes
- [x] `world_1` unchanged (its existing tests and goldens pass untouched)

## Notes / evidence

- Sites: `tooling/content-import/src/lib.rs:49` (`MVP_MAPS`), `mission.rs:142` (`mission_path`), `sources.rs:23`, `packages/game-schema/src/content.rs:438` (`MapDef`, `deny_unknown_fields`). Schema bump, fixture `content.mvp.json`.
- iceland lines: area `I:9-16`, sky `:18-47`, sun `:49-54`, terrain `:59-70`, spawns `:72-372`, statics `:375-414`, flare `:416-471`, water `:473-509`, kill `:511-518`, precipitation `:640-657`, movie `:659-676`.
- Rust, with parity tests that re-read the mission.
- Umbrella: [T-189](T-189-load-snow-map.md); inventory, needs and design: [`docs/research/second-map.md`](../../research/second-map.md).

## Questions

## Attempt log

### Attempt 1 (2026-11-09)

- **Tried:** `iceland` added to the importer (`MVP_MAPS`, `mission_path`, `sources.rs`; `iceland.mis` and `server/environment.cs`
  loaded); new `environments` map in the content pack (`game-schema/src/content.rs`: `MapEnvironment`, `MissionObject`),
  one entry per map, holding every non-simulation mission object (Sky, Sun, fxSunLight, WaterBlock, fxFoliageReplicator,
  Precipitation, Movie with children, StaticShape, AudioEmitter) with its fields as written, each with a recorded
  `script:<mission>:<line>`, plus the `PrecipitationData` datablocks of the Precipitation objects (`HeavyRain`,
  `environment.cs:1`). I put it beside `maps`, not inside `MapDef`, so `maps.world_1` is unchanged. Schema v4;
  `validate_content` requires an environment per map; `content.schema.json` regenerated. Parser fix: a body-less
  `new SimGroup(Foliage);` (`iceland.mis:374`) is an empty block (`block.rs`).
- **Result:** `maps.world_1` equals its pre-change value (`fixtures/map.world_1.t190-golden.json`, test
  `world_1_map_is_unchanged_by_the_second_map`; every other top-level key but `schemaVersion` is identical to HEAD).
  `maps.iceland`: 20 spawns, 3 statics, water `ocean`, kill volume scale `600 600 66.673`. Sim WASM rebuilt
  (`pnpm --filter @botzin/sim build`, sha256 `09e4b33c...`): the old WASM rejected the new key with create code 1.
- **Checks:** `cargo test --workspace --no-fail-fast` all ok; clippy `-D warnings` on game-schema, content-import,
  asset-pack ok; `bun test src/match src/renderer` in apps/game: 407 pass, 1 fail (`loaded-world.test.ts`, needs
  agent-browser, allowed). No sim rule changed; `packages/sim` untouched.
- **Left for later tasks:** typed use of the environment (T-193); sim-derive blob for iceland (T-191); `sunset_0007` is
  named by both maps' water and absent from the install (see T-192).
- **Oracle:** PASS for the content, schema and importer parts; the `cargo test` of the three crates passes.

- **Orchestrator review (2026-11-09): PASS.** Suites (`work/s-0109l/`) pass on this tree. `pnpm test` first failed: turbo replayed a stale sim WASM because Rust packages' turbo inputs missed their path-dependency crates; fixed in the same round (15 crates, `rust-gate inputs`). Done.
