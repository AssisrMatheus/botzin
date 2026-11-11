# T-241: The fluid mask's edge-drying fill follows the original when its stack overflows

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when `packages/sim/src/fluid_mask.rs`'s `removeWetEdges` fill reproduces `bin:0x609dc0` exactly, the
  50-entry stack and its overflow restart included, shown by Rust tests on grids that overflow the stack with expected
  masks derived from the decompiled code (not the port's output); shipped-map hashes unchanged.
- **Attempts:** 0/3
- **Depends on:** T-227

## Objective

Port the original's scanline fill exactly. Found by the T-227 validator.

## Done when

- [ ] Overflow behaviour ported (`bin:0x609dc0`; stock `fluidSupport.cc:170-186` for comparison only)
- [ ] Tests on overflowing grids; the wrong comment ("changes the order, not the result") removed
- [ ] world_1, iceland, world_4 hashes and masks unchanged

## Notes / evidence

- When the stack is full, the original restarts on a cell it just dried, which returns at once, so that run of wet cells
  stays wet. The validator's Python model differs from the port on 1211 of 3000 random grids
  (`work/t-227-validate/sim/flood.py`). Shipped data: only world_4 `Magma_2` uses `removeWetEdges`, its stack never
  passes 2 entries, so results are equal today.

## Questions

## Attempt log
