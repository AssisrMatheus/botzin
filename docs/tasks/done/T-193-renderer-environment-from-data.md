# T-193: Renderer environment from the map's data, `?map=` selects it

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when `?map=iceland` starts a match whose sky, fog, sun, ambient, flare, water, nameplate range and terrain textures come from `maps.iceland` (each value cited), `?map` absent is `world_1` with every `WORLD_1_*`-based test, golden and e2e unchanged (orchestrator runs `test:e2e`, Classic 10/10, `test:e2e:mvp` 7/7 twice), and unit tests re-read both `.mis` files.
- **Attempts:** 1/3
- **Depends on:** T-190, T-192

## Objective

Replace the hard-wired `WORLD_1_*` constants with reads of the map description.

## Done when

- [x] The oracle passes
- [x] `world_1` unchanged (its existing tests and goldens pass untouched)

## Notes / evidence

- Sites: `match-engine.ts:218,346,376,425,435,1004`, `world-environment.ts`, `environment.ts`, `world-fog.ts`, `scene-lighting.ts:48,59`, `water-depth.ts`, `dev-inspector.ts:582`, `nameplate-rules.ts:25`, `world-effects.ts`, `astro.config.mjs:8,112`, `shell/Game.tsx:58` (param).
- INV-STRUCTURE-005: new logic that is not shell goes to Rust.
- Umbrella: [T-189](T-189-load-snow-map.md); inventory, needs and design: [`docs/research/second-map.md`](../../research/second-map.md).

## Questions

## Attempt log

### Attempt 1 (2026-11-09)

- **Tried:** `renderer/map-environment.ts` reads the map's `Sky`, `Sun`, `fxSunLight`, `WaterBlock`, `fxFoliageReplicator`
  from `environments.<map>` and the terrain placement and `terrainFile` from `maps.<map>`. Field names are matched
  without case, and a missing field is an error. `?map=<stem>` (`shell/map-param.ts`, default `world_1`) is passed
  through `MatchOptions.map` to `hotSeatSetup(map, seed)`. Every user now takes the map's values: fog feature
  (`createWorldFogModel(sky)`, `fogFactorOf`), lighting feature (sun), `loadEnvironment` (sky manifest from
  `materialList`, water texture, depth maps), static fog cull, nameplate and camera range, flare, foliage (none on
  iceland), SingleCannon water volume, and the inspector's sun levers. Terrain textures resolve from the `.ter` header
  (`data/textures/*` gets a new `/__dev/data/textures/` route). `astro.config.mjs` serves `/<world_1|iceland>.ter` and
  iceland's sky, and its manifest lists `lightmaps`. The `WORLD_1_*` constants are kept as defaults and as the
  reference.
- **Hooks:** `movie`, `staticShapes` (T-194) and `precipitation` (T-196) come out of the reader. `hasWiredScenery` gates
  the blimp and `outdoorflash` shapes, so iceland starts with the flare only. A map without `<map>_light.webp` gets
  `neutralLightmap()` (lumel 16, unity; T-195). A map with no recorded audio gets `mission: null`.
- **Checks:** `bun test src/renderer src/match src/shell`: 528 pass, 1 fail (`loaded-world.test.ts`, agent-browser not on
  PATH, as in T-190). New tests: `map-environment.test.ts` (7: world_1 equals `WORLD_1_SKY/SUN/WATER/SUN_FLARE/FOLIAGE`,
  empty squares, square size, visible distance; both `.mis` re-read field by field at pinned block lines) and
  `map-param.test.ts`. `pnpm lint` (game), `tsc --noEmit` and Prettier are clean. `e2e/classic.ts --rows 2`: PASS, 41
  audit and pipeline checks (`work/t-193/classic-row2.txt`).
- **Frame:** `work/t-193/frames/iceland.png` (1024 x 768), compared by eye with `work/t-185/original/frames/snow-real.png`:
  same pink `sky_iceland`, snow and ice terrain, water; no snowfall (T-196) and unlit terrain (T-195). The bridges
  draw (`iceland-cam-a.png`).
- **Open, not from this change:** a lighter box near the sun is the flare quad (`sun-flare.ts`, T-110). Its projected
  rect matches, it moves with the world, and no DOM element covers it. The cause is not found; see
  `docs/research/second-map.md`, "Renderer environment (T-193)". It shows because iceland's sun is low (15 degrees), and
  world_1's flare is unchanged. It needs a follow-up flare task, or T-197.
- **Oracle:** unit part PASS. Suites (`test:e2e`, Classic 10/10, `test:e2e:mvp` x2) are for the orchestrator.
- **READY FOR SUITES.**

- **Orchestrator review (2026-11-09): PASS.** Suites (`work/s-0109m/`): Classic 10/10, e2e exit 0 (55 frames, 99.4 KB), MVP 7/7 twice, presets PASS, `waiting-camera` 6/6, completion line exit 0. Done. The sky rectangle near the sun is the flare quad at iceland's low sun, filed as T-199.
