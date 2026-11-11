# T-227: The water block's fluid accept mask and `removeWetEdges` in the sim

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when `point_in_water_region` (`packages/sim/src/hazard.rs`) follows the original's fluid accept mask
  (`bin:0x60abc0` and its callers) and `removeWetEdges` instead of the block rectangle, with Rust tests whose expected
  values come from the decompiled code (and, if the code leaves a value open, a memory read of the running original);
  `world_1` and `iceland` sim hashes unchanged or the change explained and re-pinned with the owner.
- **Attempts:** 0/3
- **Depends on:** none

## Objective

Replace the block-rectangle upper bound for "is this point in the water" with the engine's rule, so lava pools and
water edges act where the original's do. Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md).

## Done when

- [ ] Fluid mask recovered (`bin:0x60abc0`) and documented in `research/`
- [ ] `removeWetEdges` semantics (stock `waterBlock.cc:399` for comparison)
- [ ] Ported with tests; world_4 `spawnpoint_9` spheres and `Magma_2` decided by the rule

## Notes / evidence

- Open since T-191 ("Finding (rule gap)" in `research/second-map.md`). Writes only `packages/sim` and its tests.

## Questions

## Attempt log
