# T-192: Convert the iceland assets the pack lacks

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when `work/converted` holds, in the formats of world_1's equivalents, the terrain textures `snow`, `snow_rock`, `icecrack`, `sky_iceland` (6 faces + `sky_iceland.json`), the rain textures (`environment/rain`, `water_splash`) and `dirigible8.json`, `woodbridge*.glb`, produced by a committed tool command (not a one-off script), each checked against its source by the tool, and `asset-pack` takes a mission argument so `build --mission iceland` ends in PASS.
- **Attempts:** 1/3
- **Depends on:** T-189 phase 1

## Objective

Everything iceland draws exists as a converted asset.

## Done when

- [x] The oracle passes
- [x] `world_1` unchanged (its existing tests and goldens pass untouched)

## Notes / evidence

- Done in phase 2a (commands in T-189 log): `woodbridge.glb`, `woodbridge2.glb` and both `.ktx2.glb`, `work/converted/data/movies/dirigible8.json`.
- Gap: `asset-pack` roots at `world_1` only (`tooling/asset-pack/src/lib.rs:39`, `cli.rs:33,39`, `plan.rs:49`); it is the only tool that writes the terrain WebP/KTX2, sky WebP and `.dml` manifest. KTX is at `~/.local/opt/ktx-4.4.2/bin/ktx` (not on PATH). Add `--mission <stem>` (Rust tool, tests).
- `envMapTexture fps/data/skies/sunset_0007` (`I:505`) is named by the water block; decide if it is resolvable (`day_0007.jpg` exists, HYPOTHESIS).
- Umbrella: [T-189](T-189-load-snow-map.md); inventory, needs and design: [`docs/research/second-map.md`](../../research/second-map.md).

## Questions

## Attempt log

### Attempt 1 (2026-11-09)

- **Tried:** `asset-pack` got `--mission <stem>` (repeatable; `Layout::with_missions`, `resolve` walks each extra mission and
  sums the statics against the fixture; default output unchanged, test `a_second_mission_adds_its_assets_and_the_default_plan_is_unchanged`).
  Ran `PATH=~/.local/opt/ktx-4.4.2/bin:$PATH cargo run --release -p botzin-asset-pack -- build --mission iceland`
  (under the heavy lock): `PASS asset-pack: 101 assets ... 0 missing; 37 TSStatic objects match the content pack`.
- **Written to `work/converted/data`:** `textures/{snow,snow_rock,icecrack}.{webp,ktx2}` (the `.ter` names
  `base/data/textures/...`, so they are under `textures/`, not `terrains/`; T-193 must resolve them from the `.ter`
  header path), `skies/iceland_01..06.{webp,ktx2}` and `skies/sky_iceland.json`, `environment/{rain,water_splash}.webp`
  (+ `rain.ktx2`), `shapes/scene/woodbridge*.glb`, `movies/dirigible8.json`.
- **Correction to the phase 1 note:** `envMapTexture "fps/data/skies/sunset_0007"` is set by world_1 too
  (`world_1.mis:893`); the tool reports it `absent` ("no such file in the install; the original cannot load it either").
  Nothing to convert.
- **Checks:** same as T-190 (workspace tests, clippy, bun tests). `tooling/index.md` documents `--mission`.
- **Oracle:** PASS.

- **Orchestrator review (2026-11-09): PASS.** Suites (`work/s-0109l/`) pass on this tree. `pnpm test` first failed: turbo replayed a stale sim WASM because Rust packages' turbo inputs missed their path-dependency crates; fixed in the same round (15 crates, `rust-gate inputs`). Done.
