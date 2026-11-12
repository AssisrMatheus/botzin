# T-235: The port plays `swamp` (the swamp map)

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** the T-223 child oracle on `swamp`: (1) `asset-pack --mission swamp` builds; (2) `?map=swamp` starts a 2 players
  x 2 bots match that plays to a verdict (e2e scenario); (3) Rust: starts deterministic over 64 seeds, a 4000-tick match
  with shots replays with a rollback every tick to equal hashes twice, `sim-derive derive --map swamp` replays validate;
  (4) terrain lightmap byte-exact against the original's (T-229); (5) unit tests re-read `swamp.mis` for every
  environment value used; (6) a Classic frame by the cell rule against a synced original frame, owner-approved in
  review-board. `world_1` and `iceland` unchanged (suites, run by the orchestrator).
- **Attempts:** 0/3
- **Depends on:** T-224, T-225, T-203, T-204, T-229, T-244 (frame check)

## Objective

`?map=swamp` loads `swamp.mis` with everything the map owns taken from the original's data, each value cited, and plays
a full match. Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md), section `swamp`.

## Map-specific work

- `sky_nightsky.dml`, Sun elevation 170, live fog volume `15 10 41` (T-204), `Lightning(LightBoltz)` (T-203).
- Terrain with no `detailTexture` field: find the engine default (stock constructor or the binary) and cite it.
- 65 `TSStatic` (tree x27, tombstone2 x19, tombstone1 x10, tomb x9); `water_brown` water; no kill trigger.
- 4 `swampSmoke` `ParticleEmitterNode` below the water surface (T-225: their order against the water).

- T-204 carry (2026-11-11): swamp's frame of the live volume (`15 10 41`) against a capture of the original is deferred to here; the haze is ported and parity-tested (`world-fog-volumes.test.ts`), the maps cannot load yet.

## Done when

- [ ] Pack builds; content and sim-derive blob for `swamp`
- [ ] Match starts and plays to a verdict by `?map=swamp`
- [ ] Sim determinism and replay validation tests
- [ ] Lightmap byte-exact (T-229)
- [ ] Environment unit tests re-read the `.mis`
- [ ] Frame by the cell rule, owner-approved, including the fog-volume check (T-204 carry; after T-244)
- T-225 validator (2026-11-11): `?map=` does not start yet: a sky texture is missing from the KTX2 manifest (`work/t-225-val/restart-swamp.log`, `diag.log`).
- T-203 (2026-11-12): lightning is ported as presentation (no game effect, `bin:0x501a90`); for this map's frame check: wire
  the target rule to the match (ported and tested, not wired: a strike never ends on a bot yet), and compare the bolt with
  `work/t-229/swamp/frames/shore-tomb.png`, whose dark segments an additive blend cannot make (check `renderObject`
  `bin:0x5046c0` blend state and the empty strike texture `HYPOTHESIS`).

## Questions

## Attempt log
