# T-112: Terrain chunk level of detail, as the original draws it

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when all of these hold.
  (1) **Code, cited.** The chunk level selection, the edge points between chunks of different levels and the grow-factor
  morph are named from the binary (`bin:` addresses, stock checked first: tge14 `terrRender.cc:426-458` and `:718-836`,
  `terrData.cc:1388-1433`). Already cited by T-105: `pref::Terrain::screenError` registered in `bin:0x61f800` with default
  `bin:0x722820` = 4.0; `mPixelError` computed at `bin:0x6258dd..0x62591e` into `DAT_009b4f00`; `emitTerrChunk` `bin:0x620010`
  (read of `DAT_009b4f00` at `bin:0x620154`).
  (2) **Pure test.** A Rust test computes the chunk levels of `world_1.ter` from the T-089 camera
  (eye (-147.0725, -254.0896, 81.3388), forward (0.9578, -0.2693, -0.1000), 1024 wide, 90 degree horizontal FOV) and checks them
  against values worked by hand from the cited code for at least 5 chunks of each level, including the level counts
  (T-105 model: 3921 level 2, 55 level 1, 31 level 0, 89 full; `HYPOTHESIS` until this test reproduces them from code, not from
  `work/t-105/lod/lodmodel.py`).
  (3) **Held-camera measurement.** With the T-089 images (`work/t-089/run3/s2_on.png`, `s1_off.png`) and new port captures
  `p-on`/`p-off` at the T-089 camera and `?debug&fogstart=500` for off, using the T-089 patch f (`work/t-089/run3/fmap.py`, 9x9,
  sign-weighted by `|210 - off|`), every patch with original f > 0.75 and x >= 900 is within 0.03 of the original, **textured
  patches included** (no `sd < 10` filter; T-105 review found 0.035 to 0.05 there, for example (960, 372) 0.923 / 0.874 and
  (384, 336) 0.779 / 0.741), and the far-ridge silhouette row at x 900 to 1020 matches the original within 1 pixel.
  (4) An agent that did not write the change records the comparison in this file.
  (5) `pnpm --filter @botzin/game test`, `test:e2e`, the T-078 static budgets (draw calls, triangles) and the completion line pass.
- **Attempts:** 0/3
- **Depends on:** T-105. Parked: the gain is about 0.01 to 0.05 in fog amount on ridges beyond 380 units (T-105 review);
  pick it up after the MVP or when a parity task needs far-terrain silhouettes.

## Objective

Draw the terrain at the original's per-chunk level of detail (screen error 4) instead of the full mesh, so far ridges sit where
the original puts them.

## Done when

- [ ] LOD selection, edge fixing and morph cited from the binary
- [ ] Rust pure test of the chunk levels at the T-089 camera passes
- [ ] Far-ridge f within 0.03 (textured patches included) and silhouette within 1 pixel
- [ ] Independent comparison recorded; tests, e2e, budgets and the completion line pass

## Notes / evidence

- Evidence and model: `docs/research/sky-water.md` ("High-haze terrain residual"), `docs/research/world-lighting.md` ("Terrain
  level of detail"), `work/t-105/lod/` (`lodmodel.py`, `run_model.py`, `model-output.txt`). The model moves grazing hits 2 to 5
  units farther and explains about half of the far-ridge residual (+0.008 of +0.016 on 13 low-texture patches at x >= 900,
  correlation 0.88); the edge points and the morph are not modelled.
- The port draws the full mesh in `packages/terrain-view` (`buildTerrainGeometry`). The level selection is ported engine logic:
  write it in Rust (`packages/terrain`, INV-STRUCTURE-005) and keep `terrain-view` the three.js shell that builds the
  geometry from the levels.
- The per-texel lighting filter already follows the chunk level (`research/world-lighting.md`); only the geometry does not.
- Per-frame chunk selection changes the geometry every frame; measure the cost against the T-078 budgets before choosing
  between rebuilding index buffers and a morph in the vertex stage.

## Questions

None yet.

## Attempt log
