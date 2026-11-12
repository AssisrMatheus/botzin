# T-261: World emitters respect the scene's depth; the volcano plume draws

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) world emitter particles below the terrain or behind opaque geometry are hidden as the original's
  depth test hides them (cite the particle render state in the binary: depth test, depth write, the exact additive layer's
  composite, ADR 0022), so world_4 `bridges-lava`'s bright plume and pink horizon patch disappear where the original shows
  none; (2) the volcano's plume above the crater draws as in the original's `crater-rim` (find why it is missing: the node,
  its datablock, its emission, or its order against `Magma_2`, T-251), cited; unit tests for both; restart pools flat;
  world_1 and iceland Classic unchanged.
- **Attempts:** 0/3
- **Depends on:** none

## Objective

T-234 attempt 1 (2026-11-12): the `MagmaSmoke` nodes sit at z 70-91, below the terrain and `Magma_1`, yet the port draws
their smoke (`HYPOTHESIS`: the exact additive layer ignores the scene depth); the original's bright cone above the crater
is missing in the port. Related: T-251's recorded gap (the additive layer composites after both water blocks).

## Done when

- [ ] Depth rule cited and ported; hidden smoke gone
- [ ] Volcano plume cause found and fixed
- [ ] Tests, restart flat, Classic unchanged

## Notes / evidence

- `work/t-234/`, originals `work/t-229/world_4/frames/`; `tasks/done/T-225-particle-emitter-nodes.md`,
  `tasks/done/T-251-translucent-draw-order-binary.md`, ADR 0022.

## Questions

## Attempt log
