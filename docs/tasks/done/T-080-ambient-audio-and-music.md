# T-080: world_1 ambient loops and music

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** `apps/game` plays `world_1`'s ambient `AudioEmitter` loops at their mission positions and the map's music track (`bgm/world_1.ogg` per the cited scripts/mission), with the original's volumes, ranges and loop settings (cited), loaded from `work/` in dev; an agent-browser test with the Web Audio spy asserts each emitter and the track start; console empty
- **Attempts:** 1/3
- **Depends on:** T-079 (done)

## Objective

T-079 left the mission's ambient loops and the music track out.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:** `src/audio/ambient-table.ts` (the 8 `world_1.mis` emitters with their own descriptions, profile files, `MissionInfo.track`, the 3 s delay, all cited),
  `match-audio.ts` starts them with the first gesture (loops through the same graph as the one-shots, a per-tick distance gate for 3D loops, listener written every tick), channel `music` at 0.6.
  Unit tests (`ambient-table.test.ts`, three new cases in `match-audio.test.ts`; existing cases pass `mission: null`); `e2e/audio.ts` parses the mission and profile scripts itself
  and checks each emitter and the track in the Web Audio spy. Spec: `docs/specs/game/shell.md` "Audio".
- **Oracle:** `pnpm --filter @botzin/game test:e2e` PASS; audio: 8 emitters, 9 loops (problems []), music 1 start (looping, 2D, gain 0.6, within 3 s), 3 one-shot starts for 3 sounding events, console empty. `bun test` apps/game audio: 19 pass.
- **Learned:** the emitters use their own fields (`useProfileDescription 0`), so `SFX_Outdoor`'s profile volume and `AudioActorHalfLooping3d` distances are unused; `SND_BG` is 2D. Music starts 3 s after mission start.
  Open `HYPOTHESIS`: TGE's `linearToDB` stepped gain curve (0.5 gives about 0.12), `minDistance`, `muteAtMaxDistance` (Botzin-only fields).
- **Next:** none for the oracle.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run: `pnpm --filter @botzin/game test:e2e` → `PASS game e2e` (52 checks; all 8 `world_1.mis`
  emitters loop at their positions, `bgm/world_1.ogg` starts once looping 2D). A first re-run failed once while other
  workers were rebuilding the sim and editing the renderer; the second passed. Gain curve (`linearToDB`,
  `audio.cc:2309-2316`) not applied: `HYPOTHESIS`, noted in the spec.
