# T-239: The port plays `world_2` (Space World, interior-only)

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** the T-223 child oracle on `world_2`: (1) `asset-pack --mission world_2` builds; (2) `?map=world_2` starts a 2 players
  x 2 bots match that plays to a verdict (e2e scenario); (3) Rust: starts deterministic over 64 seeds, a 4000-tick match
  with shots replays with a rollback every tick to equal hashes twice, `sim-derive derive --map world_2` replays validate;
  (4) terrain lightmap byte-exact against the original's (T-229); (5) unit tests re-read `world_2.mis` for every
  environment value used; (6) a Classic frame by the cell rule against a synced original frame, owner-approved in
  review-board. `world_1` and `iceland` unchanged (suites, run by the orchestrator).
- **Attempts:** 1/3
- **Depends on:** T-012, T-228, T-231, T-225

## Objective

`?map=world_2` loads `world_2.mis` with everything the map owns taken from the original's data, each value cited, and plays
a full match. Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md), section `world_2`.

## Map-specific work

- No `TerrainBlock` and no `.ter`: the schema (`MapDef` terrain optional), `content-import`, `ffi.rs` and the renderer
  (no terrain mesh, detail pass, lightmap; radar and minimap) need a terrain-less path. Lightmap item (4) of the oracle
  does not apply; the interior's own lighting comes with T-012.
- `PhysicalZone` `world_2.mis:785-793`, `gravityMod 0.4` over the whole play area: a sim rule (stock `physicalZone.cc`,
  confirm in the binary), ported with parity tests.
- `spacemap.dif` (bots stand on it), 33 `TSStatic` (`station_blocks` x32, 16 with scale `1.5 1 1`, `station_part`),
  `StaticShape(station_part1)` (`chimneyfire.cs:294`), `KillTrigger` `DeepSpace`.
- Sky `sky_cosmo.dml` with `renderBottomTexture 1`, `noRenderBans 1` (T-231); 3 `ExaustSmoke` nodes (T-225);
  `sgUniversalStaticLight` (Synapse lighting pack; what it does at run time, if anything, from the binary).

## Done when

- [ ] Pack builds; content and sim-derive blob for `world_2`
- [ ] Match starts and plays to a verdict by `?map=world_2`
- [ ] Sim determinism and replay validation tests
- [ ] Lightmap byte-exact (T-229)
- [ ] Environment unit tests re-read the `.mis`
- [ ] Frame by the cell rule, owner-approved

## Questions

## Attempt log

### Attempt 1 (2026-11-21, main loop and delegated Rust implementation)

- The loader accepts an interior-only map with an empty terrain document. It builds the mission's interior, 33
  statics, six-face sky, moving actor, three static scenery placements and three exhaust emitters.
- The asset pack built with 0 missing files. The sim derivation verified 1,148 collision planes and polygons across
  the interior and two static models.
- The 2 clients × 2 bots browser check reached a verdict with all declared scene parts present. The Modern/Ultra
  restart retained the same map and reported zero console, WebGPU and page errors on the RTX 3070.
- The native and shipped-WASM replays passed validation. Spawn and hazard tests read the mission and fit its
  deck collision, Deep Space trigger and low-gravity zone.
- The terrain lightmap check is inapplicable. The original-frame comparison and owner review remain open.
