# T-204: Classic height fog from live (non-storm) fog volumes

- **Goal:** G1 (renderer)
- **Agent:** re-analyst
- **Oracle:** parity tests of the haze against the original's code for a live volume, plus a frame viewed by eye
- **Attempts:** 0/3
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

- [ ] The volume's haze term ported from the binary (`SceneState::getHazeAndFog` and the fog-volume code; stock
      reference `vendor/tge14/$HWNDPARENT/engine/sceneGraph/sceneState.cc` near `:853-934`, with Botzin's addresses;
      the haze comment cites `bin:0x5cd630`, `0x5df840`), with parity tests on values the original's code gives for
      swamp's and deadcolony's volumes.
- [ ] How the volume's colour is used, from code: `fogVolumeColor*` entries hold garbage alphas (for example
      `-2.2e38`) and RGB values of 128; stock networks only the RGB (`sky.cc:364-366`). Decided from the binary, cited.
- [ ] Terrain, interiors, shapes and the sky bans all take the volume where the original does
      (`sky-state.ts` already reads `fogVolumes` for the bans).
- [ ] A frame of swamp (once it loads) viewed by eye against a capture of the original (reuse frames under `work/*/`
      first), 95% visual parity. world_1 and iceland frames unchanged (`bun run e2e/readback.ts compare`).
- [ ] Completion line passes: `pnpm lint && pnpm format && pnpm typecheck && pnpm test`.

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
