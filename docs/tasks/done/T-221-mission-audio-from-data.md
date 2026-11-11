# T-221: Every map plays its own music and ambient emitters, from its mission data

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the port takes each mission's music track (the `missionList.cs` entry's `track`, which the
  client copies to `$MusicTrack` at `script:base/client/missionDownload.cs:42`, and `MissionInfo.track` in the `.mis`)
  and its `AudioEmitter` objects (profile, volume, distances, looping, 3D, type, position) from the mission's own data
  through the content pipeline, not a hand-written per-map table; (2) Bun tests check, for `world_1` and `iceland`,
  the track file and every emitter's values against the cited `.mis` lines (`iceland.mis:7`, `:519-` `SND_BG`,
  `SND_Wind` x2, `SND_Water`, any others), and that world_1's music and emitters are unchanged from today's
  `audio/ambient-table.ts`; (3) a dev-server check on `?match&map=iceland` reads the Web Audio graph (never the
  speakers; browsers muted) and finds the music source on the `music` channel after the original's 3 s delay and each
  emitter's loop; and `test:e2e`, Classic 10/10, `test:e2e:mvp` 7/7 twice and the completion line pass (orchestrator
  runs the suites).
- **Attempts:** 1/3
- **Depends on:** T-189 (iceland loads), T-080 (world_1 ambient table), T-190/T-192 (per-mission data, schema v4)

## Objective

A map plays the music and ambient sounds its mission names, with no per-map code.

## Done when

- [ ] Music and emitters come from mission data for every map the port loads
- [ ] Tests against the cited mission lines; world_1 unchanged
- [ ] Web Audio check on iceland; suites pass

## Notes / evidence

- Owner (2026-11-11, LAN test): "iceland map plays no music, world_1 plays it correctly."
- `iceland.mis:7` and `base/missionList.cs:81`: `track = "base/data/sound/bgm/world_1.ogg"` (the same track as world_1).
- `apps/game/src/renderer/match-engine.ts:1133-1137`: the mission audio is looked up in `MISSIONS`
  (`audio/ambient-table.ts`), which holds `world_1` only, so another map gets `null` (no music, no emitters).
- iceland's emitters start at `iceland.mis:519` (`SND_BG` `SFX_WindLow` 2D volume 0.05; `SND_Wind` `SFX_Wind` 3D at
  (-60.57, -351.07, 76.06) and (64.79, -282.54, 89.48); `SND_Water` at (-15.94, -187.14, 58.81); read the rest).
  Their `SFX_*` profiles are in `script:base/server/audioProfiles.cs`; the sound files must be packed for the dev route
  and the asset pack.
- Generic code, per-map values from data (owner rule for bots, applies here).

## Questions

## Attempt log

### Attempt 1 (2026-11-11)

- **Tried:** `content-import` now writes `environments.<map>.track` (`MissionInfo.track`, recorded at `<map>.mis:7`) and the
  `AudioProfile` datablocks the `AudioEmitter`s name (`audioProfiles.cs` added to the importer's sources); schema v5
  (`MapEnvironment.track`, `content.schema.json` regenerated, fixture regenerated). New `audio/mission-audio.ts`
  (`readMissionSounds`) builds emitters and music from the pack; `createMatchAudio({ mission })` takes that value and
  `match-engine.ts` reads it for any map (a map without audio data fails the match start). The per-map `MISSIONS` lookup is
  gone from the engine; `ambient-table.ts` stays as the cited reference. The bot water sounds stay `world_1`-only as before.
- **Result:** `bun test src/audio` 62 pass (`mission-audio.test.ts`: world_1 read from the pack equals the table field for
  field; both maps re-read from the `.mis` lines: world_1 8 emitters from `:911`, iceland 7 from `:519`, track
  `bgm/world_1.ogg` at `:7`, profile files from `audioProfiles.cs`). `cargo test -p botzin-game-schema -p
botzin-content-import -p botzin-sim` pass. Sim WASM rebuilt (sha256 `f618709d...`; the old one rejects the new key).
  Asset pack: `asset-pack list --mission iceland` needs no new sound (same four profile files, via world_1).
- **Web Audio check** (`bun run e2e/run.ts --mode mission-audio`, muted): `ok [mission-audio] ... AudioEmitter starts its
profile file as a loop ...: {"emitters":7,"problems":[],"starts":9}` and `ok ... MissionInfo track starts once, looping,
as a 2D music-channel sound (gain 0.6) within 3 s: {"music":1,"track":"bgm/world_1.ogg"}`.
- **Oracle:** unit and browser parts PASS; the suites (`test:e2e`, Classic, MVP x2) are the orchestrator's.
- **Owner decision (2026-11-11, via the coordinator):** a map without audio data starts and plays silently. `readMissionSounds`
  returns `{ emitters: [] }` (no `music`) for a missing environment, track or emitter list; an unreadable emitter is an
  `Error` that `match-engine.ts` logs as a warning and turns into no mission sound, never a failed start. Unit tests for a
  map with no `track` and no emitters added to `mission-audio.test.ts` (the earlier "fails the match start" line above is
  superseded).

### Orchestrator close (2026-11-11): PASS

- Owner decision applied: a map without audio data starts and plays silently (unit test for an unknown map and for an
  environment with no track and no emitters).
- Suites on the tree with T-207, T-216, T-218 and T-221 (`work/s-1111c/`): Classic 10/10, `test:e2e` exit 0 (178 ok,
  allocation 1.88 MB/s, 100.2 KB per drawn frame), `test:e2e:mvp` 7/7 twice, presets and waiting camera PASS, completion
  line PASS.
