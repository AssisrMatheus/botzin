# T-198: Player water drag and buoyancy in the sim

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when the sim applies the original's water effects to a bot standing or moving in water (drag,
  buoyancy, any speed or jump change; stock `Player` water code checked against the binary, the `PlayerData`
  water fields from each bot's datablock, cited), with Rust parity tests against the cited rule on `iceland` (the
  1.07 band between the water surface and the kill volume) and on `world_1`, determinism and replay tests unchanged,
  and `test:e2e`, Classic 10/10, `test:e2e:mvp` 7/7 twice and the completion line pass (orchestrator runs the suites).
- **Attempts:** 0/3
- **Depends on:** T-191, T-184

## Objective

A bot in water moves as the original's does, before it reaches the kill volume.

## Done when

- [ ] Rules and per-bot values cited (stock `Player::updateMove` water terms, binary check, datablock fields)
- [ ] Ported in the sim with parity tests on both maps
- [ ] Suites pass (orchestrator)

## Notes / evidence

- Found by T-191 (2026-11-09): on `iceland` the water surface is 1.07 above the kill volume (0.14 on `world_1`), so a
  bot can stand alive in water deep enough for drag and buoyancy to apply; the sim does not model them for players.
  A T-191 test pins the band (`packages/sim/tests/iceland.rs`). Per-bot values come from each bot's datablock, never
  a code constant.

## Questions

## Attempt log
