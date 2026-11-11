# T-236: The port plays `world_3` (Water World)

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** the T-223 child oracle on `world_3`: (1) `asset-pack --mission world_3` builds; (2) `?map=world_3` starts a 2 players
  x 2 bots match that plays to a verdict (e2e scenario); (3) Rust: starts deterministic over 64 seeds, a 4000-tick match
  with shots replays with a rollback every tick to equal hashes twice, `sim-derive derive --map world_3` replays validate;
  (4) terrain lightmap byte-exact against the original's (T-229); (5) unit tests re-read `world_3.mis` for every
  environment value used; (6) a Classic frame by the cell rule against a synced original frame, owner-approved in
  review-board. `world_1` and `iceland` unchanged (suites, run by the orchestrator).
- **Attempts:** 0/3
- **Depends on:** T-224, T-225, T-226, T-204, T-229

## Objective

`?map=world_3` loads `world_3.mis` with everything the map owns taken from the original's data, each value cited, and plays
a full match. Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md), section `world_3`.

## Map-specific work

- All 20 spawns are about 145 units under the water surface (291.8): the whole match is underwater (T-198 physics,
  `water-eye.ts`). Add a sim test on a map where every bot is at coverage 1.
- Two `Movie`s (`whale1.mv`, `whale2.mv`, `whaleActorData` -> `whale.dts`, `fxdata.cs:89`), each with one key at tick 0:
  `playThread(0,"ambient"); PlayAudio(0,SFX_Whales)`. The reader takes one movie and one actor datablock today; play the
  `ambient` thread and the 3D loop from the movie's script keys.
- `fxFoliageReplicator(kelp)` with `AllowOnTerrain 0`, `AllowOnWater 1`, `AllowWaterSurface 0`: placement needs a water
  probe in the Rust placer (`foliage-wasm.ts`).
- 10 `BubblesEmitterNode` (T-225); fog volumes 2/3 (T-204); 14 `TSStatic` (column, ruin, steelship, steelship2).

## Done when

- [ ] Pack builds; content and sim-derive blob for `world_3`
- [ ] Match starts and plays to a verdict by `?map=world_3`
- [ ] Sim determinism and replay validation tests
- [ ] Lightmap byte-exact (T-229)
- [ ] Environment unit tests re-read the `.mis`
- [ ] Frame by the cell rule, owner-approved

## Questions

## Attempt log
