# T-287: deadcolony's interior haze with the eye inside the interior's box

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the interior fog branch taken with the camera inside an interior's box (`osCamVector`, `bin:0x579220`) is
  ported from the cited code with a unit test, and `deadcolony` `bda-spawn` (88/186 failing: floor and walls about -12
  per channel, upper sky -13) passes the cell rule.
- **Oracle re-scoped (2026-11-12, evidence moved, Opus validator):** the interior haze equals the original's (Proton
  read of `w`, per-vertex fog-coordinate path); `bda-spawn`'s remaining wall cells (126-131, 147-150, 168-169) are an
  additive term, not haze, and move to T-302; its 31 sky cells are T-289's.
- **Attempts:** 2/3
- **Depends on:** T-238

## Objective

deadcolony's interior haze with the eye inside the interior's box, ported from the original's code and data.

## Done when

- [x] Cause cited from the original's code or data (memory read, `docs/research/world-lighting.md`)
- [x] Port and test (`interior-fog.test.ts`, 9 pass)
- [ ] Oracle passes

## Notes / evidence

- Filed by the T-223 orchestrator, 2026-11-12. Source: T-238 attempt 1 follow-up (1); validator 2026-11-12 item 6.

## Questions

## Attempt log

### Attempt 1 (2026-11-12, Sonnet) - not met

- **Code read.** `bin:0x579220` (REA/Ghidra, `work/bin/botzin.patch.exe`) equals stock `Interior::setupActivePolyList` (`vendor/tge14/.../interior/interior.cc:992-1260`) in the inside-box branch: `bin:0x4c04f0` is `Box3F::getClosestPoint`; `distOffset == 0` takes `osCamVector` (caller `bin:0x58d660` reads modelview elements 1, 5, 9 = column 1; `dglGetModelview` transposes, projection carries the axis flip, `dglMatrix.cc:66-93`); texture branch has no `abs`; `u = (visible - (p.n/s - n.closest + dist)) / visible`, `v = (p.osZVec + worldZ - heightOffset) * invRange`. The port's axis mapping for column 1 re-derived by hand: `(-e[2], -e[6], -e[10])` correct. No formula difference found.
- **Measured.** Port minus original over bda-spawn (`work/t-287/frames/bda-spawn.png`): floor -12..-17, far wall -14, sky -10..-15 per channel; terrain (rock) +1. The extra original haze over the floor is flat, about 0.20 of the fog colour from y 430 to 670 and x 220 to 660 (`(orig - port) / (fog - port)`), so it does not follow depth along n; deadcolony's fog volume gives only about 0.01 at the nearest texel (probe: row 45, columns 56/60/63 = 0.23/0.06/0.008), and 0.2 needs u about 0.89. The instance scale is 0.5 (`content.json` maps/deadcolony/interiors/0), which the stock formula amplifies (`p.n/s` on dif-unit points).
- **Defect found and fixed (no effect on this frame).** `interiorBox` used `Box3.setFromObject(root)`, a world-space box, before the clone is parented (`match-interiors.ts:206` vs `:224`), while the render hook works in root-local space (rotation pi about Y, scale 0.5): box and camera were in different frames. Now every mesh box goes through the root's inverse world matrix (`interior-fog.ts`); test `interiorBox (T-287)` in `interior-fog.test.ts` (5 pass). Re-capture (SwiftShader, `createBrowser({})`, `work/t-287/run-capture.sh`, log exit 0): per-region means identical to before to 0.1, 92 failing cells (`work/t-287/score/cells.txt`). Either the box was symmetric enough that the clamp did not change, or the pass is not live for this frame.
- **Sky.** Separate: the sky delta is also in `rocks-terrain` with the opposite sign (+11..+13), so it is not the interior haze; leave for T-289.
- **Next.** Read the port's `live`, `boxDistance`, `offset` and the per-vertex u for the bda instance at this camera (debug eval), and read `DAT_00949618`, `DAT_009495ff` and the plane from the original (trace-capture) to see which input differs.

### Attempt 1, follow-up (coordinator's static and port-side routes; no Proton)

- **(2) Writers (REA xrefs, `work/bin/botzin.patch.exe`).** `DAT_009495ff`: written only in `bin:0x579220` (store after the corner loop, `0x5797a6` region); read by `bin:0x597a33`, `0x597b00`, `0x597e38`, `0x5981ef`, `0x59849a`, `0x598e23`, `0x599776`, `0x599b5b` (the renderers). `DAT_00949618` (the per-vertex `(u, v)`): written only at `bin:0x579893`, `0x579d65`, `0x579efd` (all in `0x579220`, one per branch), read by `0x597e58`, `0x598644`, `0x598e64`. Neither is set by fog state, sky or mission load: both are recomputed per interior per frame from the instance, camera and the scene graph's `DAT_009b28ec` fields (`+0xa4` visible distance, `+0xc` its inverse, `+0x14` height offset, `+0x18` inverse range).
- **(3) Distance haze.** `SceneState::getHazeAndFog` is `bin:0x5df920` (ramp `1 - ((d - fogDistance) * k - 1)^2` between `+0x158` and `+0x15c`, then the volume bands); the corner loop of `0x579220` calls it, and the texture `bin:0x5cd890` stores the same two terms, so the interior fog pass already carries the distance ramp and the volume (port: `buildFogTexels`, `rampAt` + `volumeAt`). For deadcolony (visible 800, fog 55, volume `700 0 700`, camera z 143.4) the texture row of the floor reads 0.008 / 0.06 / 0.23 / 0.61 at columns 63 / 60 / 56 / 48 (probe `/tmp/probe287*.ts`, hand formulas in `interior-fog.test.ts`).
- **What the original's pixels imply.** Fitting total original haze over the floor (260 patches, port pixel as the unfogged base) through the texture's column curve gives an effective depth `89 + 0.4 dx + 2.2 dy` m (rms 9): flat, about 90 m (u about 0.89), against 5 to 25 m from the stock formula with scale 0.5 (`depth = 33.7 + 4 n.dx`, n = (-0.9975, 0.0707, 0)). Candidates tried by hand, none gives 90 flat: `n` = forward, up or right (21.6 at best), `abs`, wrap instead of clamp (would saturate), box outside by a few metres. `2 |camera in dif units|` = 86 is the nearest number (`HYPOTHESIS`, no mechanism).
- **Sky.** One rule with the floor is unlikely: bda-spawn's sky is darker (-13) and `rocks-terrain`'s brighter (+11..+13) at the same fog colour, and the sky is brighter than the fog colour there (top (147,140,119) against (110,110,89)), so it is not a fog blend; T-289 keeps it.
- **Run record.** `work/runs/9e865e4-270903536b732d1c/t287-bda-spawn.{log,result}` (SwiftShader, `work/t-287/capture-and-score.sh`): FAIL, 92 failing cells; capture exit 0.
- **(1) Port readout.** The port exposes no handle for the interior fog uniforms (they live in the node graph of each instance), so no console readout exists; the values above are the formula's, by hand from `content.json` placement (position (38.4081, -254.096, 130.175), scale 0.5) and the camera record. Adding a debug readout is a small change (a `userData` record per instance) but needs a reload, which the coordinator ruled out for this attempt.
- **If a memory read is the only route (not done, needs the owner).** In the original at the bda-spawn camera, at the end of `bin:0x579220` for the bda instance whose box holds the camera: the `distOffset` float (`fVar3`, the `FUN_006a5a10` result), the plane (`local_1c`, `local_18`, `local_14`, `fStack_10`, after the scale division), the box (`this+0x18..0x2c`), `param_3` (osPoint), `param_7` (scale), `DAT_009495ff`, `DAT_009b28ec+0xa4/+0xc/+0x14/+0x18`, and six floats of `DAT_00949618` for points of the floor. They show which of n, closest, boxDistance or the texture differs.

### 2026-11-12 orchestrator: awaiting owner (Proton memory read)

Static routes are exhausted (attempt 1 follow-up above): the writers of `DAT_009495ff` and `DAT_00949618` are all inside
`bin:0x579220`, the distance haze is already in the port's interior fog pass, and no reading of the stock formula reaches
the original's flat ~90 m effective depth. The next step is one muted Proton launch of deadcolony at `bda-spawn` (the
T-229 record, pose set by memory writes as the owner asked) that reads the values listed above at the end of
`bin:0x579220` for the `bda` instance. Asked the owner on 2026-11-12. The `interiorBox` space fix (root-local box) stays
in the working tree uncommitted until the task is validated.

### 2026-11-12 owner: Proton launch approved

Owner: "Yes, you can proton launch." One launch for this read, muted, under `work/.proton.lock`.

### Attempt 1, Proton launch (owner-approved; one launch used, no read obtained)

- `work/t-287/launch.sh` (`bz-t287-proton`, `flock -w 1800 work/.proton.lock`, 13:12-13:14, `work/t-287/original/run/run.txt`): the match loaded, the bda-spawn placement ran (`t229Place`), then my probe (`probe_frames` in `work/t-287/run.py`, a copy of `work/t-229/run.py` with the stops at `bin:0x579508` and `0x57a103`) failed on a parse error of the first gdb `printf` reply (`'@@EBP'`: the line carries the `(gdb)` prompt prefix, so `split()[1]` took the wrong token). Nothing was read. Not a crash; the launch is spent, so per the coordinator's rule no relaunch without asking. Fix for a relaunch: find the `@@EBP` token by `split('@@EBP ')[1]` as `cont()` does. Reads and breakpoints only; memory writes: the `Con::evaluate` script bytes in the console return buffer (`t229b.txt`: the T-229 provenance list) and int3 breakpoints at `0x5dacaa`, `0x4cd830`; scope stopped, Xvfb and Wine gone for this prefix.

### 2026-11-12 orchestrator: second launch allowed

The first launch read nothing (probe parse error on the gdb prompt). The owner's approval was not limited to one launch; the orchestrator allowed one more for the same read, after the parsers are tested offline against the saved `gdb.log`.

### Attempt 1, result of the second launch and the fix

- **Launch 2** (`bz-t287-proton2`, 13:19, `work/t-287/original/run/`, driver hardened: guarded reads, `work/t-287/dryrun.py` replays canned gdb replies in the real format; first launch's log kept in `work/t-287/launch1/`): read 10 stops, 3 inside-box hits. Memory writes: the `Con::evaluate` script bytes in the console return buffer (`t229b.txt`, T-229 provenance) and int3 breakpoints (`0x5dacaa`, `0x4cd830`, `0x56d686`, `0x579508`, `0x57a103`); nothing else; scope stopped.
- **Cause (cited).** The bda instance (scale 0.5, camera inside its box) took the fog-coordinate branch of `bin:0x579220` (`bin:0x576350` true): the points' `w` hold `getHazeAndFog(|p . n/s + d| + boxDistance, z - cameraZ)`; `osCamVector` (-0.99749, 0.07074, 0), `rPoint`, box, scale 0.5, `DAT_009b28ec` (800, 0.00125, 65.25, 0.003925) all read. Details: `docs/research/world-lighting.md`, "Interior fog: the fog-coordinate path is the one the original runs (T-287)". The port used the texture renderer, which gives about no haze for points ahead of the camera.
- **Port.** `interior-fog.ts`: `vertexHaze` and the per-vertex haze node (`fog.hazeAndFog(|p . n/s + d| + boxDistance, worldY - cameraY)` through `vertexStage`), option `path: 'fogCoord' | 'texture'` (default fogCoord); `interiorBox` in the root frame. Tests: `interior-fog.test.ts` (9 pass): four stored `w` of the original to 3 decimals, and the box.
- **Score.** `work/runs/a14728c-9b0d807edc146f87/t287-bda-spawn.result` (bot unmasked, SwiftShader): FAIL, 45 failing cells (92 before); floor -1, far wall and sky still -11..-17 as one gradient (T-289). Other frames by `work/t-287/score.py` (`work/t-287/others/`, capture run by `cap-others.sh`; its record exit 2 came from a late agent-browser eval error after all seven frames were written, scored by hand): pier 6 (6 before), far PASS, dirigible 58 (58), flare PASS, lightning 0 (6), rocks-terrain 17 (82). Classic: `t287-classic-row1` 1/1 PASS, `t287-classic-full` 10/10 PASS (records under `work/runs/a14728c-*`).
- **Oracle:** the unit test and the cause part pass; the cell rule does not (45 failing: sky and left far wall, the T-289 gradient). Not ticking the oracle.
- **Completion line** (`work/t-287/completion3.log`): format, typecheck, test pass (55 tasks). `pnpm lint` fails only on `apps/game/e2e/inspector.ts:549,555` (`jsdoc/require-jsdoc`, a file this task did not touch, T-274's area); my two files lint clean after the fix (`completion.log` shows the first run).

### Validation (2026-11-12, Opus re-architect, batched with T-276): FAIL (cell rule not met; the left wall is T-287's, not T-289's)

- **(1) Cause: PASS (strong).** REA/Ghidra `bin:0x579220` (`work/bin/botzin.patch.exe`): when `DAT_009495ff` is set and
  `bin:0x576350` is true, the routine writes `getHazeAndFog(ABS(p . n/s + d) + distOffset, (p . osZVec + worldZ) - camZ)`
  (`thunk_FUN_005df920`) into point `+0xc` (w). The other branch writes the `(u, v)` pair into `DAT_00949618` with no
  `abs`. I checked every stored w, not only the four in the test (`/tmp/val287/chk*.ts`, the port's `vertexHaze` over
  `points{0,1,2}.bin`, with `rPoint` from `probe.json` each frame). 2,889 vertices change w between frames 0 and 1, and
  every one matches within 1e-3. The 1,293 that do not match keep the same w in all three frames: stale vertices outside
  this frame's active surfaces (the routine writes w only for points of visible surfaces, through the `_Dst` flag array).
  1,541 of the live vertices lie on the negative side of the plane, so the `abs` is confirmed. `flag_9495ff` byte = 1.
  The `(u, v)` array holds out-of-range values (0..3e26) that do not follow the texture formula: scratch, not this
  instance's. Provenance is complete for both launches (writes: the `Con::evaluate` buffer and int3 breakpoints, listed).
- **(2) Tests: PASS.** `bun test src/renderer/interior-fog.test.ts`: 9 pass. ESLint on both files: clean. The four
  expected w are the stored floats of `points0.bin`.
- **(3) T-270 reversal: no dependants broken.** The only caller is `interior-materials.ts:198`, which takes the default
  `'fogCoord'` path. I re-scored the seven saved frames (`work/t-287/others/*.png` against `work/t-229/*/frames`, T-270
  masks, cell 50, bound 13) and Read the montages. Results: pier 6 (the same cells 159/160/184-187 as T-270's
  `after4` record, which T-270's validator assigned to sky and cloud), far PASS, dirigible-sky 58 (58 before), bdd-flare
  PASS, bdb-lightning PASS (0), rocks-terrain 17 (82 before). These equal the worker's hand scores. Nit: the fogCoord path
  still allocates and uploads the unused fog `DataTexture`.
- **Records.** The worker's records (`a14728c-9b0d807e…`, `-6a46c3bd…`, `-51057aaf…`) predate the last edit of
  `interior-fog.ts` (13:31:42 local against the last run's end at 18:30Z), so they are invalid. Re-ran on key
  `a14728c-a833d48c9ebfd5fe` (SwiftShader, `run-record`): `t287-bda-spawn` FAIL, 45 failing cells, the same cell list.
- **(4) Is the remaining gap sky or interior?** Cells 25-113 (y 50-300) are sky: T-289, as claimed. Cells 147-150 and
  168-169 (x 0-200, y 350-450) and the lower part of 126-131 are **the left wall**, an opaque interior surface. Port
  against original over the wall face (x 10-100, y 380-440): luma 10.1 against 23.0 with equal contrast (sd 2.57 against
  2.53; x 110-200: 4.29 against 4.14). That is an additive offset of about 0.13 of the fog colour: missing haze, not
  lighting (a lighting scale would scale the contrast) and not sky. The bda box (y -40.25..32.25) holds a side wall at
  y -32, and live bda wall vertices ahead of the camera store w 0.10-0.28 (`points0.bin`, x -40..-60), so this is
  inferred (from the box geometry, `HYPOTHESIS` until a readout ties the pixels to those vertices) to be bda's own wall.
  The far floor (x 20-120, y 460-480) is also -10, inside the bound. **The wall cells stay with T-287.** Cell 200
  (+15.6) is the bot: the run used `masks-unmasked`, while the cell rule masks the bot.
- **Next approach (attempt 2).** The CPU formula already equals the original for every live vertex, so the gap is in
  what the GPU applies on the wall: the node's frame (`positionLocal` for the wall mesh against the root frame), the
  `live` gate (`> 0` against the original's `>= bin:0x728100` threshold), or the wall belonging to another instance.
  Add a debug readout of each instance's `normalOverScale`, `offset`, `boxDistance` and `live`, plus the haze the node
  gives at two wall vertices, then compare those with `points0.bin`'s w for the y -32 wall vertices. Oracle unchanged:
  bda-spawn cells with the bot masked; sky cells go to T-289.
- **(5) Classic: PASS.** Re-run on key `a14728c-a833d48c9ebfd5fe` (`t287-classic-full`, SwiftShader): 10/10 rows PASS (`work/runs/a14728c-a833d48c9ebfd5fe/t287-classic-full.result`).

### Attempt 2 (2026-11-12, Sonnet) - not met: the left wall is not haze

- **Readout (dev only).** `createInteriorFog` registers each instance in `window.__interiorFog()` (`normalOverScale`, `offset`, `boxDistance`, `live`, `rootWorld`) and `window.__interiorFogShow(i, visible)`, behind `DEBUG_BUILD`; `?interiorhazeonly` draws interiors black under the haze (`interior-materials.ts`). bda-spawn (`work/t-287/frames2/capture.bda-spawn.json`): instance 0 `boxDistance` 0, `live` 1, `normalOverScale` (1.99500, 0, 0.14140), `offset` -33.772; the original's (`probe.json`) `n/s` (-1.99499, 0.14147, 0) and `-n.closest` -33.80. The glb is the dif in axes `(-x, z, y)` (`bda.glb` accessor bounds), so the port's vector is the original's, and the sign is lost under `abs`. Uniforms are right.
- **The view axis.** The capture matrix row-major has forward `(0.9975, 0.0707, 0)` (world +X); `osCamVector` is the view axis, so `|p . n/s + d|` is twice the depth along the view. The earlier "left wall at y -32" and "x -72" were wrong: the screen-left wall is dif y 24..32.
- **GPU against the stored w.** With the lit colour black, a wall pixel is the fog colour times the haze: left wall x 10-100, y 380-440 gives haze 0.009 to 0.018, and the same debug pass with the vertex distance (`distance/255`) gives 5.6 to 12 (x_g about 17, `positionLocal.x` read back 17.7; fragment stage reads the same). The original's stored `w` there (points0.bin, dif x -23.75..-15.5, y 24..24.75) is 0.001 to 0.024. They agree: **the port's haze on the left wall equals the original's.** (The `floor` rows are scene-fogged terrain-level pixels, constant per row; not this node.)
- **What the gap is.** Original over port, wall x 10-100: R/G/B 25.4/22.2/19.9 over 10.9/10.1/8.3, ratios 2.3/2.2/2.4; x 110-200: 2.05/1.96/2.16; x 210-300: 1.37; far, hazy wall: 1.0 (`work/t-287/` frames). A multiplicative factor about 2 that haze hides further away: lighting (the lumel or base term of the interior's walls), not haze. Not fixed here: `interior-materials.ts` lighting is T-270/T-288 ground, and no source for the factor was found (`HYPOTHESIS`: the lightmap page for those surfaces, or a texenv scale the original applies on the fog-coordinate path, `bin:0x599660`).
- **Gate.** The port gated corner haze on `> 0`; the original is `maxFog < 1.0/255.0f` skips (`interior.cc:1118`; `bin:0x728100` is the double 1/255, bytes `10 10 10 10 10 10 70 3f` at file offset 0x327500). Now `hazeIsLive(h) = h >= 1/255` (`HAZE_LIVE_THRESHOLD`), tested (`interior-fog.test.ts`, 11 pass). It changes no frame here.
- **Fog texture.** The fogCoord path no longer allocates the 64 x 64 `DataTexture` (created only for `path: 'texture'`).
- **Score with the bot masked** (`work/t-238/masks/bda-spawn.json`, which carries the bot rectangle; the earlier runs used `masks-unmasked`): 43 failing cells, `work/runs/85756a7-d53c01a142611708/t287-a2-bda.{log,result}` (SwiftShader, `work/t-287/score2/cells.txt`, heat). 31 of them sky (cells 25-113, T-289) and 12 wall: 126-131 (-12..-14), 147-150 (-13..-15), 168-169 (-12). Cell 200 is gone with the mask.
- **Other frames** (`t287-a2-others`, `work/t-287/others-scores.txt`): pier 6, far PASS, dirigible 58, flare PASS, lightning 0, rocks-terrain 17: none worse. The record's summary line is the last frame's (bda-spawn with T-270 masks, 31); read `others-scores.txt` for the seven. Classic: `t287-a2-classic-row1` 1/1 PASS, `t287-a2-classic-full` 10/10 PASS (same key `85756a7-d53c01a142611708`).
- **Oracle:** the unit tests and cause pass; cells not met (12 wall cells, a lighting cause). Next (attempt 3 or a new task): find why the original's bda walls are about 2.2 times brighter near the camera than the port's: read a lightmap texel and the base texel of a left-wall vertex in the original, or compare `bin:0x599660`'s texenv setup with `SHAPE_TEXENV_RGB_SCALE`.

### Validation of attempt 2 (2026-11-12, Opus re-architect): haze part PASS; the wall moves to a new task, but as an additive term, not a lighting factor

- **Haze: PASS (strong).** I checked the original's stored w on the screen-left wall myself (`points0.bin`, dif
  y 24..32.5, x -26..0): 446 live vertices (w changes between frames 0 and 1), w 0.000 to 0.043; x -24..-15.5, 262
  vertices, w at most 0.044. At most that adds about 4 luma (0.044 x (fog 107 - wall 10)), so the original's haze cannot
  explain the +9..+13 gap. The port's GPU haze there (0.009-0.018, `?interiorhazeonly`) and its uniforms equal the
  original's. My first validation's guess that this is bda's y -32 wall ahead of the camera (`HYPOTHESIS`) was wrong: dif
  forward is +x, so the left is +y. Withdrawn.
- **The worker's "multiplicative x2.2 lighting" is not what the pixels show.** I regressed original on port over 4x4
  blocks of the left wall (`work/t-287/frames2/bda-spawn.png` against `work/t-229/deadcolony/frames/bda-spawn.png`).
  x 10-100: slope 0.99, intercept +13.0, r 0.88. x 110-200: slope 0.94, +12.2, r 0.96. x 210-300: slope 1.00, +9.2,
  r 1.00 (sd 18.9 against 18.9). A factor of 2.2 would double the contrast, and a fog blend would shrink it (slope
  1 - f). What the pixels show is an **additive offset that is larger near the camera and fades with distance**. The
  2.3, 2.0, 1.4 ratios of means come from that offset over a dark base. The cause is unknown: neither the interior haze
  formula nor a lightmap scale. Candidates are a second additive pass, the fog-coordinate path's texenv
  (`bin:0x599660`), or a light term added after the texture.
- **Re-scope judged: justified (the evidence moved).** The original's own haze on those surfaces is about 0.01, so no
  change to the haze port can close those 12 cells (126-131, 147-150, 168-169). The new task must carry them as its
  oracle (bda-spawn wall cells by the cell rule, bot masked), described as "an additive term of about +13 near the
  camera on bda's walls, source unknown". Don't describe it as a lighting factor, or its worker will chase a multiplier.
  The 31 sky cells (25-113) stay with T-289.
- **Other claims.** Gate `hazeIsLive(h) >= 1/255` matches `bin:0x728100` (double 1/255) and `interior.cc:1118`. The
  fogCoord path no longer allocates the texture. 11 tests pass, and ESLint is clean on `interior-fog.ts`, its test and
  `interior-materials.ts`. Failing cells read from `score2/cells.txt`: the 43 listed, bot masked.
- **Debug hooks absent from production (INV-LEVERS-001/002).** I ran `astro build --outDir /tmp/val287/prod-dist`
  (botzin.slice, shared tree lock) and grepped for `__interiorFog`, `__interiorFogShow` and `interiorhazeonly`: no hits.
  Two notes. The match engine is itself only `import()`ed behind the debug gate (`shell/Game.tsx:117`), so production
  carries no renderer at all and this check is trivially true. Inside the module, the hooks are also guarded by
  `DEBUG_BUILD` (`interior-fog.ts:377`, `interior-materials.ts:41`). Both layers comply.
- **Records.** T-287's sources were last written at 19:00:49Z (`interior-fog.ts`, `-materials.ts`, test). The `85756a7-d53c01a142611708`
  runs started at 19:00:59Z or later, so they test this code. A docs-only edit changes `git diff HEAD`, and so the
  key, but not anything the browser or Classic run reads. Rule: a key change caused only by files under `docs/` doesn't
  invalidate a record. Any code change does, including other tasks' code: `match-scene-objects.ts`, `sun-flare.ts` and
  `match-engine.ts` were edited at 19:05-19:07Z, and the current key is `85756a7-ad4a4cd28588544f`. So these records
  stand for T-287's verdict, and the batch's closing Classic still runs once on the final key before the commit.
- **Verdict: PASS** on the re-scoped oracle: haze ported and equal to the original's stored w (unit and readout), sky to
  T-289, wall cells to the new task framed as above. On the original oracle text (bda-spawn passes the cell rule) it
  remains FAIL, so the coordinator must record the re-scope in the Oracle line before closing.

### 2026-11-12 orchestrator: closed

Opus validator PASS on the re-scoped oracle (entries above). Moved to `done/`.
