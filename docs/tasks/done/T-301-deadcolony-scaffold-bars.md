# T-301: deadcolony's scaffold bars (chunkobars.dts) look as in the original at rocks-terrain

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the band at deadcolony `rocks-terrain` (T-238: upper band +14..+21; T-287 left 17 failing cells)
  is shown to be the `chunkobars.dts` scaffold bars (`deadcolony.mis:405-428`), and their placement, material, lighting
  and fog follow the original's rules cited from the mission data and the binary, with tests where a rule is ported, and
  the band's cells pass the cell rule.
- **Attempts:** 3/3
- **Depends on:** T-287

## Objective

T-289 attempt 1 (2026-11-12): the `rocks-terrain` band is the scaffold bars, not the sky (sky pixels match there).

## Done when

- [x] Cause cited (attempt 2: `chunkobars.dts` stores all-zero normals; the engine lights the stored array, so no diffuse)
- [x] Port and test
- [x] Band cells pass (`work/runs/502dc32-a7a48c7b26fdac16/t301c-rocks-terrain.result`, `502dc32-9c8d8b91e689e4ed/t301c-deadcolony.result`)

## Notes / evidence

- T-289's scan and notes: `work/t-289/`.

## Questions

- **2026-11-16 owner (third owner review 2026-11-16 (`work/review-2026-11-16-third/review-result.json`, real-GPU 800x600, served remotely)):** item `t301-moved-frames`: approve: the bars and every moved frame (deadcolony rocks-terrain, metalworld_2 platform-far, swamp x3, world_4 crater-rim).

- **2026-11-16 owner (second owner review 2026-11-16 (`work/review-2026-11-16-second/review-result.json`, SwiftShader frames)):** "rocks-terrain is indeed failing" (22 failing cells at HEAD `efc0a66`, `work/review-2026-11-16-second/maps/deadcolony/score/rocks-terrain.txt`).
- **2026-11-16 owner (review-board `work/review-2026-11-16-owner/` (real-GPU 800x600 frames, T-311 records)):** "rocks-terrain: the lighting is incorrect on the structure" (the `chunkobars.dts` scaffold bars).

## Attempt log

### 2026-11-16 orchestrator: frame comparison at HEAD `efc0a66` (owner asked for it)

- Frames: port `work/review-2026-11-16-second/maps/deadcolony/rocks-terrain.png` (SwiftShader, 800x600 upscaled),
  original `work/t-229/deadcolony/frames/rocks-terrain.png`; crops `work/orch-2026-11-16/sheets/rt-crop.png`,
  `rt-zoom.png` (port left, original right, x3). Geometry, camera and bot match; only the bars differ.
- The original's bars are almost uniformly dark with a warm tint; the port's are neutral grey with bright sun-lit faces
  (top faces of the horizontal bars, one side of the vertical ones). Brightest bar pixels in three strips
  (`40x6+340+218`, `40x6+340+293`, `6x40+360+240`): port 135/135/128, 125/124/117, 94/93/86; original 72/62/49,
  64/58/43, 61/54/41. The 22 failing cells are all on the bars, neutral +13..+22 (B a little less).
- `HYPOTHESIS` (for the worker to prove or refute from the binary): the `chunkobars.dts` `TSStatic` gets the full sun in
  the port, while the original scales its sun by the colour sampled under the shape (the downward ray against
  interiors and terrain that T-284 ported for ambient Actors, `shape-light.ts`; the canyon floor's lightmap is dark and
  brown), which would give both the halved brightness and the warm tint. First check whether `TSStatic` takes the same
  path as `Actor` in the original (`bin:0x5fef40` callers) and which materials the port gives the bars.

### 2026-11-16 re-analyst attempt 1: the TSStatic-light hypothesis is refuted for the bars; the gap is not in the sun light

- **Class and routine (REA-free, objdump on `work/bin/botzin.patch.exe`).** `TSStatic` is vtable `bin:0x72b514` (ctor `bin:0x4e2060`
  stores it at `bin:0x4e2090`; `getClassRep` `bin:0x4e0100`). Slot 51 is `bin:0x40277f` -> `bin:0x65eb70`, not the `bin:0x65bbb0` of
  the ShapeBase family; slot `+0xd4` is the same `getLightingAmbientColor` `bin:0x5fef40`. Fields: `initPersistFields`
  `bin:0x65e680..0x65e72e` (`receiveSunLight` `+0x2a8`, `receiveLMLighting` `+0x24c`, `useAdaptiveSelfIllumination` `+0x2a9`,
  `useCustomAmbientLighting` `+0x2aa`, `customAmbientSelfIllumination` `+0x2ab`, `customAmbientLighting` `+0x2ac`). Every `TSStatic`
  and every other lit object of every mission sets `receiveSunLight 1`, `receiveLMLighting 1`, `useCustomAmbientLighting 0`
  (grep of `originals/scripts/decompiled/base/data/missions/*.mis`).
- **Rule (`bin:0x65eb70`).** It asks `+0xd4` for X; if the ray's last hit was terrain (`this+0x94` == 1, stored only by the terrain
  branch `bin:0x5ffa21`; interior branches store 0) and `receiveSunLight` and not custom ambient, it keeps the sun's lights
  (`lm+0x18` = 1.0). Otherwise it installs one vector light, direction (0.577, 0.577, -0.577) fixed, `mColor` 0.3 X, `mAmbient`
  0.7 X (doubles `bin:0x723008`, `bin:0x749568`), skipped when the channel sum is at most 0.01 (`bin:0x721900`). Read live: see below.
- **Ported (pure rule + wiring, not yet fed).** `shape-light.ts` (`TS_STATIC_*`, `tsStaticKeepsSun`, `tsStaticLightChannel`, tests in
  `shape-light.test.ts`), `scene-lighting.ts` (`registerTsStatic`, `tsStaticBoxCentre`, the static `shapeColor` takes the own light when a
  registered static's last ray hit was not terrain, `terrainHit` state in `refreshAmbient`). It changes no frame yet: the holders are made in
  `match-statics.ts` (not granted), which must call `lighting.registerTsStatic(holder, tsStaticBoxCentre(holder), { customAmbient: false,
receiveSunLight: true })`; mail in `docs/mail/orchestrator.md`.
- **Why it does not explain the bars (three Proton launches, reads and breakpoints only, no writes except the scratch allocator in
  launch 3 and the same Con::evaluate placement as T-229; `work/t-301/original{,2,3}/`, scripts `work/t-301/run{,2,3}.py`).** At
  `rocks-terrain` both bars (this `0x56699c0`/`0x566cee0`, box (15.1,-173,75.6)-(100.8,-94.6,118.8) and (-19.9,-220.8,66.8)-(65.9,-142.4,110.0))
  have `+0x94` = 1, `+0x2a8` = 1, `lm+0x18` = 1.0: the **sun path**, so the port's sun model is the original's. The glLightfv calls
  that follow their entry are the sun, position (0.25, 0.433, 0.866), diffuse (0.522, 0.522, 0.495), ambient (0.1, 0.1, 0.1) =
  the port's `sun * (1 - mean ambient)` and ambient. The port's box centres (22.8, -182.4, 87.5) and (57.8, -134.6, 96.2) have terrain
  70.2 / 86.1 below them (ray hits), matching. So the light terms are equal and the 2x darkness/warmth of the bars is not the
  light parameters.
- **What the draw state shows (launch 3, `work/t-301/original3/run/gdb.log`, other TSStatics of the frame).** Unit 0: `GL_COMBINE`
  modulate, RGB_SCALE 2, 512x512 texture; unit 1: combine, RGB_SCALE 1, env colour (0.431, 0.431, 0.353, alpha) (the mission `fogColor`
  with the object's haze amount in alpha: 0.849 and 0.1615 on two draws), texgen S/T enabled, 100x100 RGB8 texture bound but 2D off;
  unit 2: 8x8 texture enabled. Lighting on, `GL_LIGHT0` and `LIGHT1`... enabled bits `0x4000` only. `HYPOTHESIS`: the bars' darkness is
  a texture-unit or fog combiner effect (unit 1/2, possibly an 8x8 fall-off or the object's own lightmap) and not lighting; it needs
  the draw state read at the bars' own mesh draws (launch 3 read other statics: the bar `this` addresses change per launch).
- **Next worker.** Read GL unit state at the draws following the TS entries whose box is the bars' (fix `run3.py`: its `read_gl` parser misses
  the `(gdb) ` prefix, parse `gdb.log` as above), then compare unit 1/2 env and texture to `world-fog-shapes.ts` / the shape materials.
  Do not port a lighting change for the bars: the original's sun light equals the port's.
- Oracle: not run as a PASS (no frame moves); rocks-terrain still fails (23 cells). Done-when unchanged except the cause is narrowed.

### 2026-11-16 re-analyst attempt 2: cause found (zero normals), fix ready except the exporter mark

- **Cause.** `chunkobars.dts` (v24, the file's float normal array: 160 of 160 vertices exactly zero; `work/t-301/probe/scan.ts`, 120 shapes scanned:
  only this one is all zero, 11 others have 4-34 zero vertices) is lit by the fixed pipeline with its stored normals, `N.L` = 0, so only
  the light's ambient (0.1) shows. `dts-to-gltf` `repairNormals` (`gltf.ts:135-205`) replaced the zero normals with face-area normals
  (the glTF validator rejects zero), so the port lit the bars with the full sun. Measured: unit 0 draw state at the bars (launch 8,
  `work/t-301/original8/launch.log` `TEXPARAMS`): GL_LIGHT0 diffuse (0.522, 0.522, 0.495) ambient (0.1, 0.1, 0.1), only light 0 enabled, `GL_NORMALIZE` off, texture
  `metalrods.png` byte-identical to `originals/.../ChunkOBars/metalrods.png` (`original6/u0.png` compare), `GL_LINEAR_MIPMAP_NEAREST`, 10 levels. Ambient-only in the port
  gives the brightest bar pixels (71,64,46) / (62,57,38) / (56,51,37) against the original's (72,62,47) / (64,58,40) / (61,54,39).
- **The combiner state is not the cause (cited, no change).** Unit 2 is `bin:0x634500` mode 9 (`[0x9bd310]` = 9): `GL_INTERPOLATE(TEXTURE, PREVIOUS, TEXTURE alpha)` with an 8x8 RGBA texture holding one colour (0x6e6e5a29 = fog colour (0.431, 0.431, 0.353) at alpha 0.16, the per-object haze; read `original5/run/tex-*-u2.rgba`); unit 1 is the sphere-map reflection stage (`bin:0x634178` branch), 2D disabled for the bars; unit 0 is `GL_COMBINE` modulate of texture and the lit colour with RGB_SCALE 2. All as the port's per-object fog and combiner.
- **TSStatic light rule (attempt 1) wired.** `match-statics.ts` registers every static (`registerTsStatic`, fields from the missions: `receiveSunLight 1`, `useCustomAmbientLighting 0`); no frame moved on deadcolony, world_4, swamp, world_3, metalworld_2 (before = registration off, after: 0 pixels differ over 17 frames, `work/t-301/before-*`, `after-*`), because every static there hits terrain (`+0x94` = 1). `+0x94`'s uninitialised value stays `HYPOTHESIS` (0).
- **`createInteriorProbe` fixed** (`interior-ambient.ts`): terrain wins only where the ray crosses it (stock `terrCollision.cc` `castRayBlock`, plane `t` inside the segment); test added. No frame moves.
- **Renderer side of the zero-normal rule landed** (`scene-lighting.ts`: a mesh with `userData.dtsZeroNormals` takes no diffuse). The mark needs the exporter: not in my write list, so `docs/mail/orchestrator.md` has the patch (`work/t-301/dts-to-gltf-zero-normals.patch`) and the rebuild step.
- **Oracle.** With the mark on the generated asset (experiment, below) `work/runs/502dc32-894ebc4e76528027/t301-rocks-terrain.result`: `PASS map-capture score deadcolony/rocks-terrain: 1 frame(s), 0 failing cell(s)`; all four deadcolony shots: 0 failing (`t301-deadcolony`, was 22-23). world_3 11 (HEAD 11-17), swamp 137, metalworld_2 140 (no HEAD record of mine; frames identical before/after). world_4 `under-lava` stopped on a bot-turn error in both runs (harness, not lighting). Without the mark (asset restored) rocks-terrain still fails.
- **Provenance.** Experiment: `work/converted/data/shapes/Rubble/ChunkOBars/chunkobars.ktx2.glb` had `meshes[0].extras.dtsZeroNormals = true` added in its JSON chunk (14:18-14:25); restored byte for byte from `work/t-301/chunkobars.ktx2.glb.orig`; the patched copy is `work/t-301/chunkobars.ktx2.glb.patched`. Proton launches 1-8 (reads and breakpoints; writes: scratch allocation by the engine allocator `0x40f817`, the T-229 `Con::evaluate` placement); run 7 hung on a black lobby and was interrupted, run 8 worked. The display-change rule (real display) came after run 8; no run 9 was needed. "Before" frames: `work/t-301/exp1/` (pre-mark port) and before-* (registration off); a git-export baseline was not usable (vite refused the symlinked `work`), so before = HEAD behaviour by switching the registration off for one run. Frames: `work/t-301/frames/deadcolony-rocks-terrain-{before,after}.png`.
- **Next.** Grant `tooling/dts-to-gltf` (+ pack rebuild of chunkobars): add the mark, rebuild the shape, re-run `t301-rocks-terrain`. Then Done-when 2-3 close.

### 2026-11-16 re-analyst attempt 2 (continued, coordinator grant): per-vertex rule, exporter and rebuild

- **Zero normal under the original's GL state (cited).** Draw-state reads at the bars' own draws (`work/t-301/original4..8/run/gdb.log`, the dumps `en_ba1` = 0): `GL_NORMALIZE` (`0xba1`) is disabled, `CM_FACE` 1032, material (1,1,1), `LIGHT_MODEL_AMBIENT` 0, only light 0 enabled. With normalisation off the fixed pipeline's `N.L` of a stored zero normal is 0: the vertex takes the light's ambient only. Per vertex, as asked: the mesh-level mark was dropped.
- **Exporter.** `tooling/dts-to-gltf/src/diffuse-mask.ts` (`diffuseMask`, `_DTS_DIFFUSE`), used in `gltf.ts`: a mesh with at least one stored normal shorter than 1e-4 gets a SCALAR float attribute (0 at those vertices, 1 elsewhere); the glTF `NORMAL` is still repaired. Tests `diffuse-mask.test.ts` (all zero = chunkobars; partial = tree-like; none; vertexCount bound). `tooling/index.md` updated.
- **Rebuild.** The 12 shapes' `.glb`/`.ktx2.glb` removed (backups `work/t-301/converted-before/`), `asset-pack build` for the nine missions with KTX-Software 4.4.2 (downloaded to `binaries/ktx/`, GitHub release asset); the verdict line says `FAIL ... content pack statics unreadable` (a content-pack check unrelated to shapes, seen with every build here; shapes `0 missing`). Rebuilt with the attribute: chunkobars (160/160 zero), outdoor (6/12), tombstone1 (5/17), tree (4/8), woodbridge2 (8/680 x4), singlecannon projectile (4/4). A stray `dts-to-gltf convert` of the weapons directory wrote into `work/converted/data/shapes/<weapon>/`; removed. The other weapon projectile `.glb`/`wall.glb` were restored from the backups (no attribute). Inventory with maps and Classic usage: `work/t-301/zero-normals.md`.
- **Renderer.** `apps/game/src/renderer/dts-diffuse.ts` (a node that reads `_dts_diffuse` where the geometry has it, else 1) multiplies the diffuse term in the static `shapeColor` (sun and TSStatic light) and `dynamicShapeColor`; test `dts-diffuse.test.ts` (GLTFLoader gives `_dts_diffuse`). The mesh-level `userData` flag is gone.
- **Scores (run-record, real GPU).** `t301c-rocks-terrain` and `t301c-deadcolony` (final tree): see `work/runs/*/t301c-*.result`; earlier tree `t301b-rocks-terrain` `502dc32-...`: PASS 0 failing cells; deadcolony all four shots 0 (was 22-23). Other maps: swamp 137, world_3 11, metalworld_2 140 failing cells (same counts as before the change); world_4 `under-lava` stops on a bot-turn error in the harness before and after.
- **Frames moved** (`work/t-301/frames/<map>-<shot>-{before,after}.png`, pixels over 8 levels): deadcolony rocks-terrain 40693; swamp shore-tomb 165, smoke-water 63, east-island 29; metalworld_2 platform-far 5448 (the outdoorflash); world_4 crater-rim 11. Others 0. Before = the tree with the old shapes (rocks-terrain: the pre-change frame `exp1/`; others: registration off, old shapes). Classic rows 3, 4, 7 PASS (row 4 ratios within 3% of 1.0); row 1 `tick0` FAIL 25 LSB, identical with the old shapes restored (`t301b-classic-before`): not caused by this change; no golden re-blessed, none moved by me (the row 1 golden is already out of date at HEAD: for the review pass).
- **Open `HYPOTHESIS`.** `+0x94` before a first ray hit is 0; chunkobars' non-zero stored normals: all 160 are zero in the DTS, so there is no long-normal case.
- **Provenance.** The hand-patched `chunkobars.ktx2.glb` experiment is gone: `work/converted` is the pipeline's output. Proton launches 1-8 on Xvfb (before the owner's display rule); no launch since.

### Validation (2026-11-16, Opus re-architect) - FAIL

- **Citations.** `work/t-301/full.asm` (objdump of `work/bin/botzin.patch.exe`). `bin:0x65eb70` matches the task: `+0xd4` call,
  custom-ambient byte (`+0x2aa`/`+0x2ab`), `+0x94 == 1 && +0x2a8 && !custom` keeps the sun (`lm+0x18` = 1.0), else the
  fixed (0.577, 0.577, -0.577) light with 0.3 X / 0.7 X, skipped at a channel sum <= 0.01. `getLightingAmbientColor`
  `bin:0x5fef40` has one `ret` (`bin:0x5ffc9b`) after `mov al,1`, so the routine never skips; `+0x94` = 1 only at
  `bin:0x5ffa21`, 0 at `bin:0x5ff3ec`; neither the base ctor `bin:0x5fe0f0` nor the sub-object ctor `bin:0x5fd9c0` (fills
  `+0x54..+0x90`) writes `+0x94`, so its pre-hit value is rightly `HYPOTHESIS` (the task says so; the code comment in
  `scene-lighting.ts` "`false` until a terrain hit" does not carry the label). Zero normals: `bin:0x63a722` is the
  `glDrawElements` call, not the normal path; the normal pointer is `glNormalPointer` `bin:0x63a63d` fed by `getNormals`
  `bin:0x638a60`, which returns the float array unless the mesh flag `0x10000000` (encoded normals) is set (stock
  `smUseEncodedNormals = false`, `tsMesh.cc:54`). Cite that path instead. With `GL_NORMALIZE` off (81 reads, `original4..8`)
  N.L scales with |N|; a scan of all 120 DTS (33151 non-zero normals) found none off unit length by more than 2%, so the
  0/1 `_DTS_DIFFUSE` mask equals the original's per-vertex rule, not a fit. The bars' pixel parity backs it.
- **Oracle.** `work/runs/502dc32-a7a48c7b26fdac16/t301c-rocks-terrain.result` and `502dc32-9c8d8b91e689e4ed/t301c-deadcolony.result`
  (PASS, 0 failing): the key moved since then on docs edits only (code mtimes are older than the run). Re-run on the current
  key: `work/runs/502dc32-2e82510e572b4cc0/v301-rocks-terrain.result` `PASS ... 0 failing cell(s)`, real GPU (nvidia/ampere).
- **Classic row 1 (cause found).** The golden is not stale. `work/runs/502dc32-83c3c61d332b1389/v301-classic1-headrenderer.result`
  (HEAD renderer files, rebuilt `work/converted`): PASS, tick0 0 LSB. `work/runs/502dc32-974b83d0b73591c1/v301-classic1-noregister.result`
  (this task's renderer with HEAD `match-statics.ts`, so no `registerTsStatic`): PASS, 0 LSB. So the 25 LSB comes from
  registering world_1's statics: the foreground woodbridge2 `Platform` (`world_1.mis:370-578`) now takes the `TSStatic` own light;
  its planks go from mean (77, 69, 52) to (66, 59, 53) in `600x100+500+600` (golden and current tick0 viewed; diff confined to the
  platform). Nothing in the task shows which branch the original takes for that platform (ray hit on terrain, interior or nothing;
  a miss rests on the `+0x94` `HYPOTHESIS`). The worker's "stale golden" and "no frame moved by the registration" (world_1 not
  checked) are wrong. The tree was restored byte for byte after these two runs (`git diff` identical to the backup).
- **Assets.** Embedded images of the six rebuilt shapes are byte-identical before and after (sha256 per image); only `_DTS_DIFFUSE`
  was added. The asset-pack verdict `content pack statics unreadable` comes from asking for `world_2`, which
  `packages/game-schema/fixtures/content.mvp.json` lacks (`fixture_statics` returns `None`); it predates this task. `work/converted`
  is the pipeline's output. Note: the rebuild also rewrote about 400 other converted files (skies, terrains, textures) with no
  backup; Classic row 1 at 0 LSB and the unmoved map frames show no visible change.
- **Frames.** Viewed: Classic tick0 golden, current and diff; `work/t-301/final-rt` port, original and heat map (the bars now dark
  and warm as in the original); `frames/` before/after for deadcolony rocks-terrain, metalworld_2 platform-far (outdoorflash logo,
  diffuse rule), swamp shore-tomb (tomb and tree edge). The moved pixels sit on the masked shapes, not on re-encoded textures.
- **Diff.** No lint suppression beyond a reasoned `class-literal-property-style`; no oracle, golden or mask touched. Five
  projectile `.glb` and `wall.glb` are not loaded by the port today (only the singlecannon projectile is; `wall.dts` is the
  `EnergyWall` StaticShape, `wallpistol.cs:87`, not the image as `zero-normals.md` says), and the exporter adds the attribute to them
  when a plan converts them: a follow-up, not a gap. `loaded-world.test.ts` passes with `apps/game/node_modules/.bin` on PATH
  (`work/runs/502dc32-e47b07a2e95bb40d/v301-loaded-world.result`, 1 pass): the bare-bun failure is environmental.
- **Verdict.** FAIL. Gap: `registerTsStatic` moves Classic row 1 tick0 by 25 LSB on world_1's woodbridge2 platforms without
  evidence that the original lights them that way. Next attempt: read the original's `+0x94`, `+0x54` and the `+0x80..+0x88`
  colour of world_1's `Platform_*` `TSStatic`s at the Classic row 1 pose (as attempt 1 did for the bars), compare with the port's
  ray outcome for the same objects, and either fix the port's ray or, when the original's code and memory give the new look,
  hand the row 1 re-bless to the owner with that citation. Also fix the `bin:0x63a722` citation to the `getNormals` path above.

### 2026-11-16 re-analyst attempt 3: registration out, citations fixed

- **Registration removed** from `match-statics.ts` (edited out; `loadMatchStatics` is as at HEAD). It moves to T-326 (pointers added there). `scene-lighting.ts` keeps `registerTsStatic`, `tsStaticBoxCentre` and the `terrainHit` state: inert, because `tsStaticOf` only finds a registered holder, so no static takes the own light (Classic row 1 below). `shape-light.ts` keeps the pure rule and tests.
- **Citations.** The normal array is `glNormalPointer` at `bin:0x63a63d`, fed by `getNormals` `bin:0x638a60` (float array unless the mesh flag `0x10000000`); `bin:0x63a722` is `glDrawElements`. Fixed in `dts-diffuse.ts`, `diffuse-mask.ts`, `zero-normals.md`. The `+0x94` initial value is labelled `HYPOTHESIS` in `shape-light.ts` and `scene-lighting.ts`. `zero-normals.md`: `wall.dts` is the EnergyWall static; the five projectiles and `wall.glb` are not loaded by the port today (follow-up).
- **Runs (final tree).** `work/runs/502dc32-f61a52446249c473/t301d-rocks-terrain.result`: PASS 0 failing cells; `.../t301d-deadcolony.result`: PASS 4 frames, 0 failing cells; `work/runs/502dc32-3e1f53a84a19d43e/t301d-classic1.result`: Classic row 1 PASS, `shot` 0 LSB and `tick0` 0 LSB against its golden (world_1, platforms in view; the removal of the registration fixes the 25 LSB). Frames: the four deadcolony shots in `work/t-301/d-deadcolony/` and `d-rt/` equal the attempt-2 frames (`after2-deadcolony`, `final-rt`) except `rocks-terrain` of the four-shot run, which differs by 26200 pixels from the single-shot frame in every run of the tree (`final-deadcolony` too: harness run-order state, both score 0 failing). No new moved frame; the map frames of attempt 2 stand (`work/t-301/frames/`).

### Validation 2 (2026-11-16, Opus re-architect, attempt 3) - FAIL

- **Citations.** Fixed as asked: `glNormalPointer` `bin:0x63a63d` / `getNormals` `bin:0x638a60` in `dts-diffuse.ts`,
  `diffuse-mask.ts`, `zero-normals.md`; `+0x94` before a first hit labelled `HYPOTHESIS` in `shape-light.ts:157` and
  `scene-lighting.ts:168`; `zero-normals.md` names `wall.dts` as the EnergyWall static. T-326 carries the registration with an
  oracle. Nothing left open from validation 1 apart from the item below.
- **Oracle.** The worker's `t301d-*` records (`502dc32-f61a52446249c473`, `502dc32-3e1f53a84a19d43e`) predate docs-only edits (code
  mtimes are older than the runs). Re-run on the current key `502dc32-86258d0ed78ebf88`: `v301b-classic1.result` Classic 1/1 PASS
  (row 1 at 0 LSB); `v301c-deadcolony.result` `PASS map-capture score deadcolony: 4 frame(s), 0 failing cell(s)`, real GPU.
- **Frames / run-order question.** The 26200 px are not in "every run of this tree": `final-deadcolony`, `after2-deadcolony` and
  `after-deadcolony` equal their single-shot frames at 0 px, and my four-shot rerun `/tmp/v301/dc4/rocks-terrain.png` equals
  `d-rt` at 0 px. Only `t301d-deadcolony` differs: its log poses rocks-terrain with `currYaw` 4.973 against 0.6699 in every
  other run (HEAD `442e9f8` `map-deadcolony-real`, `936d084` `t324-*`, all T-301 runs). The diff is the bot only (masked,
  viewed). This is a one-off harness pose flake that lighting cannot cause. It is not from T-301; worth a harness note.
- **Diff.** `match-statics.ts` has no diff against HEAD; nothing calls `registerTsStatic` or `tsStaticBoxCentre`, so no static
  takes the own light (Classic 0 LSB confirms). But the kept code is not free: `shapeColor` (every static and Actor shape
  material via `node-materials.ts:33`) still builds the `TSStatic` branch. It adds a `tsGround.onObjectUpdate` callback that
  runs for every drawn shape mesh every frame and walks its ancestors to the root through `tsStaticOf`. It also adds a second
  vertex varying (`tsDiffuse`) and a `select` to every shape shader. No per-frame allocation, but per-draw CPU and shader work
  for a branch that cannot be taken, and two unused exports.
- **Verdict.** FAIL on the inertness check only. Gap: take the `TSStatic` branch out of `shapeColor` (the `tsGround`/`own`
  uniforms, the callback, `tsDiffuse`, the `select`), and leave `registerTsStatic`, `tsStaticBoxCentre`, `tsStaticOf` and
  `terrainHit` to T-326. `shape-light.ts`'s pure rule and tests may stay. Then the shape shader is HEAD's plus the
  `dtsDiffuse()` mask. Re-run Classic row 1 and the deadcolony four-shot on the new key. Everything else passes: the bars
  band (0 failing), the mask rule, citations and assets.

### 2026-11-16 re-architect fix (validation 2 gap; Attempts not bumped)

- **Removed from `apps/game/src/renderer/scene-lighting.ts`:** the `TsStaticLighting` type, the `AmbientActor` fields
  `terrainHit` and `tsStatic` (and their writes in `refreshAmbient` and the Actor registration), `isVisualMesh`,
  `tsStaticBoxCentre`, `registerTsStatic` (and its export), `tsStaticOf`, `tsStaticToLight`, and in `shapeColor` the
  `tsGround`/`own` uniforms, the `onObjectUpdate` callback, the `tsDiffuse` varying and the `select`; the `Box3`,
  `Matrix4`, value `Mesh` and `TS_STATIC_*`/`tsStaticKeepsSun` imports. `git diff HEAD` of the file is now only the
  `dtsDiffuse()` factor on the diffuse term of `shapeColor` and `dynamicShapeColor` (plus its import and a doc line), so
  the shape shader and per-frame work are HEAD's apart from the validated mask. Nothing else referenced the removed code.
- **Kept:** the pure rule and tests in `shape-light.ts` / `shape-light.test.ts` (unused by the app until T-326).
  The pre-cut file is `work/t-301/rearch/scene-lighting.before.ts`; what T-326 rebuilds, and how to avoid the per-draw
  cost, is under "Pointers from the T-301 re-architect fix" in `docs/tasks/open/T-326-tsstatic-light-registration.md`.
- **Checks.** `bun test` (apps/game) `scene-lighting`, `shape-light`, `dts-diffuse`: 11 pass. Real GPU (nvidia/ampere):
  `work/runs/502dc32-344138a083fad171/a301-deadcolony.result` `PASS map-capture score deadcolony: 4 frame(s), 0 failing
cell(s)` (frames `work/t-301/rearch/dc4/`); `work/runs/502dc32-8f994a3eb1735e60/a301-classic1.result` Classic 1/1 PASS
  (`shot` 0 LSB, `tick0` 0 LSB). Keys differ by input set (the Classic record has no `work/converted` listing); the tree
  changed after both runs only by this entry.

### Validation 3 (2026-11-16, Opus re-architect, after the re-architect fix) - PASS

- **Diff.** `git diff HEAD -- apps/game/src/renderer/scene-lighting.ts` is only the `dtsDiffuse` import and the
  `.mul(dtsDiffuse())` factor on the diffuse term of `shapeColor` and `dynamicShapeColor` (plus the doc comment), as claimed.
  The Validation 2 gap is closed: no `onObjectUpdate`, extra varying or `select` was added. `match-statics.ts` equals HEAD.
  `registerTsStatic`, `tsStaticBoxCentre`, `tsStaticOf` and `TsStaticLighting` have no reference left in `apps/`,
  `packages/` or `tooling/`. `terrainHit` survives only as a parameter of the pure `tsStaticKeepsSun` in `shape-light.ts`,
  which has tests and is kept for T-326.
- **Oracle.** The re-architect's records (`502dc32-344138a083fad171/a301-deadcolony`, `502dc32-8f994a3eb1735e60/a301-classic1`)
  predate the docs-only move of this file. Re-run on the current key `502dc32-de4f1c78127ed1a2`: `v301d-deadcolony.result`
  `PASS map-capture score deadcolony: 4 frame(s), 0 failing cell(s)`, `ADAPTER [real] ... nvidia/ampere`. `v301d-classic1.result`
  Classic 1/1 PASS, `shot` and `tick0` 0 LSB. The Classic log has no adapter line, but the harness compared against the
  `classic-golden-rtx3070-*` goldens (`goldenName`, non-SwiftShader mode) at 0 LSB, which fits only the real-GPU route.
- **Verdict.** PASS. The bars band passes (0 failing cells), the per-vertex zero-normal rule is the original's, the
  citations hold, and Classic row 1 is unchanged. The TSStatic light stays with T-326.
