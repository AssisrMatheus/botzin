# T-189: The port loads the snow map (`iceland.mis`)

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** PASS when a match can start on the snow map (`?map=` or the existing room choice, cited) with its terrain,
  water, sky, fog, lighting, statics and item and spawn points taken from the mission and its assets (each value
  cited), the sim's terrain and collision use that map's data with Rust tests, a frame of the port on the map is
  viewed beside a capture of the original by the cell rule on T-211's matched frames (owner 2026-11-11; scored in T-197), `world_1` behaves exactly as before, and `test:e2e`, Classic 10/10,
  `test:e2e:mvp` 7/7 twice and the completion line pass (orchestrator runs the suites).
- **Attempts:** 1/3
- **Depends on:** T-185 (the footprint look is compared on snow)

## Objective

The port loads a second map, the snow map, from the original's mission and data, so the footprint look (T-185) can be
compared on the same ground as the original.

## Done when

- [ ] Inventory: every place `world_1` is hard-wired (sim and renderer) and what `iceland.mis` needs (terrain,
      water, sky, interiors or DIFs, shapes, items, spawns), with the gaps and sub-tasks filed
- [ ] The map loads in the port with cited values; sim terrain and collision tested in Rust
- [ ] `world_1` unchanged (suites)
- [ ] Frame beside the original at 95%
- [ ] Suites pass (orchestrator)

## Notes / evidence

- **Owner (2026-11-09):** "you can make the port load that map, too" (the snow map, for the T-185 footprint capture).
  Earlier the owner held other maps until they chose; this is that choice for the snow map.
- `iceland.mis` is the snow map by name (HYPOTHESIS until its terrain and materials are read).
  Missions: `work/scripts/decompiled/base/data/missions/`. Renderer modules naming `world_1`: `demo-terrain.ts`,
  `dev-assets.ts`, `environment.ts`, `world-foliage.ts`, `sky.ts`, `scene-lighting.ts`, `foliage-placement.ts`,
  `world-scene-objects.ts` (`apps/game/src/renderer/`). DIF interiors: T-012 (deferred) may block it.

## Phase 1 findings (2026-11-09, read-only)

Full inventory, needs table, design and split: [`docs/research/second-map.md`](../../research/second-map.md). Summary:

- **Sim is already map-keyed** (`ffi.rs:185` `maps.get(map_id)`, terrain bytes passed in); no sim rule is map-specific. The
  hard-wiring is in `content-import` (`MVP_MAPS`, `mission_path`, `sources.rs`), `asset-pack`, `sim-derive`, `astro.config.mjs`
  (`/world_1.ter`), `match-engine.ts:346,376,425` and the `WORLD_1_*` constants (sky, sun, water, flare, foliage, scene objects).
- **iceland needs no DIF** (T-012 not on the path), no foliage (`Foliage` group empty, `I:374`), 3 `woodbridge` statics, one
  water block, 20 spawns, same fog and `emptySquares` as world_1. Sun, sky list, water, flare and blimp movie values differ.
- **Gaps:** terrain textures `snow`, `snow_rock`, `icecrack`, `sky_iceland`, `woodbridge*.glb`, `dirigible8.mv`, `HeavyRain`
  textures not converted; `Precipitation` is a new renderer feature; **no `iceland_<hash>.ml` lightmap exists** (the
  original writes it when the mission loads; the Proton capture worker should leave one in its prefix).
- **Split:** T-189a data model, b terrain and collision (Rust), c asset conversion, d renderer environment and `?map=`,
  e statics and scene objects, f snow lightmap from the `.ml`, g precipitation, h frame comparison. Not yet filed as task files.

- **Snow-map look gaps (T-197 attempt 2, filed 2026-11-10):** [T-205](T-205-classic-water-reflection.md) water,
  [T-206](T-206-iceland-near-terrain.md) near terrain, [T-207](T-207-mission-area-wire-wall.md) mission-area wire wall,
  [T-208](../done/T-208-frame-alpha-aid-particles.md) frame alpha under the aid and particles,
  [T-209](../done/T-209-footprint-icecrack.md) footprint on icecrack. T-197 is re-run after them.

## Questions

## Attempt log

### Attempt 1 (2026-11-09, phase 1, read-only on apps/ and packages/)

- **Tried:** read `iceland.mis` against `world_1.mis`, grepped every `world_1` use in `packages/`, `tooling/` and `apps/game`,
  checked the converted assets and the original's mission selection (`main.cs`, `missionList.cs`, `gamelobby.cs`).
- **Learned:** see the Phase 1 findings above and `docs/research/second-map.md`.
- **Next:** phase 2 on the owner's write paths: start with a and c (parallel), then d; file the sub-tasks then. Ask the capture
  worker to keep the `.ml` the original writes for iceland (`work/<task>/.../missions/iceland_*.ml`).
- **Oracle:** not run (phase 1 has none).

### Phase 2a (2026-11-09, assets and sub-tasks; no apps/ or packages/ edits)

- **Sub-tasks filed:** T-190 data model, T-191 terrain and collision, T-192 assets, T-193 renderer environment and `?map=`,
  T-194 statics and scene objects, T-195 lightmap (waits for `work/t-189/iceland.ml` from the T-185 capture worker),
  T-196 precipitation, T-197 frame comparison. T-189 stays the umbrella.
- **Converted with existing tools:**
  - `pnpm --filter @botzin/dts-to-gltf start convert work/assets/data/shapes/scene/woodbridge.dts` and `.../woodbridge2.dts`
    gave `work/converted/data/shapes/scene/woodbridge{,2}{.glb,.ktx2.glb}` (0 warnings, 0 missing textures).
  - `pnpm --filter @botzin/asset-headers start movie work/assets/data/movies/dirigible8.mv --out work/converted/data/movies/dirigible8.json`:
    PASS, 1 actor record, 13 keys.
- **Not converted (tool gap):** terrain textures `snow`, `snow_rock`, `icecrack`, the `sky_iceland` faces and manifest, and the
  rain textures. `asset-pack` is the only tool that writes them and roots only at `world_1` (`lib.rs:39`, `cli.rs:33,39`,
  `plan.rs:49`); it has no `--mission` option. Filed in T-192 (add the option). No Python written. `ktx` is at
  `~/.local/opt/ktx-4.4.2/bin/ktx`, not on PATH.
