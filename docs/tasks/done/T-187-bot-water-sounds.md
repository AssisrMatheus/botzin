# T-187: Bot water sounds

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when the bot's water sounds (`ImpactWater*`, `ExitWater`, `MoveBubbles`, `WaterBreath`, and the
  `FootShallow`/`FootWading`/`FootUnderwater` footstep variants if they are not already played) play with the
  original's trigger rules and profiles (`player.cs` datablocks; stock `Player` water code checked against the binary,
  `createSplash` `bin:0x4a8730`, `updateFroth` `bin:0x4ac3b0`), shown by Bun tests against the cited values; and
  `test:e2e`, Classic 10/10, `test:e2e:mvp` 7/7 twice and the completion line pass (orchestrator runs the suites).
- **Attempts:** 1/3
- **Depends on:** T-184

## Objective

A bot entering, leaving, moving in or breathing under water plays the original's sounds.

## Done when

- [x] Sound rules and profiles cited (`docs/research/player-water.md` "Sounds (T-187)": field table `bin:0x49f0e6..0x49f3e7`, `playFootstepSound` `bin:0x4a2a20`, exit test `bin:0x4ad76f`, `updateWaterSounds` `bin:0x4a2c10`, constructor `bin:0x4a8ccc`, `alxPlay` `bin:0x658aa0`; `player.cs:151-165,646-667`)
- [x] Ported with Bun tests against the cited values (`water-sounds.test.ts` 16, `match-audio.test.ts` +3; `bun test src/audio src/effects`: 196 pass, 0 fail)
- [x] Suites pass (orchestrator)

## Notes / evidence

- Left out of T-184 (2026-11-09); its research note `research/player-water.md` lists the sound slots `createSplash`
  reads. Audio checks read the Web Audio graph, never the speakers.

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-09): rules checked against the binary and ported; suites pending

- **Binary (REA/Ghidra, `work/t-183/botzin.patch.exe`):** the `PlayerData` field table (`addField` pushes decoded at `bin:0x49f0e6..0x49f3e7`)
  puts the 18 sound slots at `+0x3d0..+0x414` in stock order (`FootShallowSound` `+0x3e0`, `FootWadingSound` `+0x3e4`, `FootUnderwaterSound` `+0x3e8`,
  `FootBubblesSound` `+0x3ec`, `movingBubblesSound` `+0x3f0`, `waterBreathSound` `+0x3f4`, `impactWaterEasy/Medium/Hard` `+0x408/+0x40c/+0x410`,
  `exitingWater` `+0x414`), the velocities at `+0xc08/+0xc0c/+0xc10` and `footstepSplashHeight` at `+0xc14`. `playFootstepSound` `bin:0x4a2a20`,
  `updateWaterSounds` `bin:0x4a2c10` (reached from `advanceTime` `bin:0x4b0b30` through `0x405943`) and the ghost exit test in `updateMove`
  (`bin:0x4ad76f..0x4ad7f7`, 0.8 at `bin:0x7278b8`) equal stock. The constructor zeroes all slots (`bin:0x4a8ccc`); `alxPlay` `bin:0x658aa0` returns 0
  for a null profile.
- **Data:** no decompiled script assigns `impactWater*`, `exitingWater`, `movingBubblesSound`, `waterBreathSound` or `FootBubblesSound`
  (test scans every `.cs`), so the original plays none of those for a bot. `DefaultShape` assigns the wet foot profiles (`player.cs:665-667`);
  fully submerged, only the left foot plays `FootLightUnderwaterSound` (`AudioClosest3d`). On `world_1` a living bot's coverage stays under 0.095
  (kill volume), so only the shallow step (same file and description as dry) occurs there.
- **Port:** `apps/game/src/audio/water-sounds.ts` (new: slots per datablock, `waterCoverage`, `footstepProfiles`, `impactWaterProfile`,
  `createWaterSounds`), `match-audio.ts` (runs it every tick after the foot triggers; one-shots at the bot; bot loops through `trackLoop` with a new
  optional `stop` flag; new options `water` (default `world_1`'s river) and `shapeSounds`), `audio-table.ts` (three foot profiles; `FOOTSTEP_CUE`
  no longer used by `match-audio.ts`, kept for its test), `effects/player-water.ts` (`updateSplash`'s test lifted into the exported
  `splashesInto`, `TICK_SECONDS` exported; behaviour unchanged). No `match-engine.ts` change needed.
- **Checks:** `bun test src/audio src/effects` 196 pass, 0 fail; game `tsc --noEmit` clean; eslint on `src/audio` and `player-water.ts` clean;
  Prettier on touched files clean. No browser run, no Proton launch.
- **HYPOTHESIS left:** the velocity is the tick's displacement (snapshot has no velocity); a removed bot's loops stop (stock does not; no slot is
  assigned so nothing is heard); `0x4afbb0` in `advanceTime` is the damage emitters (out of scope).
- **Not done:** suites (orchestrator). Glossary not edited (outside the write paths): candidate term "water coverage" (`waterFind`'s covered
  fraction of a shape's box, `mWaterCoverage`).

- **Orchestrator review (2026-11-09): PASS. Suites (`work/s-0109m/`): Classic 10/10, e2e exit 0 (55 frames, 99.4 KB), MVP 7/7 twice, presets PASS, `waiting-camera` 6/6, completion line exit 0. Done.**
