# T-325: The terrain ray's limit past its block, read from the binary

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when the mechanism that stops the original's terrain from answering a ray about 2 squares past its
  primary block (world_3 kelp: accepted up to y 1037.2, refused from y 1040.08, T-285) is cited from the binary
  (start at `castRayI`, `bin:0x6160c0..0x616250`; compare stock `terrCollision.cc`), the `HYPOTHESIS` in
  `packages/terrain/src/foliage_ground.rs` (`TILE_MARGIN_SQUARES`) is replaced by the cited rule, and the sim's own
  terrain rays (projectiles, bot ground) are checked against it with a Rust test: if they share the limit, they follow it.
- **Attempts:** 0/3
- **Depends on:** T-285

## Objective

The kelp margin T-285 measured from the original's memory is explained by code, and every terrain ray in the port
follows the same rule.

## Done when

- [ ] Mechanism cited (address, instructions, stock comparison)
- [ ] `foliage_ground.rs` cites it instead of the measured margin; world_3's 1000 kelp items still equal the memory
      read (`apps/game/src/renderer/world-foliage-world3.test.ts`)
- [ ] Sim terrain rays checked: same limit or not, cited, with a Rust test

## Notes / evidence

- Filed by the T-223 orchestrator, 2026-11-16, from the T-285 validator's follow-up. Evidence: `work/t-285/orig/foliage.json`
  (memory read at `bin:0x4f3336`), `work/t-285/inventory.md`, T-285's Attempt log. Ruled out: the container cull
  (terrain box +-1e8 `bin:0x61ba34`; `Container::castRay` `bin:0x5fbff0` has no global-bounds clause).

## Questions

## Attempt log
