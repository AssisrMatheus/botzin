# T-192: Convert the iceland assets the pack lacks

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when `work/converted` holds, in the formats of world_1's equivalents, the terrain textures `snow`, `snow_rock`, `icecrack`, `sky_iceland` (6 faces + `sky_iceland.json`), the rain textures (`environment/rain`, `water_splash`) and `dirigible8.json`, `woodbridge*.glb`, produced by a committed tool command (not a one-off script), each checked against its source by the tool, and `asset-pack` takes a mission argument so `build --mission iceland` ends in PASS.
- **Attempts:** 0/3
- **Depends on:** T-189 phase 1

## Objective

Everything iceland draws exists as a converted asset.

## Done when

- [ ] The oracle passes
- [ ] `world_1` unchanged (its existing tests and goldens pass untouched)

## Notes / evidence

- Done in phase 2a (commands in T-189 log): `woodbridge.glb`, `woodbridge2.glb` and both `.ktx2.glb`, `work/converted/data/movies/dirigible8.json`.
- Gap: `asset-pack` roots at `world_1` only (`tooling/asset-pack/src/lib.rs:39`, `cli.rs:33,39`, `plan.rs:49`); it is the only tool that writes the terrain WebP/KTX2, sky WebP and `.dml` manifest. KTX is at `~/.local/opt/ktx-4.4.2/bin/ktx` (not on PATH). Add `--mission <stem>` (Rust tool, tests).
- `envMapTexture fps/data/skies/sunset_0007` (`I:505`) is named by the water block; decide if it is resolvable (`day_0007.jpg` exists, HYPOTHESIS).
- Umbrella: [T-189](T-189-load-snow-map.md); inventory, needs and design: [`docs/research/second-map.md`](../../research/second-map.md).

## Questions

## Attempt log
