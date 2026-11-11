# T-229: Each map's terrain lightmap from the original's `.ml` cache

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when, for each of the eight remaining terrain maps that have a `TerrainBlock` (all but `world_2`), the
  original's `<stem>_<hash>.ml` cache is captured from one load of the mission under Proton (`flock work/.proton.lock`),
  decoded by `asset-pack lighting` and checked byte for byte against the original's live terrain bitmap, as T-195 did for
  iceland; provenance per map in `work/t-229/`.
- **Attempts:** 1/3
- **Depends on:** owner approval of the Proton launches (T-223 Questions)

## Objective

Produce the baked terrain light of every remaining map from the original, not a guess (the port draws the neutral
lumel until then). Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md).

## Done when

- [ ] One load per mission of the original, its `.ml` written (Islands and world_5 done, attempt 1; six maps remain)
- [ ] `asset-pack lighting` accepts each cache layout (refuses unknown ones) (accepts Islands and world_5 unchanged)
- [ ] Byte-exact check per map (T-195 method, `research/world-lighting.md`) (Islands PASS, world_5 PASS)

## Notes / evidence

- No `.ml` exists for these maps (`find work vendor -name '*.ml'`, 2026-11-11). Combine each load with the T-211-style
  synced frame snapshots the map tasks need, to launch the original once per map.

## Added by the T-227 validator (2026-11-11)

- In the world_4 launch (or any launch with a live water block), read the fluid's `squareX0` at `WaterBlock+0x250` after
  the mission loads: the mask setup (`bin:0x628d00`, the only caller of `bin:0x60a410`) places the corner at position plus
  the float at `+0x508`, which the constructor sets to 2048 and T-229 read as 1024 later. On world_5 `Acid`, `squareX0`
  is 86 if the setup used 1024, 214 if 2048. On world_4 also check `Magma_2`. Result goes to `research/player-water.md` and
  settles the `HYPOTHESIS` in `fluid_mask.rs`.

## Questions

## Attempt log

### Attempt 1: 2026-11-11, re-analyst (Claude), Islands and world_5 (two launches, one per map)

- **Method.** T-195's harness with one change: no `.ml` existed, so the load is a cache miss and `0x5dacaa` (after a successful cache load) never fires. The
  driver breaks at `bin:0x5db077`, the `call SceneLighting::completed` right after `savePersistInfo` wrote the `.ml` (`$esi` = SceneLighting, path at `+0x58`),
  and walks the same chain (proxy vector `+0x30/+0x38`, terrain proxy vtable `0x743d30`, terrain `+0x2d4` bitmap, 512x512, `0x80000` bytes). Provenance:
  `work/t-229/provenance.md`; driver `work/t-229/run.py`.
- **Result.** `asset-pack lighting` (release binary, no tooling edit) accepted both caches and its output equals the live bitmap byte for byte:
  Islands `Islands_5012219a.ml` (23385 bytes) SHA-256 `e22a7fdb...ba5e`; world_5 `world_5_56f82ba.ml` (13435 bytes) `c65e883c...7c4a`. Both are version 16, two chunks
  (mission tag 0, terrain tag 2), the PNG's `IEND` ends the file: no layout difference. Outputs: `work/t-229/<stem>/<stem>_light.webp` (not yet copied to
  `work/converted/`). Lighting on a miss takes about a second.
- **Frames.** Four spots per map under `work/t-229/<stem>/frames/` (`cameras.json`, `cameras.md`). Not T-211's apitrace chain (no one-frame traces); screen
  grabs at the PlayGui render stop plus the camera matrix. world_5's acid (surface 33.7) is below the playfield and not in any frame; Islands `ruins-near` is underwater.
- **T-227.** Live `WaterBlock+0x508` on world_5 is `1024.0` (see `research/player-water.md`).
- **Left:** six maps (world_3, world_4, swamp, metalworld_2, deadcolony; `world_2` has no terrain), then the layouts of any map with interiors; copy the two webp files to
  `work/converted/data/terrains/` and wire them in the port (another task).
