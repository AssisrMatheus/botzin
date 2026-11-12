# T-238: The port plays `deadcolony` (Dead Colony)

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** the T-223 child oracle on `deadcolony`: (1) `asset-pack --mission deadcolony` builds; (2) `?map=deadcolony` starts a 2 players
  x 2 bots match that plays to a verdict (e2e scenario); (3) Rust: starts deterministic over 64 seeds, a 4000-tick match
  with shots replays with a rollback every tick to equal hashes twice, `sim-derive derive --map deadcolony` replays validate;
  (4) terrain lightmap byte-exact against the original's (T-229); (5) unit tests re-read `deadcolony.mis` for every
  environment value used; (6) a Classic frame by the cell rule against a synced original frame, owner-approved in
  review-board. `world_1` and `iceland` unchanged (suites, run by the orchestrator).
- **Attempts:** 0/3
- **Depends on:** T-012, T-228, T-230, T-231, T-203, T-204, T-229

## Objective

`?map=deadcolony` loads `deadcolony.mis` with everything the map owns taken from the original's data, each value cited, and plays
a full match. Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md), section `deadcolony`.

## Map-specific work

- 8 `InteriorInstance` (`bda` x3 scale .5, `bdb` x2, `bdc` x2 scale .5, `bdd` scale .7; T-012, T-228).
- No `emptySquares` (T-224), no `WaterBlock` (water optional, T-224), `MissionArea` without `Texture` (does the wire
  wall draw? `mission-area-wall.ts`).
- `sky_wz.dml` with 3 cloud layers and `fxSunLight` `BlendMode 2` (T-231); `Lightning` (T-203); live fog (T-204).
- `fxShapeReplicator(rocks)` with `Interactions 1` and `LittleRocks` (T-230); terrain with 5 `warzone` materials.
- Case trap: `~/data/shapes/Rocks/Rock1/rock1.dts` against `shapes/rocks/` on disk.

## Done when

- [ ] Pack builds; content and sim-derive blob for `deadcolony`
- [ ] Match starts and plays to a verdict by `?map=deadcolony`
- [ ] Sim determinism and replay validation tests
- [ ] Lightmap byte-exact (T-229)
- [ ] Environment unit tests re-read the `.mis`
- [ ] Frame by the cell rule, owner-approved
- T-228 validator (2026-11-12): the shell's shape blob (`apps/game/src/match/shape-blob.ts`) does not yet carry a map's
  interior `.dif` keys, so `?map=` cannot hand the sim its interiors; add them generically before the e2e item. Render
  side: the `.glb` from `tooling/dif-to-gltf` (T-012) still has to reach the asset pack and the renderer.

## Questions

- **Owner, 2026-11-12 (review-board `work/review-1112-owner/review-result.json`):** first look: something looks wrong (note it) ("Missing some lighting, maybe baked lightmaps or AO. something is indeed missing"). The frame predates T-270's interior lighting; T-270 attempt 2 re-checks.

## Attempt log
