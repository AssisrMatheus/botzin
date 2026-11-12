# T-297: A bot casts its shadow on the water as the original does

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the original's rule for a shape's shadow over a water surface (the stock TGE `Shadow` / blob-shadow
  path and the fluid render, compared with the binary's own code, cited) is ported with a unit test, and swamp
  `smoke-water` cells 260-262 (the original's bot shadow on the water, absent in the port) pass the cell rule.
- **Attempts:** 0/3
- **Depends on:** T-272

## Objective

The T-272 validator (2026-11-12) found the original draws the bot's shadow on the water at swamp `smoke-water`; the port
draws none. Split out of T-272 by the orchestrator: those cells are not the haze rule.

## Done when

- [ ] Rule cited
- [ ] Port and test
- [ ] Cells 260-262 pass

## Notes / evidence

- Frames and cell map: `work/t-272/`, `work/t-272-val/`.

## Questions

## Attempt log
