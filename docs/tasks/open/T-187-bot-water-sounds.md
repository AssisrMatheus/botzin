# T-187: Bot water sounds

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when the bot's water sounds (`ImpactWater*`, `ExitWater`, `MoveBubbles`, `WaterBreath`, and the
  `FootShallow`/`FootWading`/`FootUnderwater` footstep variants if they are not already played) play with the
  original's trigger rules and profiles (`player.cs` datablocks; stock `Player` water code checked against the binary,
  `createSplash` `bin:0x4a8730`, `updateFroth` `bin:0x4ac3b0`), shown by Bun tests against the cited values; and
  `test:e2e`, Classic 10/10, `test:e2e:mvp` 7/7 twice and the completion line pass (orchestrator runs the suites).
- **Attempts:** 0/3
- **Depends on:** T-184

## Objective

A bot entering, leaving, moving in or breathing under water plays the original's sounds.

## Done when

- [ ] Sound rules and profiles cited
- [ ] Ported with Bun tests against the cited values
- [ ] Suites pass (orchestrator)

## Notes / evidence

- Left out of T-184 (2026-11-09); its research note `research/player-water.md` lists the sound slots `createSplash`
  reads. Audio checks read the Web Audio graph, never the speakers.

## Questions

## Attempt log
