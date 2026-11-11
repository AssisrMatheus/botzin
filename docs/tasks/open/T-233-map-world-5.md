# T-233: The port plays `world_5` (Metal World)

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** the T-223 child oracle on `world_5`: (1) `asset-pack --mission world_5` builds; (2) `?map=world_5` starts a 2 players
  x 2 bots match that plays to a verdict (e2e scenario); (3) Rust: starts deterministic over 64 seeds, a 4000-tick match
  with shots replays with a rollback every tick to equal hashes twice, `sim-derive derive --map world_5` replays validate;
  (4) terrain lightmap byte-exact against the original's (T-229); (5) unit tests re-read `world_5.mis` for every
  environment value used; (6) a Classic frame by the cell rule against a synced original frame, owner-approved in
  review-board. `world_1` and `iceland` unchanged (suites, run by the orchestrator).
- **Attempts:** 0/3
- **Depends on:** T-224, T-225, T-226, T-229, T-244 (frame check)

## Objective

`?map=world_5` loads `world_5.mis` with everything the map owns taken from the original's data, each value cited, and plays
a full match. Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md), section `world_5`.

## Map-specific work

- `sky_space.dml`; Sun elevation 170 (check the sun direction and flare past 90 degrees against the code).
- Terrain `detail2`, `metalplates2`; 19 `TSStatic` (ironbridge, pipe1, reserv; scales 1 to 4, collision with scale).
- `WaterBlock(Acid)` `world_5.mis:530-567`: `OceanWater` with `water_green`, `specularMaskTex`, viscosity 15, and the
  Botzin-only fields `extent`, `floodFill`, `params0-3`, `seedPoints`, `textureSize` (registered in the binary, absent in
  stock; find what reads them before calling them inert).
- `Trigger(killertrigger)` `AcidWater` whose top (43) is above the surface (33.73).
- 5 `ParticleEmitterNode` (`AcidSmoke`, `swampSmoke`; T-225); 8 `AudioEmitter`.

- T-204 carry (2026-11-11): the fog-volume frame check against `work/t-229/world_5/frames/*.png` waits for this map to load; the haze is ported (`world-fog-volumes.ts`).

## Done when

- [ ] Pack builds; content and sim-derive blob for `world_5`
- [ ] Match starts and plays to a verdict by `?map=world_5`
- [ ] Sim determinism and replay validation tests
- [ ] Lightmap byte-exact (T-229)
- [ ] Environment unit tests re-read the `.mis`
- [ ] Frame by the cell rule, owner-approved, including the fog-volume check (T-204 carry; after T-244)

## Questions

## Attempt log
