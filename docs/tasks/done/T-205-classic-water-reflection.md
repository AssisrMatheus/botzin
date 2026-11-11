# T-205: Classic water reflection as the original draws it

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) a unit or parity test reproduces, from the original's decompiled water render code, the
  vertex colour of the specular and environment passes for named inputs (eye, sun direction, `specularColor`,
  `specularPower`, `envMapIntensity`, the textures bound), each value cited to a binary address; and (2) the water cells of
  `work/t-211/original/frames/icecrack-{real,pink}.800.png` pass the cell rule (`docs/architecture/validation.md`,
  "Whole-scene frame comparisons use the cell rule", owner 2026-11-11) against port frames rendered from the same
  records; the water region is fixed in the mask file before the run. If (2) passes on the frames of the code already
  committed, (1) is the existing parity test. The orchestrator runs the suites.
- **Attempts:** 1/3
- **Depends on:** T-197 (frames, tool and diagnosis); T-206 for the frame part (terrain inside the fixed water region). Filed by the owner on 2026-11-10; started the same day on the
  owner's go.

## Objective

The port's Classic water reflects the sun and the sky the way the original's code does, ported from the binary, not
tuned to the frame.

## Done when

- [x] The original's water specular and environment passes are read in the binary and checked against stock
      `fluidRender.cc`, with any difference cited (address, constant)
- [x] What the specular mask (`specularMaskTex`, `0x346ac0`) and the environment map bind on `iceland` and `world_1`
      is settled from code, not guessed. Today both are `HYPOTHESIS` (`water.ts:220-222`; `sky-water.md`, mission
      field `envMapTexture` not read by `WaterBlock`)
- [x] Port updated in `apps/game/src/renderer/water.ts`, with parity tests of the ported terms
- [ ] The oracle's frame check passes on icecrack (real and pink); frames saved under `work/t-205/frames/`
- [x] `world_1` water unchanged or re-blessed with the frames viewed and the reason stated (orchestrator): Classic
      row 1 `tick0` re-blessed on the owner's approval, 2026-11-10 (below)
- [x] Suites pass (orchestrator)

## Notes / evidence

- **What the frames show (T-197, `work/t-197/frames/icecrack-real-side.png`).** The water beyond the icecrack ledge
  (surface z 59.2, `iceland.mis` `I:473-474`) accounts for 9-13% of the compared pixels that fail. The port draws a broad, near-white
  sun glint (luma 234 at (620,460), 189 at (780,560)). The original shows a softer sheen there (152, 153), with
  the sun at elevation 15 (`I:51`). This replaces T-197's proposed gap 2 ("Water specular on iceland").
- **Sun reflection, not a mirror (owner, 2026-11-10, as a lead).** The owner expects a sun reflection, not a mirror
  image of the bot. The binary agrees so far: its `WaterBlock` fields are the stock 1.3/1.4 depth-map set
  (`sky-water.md`), with no reflection-texture or render-target field. Its only "reflect" strings belong to the audio
  environment (`reflections` `0x347a50`, `reflectionsDelay` `0x347a00`) and a DTS material flag ("Used as a
  reflectance map." `0x346ce8`). A planar mirror reflection would need new evidence in the binary. Until then it is out
  of scope and `HYPOTHESIS` only.
- **Inputs on iceland** (`work/scripts/decompiled/base/data/missions/iceland.mis:473-510`): `specularColor` "1 1 1 1",
  `specularPower` 6, `envMapIntensity` 0.4, `envMapTexture = "fps/data/skies/sunset_0007"`. The engine has no field
  named `envMapTexture`; it has `envMapOverTexture` `0x346b00` and `envMapUnderTexture` `0x346ae8`. The same pattern
  exists on world_1 (`sky-water.md`).
- **Where to start.** Stock `fluidRender.cc:839-843` (specular vertex colour) and the environment pass. Find the
  matching functions in `work/unpacked/botzin.patch.exe` with REA (Ghidra), and check what the null specular mask and
  the null environment texture sample as in the original's GL path. Port only as much as a faithful port needs
  (ADR 0001).
- **Water region, fixed before the run (orchestrator, 2026-11-10):** T-197's attribution boxes `water`
  (`work/t-197/attribute.py`): icecrack-real (500,430)-(1024,675) (cut at the bottom bar), icecrack-pink
  (560,430)-(900,640). Score each by masking its complement plus the T-197 HUD masks: real `above=0,0,1024,430`,
  `left=0,430,500,245`; pink `above=0,0,1024,430`, `below=0,640,1024,128`, `left=0,430,560,210`,
  `right=900,430,124,210`.
- Reuse the original's frames in `work/t-185/original/frames/`; no Proton launch without the owner's approval.

## Questions

The fixed pink rectangle includes foreground terrain and precipitation. Two disjoint foreground rectangles already
exceed its entire 5% failure budget (attempt 1 below), independently of the water. Can T-206 (terrain renderer, outside
this task's write paths) be completed before this oracle is retried? Random precipitation also affects these rectangles.
**Orchestrator answer:** proceed with the in-scope work; the orchestrator re-scores the fixed regions after T-206.

**New scope question:** the binary uses 64-unit fluid blocks on these maps, but
`apps/game/src/renderer/world-fog-water.ts` hard-codes 32. May T-205 also change that file and its test
`apps/game/src/renderer/world-fog.test.ts`? They are outside the authorized `water*.ts` write paths. **Orchestrator
answer:** granted for attempt 1.

## Attempt log

### Attempt 1: 2026-11-10, re-analyst (Codex)

- **Tried:** compared `bin:0x607bd0` and `0x607e20` to stock `fluidRender.cc`; evaluated the specular and
  environment colours per vertex in the existing regular grid. Captured with the T-197 script, one shot per run.
- **Oracle:** FAIL; parity test not yet built. `frame-compare` at tolerance 24, shift 0 and the fixed masks gives
  real **76.59%** (112,430 pixels) and pink **69.62%** (71,400 pixels). Outputs and PNGs: `work/t-205/`.
  Port mean luma on centred 10x10 rectangles at (620,460), (780,560): real 112.0, 155.4; pink 166.4, 153.0;
  prescribed references 152 and 153. The first point fails on both cameras.
- **Learned:** `0x607cf3..0x607d2b` agrees with the stock Z-only dot product: opcode `dc c9` multiplies x87 ST1,
  not ST0. `0x6053ad..0x6053d4` writes environment RGB 1 and the swing/intensity alpha. The draw binds a null
  specular handle as texture 0 (`0x6088f8..0x60891f`) and selects a null over/under handle as 0
  (`0x608082..0x6080b2`, `0x608bf2..0x608bf8`). OpenGL 1.4 passes a fragment through an incomplete texture unit;
  whether texture 0 remains incomplete through the entire original render is still unverified.
- **Outside scope:** pink foreground rectangles (560,600,120,20) and (560,620,200,20) have 1,329 and 2,296
  failing pixels respectively, against a budget of 3,570 of 71,400. These show ground and precipitation, not visible
  water; T-206 owns the terrain diagnosis. The diagnostic rectangles were not added to the oracle masks.
- **world_1:** viewed `work/t-087/original/port-ref.png` (before), `work/t-205/frames/world1-after.png` and
  `world1-original.png`; the visible water looks similar before and after, but the captures differ in time and scene,
  so unchanged pixels are not established and the orchestrator must review it.
- **Narrow checks:** water clock/depth/eye tests 17/17, game typecheck and game lint pass; Prettier passes on the
  touched files. These existing tests do not provide the required reflection parity test.
- **Next:** resolve the external foreground failure, finish texture-zero provenance and a parity test, then rerun
  both cameras. The original's adaptive quadtree is not reproduced by the port's fixed four-unit grid.

#### Attempt 1 continued (orchestrator review)

- **Implementation:** `bin:0x604cd0`, `0x606d80`, `0x6058e0` and stock `fluidQuadTree.cc:35-42,420-556` use
  high-detail vertices eight units apart in high-resolution mode and alternate the cell diagonals. Iceland's block is
  1024 units wide (`iceland.mis:474-476`), so its old 128-segment grid was already **eight**, not four, units per
  cell; world_1's 512-unit grid was four. The port now uses the eight-unit step and alternating diagonals for both,
  interpolates surface and shore UVs as well as reflection colours, and shares the reflection expressions with the
  numeric parity test. The original switches to morphing and coarser blocks beyond 75 units (`0x604cd0`); the port
  still uses the high-detail grid there.
- **Parity:** `bun test src/renderer/water-reflection.test.ts` passes for named eye, sun, vertex, colour, power and
  environment inputs, including iceland's azimuth 20°, elevation 15°, colour 1/1/1/1, power 6 and intensity 0.4.
  Both unset texture handles bind zero; the texture-upload audit is in `research/sky-water.md`.
- **Fixed-mask frame oracle:** real **78.15%** of 112,430 pixels; pink **71.83%** of 71,400 pixels, tolerance 24,
  shift 0. `work/t-205/{real,pink}-final-score.txt` records the exact unchanged masks. Both FAIL the 95% part.
- **Water-only diagnostic, not the oracle:** a separate muted render forced the water material to opaque magenta,
  with depth testing against the scene, at each recorded camera; exact magenta pixels inside the fixed region and
  outside HUD masks define the set. `work/t-205/water-score.py` compares the normal frames on that set at tolerance
  24 and shift 0: real **81.67%** (65,307 / 79,964); pink **80.93%** (38,205 / 47,210). Snow particles and other
  overlays can remove coverage from this conservative key-colour set. Coverage, camera records and diagnostic PNGs
  are in `work/t-205/coverage/`, `work/t-205/*capture.json` and `work/t-205/frames/`.
- **10x10 mean luma**, centred at (620,460), (780,560): real **112.0, 152.5**, pink **149.4, 152.0**; prescribed
  references 152, 153. The real capture's first point is **not visible water** in the geometry render: pixel (620,460)
  is (85,112,121), not magenta, and the entire centred 10x10 patch has exactly the same 112.0 mean in the earlier
  `work/t-197/port/icecrack-real.png` before any T-205 water edits. The actual original real image has 135.3 mean
  in that centred patch. The pink capture has visible water at both sample points. This geometric discrepancy is
  reported for the orchestrator; neither the fixed masks nor the requested reference values were changed.
- **world_1:** the T-087 reference is a prior build at a different scene time; the current tree was captured at its
  camera as `work/t-205/frames/world1-final.png`. It cannot establish equal scene state, so the orchestrator checks
  world_1 through the Classic suite.
- **Correction and stop:** the earlier stock-based eight-unit claim is wrong for Botzin. `bin:0x6296c0` passes the
  mission terrain's square size to `bin:0x60a7d0` (stored at fluid `+0x10`), then calls `0x628d00`, which calls
  `0x60a410`; both missions set the size to 8 (`iceland.mis:64`, `world_1.mis:65`). `bin:0x60a410` sets step 1 to twice that value and step 4 to eight times it
  (`0x60a682..0x60a6ca`): **16-unit high-detail cells and 64-unit blocks**. `bin:0x6050d0` uses these steps to
  warp vertices near the camera. Fixing the grid, warp, and the existing 32-unit water-fog interpolation together
  needs `world-fog-water.ts` and `world-fog.test.ts`, outside this brief's write paths. The frame scores above
  are from the interim eight-unit grid, not the corrected original grid.

#### Attempt 1 continued (16-unit grid)

- **Grid and warp:** the depth-map builder retains the mission terrain square size it receives; the water grid uses
  twice that size per cell and fog uses eight times it per block (`bin:0x6296c0`, `0x60a7d0`, `0x628d00`, `0x60a410`,
  `0x60a682..0x60a6ca`). The near-eye warp uses steps 1 and 2 (`0x6050d0`), including `(step[2]-distance)/step[1]`;
  the old shader's `oneMinus()` added an unintended unit. Water-eye and fog tests cover the named dimensions.
- **Far LOD residual:** `bin:0x604cd0` varies LOD between 75 and 150; `0x606d80` selects high, morph, transition and
  low paths (`0x6058e0`, `0x605b20`, `0x606000`, `0x606bd0`). Faithfully joining the transition blocks and morphing
  their shared edges requires the adaptive fluid quadtree and its index generation, not a bounded shader change;
  it remains unported. No far-LOD tuning was applied.
- **Fixed-mask score:** real **80.10%** of 112,430, pink **79.33%** of 71,400, at tolerance 24 and shift 0; both
  FAIL 95%. Full output and fixed-mask diff PNGs are `work/t-205/{real,pink}-final-score.txt` and
  `work/t-205/frames/icecrack-*-final-diff.png`.
- **Water-only diagnostic:** real **85.36%** (66,074 / 77,405), pink **94.12%** (44,475 / 47,256); this remains
  the separate geometry-keyed diagnostic, not the oracle. Camera and coverage captures were repeated after the grid
  change; masked overlays and particles make the keyed pixel set conservative.
- **10x10 mean luma** at (620,460), (780,560): real **112.0, 151.2**, pink **147.2, 150.4**, against requested
  references 152, 153. The real first point remains the occluding ledge; its coverage render is not magenta there.
- **world_1:** `work/t-205/frames/world1-final.png` is the corrected tree at the T-087 camera. The older reference
  and current scene times do not match, so the orchestrator checks the Classic suite.
- **Narrow checks:** 28 water, underwater-filter and world-fog tests pass; game typecheck and lint pass; Prettier
  passes for the touched files. The orchestrator runs the suites.

### Orchestrator review (2026-11-10)

- Accepted the code: the grid, warp and water-fog blocks follow the mission's square size with the binary's steps
  (`bin:0x60a410`, `0x60a682..0x60a6ca`); the reflection terms are one pure function shared by the shader and
  `water-reflection.test.ts`. Viewed `work/t-205/frames/icecrack-{real,pink}-final-side.png`: pink water matches apart
  from snowflakes; the failures left in both regions are mostly the ledge terrain (T-206) and, on real, the ledge wall.
- Frame part still FAIL (real 80.10%, pink 79.33%; water-only diagnostic 85.36%, 94.12%). The region stays fixed; it
  is re-scored after T-206. The real (620,460) point is the ledge in the port, not water: also re-checked after T-206.
- Suites (`work/orch-w1/`): Classic 9/10, row 1 `tick0` 14 LSB on 15 px at the world_1 canyon water's edge (the new
  grid; `shot` 0 LSB); e2e, MVP 7/7 twice, presets, waiting-camera and the completion line PASS. Owner viewed
  `work/orch-w1/frames/classic-row1-tick0-{before-after-diff,crop-x3}.png` and approved the re-bless; old goldens kept in
  `work/t-091/pre-t205/`. Classic after the re-bless: 10/10 (`work/orch-w1/classic-2.log`).
- Stays open for the frame part; no Attempts bump for the re-score.

### Orchestrator close (2026-11-11): water PASS by the cell rule, approved by the owner

- Re-scored on T-211's synced frames by T-215: icecrack-real water PASS (16 cells); icecrack-pink one cell (155, -14.6
  luma against 13), a lighter ripple patch in the original (water animation phase not synced, `HYPOTHESIS`;
  `work/t-215/review/ice-cell155.png`). The old glint gap (port 234 against 152) is gone. Part (1): the committed parity
  test of this task's earlier attempts.
- Owner review (2026-11-11, `tooling/review-board`, answers in `work/t-215/review/review-result.json`): "Water looks good." Close.
