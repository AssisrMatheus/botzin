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

- **Owner, 2026-11-12 (review-board `work/review-1112-owner/review-result.json`):** row 1 re-bless approved; "If this is purely a LOD issue, i have plans to raise LOD distances after, so LOD should be ignored for the moment." — LOD distances will be raised later by the owner; ignore LOD-only differences for now.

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

### Validation (re-architect Opus, 2026-11-12)

**Verdict: items 1 to 4 PASS; item 5 waits on the row 1 re-bless (recommended) and on `test:e2e` and the completion line, which nobody ran.**
Every browser run used a tree exported from HEAD `59e6de4` (`git archive`, so other workers' uncommitted `apps/game` edits are left out).
Scratch files: `work/t-112-261-val/` (`drive.sh`, `drive2.sh`, `scripts/{row1,held,closer}.py`, `logs/`, `summary*.txt`). No source edits.

1. **Code, cited: PASS.** Read with `objdump -d` on `work/t-183/botzin.patch.exe`. Ghidra was not opened because instruction-level reads settle these.
   - `emitTerrChunk` `0x620010..0x6201f5` matches stock `terrRender.cc:426-458` instruction for instruction: it starts from `1e6` (`0x73062c`); `squareDistance < 1` gives level -1 (`0x620124..0x620151`); the loop runs `edx = 2..0` with `heightDeviance * 0.03125` (`0x7232d0`) `/ mPixelError` (`0x9b4f00`), clamps to the minimum, breaks when the distance is at least that value, clamps at `* 0.75` (`0x722ea8`) and computes grow `= (d - clamp) / (0.25 (0x7252b0) * sub)`.
   - `mPixelError` `0x6258dd..0x62591e`: `mScreenError >= 0.001` (double at `0x7241f8`) ? `1 / dglProjectRadius(screenError, 1)` : `1e-6` (`0x72165c`). This is stock `:1789-1791`.
   - `fixEdge` `0x621650`: the min, max and grow merge of `c1` and `c2`, then `minLevel == 2` gives `pointCount = 0` (`0x6216b9..0x6216ca`). This is stock `:715` onwards.
   - `renderChunkOutline` `0x622970`: each of the four anchors writes `6` (`GL_TRIANGLE_FAN`) and `10`, as stock `:1345-1499` does.
   - Weight loop `0x6263d4..0x62646c`: `clamp((zdd - d) / zdd, 0, 1) * (1 - haze) * 255 (0x71fe30) + 0.5 (0x71c730)`, then `fistp`. That is the 8-bit per-vertex weight.
   - The remaining `HYPOTHESIS` (the bodies of `fixEdge` and `renderChunkOutline` past these anchors are stock) is low risk: every anchor and both full functions I read equal stock. It can stay labelled; it does not block this task.
2. **Pure test: PASS.** `cargo test -p botzin-terrain -- --include-ignored` passes (11 unit tests, plus `lod_world1`, `lod_detail_world4` and `assets`; `logs/cargo.log`). I re-derived two rows with my own transcription of stock `buildChunkDeviance` (`terrData.cc:1388-1433`), `getSquareDistance` and the loop above, without `hand.py`. Both match the test's values exactly:
   - (36, 11): `[50, 171, 171]`, 474.6338, level 0, grow 0.700848.
   - (39, 38): `[77, 77, 241]`, 580.2506, level 1, grow 0.
3. **Held camera: PASS for the terrain.** The fresh HEAD captures (`held/`) reproduce the worker's numbers exactly.
   - Silhouette: 120/120 columns within 1 px with the LOD (mean -0.24, max 1), 89/120 with the full mesh.
   - f, 31 patches with original f > 0.75 and x >= 900, textured included: mean |df| 0.0282 (LOD) against 0.0403 (full mesh); 6 patches are over 0.03 (17 with the full mesh).
   - The 6 are (936,372) (936,378) (942,384) (948,390) (954,396) (954,402). They straddle the white bone static's right edge (viewed: `held-bone-crop.png`), and their f with the full mesh is within 0.01 of the LOD value. The terrain LOD does not cause them. The literal "every patch" clause fails only there. See the finding below.
4. **Independent comparison:** this entry.
5. **Classic on HEAD, twice** (`logs/classic-{1,2}.log`): 9/10 both times. Rows 2 to 10 PASS, row 9 with no first-start step (`programsSize` 346997 | 347016 x3). Row 1 FAILs with shot 141 and tick0 142 LSB.
   - **Row 1 attribution (`scripts/row1.py`):** HEAD with `?debug&terrainlod=off` is **byte-identical** to the golden in both views (max 0 LSB). Every changed pixel comes from the LOD switch, which covers the geometry and the per-vertex weight. T-261 and the other commits since the golden move nothing.
     - shot: 30262 px over 1 LSB (4929 over 8) at x 7-1279, y 251-719. The large deltas are on the mid-distance hill and its ridge edge (x 476-1279, y 251-408); the small ones are on near ground.
     - tick0: 78694 px over 1 (15449 over 8) at y 338-575, on far and mid terrain and ridge lines.
     - The bot, the sky and the HUD do not move. Images viewed: `row1-{shot,tick0}-golden-on-diff.png`.
   - **Against the original** (row 1's own view has no original frame, so `scripts/closer.py` compares, over the pixels the switch moves, two cameras that do have one):
     - T-089 camera (`s2_on.png`), 26428 px: mean abs error is (10.4, 11.0, 11.7) with the LOD and (13.1, 13.7, 14.0) with the full mesh; the LOD frame is closer on 65% of the pixels and the full mesh on 29%. Fog off (`s1_off.png`): 63% against 31%.
     - T-087 camera (`sky-water.png`; HUD, bot and blimp masked), 40081 px: (6.5, 5.8, 4.5) against (7.9, 7.0, 6.0), LOD closer on 66% against 28%. Above y 330, the far ridges: 92%.
   - **Recommendation: re-bless row 1 on HEAD.** The move is entirely T-112's, and it moves the terrain toward the original.

**Findings.**

- (a) At the T-089 camera the bone static's right edge sits about 1 px off the original's. This is the only reason item 3's f clause has 6 patches over 0.03. Proposed task: "White bone static edge at the T-089 camera: projection or shape-detail offset (6 f patches)".
- (b) `test:e2e` and the completion line are still to run after the re-bless.

### Orchestrator, 2026-11-12: provisional row 1 re-bless

On the validator's recommendation (row 1 byte-identical to the previous golden with `terrainlod=off`; the LOD frame
closer to the original on 65-92% of moved pixels), Classic row 1 was re-blessed from an export of HEAD `94111ad`
(`work/rebless-1112b/`, check 0 LSB on both views). The previous goldens are in `work/t-091/golden-backup-2026-11-12b/`
(the ones before T-245's re-bless in `golden-backup-2026-11-12/`); to revert, copy them back over
`work/t-091/classic-golden-*`. Item 5 (`test:e2e` and the completion line) runs in the session's closing suites; the
owner reviews the moved terrain in review-board.

### Item 5 (re-architect Opus, 2026-11-12)

**Item 5 is not met yet; the only blocker is T-274's interpolation flake.** On HEAD `1274c63` (logs in `work/t-274-val/`):

- The completion line passes (`completion.log`; it includes `@botzin/game test`).
- Classic is 10/10 with row 1 at 0 LSB against the re-blessed golden (`classic.log`).
- `test:e2e` passed 1 run of 2. Run 1 failed only `[dev] inspector: interpolation toggle …` (`e2e-1.log`).

That check also fails with the terrain LOD forced off (`work/t-274/head-off-inspector.log`), so the failure is not T-112's. The item's literal clause still needs a green `test:e2e`. The T-078 static budgets passed in attempt 1. Tick item 5 and close T-112 once T-274's attempt 2 gives 3 consecutive passes. Nothing else about T-112 needs work.

### Item 5 (re-architect Opus, 2026-11-12, second check)

**Item 5 is still not met. Only T-274's flake blocks it.** On HEAD `6e213e7` (`work/batch-1112-val/`): `test:e2e` passed 1
of 3 runs. Runs 1 and 3 failed only `[dev] inspector: interpolation toggle`, a deterministic third frame after toggling
interpolation back on (T-274's validation). Classic is 10/10, and lint, format and typecheck pass. The test failures in the
export are export artifacts (T-274's validation). T-112's LOD is not implicated: the same check failed with the LOD forced off
(`work/t-274/head-off-inspector.log`). Tick item 5 and close T-112 when T-274 passes 3/3. Nothing moves.
