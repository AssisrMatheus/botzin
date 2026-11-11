# T-229: Each map's terrain lightmap from the original's `.ml` cache

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when, for each of the eight remaining terrain maps that have a `TerrainBlock` (all but `world_2`), the
  original's `<stem>_<hash>.ml` cache is captured from one load of the mission under Proton (`flock work/.proton.lock`),
  decoded by `asset-pack lighting` and checked byte for byte against the original's live terrain bitmap, as T-195 did for
  iceland; provenance per map in `work/t-229/`.
- **Attempts:** 0/3
- **Depends on:** owner approval of the Proton launches (T-223 Questions)

## Objective

Produce the baked terrain light of every remaining map from the original, not a guess (the port draws the neutral
lumel until then). Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md).

## Done when

- [ ] One load per mission of the original, its `.ml` written
- [ ] `asset-pack lighting` accepts each cache layout (refuses unknown ones)
- [ ] Byte-exact check per map (T-195 method, `research/world-lighting.md`)

## Notes / evidence

- No `.ml` exists for these maps (`find work vendor -name '*.ml'`, 2026-11-11). Combine each load with the T-211-style
  synced frame snapshots the map tasks need, to launch the original once per map.

## Questions

## Attempt log
