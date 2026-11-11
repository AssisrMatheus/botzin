# T-204: Classic height fog from live (non-storm) fog volumes

- **Goal:** G1 (renderer)
- **Agent:** re-analyst
- **Oracle:** parity tests of the haze against the original's code for a live volume, plus a frame viewed by eye
- **Attempts:** 1/3
- **Depends on:** the maps that carry live volumes loading in the port (no task yet for most of them)

## Objective

Draw the original's height fog for fog volumes that are not storm volumes, from the original's code. Today the
Classic haze (`apps/game/src/renderer/world-fog.ts:33`, `fogFactorOf`) uses only `fogDistance` and
`visibleDistance`; its comment says the storm volume contributes zero, which is right for world_1 and iceland
(`fogStorm1 = "1"`), the two maps the port loads today. Seven maps have a live first volume:

| Map          | `fogVolume1` (visible distance, min height, max height) | `fogStorm1` |
| ------------ | ------------------------------------------------------- | ----------- |
| deadcolony   | 700 0 700                                               | 0           |
| Islands      | 100 0 75                                                | 0           |
| metalworld_2 | 100 0 20                                                | 0           |
| swamp        | 15 10 41                                                | 0           |
| world_3      | 100 0 75                                                | 0           |
| world_4      | 20 190 197                                              | 0           |
| world_5      | 300 0 5                                                 | 0           |

(`work/scripts/embedded/base/data/missions/<map>.mis`, the `Sky` object; world_2's volume is empty.)

## Done when

- [x] The volume's haze term ported from the binary: `SceneState::setupFog` `bin:0x5e00f0` and `getHazeAndFog` `bin:0x5df920`
      (`apps/game/src/renderer/world-fog-volumes.ts`, same operations as stock `sceneState.cc:744-975`), with parity tests on values worked
      from that code for swamp (`15 10 41`), deadcolony (`700 0 700`), metalworld_2's three volumes and Islands' zero-thickness ones
      (`world-fog-volumes.test.ts`, 24 tests); the shader's fixed-step algebra is held equal to the loop by test.
- [x] How the volume's colour is used, from code: not at all. `bin:0x5e00f0` copies it into the band, `bin:0x5df920` and `bin:0x5df840` read
      only `isFog`, `cap`, `factor`, and the terrain fog texture builder `bin:0x5cd890` takes its colour from the scene's `mFogColor`
      (`docs/research/sky-water.md`, "Fog volumes"). `readSky` reads no `fogVolumeColorN`.
- [x] Terrain (scene fog node and detail pass), statics, bots, weapons and projectiles (by their origin), foliage (scene fog node), water (per
      vertex, `water.ts` now passes `surfaceZ - eyeZ`) and the sky bans take the volume. Interiors do not exist in the port yet: when they do, their per-vertex fog
      coordinate calls `model.hazeAndFog(distance, deltaZ)` (`world-fog.ts`), as `interior.cc:1117` calls `getHazeAndFog`.
- [x] `readSky` accepts every volume configuration of the nine maps (counted as `Sky::onAdd` does, `bin:0x611c4f`: until a visible distance of
      -1 or 0, at most three) and no longer refuses volumes 2 and 3; zero-thickness volumes verified from code (they add exactly 0 haze; their gap band
      and the sky's fog line still apply).
- [x] world_1 frames unchanged: readback of the HEAD fog files against the new ones, same tree snapshot, 921,600 pixels, 0 differing (`work/t-204/readback2.log`);
      Classic rows 1, 4, 6, 7, 8 PASS (`work/t-204/classic.log`); `world-fog.test.ts` shows a non-live sky builds the ramp's node tree alone. iceland has
      the same `Sky` fog values (`fogStorm1 = 1`), so it takes the same path (not separately captured).
- [x] Shader check of a live volume, viewed: world_1 with a hacked volume (visible distance 60, 60 to 200, percentage 1; a patched snapshot under
      `work/t-204/vol/`, nothing in the repo) fogs terrain, foliage, statics, bots and the sky bans with the camera inside it (`work/t-204/vol/w1-ref-vol.png`,
      `w1-b-vol.png` against `w1-b-novol.png`).
- [ ] Frame of a live-volume map against a capture of the original: **deferred**. No map with a live volume loads in the port yet
      (`?map=Islands`, `world_5`: "invalid static shape"; `world_4`: missing KTX2 texture), so the originals' frames
      (`work/t-229/Islands/frames/`, `work/t-229/world_5/frames/`, cameras in `cameras.md`) have no port frame to sit beside. Swamp's frame
      check goes to T-235, Islands' (cameras at height 240 to 264, above all three volumes, so only the ramp and the volume's lower rays matter) to T-232,
      world_5's to T-233; each carries the line.
- [x] Completion line passes: `pnpm lint && pnpm format && pnpm typecheck && pnpm test` (`work/t-204/completion.log`, exit 0).

## Notes / evidence

- Found while specifying Modern fog (2026-11-10): Modern seeds its per-map fog mood from these same volumes
  (`docs/modern-rendering/fog.md`; `docs/modern-rendering/time-of-day-weather.md`, "Fog and volumetrics follow the
  map's weather"), so Classic and Modern should read them the same way.

## Scope added by T-223 (2026-11-11)

- Volumes 2 and 3: metalworld_2 has three live volumes (`100 0 20`, `200 20 40`, `100 40 60`); Islands and world_3 set
  volumes 2 and 3 to `300 150 150` (zero thickness). `readSky` (`map-environment.ts:142-153`) refuses any non-zero
  volume 2 or 3, so Islands, world_3 and metalworld_2 do not load until this task reads every volume as the binary does.
  First step, so Islands (T-232) can start: what the engine does with a zero-thickness volume.

## Questions

## Attempt log

### Attempt 1: 2026-11-11, re-analyst (Sonnet)

- **Tried:** decompiled `SceneState::setupFog` (`bin:0x5e00f0`), `getHazeAndFog` (`bin:0x5df920`), `getFog` (`bin:0x5df840`), the terrain fog texture
  builder (`bin:0x5cd890`), the `Sky` field table (`bin:0x60b3f0-0x60b4a0`), the volume counting loop (`bin:0x611c4f`, `0x60be60`),
  `Sky::calcAlphas_Heights` (`bin:0x60bed0`) and `Sky::render` (`bin:0x611d90`) with REA/Ghidra on `work/t-183/botzin.patch.exe`, and compared each with stock
  (`vendor/tge14/.../sceneState.cc`, `sky.cc`, `sceneGraph.cc`); no Botzin-specific difference. Ported the bands and the haze as pure functions
  (`world-fog-volumes.ts`), a six-step shader walk with the bands as per-render uniforms rebuilt from the camera height (`world-fog.ts`, `hazeAndFog`), the
  terrain detail pass, shape origins, water per vertex and `readSky` for all volumes; `SkyDesc.fogVolume` became `fogVolumes`.
- **Oracle:** PASS for the parity tests (24 in `world-fog-volumes.test.ts`, plus `world-fog.test.ts`, `map-environment.test.ts`, `sky-state` tests); the
  frame against the original is deferred (above). Completion line: PASS.
- **Output:** `bun test src/renderer` 397 tests with the one browser test needing `agent-browser` on PATH (`pnpm test` provides it: pass);
  readback 0 of 921,600 pixels differ; Classic rows 1, 4, 6, 7, 8 PASS.
- **Learned:** (1) the volume colour is never drawn; (2) a zero-thickness volume adds 0 haze but its gap band stops rays and the sky's fog line and last-volume
  `setVis` use it; (3) Islands' cameras sit above every volume (240 to 264 against tops of 75 and 150), so the volumes matter there only for rays that
  descend below 75; (4) the unloadable maps block every original-vs-port frame check (T-232 to T-239).
- **Next:** T-232, T-233, T-235 take the frame check against the originals' frames once their maps load; the CPU `fogFactor(distance)` the statics cull with
  could take `(distance, deltaZ)` (it culls less, never wrongly, with a live volume).
