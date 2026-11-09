# T-185: Footprint decals and foot puffs

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when a bot's footsteps leave the original's footprint decals and foot-puff particles, with the
  original's trigger rules (stock `Player` footstep code, checked against the binary) and datablock values
  (`player.cs:541-555` `DecalData`, `:631-636` `decalOffset`, `footPuffEmitter`, `footPuffNumParts`,
  `footPuffRadius`, `dustEmitter`; G2 overrides `:847-848`, `:863`), shown by Bun or Rust tests against the cited
  values and a frame viewed beside a capture of the original at 95%; and `test:e2e`, Classic 10/10, `test:e2e:mvp`
  7/7 twice and the completion line pass (orchestrator runs the suites).
- **Attempts:** 0/3
- **Depends on:** T-184

## Objective

Walking bots leave footprints on the ground and kick up foot puffs, as in the original.

## Done when

- [ ] Trigger rules and values cited (scripts; stock `player.cc` decal and puff code checked against the binary)
- [ ] Footprint decals ported (texture `data/shapes/player/footprint*.png`, lifetime, cap, placement), with tests
- [ ] Foot puffs and liftoff dust ported, with tests
- [ ] Suites pass (orchestrator)

## Notes / evidence

- **Owner question (2026-11-09):** does the original have footstep effects, like footprint textures on the ground?
  Orchestrator lookup: yes. `DefaultShape` sets `DecalData = LightMaleFootprint` (`player.cs:631`, texture
  `~/data/shapes/player/footprint`), `footPuffEmitter = LightPuffEmitter` (10 parts, radius 0.25) and
  `dustEmitter = LiftoffDustEmitter` (`:633-636`); the G2 bots use `FootPrint_g2_01`/`_02` (`:846-848`). The port has
  footstep sounds (`apps/game/src/audio/footsteps.ts`) but no footprint decals and no foot puffs.

## Questions

## Attempt log
