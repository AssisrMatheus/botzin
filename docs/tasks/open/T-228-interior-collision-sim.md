# T-228: Interior (DIF) collision in the sim

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when the sim collides bots, projectiles and spawn casts with `InteriorInstance`s (position, rotation, scale) read
  from the original DIF's collision data (hulls and the structures `castRay` and the player sweep use), as a
  `WorldQuery`; Rust tests against values from the decompiled interior code and the parsed DIF; `sim-derive` derives and
  validates interior data (INV-NET-010); `world_1` and `iceland` hashes unchanged.
- **Attempts:** 0/3
- **Depends on:** T-012 (the DIF parser)

## Objective

Give the sim interior collision so the three interior maps are playable: spawns on metalworld_2 and world_2 stand on
interiors. Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md).

## Done when

- [ ] Interior collision data from the parsed DIF (no regenerated hulls)
- [ ] `WorldQuery` for interiors: polygons, faces, cast, ground height; scale supported
- [ ] Spawn placement (`game.cs:620` mask includes `InteriorObjectType`) and coverage casts
- [ ] `sim-derive` record and validation

## Notes / evidence

- No sim task existed for this; T-012 covers render geometry only. `research/asset-formats.md:298`: the engine keeps
  the original DIF for collision. Stock `interior/interiorInstance.cc` for comparison only.

## Questions

## Attempt log
