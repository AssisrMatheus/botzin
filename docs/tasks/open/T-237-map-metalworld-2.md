# T-237: The port plays `metalworld_2` (Metal World v2)

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** the T-223 child oracle on `metalworld_2`: (1) `asset-pack --mission metalworld_2` builds; (2) `?map=metalworld_2` starts a 2 players
  x 2 bots match that plays to a verdict (e2e scenario); (3) Rust: starts deterministic over 64 seeds, a 4000-tick match
  with shots replays with a rollback every tick to equal hashes twice, `sim-derive derive --map metalworld_2` replays validate;
  (4) terrain lightmap byte-exact against the original's (T-229); (5) unit tests re-read `metalworld_2.mis` for every
  environment value used; (6) a Classic frame by the cell rule against a synced original frame, owner-approved in
  review-board. `world_1` and `iceland` unchanged (suites, run by the orchestrator).
- **Attempts:** 0/3
- **Depends on:** T-012, T-228, T-225, T-204, T-229

## Objective

`?map=metalworld_2` loads `metalworld_2.mis` with everything the map owns taken from the original's data, each value cited, and plays
a full match. Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md), section `metalworld_2`.

## Map-specific work

- 5 `InteriorInstance`: `platform.dif` x3, `pier.dif` x2 (`metalworld_2.mis:563-595`). The spawns (z 39 to 64) stand on
  them; the terrain tops at 18.25 and the kill box at 35.2, so the map is not playable without T-228.
- Three live fog volumes `100 0 20`, `200 20 40`, `100 40 60` (T-204); `sky_greenclouds.dml`; terrain `detail2`.
- 4 `ParticleEmitterNode` named `acidsmoke_N` that use `swampSmoke` datablocks (T-225); `AcidWater` kill trigger.

## Done when

- [ ] Pack builds; content and sim-derive blob for `metalworld_2`
- [ ] Match starts and plays to a verdict by `?map=metalworld_2`
- [ ] Sim determinism and replay validation tests
- [ ] Lightmap byte-exact (T-229)
- [ ] Environment unit tests re-read the `.mis`
- [ ] Frame by the cell rule, owner-approved
- T-228 validator (2026-11-12): the shell's shape blob (`apps/game/src/match/shape-blob.ts`) does not yet carry a map's
  interior `.dif` keys, so `?map=` cannot hand the sim its interiors; add them generically before the e2e item. Render
  side: the `.glb` from `tooling/dif-to-gltf` (T-012) still has to reach the asset pack and the renderer.

## Questions

## Attempt log
