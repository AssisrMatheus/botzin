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
