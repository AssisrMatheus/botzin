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

### Validation (2026-11-11, Opus re-architect)

Independent check of `b06efe8`, `b03999a`, `e845776`. Evidence: `work/t-204-val/` (`run.sh`, `classic.log`, `rb-*.log`,
`test.log`, `rb-mine.png`).

- **Binary vs port: PASS.** Ghidra on `work/t-183/botzin.patch.exe`: `0x5df920` (ramp `+0x158/+0x15c/+0x160`, `0 <= deltaZ`
  picks `+0x70`, band loop `height < cap` / `dist * cap / height`, clamp 1), `0x5e00f0` (up: first `camZ < maxHeight`, gap
  `min - prev`, fog `max - prev`, `factor = 1 / (visDist * [+0x138]) * percentage`; down mirrored), `0x5df840` (same loop, no
  ramp) all match `world-fog-volumes.ts` operation for operation. `fogScale` falls back to `0x722df4` = 1000.0 when the two
  distances are equal. Count rule `0x60be60`: stops at `0x71c754` = -1.0 or 0, at most 3: matches `countFogVolumes`.
  `0x60bed0` matches `skyBans` (setVis from the last volume, `visValue = max - max(camZ, min)`, final scale by volume 1's
  percentage).
- **Colour never read: PASS, with a doc nit.** `0x5cd890` takes `getFog` (`0x5df840`) and `mFogColor` only. The binary does
  contain `buildFogTextureSpecial` (`0x5cdcf0`, called at `0x5cf923`), which reads the band colour through `getFogs`
  (`0x5df5e0`, via thunk `0x406edd`), but only when `$specialFog` is set (string present in the binary; stock default
  `SceneGraph::useSpecial = false`, `sceneGraph.cc:98`; no extracted script sets it). The research note calls it "unused"
  from stock alone; it should cite the binary addresses and the `$specialFog` gate.
- **Tests hand-derived: PASS.** I re-derived swamp `(0, 9, 20)` = 0.3, metalworld_2 `(10, 100, 30)` = 2/3, Islands
  `(10, 100, 200)` = 0.325 and swamp `(30, 6, -10)` = 0.4 from the decompiled loops; the expected values are arithmetic
  constants, not port output. (The Islands comment "the gap swallows the rest" is loose: 30 units of distance stay after the
  gap band, and the cap-0 bands add 0.)
- **Classic: 10/10 PASS** on a HEAD snapshot (`classic.log`; the worker ran only rows 1, 4, 6, 7, 8). **Readback:** a pre-T-204
  snapshot (`b06efe8^`) against HEAD, world_1, 0 of 921,600 pixels differ (`rb-cmp.log`); frame viewed (`rb-mine.png`).
- **`pnpm --filter @botzin/game typecheck`: PASS; `test`: 901 pass, 0 fail.**
- **Frame deferral: acceptable.** The oracle's frame was conditional ("once it loads"), the strong oracle (parity with the
  binary) passes, and T-235 depends on T-204, so keeping the swamp frame here would have deadlocked both tasks. Two gaps:
  (1) the carry lines in T-232/T-233/T-235 sit under "Map-specific work", not "Done when"; their frame item should name the
  fog-volume check. (2) The hacked live-volume frame (`work/t-204/vol/`) was taken from a snapshot whose `water.ts` still
  called `scene.fog.factor(distance)`, so the water's live-volume path was never seen, and no unit test covers
  `waterBlockHaze` with a live volume (`world-fog.test.ts` passes the one-argument ramp). The call itself matches stock
  (`fluidQuadTree.cc:177,900`: `sFogZ = surfaceZ - eyeZ`).
- **Allocation: FAIL (dormant).** `setCameraHeight` calls `buildFogBands`, which allocates two arrays and up to 12 band
  objects whenever the camera height changes, so a live-volume map with a moving camera allocates every frame. world_1 and
  iceland never reach it (`volumesLive` false). Fix: write the bands straight into the preallocated `packed` arrays.
- **Missed consumers / rule changes (live-volume maps only):** projected shadows get `fogFactorOf` (ramp only) in
  `match-engine.ts:481`, but stock `renderShadow` takes `getHazeAndFog(dist, cameraOffset.z)` (`shapeBase.cc:2493,2520`). The
  statics cull (`match-statics.ts:250`) uses the ramp only, while stock culls at `getHazeAndFog > 0.99` (`tsStatic.cc:175`).
  That is a rule change, not just a looser cull: the original shows what lies behind a culled static.
- **Verdict:** the T-204 oracle passes, so the task stays done. A follow-up must land before the T-232/T-233/T-235 frame
  checks: allocation-free band rebuild, `hazeAndFog` for shadows and the statics cull, a live-volume water test, and the
  `$specialFog` citation in `research/sky-water.md`.
