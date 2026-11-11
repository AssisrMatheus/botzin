# T-230: `fxShapeReplicator`: placement, drawing and collision

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** PASS when deadcolony's two `fxShapeReplicator`s place their shapes by the original's seeded rule (ported from the
  binary, Rust, deterministic), draw instanced, and the `Interactions 1` set collides in the sim; Rust tests pin placed
  positions against the decompiled rule.
- **Attempts:** 0/3
- **Depends on:** T-224

## Objective

Port the shape replicator used by deadcolony (`rocks`, 100 `rock1.dts` with `Interactions 1`; `LittleRocks`, 70 with
`AlignToTerrain 1`). Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md).

## Done when

- [ ] Placement rule (seed, radius, slope, scale, `OffsetZ`) from the binary
- [ ] Instanced drawing
- [ ] Collision for `Interactions 1` (stock creates server shapes then; confirm in the binary)

## Notes / evidence

- `deadcolony.mis:339-402`; stock `fxShapeReplicator.cc:465-466` for comparison only.

## Questions

## Attempt log
