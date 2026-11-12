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
- **Attempts:** 1/3
- **Depends on:** T-105. Parked: the gain is about 0.01 to 0.05 in fog amount on ridges beyond 380 units (T-105 review);
  pick it up after the MVP or when a parity task needs far-terrain silhouettes.

## Objective

Draw the terrain at the original's per-chunk level of detail (screen error 4) instead of the full mesh, so far ridges sit where
the original puts them.

## Done when

- [x] LOD selection, edge fixing and morph cited from the binary
- [x] Rust pure test of the chunk levels at the T-089 camera passes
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

### Attempt 1 (re-analyst, 2026-11-12): rule and triangulation ported, per-vertex detail weight wired; item 3 met except at one static's edge; not yet independently reviewed

Scope took in T-258 cause B (the per-vertex detail weight). Scripts, frames and logs: `work/t-112/`.

**Code.**

- `packages/terrain/src/lod.rs` (new): `pixel_error`, `square_distance`, `select_level` (`emitTerrChunk`), the chunk tables (`buildChunkDeviance`),
  `fix_edge` (`fixEdge`) and the per-chunk emission of the original's fans (`renderChunkOutline`): vertices (position, uv, normal) and
  counter-clockwise triangles for a camera, into buffers sized once (`TerrainLod::update` allocates nothing). Binary addresses in the module
  rustdoc. FFI in `ffi.rs` (`botzin_terrain_lod_*`), shell in `terrain-wasm.ts` (`createLod`, one copy per frame into preallocated arrays),
  `terrain-view/src/terrain-factory.ts` (`lod` driver: one dynamic mesh, draw range, update ranges, no allocation per frame).
- Per-vertex detail weight: `terrain-detail.ts` takes `perVertex` and wraps the weight in `varying()` (TSL vertex stage, quantised to
  8 bits there), set by `match-engine.ts` when the mesh is the LOD one. `?debug&terrainlod=off` draws the full mesh with the per-fragment
  weight (A/B captures).
- Why a CPU rebuild and not a vertex-stage morph: the original's triangles are ragged (fans with 0, 1 or 3 edge points per side) and their
  vertices carry the weight, so the mesh must be those triangles; a morph of the full grid cannot reproduce fans whose edges are not lattice
  diagonals. Cost: `lod.rs` update is a loop over 4096 chunks and 8320 edges per camera change; it skips when the camera and projection are
  unchanged. Native debug build, T-089 camera: 0.03 s for the whole `lod_world1` test (load, tables, one update). A browser measurement of
  the update was not taken (HYPOTHESIS: well under a millisecond in release WebAssembly).

**Oracle.**

1. **Code, cited: PASS.** `emitTerrChunk` `bin:0x620010` (decompiled: loop, 0.75 at `0x722ea8`, 0.25 at `0x7252b0`, 1e6 at `0x73062c`, 0.03125 at
   `0x7232d0`, level -1 under distance 1), `mPixelError` `bin:0x6258dd..0x62591e` (`mScreenError` `0x9ba48c`, threshold 0.001 at `0x7241f8`, 1e-6 at
   `0x72165c`; arguments `(screenError, 1)`), `fixEdge` `bin:0x621650` (entry sequence read: `minLevel == 2` zero points at `0x6216b9`), `renderChunkOutline`
   `bin:0x622970` (fans at `0x6235e2`, `0x6237b6`, `0x623976`, `0x623b34`), per-vertex weight loop `bin:0x6263d4..0x62646c`. `HYPOTHESIS`: the bodies of
   `fixEdge` and `renderChunkOutline` beyond those anchors, and `buildChunkDeviance` (not located), are stock; the T-105 level counts and the cell and
   silhouette results below are consistent with that.
2. **Pure test: PASS.** `packages/terrain/tests/lod_world1.rs` (ignored, reads `world_1.ter`): 89 / 31 / 55 / 3921 chunks (levels -1 / 0 / 1 / 2)
   as T-105's model, and 24 hand-worked rows (six per level, the morphing ones included: deviance, distance, level, grow) from `work/t-112/hand.py`,
   an independent transcription of stock. Plus synthetic tests in `lod.rs` (levels by hand, flat block = fans, upward and watertight over three cameras).
3. **Held camera: silhouette PASS, f NOT MET at seven patches.** `work/t-112/{lod-on,lod-off-fog,full-on,full-off-fog}.png` (T-089 camera, `capture.ts`, `fmap.py`),
   `sil.py`. Silhouette at x 900-1019: LOD 120 of 120 columns within 1 px (mean -0.24, max 1); full mesh 89 of 120 (mean -1.04, max 5). f, original f > 0.75 and
   x >= 900 (31 patches, textured included): mean |df| 0.0403 -> 0.0282, patches over 0.03: 17 -> 6 (the 24 others are within 0.021; (960, 372) 0.923 / 0.902 was
   0.874, (960, 384) 0.779 / 0.773 was 0.764). The remaining six (936,372) (936,378) (942,384) (948,390) (954,396) (954,402) lie along the white bone static's
   diagonal edge, sd 20-72, and are the same with the LOD off ((954, 402) 0.980 / 0.756 and 0.757): not terrain.
4. **Independent comparison: NOT DONE** (needs an agent that did not write the change).
5. **Tests:** `pnpm --filter @botzin/game test` 1074 pass; `@botzin/terrain` rust-gate lint (host and wasm32 clippy) clean, `bun test` 7 pass;
   `@botzin/terrain-view` eslint, tsc, `bun test` 8 pass. `e2e/perf.ts` (T-078 static budgets, SwiftShader so its timing budgets are invalid by design): 38753 triangles (budget 350000), 38 draw calls (100). `test:e2e` and the full completion line were not run (other agents held the e2e lock); `lint`/`typecheck`/`test` were run per package.

**Detail weight, cell scores (frame-compare cells, bound 13, 50 px; A/B is the same build with `terrainlod=off`).**

| Frame                             | LOD off | LOD on |
| --------------------------------- | ------- | ------ |
| world_4 `masked-rect`             | 15      | 8      |
| world_4 `crater-rim`              | 53      | 51     |
| world_4 `under-lava`              | 0       | 0      |
| world_4 `bridges-lava`            | 51      | 50     |
| world_5 `bridge-near`             | 5       | 3      |
| world_5 `south-far` / `west-wide` | 0 / 0   | 0 / 0  |
| world_5 `north-spawn`             | 2       | 2      |

Named pixels (`tests/lod_detail_world4.rs`, ignored, world_4 `masked-rect` camera; `work/t-112/namedpix4.py` by hand from stock): per-vertex c over the mesh's
triangles at (336,250) 0.375, (368,250) 0.425, (320,350) 0.412, (364,150) 0.331, (300,300) 0.340, (380,380) 0.608, against per-fragment 0.453, 0.502, 0.488, 0.411,
0.405, 0.630; mesh and hand values agree within 0.005. Port/original colour at the cliff band (rows 150, 250, 350, x 316-396): 1.12-1.20 with the full mesh, 1.09-1.14
with the LOD. The hit chunk of those pixels is level -1 (deviance 398-803 raw), so the T-258 premise (a coarse fan) does not hold there: the gain is the steep full-grid
triangles' interpolation, and the original's implied c (0.17-0.32 at 30-35 units) is still below the port's 0.33-0.43; apparent fade distance 44 instead of 60 is a
`HYPOTHESIS` for T-258. T-099's reference ratios (`work/t-099/sample.py`, T-093 camera) hold or improve: near ridge 0.99/1.01/0.98 (was 0.98/1.00/0.98),
nearest slope 0.99/0.96/1.02 (was 0.97/0.94/1.00), near right ground 1.02/0.98/0.95 (1.01/0.97/0.95), distant flat 1.04/1.06/1.10 (1.05/1.06/1.09).

**Classic** (`work/t-112/classic.log`, evidence `work/t-112/classic/`): 9 of 10 rows PASS; row 7 (terrain against the original, T-103's four points) PASS
1.024/1.030/1.008, 1.074/1.052/1.043, 0.981/1.016/1.062, 1.012/1.011/1.049. **Row 1 FAIL (not re-blessed):** shot max 141 LSB, tick0 142 LSB against the golden blessed
at 01:21; 30262 of 921600 pixels (3.3%) differ by more than 1, 4929 (0.5%) by more than 8, all in the mid-distance terrain on the right and its ridge edge (x 476-1279, y 251-408),
none on the bot or the sky (`work/t-112/r1-compare.png`, `r1-diff-shot.png`). Attribution: the LOD geometry and the per-vertex weight; the readback was not repeated with the LOD
off. Against the original, the same terrain improved (the cell and silhouette numbers above); a re-bless is the owner's call.

**Open.** (a) Independent comparison (item 4). (b) f at the bone edge is a static question, not the LOD's. (c) The world_4 cliff band stays about 10% bright: c in the original
is lower than any vertex weight the port computes (T-258). (d) Not ported: frustum culling of chunks (only the screen-border chunks' edge points differ), holes, the far clip, block tiling.
