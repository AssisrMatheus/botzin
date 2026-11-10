# T-196: `Precipitation` (HeavyRain) on the snow map

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the port draws `Precipitation(Rainz)` (`I:640-657`, `HeavyRain` at `server/environment.cs:1`) by the stock rule (`precipitation.cc` read, the binary's field table checked, drop count 1500, 50 x 50 box, no collision, wind from `windEffectPrecipitation`), on the GPU (instancing, no per-frame allocation), every value cited, with a viewed frame; absent on `world_1`.
- **Attempts:** 1/3
- **Depends on:** T-193, T-192 (rain textures)

## Objective

Rain or snow falls on the snow map as in the original.

## Done when

- [x] The oracle passes
- [x] `world_1` unchanged (its existing tests and goldens pass untouched)

## Notes / evidence

- A new renderer feature: world_1 has no `Precipitation`. The object sits at (1140, -1875), far outside the block, so the box follows the camera (HYPOTHESIS until read from `precipitation.cc`). Not needed for the footprint comparison, so it comes last.
- Umbrella: [T-189](T-189-load-snow-map.md); inventory, needs and design: [`docs/research/second-map.md`](../../research/second-map.md).

- **Seen in the original (T-185 capture, 2026-11-09):** on `iceland.mis` the `HeavyRain` precipitation falls as
  white flakes, like snow (`work/t-185/original/frames/snow_rock-real.png`). Read the datablock's texture and drop
  values before assuming rain streaks.

## Questions

## Attempt log

### Attempt 1 (2026-11-09, re-analyst) - PASS, ready for the suites

- **Stock check.** `Precipitation` is stock Torque (`vendor/tge14/$HWNDPARENT/engine/game/fx/precipitation.cc`, `.h`;
  Marble Blast's copy differs only in formatting). Botzin's binary (`work/t-183/botzin.patch.exe`, REA/Ghidra strings,
  `objdump`; dump `work/t-196/dis.txt`) runs it unchanged: field table `bin:0x50c350` (14 fields, stock names, types,
  order), `spawnDrop` `bin:0x50c9b0` (0.5, 15.5, 2 pi), `getWindVelocity` `bin:0x50c8f0` (sky wind negated when
  `Sky + 0xeeb` `windEffectPrecipitation`), `processTick` `bin:0x50f5a0` (fov/180, box shift 0.25), `renderPrecip`
  `bin:0x50dc80` (2.0, 0.3, SRC_ALPHA/ONE_MINUS_SRC_ALPHA), `fillDropList` density default 1.0. Table and values in
  `docs/research/second-map.md`, "Precipitation (T-196)".
- **Why snow.** `rain.png` is a 4 x 4 atlas of round white dots (every RGB texel 255), quads 1.5 units, 3 to 9 units/s.
- **Port.** `apps/game/src/renderer/precipitation.ts`: 1500 instanced quads, state in two `StorageBufferAttribute`s, a TSL
  compute node per frame advancing by frame time in ticks (`ms / 32`) and wrapping as `wrapDrop`; vertex stage builds the
  `renderPrecip` quad; seeded fill (mulberry32) and GPU-hash respawns. `map-environment.ts` reads the rule
  (`PrecipitationDesc`, stock defaults for absent fields); `match-engine.ts` builds it per map (none on world_1), updates
  it in `draw`, disposes it, and exposes `match.precipitation()`; dev route `/__dev/environment/rain.webp`.
- **Checks.** `bun test src/renderer` (agent-browser on PATH): 288 pass, 0 fail (new `precipitation.test.ts`: 8 tests,
  values re-read at `iceland.mis:640-657` and `environment.cs:1-8`). Game `eslint`, `tsc --noEmit`, Prettier clean.
  `e2e/classic.ts --rows 2`: PASS, 41 checks (`work/t-196/classic-row2.txt`). `e2e/run.ts`: PASS game e2e, 175 ok,
  allocation 93.9 KB/frame and 1.89 MB/s on world_1 (`work/t-196/e2e-run.txt`). Same per-frame method on iceland with
  the drops: 114.1 KB/frame (world_1 in the same run 97.8), under the 128 KB bound (`work/t-196/alloc-iceland.txt`).
- **Frames.** `work/t-196/frames/iceland.png` (1024 x 768): white flakes over the sky, mountains and terrain, density and
  size as in `work/t-185/original/frames/snow_rock-real.png`; `iceland-later.png` one second on; `world_1.png` has none
  (`world_1.json`: `precipitation() = []`). No console errors (`iceland.json`).
- **Open (HYPOTHESIS, port choices):** camera velocity for `rotateWithCamVel` is the eye's motion per frame, a jump over
  half a box is a cut; fov is the match camera's horizontal. The material keeps scene fog for the Classic audit; the
  engine sets none, but the port's fog is 0 inside 300 units and every drop is within about 50. Glossary not touched
  (outside this brief's write paths).
- **Allocation follow-up (coordinator, same attempt).** iceland measured with the drops on and off (off: `rain.webp`
  moved aside for the run, so no `Precipitation` is built), e2e method, manual clock, 20 s windows, three runs each
  (`work/t-196/alloc-onoff.txt`): on 96.8, 85.2, 91.4 KB/frame (mean 91.1); off 94.1, 82.0, 85.6 (mean 87.2). The
  earlier 114.1 was one 10 s window (the first window after a load reads high: 113.7 and 105.5 in the 10 s re-runs).
  Fixed our own per-frame allocations: array literals in `precipitationBox`, `precipitationWind` and the frame's wind
  copy in `match-engine.ts`, and a list made once for `renderer.compute` (r186 wraps a single node in a new array). The
  residual of about 4 KB/frame is inside run noise and is three.js's own dispatch work (`WebGPUBackend.beginCompute`, a
  label string and a command encoder per call) plus one more drawn object. Rechecked: `bun test src/renderer` 288 pass,
  Classic row 2 PASS (41), lint, `tsc`, Prettier clean.

- **Orchestrator review (2026-11-09): PASS.** Suites (`work/s-0109o/`): Classic 10/10 (row 1 re-blessed for T-200 as recorded), e2e exit 0, MVP 7/7 twice, presets PASS, `waiting-camera` 6/6, completion line exit 0. Done.
