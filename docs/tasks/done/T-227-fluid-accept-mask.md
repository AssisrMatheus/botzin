# T-227: The water block's fluid accept mask and `removeWetEdges` in the sim

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when `point_in_water_region` (`packages/sim/src/hazard.rs`) follows the original's fluid accept mask
  (`bin:0x60abc0` and its callers) and `removeWetEdges` instead of the block rectangle, with Rust tests whose expected
  values come from the decompiled code (and, if the code leaves a value open, a memory read of the running original);
  `world_1` and `iceland` sim hashes unchanged or the change explained and re-pinned with the owner.
- **Attempts:** 1/3
- **Depends on:** none

## Objective

Replace the block-rectangle upper bound for "is this point in the water" with the engine's rule, so lava pools and
water edges act where the original's do. Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md).

## Done when

- [x] Fluid mask recovered (`bin:0x60abc0`) and documented in `research/player-water.md` "The fluid accept mask"
- [x] `removeWetEdges` semantics (stock `waterBlock.cc:399` for comparison)
- [ ] Ported (partial: wiring into the live sim open; `fluid_mask.rs`, `hazard::point_submerged`) with tests; world_4 `spawnpoint_9` spheres and `Magma_2` decided by the rule

## Notes / evidence

- Open since T-191 ("Finding (rule gap)" in `research/second-map.md`). Writes only `packages/sim` and its tests.

## Questions

## Attempt log

### Attempt 1 (re-analyst, Opus 5.5)

- Recovered: `bin:0x60abc0` (`IsFluidAtXY`), `0x60a410` (`SetInfo`), `0x60a7d0`, `0x60a140` (`RebuildMasks`), `0x609dc0` (`FloodFill`), `0x609a90`/`0x609b00`
  (accept/reject bit). Botzin differs from stock: no high-resolution mode, shift 6 (7 for squareSize 16), no outside-range test (wraps at
  `squareSize * 256`). The Botzin-only fields (`extent`, `floodFill`, `params0-3`, `seedPoints`, `textureSize`) are not read. Details: `research/player-water.md`.
- Ported: `packages/sim/src/fluid_mask.rs` (`FluidMask::build`, `accepts`), `hazard::point_submerged`, `water_rectangle` without the high-res branch; tests
  `packages/sim/tests/fluid_mask.rs` (7 synthetic with hand-derived values, 1 `world_4`, `#[ignore]` without `work/`).
- Result: `Magma_2` accepts one 64 x 64 block (world x 0..64, y -288..-224, the crater); both `spawnpoint_9` spheres are outside it, so not lava.
- Not done (needs files outside this task's write paths): `update_container` and `isPointValid` still use the rectangle upper bound, because the content
  `WaterBlock` lacks `waveMagnitude` and `removeWetEdges` and `update_container(map, ..)` has no terrain heights. Needed: two fields in
  `packages/game-schema` `WaterBlock` and `tooling/content-import`, and the heights passed to `update_container` / `point_valid`.
- Oracle: the mask and its tests pass; the wiring half ("`point_in_water_region` follows the mask" in the live sim) is not done, so the task stays open.

### Attempt 1, continued: wiring (re-analyst, Opus 5.5)

- Schema v7: `WaterBlock.waveMagnitude` and `removeWetEdges` (`packages/game-schema/src/content.rs`; importer `tooling/content-import/src/mission.rs`, cited `.mis` lines
  `world_1.mis:875,890`, `iceland.mis:483,498`, `world_4.mis:526,541,558,573`; missing field = stock constructor 1.0 / false, `waterBlock.cc:55,63`, `HYPOTHESIS` for Botzin). The fixture
  differs from the v6 one only by those two fields on every water block and `schemaVersion 7` (diffed). `world_1`/`iceland` water: before no such fields, after `1` / `false`.
- Live sim: `TerrainWorld::from_content` builds one `FluidMask` per water block at load (no per-tick allocation); `WorldQuery::fluid_masks` (forwarded by `StaticsWorld`, `PlayerWorld`);
  `update_container`, `water_coverage` and `spawn::point_valid` use `hazard::point_submerged`; a world with no masks (no terrain) falls back to the rectangle.
- State hashes, before (commit 3fa3e1d) and after, from the same replay tests (`iceland` `a_match_on_iceland_replays_deterministically`, 4000 ticks; `world_1`
  `rollback_with_the_explosion_push_on_over_terrain_is_deterministic`, 10 000 ticks; FNV fold of every tick's `state_hash`): iceland first `90f82654fa494268`, last `19c76bed2bbbea80`,
  fold `82d5bb6b8229c6b1`; world_1 first `860a3536e5afb5a2`, last `da22524d2bf13bdb`, fold `f8444e9d30202130`. Identical before and after.
- `sim-derive derive` and `fixtures` (in-process peers, 600 ticks) run for `world_1` and `iceland`, `validator check --native` on `peer0.replay` (`work/t-227/`).
- `world_4` test now uses the content and `TerrainWorld::from_content`, still `#[ignore]` (reads `work/`); it also checks `update_container` in the crater (Lava) and on a `spawnpoint_9` sphere (dry).

- Oracle: PASS (mask from the decompiled code, live sim uses it, world_1 and iceland hashes unchanged, completion line green, replays VALID).
