# T-191: Sim terrain, collision, spawns and water on `iceland`

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when Rust tests load `work/assets/data/missions/iceland.ter` with `maps.iceland`, cite and check ground heights, a ray cast, every one of the 20 spawns above the terrain and clear of the water, the kill volume and water block from the content, the 3 woodbridge statics' collision, a deterministic match start and replay on `iceland`, and a `sim-derive` blob for `iceland`; `world_1` tests unchanged; the completion line passes.
- **Attempts:** 1/3
- **Depends on:** T-190, T-192 (woodbridge collision meshes)

## Objective

The sim plays a match on the snow map.

## Done when

- [x] The oracle passes
- [x] `world_1` unchanged (its existing tests and goldens pass untouched)

## Notes / evidence

- The sim already looks the map up by id (`packages/sim/src/ffi.rs:185`); expect no sim rule change. `tooling/sim-derive/src/cli.rs:22,68`, `synthetic.rs:27-33`, `record.rs:25` default to `world_1`.
- Mission area `-176 -408 320 320`, `bottom 53` (`I:9-16`).
- Umbrella: [T-189](T-189-load-snow-map.md); inventory, needs and design: [`docs/research/second-map.md`](../../research/second-map.md).

## Questions

## Attempt log

### Attempt 1 (2026-11-09)

- **Tried:** sim tests only, no sim rule change (`packages/sim/src` untouched). New `packages/sim/tests/iceland.rs`
  (9 tests, `#[ignore]`d, read `work/`): ground heights at the 41 x 41 mission-area vertices equal the `.ter` samples / 32;
  the 19 `emptySquares` are holes; a vertical and three oblique ray casts hit the ground; kill volume and water equal
  `iceland.mis:511-518`, `:473-476` and the hazard code kills below the top, for every bot datablock; all 20 spawns equal
  `:72-372` and each of their 81 `getTerrainLevel` points (`game.cs:613-620`) finds ground above the water (min `59.71`),
  out of the kill volume, placed and at rest; the 3 woodbridge statics equal `:376-414`, load, are hit from above, the
  platform top is `+0.5449`, and the bridge line `y = -187.5` is static everywhere with no step over `maxStepHeight`;
  64 seeds start deterministically on a team sphere; a 4000-tick match (10 explosions) replays with a rollback each tick
  to the same hashes, twice. `sim-derive`: `record`, `record_wasm`, `setup_json` take the map id (`world_1` setup
  byte-identical), `fixtures --map`, `synthetic::originals_of`; test `iceland_derives_and_its_replays_validate`
  (heights equal, 6 + 11 hull planes equal, native and `.wasm` peers agree on 4000 ticks, both validators accept).
  `tooling/index.md` documents `--map`.
- **Result:** `cargo test -p botzin-sim --no-fail-fast -- --include-ignored`: every suite ok (281 unit, iceland 9/9, all
  `world_1` goldens, statics, rollback_terrain). `cargo test -p botzin-sim-derive`: 11/11 (incl. T-139 world_1 18 750
  ticks). Clippy `-D warnings` host and `wasm32` on both crates clean; `cargo fmt --check` clean. `pnpm --filter
@botzin/sim build`: sha256 `09e4b33c...` (same as T-190: the shipped sim did not change). CLI: `sim-derive derive
--map iceland` PASS into `work/t-191/iceland-derived`; `fixtures --map iceland --ticks 4000 --sim-wasm` PASS
  (`work/t-191/iceland-fixtures`, 14 tamper cases, peers agree).
- **Finding (follow-up needed):** iceland's water surface is `1.0718` above the kill top (world_1: `0.1448`), and 1371 of
  102 400 one-unit samples of the mission area have ground in that band, where a `Bot01Shape` is alive and covered up to
  0.7 (`>= 0.1`, `bin:0x4c2d30`). The sim does not model the player's water drag, buoyancy or underwater speeds
  (`player_physics.rs`: "the bot is never in water"). Pinned by `iceland_has_ground_where_the_water_physics_acts`;
  needs its own porting task (`docs/research/second-map.md`, "The sim on `iceland`").
- **Oracle:** the Rust parts PASS; the completion line is left to the orchestrator's suites. READY FOR SUITES.

- **Orchestrator review (2026-11-09): PASS. Suites (`work/s-0109m/`): Classic 10/10, e2e exit 0 (55 frames, 99.4 KB), MVP 7/7 twice, presets PASS, `waiting-camera` 6/6, completion line exit 0. Done.**
