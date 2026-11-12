# T-234: The port plays `world_4` (Vulcanic World)

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** the T-223 child oracle on `world_4`: (1) `asset-pack --mission world_4` builds; (2) `?map=world_4` starts a 2 players
  x 2 bots match that plays to a verdict (e2e scenario); (3) Rust: starts deterministic over 64 seeds, a 4000-tick match
  with shots replays with a rollback every tick to equal hashes twice, `sim-derive derive --map world_4` replays validate;
  (4) terrain lightmap byte-exact against the original's (T-229); (5) unit tests re-read `world_4.mis` for every
  environment value used; (6) a Classic frame by the cell rule against a synced original frame, owner-approved in
  review-board. `world_1` and `iceland` unchanged (suites, run by the orchestrator).
- **Attempts:** 0/3
- **Depends on:** T-224, T-225, T-226, T-227, T-229

## Objective

`?map=world_4` loads `world_4.mis` with everything the map owns taken from the original's data, each value cited, and plays
a full match. Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md), section `world_4`.

## Map-specific work

- Two `Lava` blocks: `Magma_1` (`world_4.mis:515-546`) and `Magma_2` (`:547-576`, `removeWetEdges 1`); lava damage
  exists in the sim (`liquid.rs`) but no real lava mission was tested. Two `spawnpoint_9` spheres lie in `Magma_2`'s
  rectangle under its surface: the fluid accept mask (T-227) decides whether the sim refuses them.
- `raiseLevelAmount 50` is read only by `updateCataclism` (`game.cs:308-313`), off with `useCataclism 0`
  (`missionList.cs:41`): pin that in a test.
- `sky_redsky.dml`, terrain `lavadetail`, `sand2`, `rock`, `hotrock`; 12 `ironbridge` statics (non-uniform scale).
- 5 `ParticleEmitterNode` (`VolcanoSmoke`, `MagmaSmoke`; T-225); no kill trigger.

## Done when

- [ ] Pack builds; content and sim-derive blob for `world_4`
- [ ] Match starts and plays to a verdict by `?map=world_4`
- [ ] Sim determinism and replay validation tests
- [ ] Lightmap byte-exact (T-229)
- [ ] Environment unit tests re-read the `.mis`
- [ ] Frame by the cell rule, owner-approved
- T-225 validator (2026-11-11): `?map=` does not start yet: a sky texture is missing from the KTX2 manifest (`work/t-225-val/restart-swamp.log`, `diag.log`).
- T-246 validator (2026-11-11): the lava filter `(1, 0, 0, 0.6)` (`bin:0x484854..0x484873`) is unit-tested only; this map's frame
  check includes a camera under a lava surface.
- T-251 (2026-11-12): the scene pass draws the volcano node between `Magma_1` and `Magma_2` for an eye above 261.504, as
  the original's BSP does; with the exact additive layer on (ADR 0022) it still composites after both blocks. Check the
  crater-rim frame (`work/t-229/world_4/frames/crater-rim.png`) for it, and whether the smoke below `Magma_2`'s surface is
  hidden (`HYPOTHESIS`).

## Questions

## Attempt log
