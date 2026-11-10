# T-190: Content pack carries `iceland` and a per-map environment block

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when `content-import check` and `generate` produce `maps.iceland` (spawns, kill volume, water, statics, mission area, terrain placement) and an environment block (sky, sun, sun flare, water visuals, precipitation, movie, foliage list) for both maps, each field cited to a `.mis` line, the schema and its JSON schema regenerated, the `world_1` entries byte-identical to today's apart from the new keys, and `cargo test` of `content-import`, `game-schema` and `sim` passes.
- **Attempts:** 0/3
- **Depends on:** T-189 phase 1

## Objective

Make the mission the unit of map data: the importer reads every mission of a list, not only `world_1`.

## Done when

- [ ] The oracle passes
- [ ] `world_1` unchanged (its existing tests and goldens pass untouched)

## Notes / evidence

- Sites: `tooling/content-import/src/lib.rs:49` (`MVP_MAPS`), `mission.rs:142` (`mission_path`), `sources.rs:23`, `packages/game-schema/src/content.rs:438` (`MapDef`, `deny_unknown_fields`). Schema bump, fixture `content.mvp.json`.
- iceland lines: area `I:9-16`, sky `:18-47`, sun `:49-54`, terrain `:59-70`, spawns `:72-372`, statics `:375-414`, flare `:416-471`, water `:473-509`, kill `:511-518`, precipitation `:640-657`, movie `:659-676`.
- Rust, with parity tests that re-read the mission.
- Umbrella: [T-189](T-189-load-snow-map.md); inventory, needs and design: [`docs/research/second-map.md`](../../research/second-map.md).

## Questions

## Attempt log
