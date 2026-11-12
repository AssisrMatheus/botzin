# T-288: A bot standing on an interior is lit as in the original

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the light a shape takes while standing on an interior (deadcolony `bda.dif`, `bda-spawn`) comes from the
  original's rule, cited from the binary (interior lightmap or ambient sampling for shapes, compared with stock TGE
  `sceneLighting`/`shapeBase` paths), ported with a test, and the unmasked bot in `bda-spawn` matches the original's
  fully lit bot by the cell rule (today the port's bot is almost black).
- **Attempts:** 2/3
- **Depends on:** T-238

## Objective

A bot standing on an interior is lit as in the original, ported from the original's code and data.

## Done when

- [ ] Cause cited from the original's code or data
- [ ] Port and test
- [ ] Oracle passes

## Notes / evidence

- Filed by the T-223 orchestrator, 2026-11-12. Source: T-238 validator 2026-11-12: hidden by the bot mask in `pair-bda-spawn.png` / `heat-bda-spawn.png`. Cause `HYPOTHESIS`: the shape samples the terrain lightmap under the interior.

## Questions

- **Answered by the coordinator, 2026-11-12:** granted: edit `tooling/dif-to-gltf`, `tooling/asset-pack`, `apps/game/astro.config.mjs` and `match-interiors.ts`; deadcolony pack only; same attempt. Original question:
- **Needs a wider write scope (orchestrator or owner).** The renderer rule is ported, but its data does not reach the browser, and the files that must change are outside this task's write paths: (1) `tooling/dif-to-gltf/src/convert.rs`: a `_WINDING` vertex attribute (winding-list index `winding_start + k` of each polygon point; stored order, before the reversal), then re-convert the interiors; (2) `tooling/asset-pack` (`interior_lighting.rs`, `cli.rs`): inflate the zipped vertex-colour block already kept raw in `InteriorChunk::vertex_zip` and write `<map>_interior<k>_vc.bin` (detail level 0: the first `detail_counts[0]` entries, 3 bytes RGB each; format checked in `work/t-288/vcol.py`); (3) `apps/game/astro.config.mjs` `/__dev` allow-list for that file and `match-interiors.ts` (load it, hold `InteriorGround`, call `lighting.setInteriorProbe(createInteriorProbe(...))` with the terrain height function). May I edit those?

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12)

- **Cause.** The port lights a dynamic shape from the terrain lightmap lumel under it (`shape-light.ts`, T-107) whatever stands below. Stock `SceneObject::getLightingAmbientColor` (`vendor/tge14/$HWNDPARENT/engine/sim/sceneObject.cc:1884-2090`) casts 100 units down at interiors and terrain; on an interior face the colour is the instance's per-vertex light interpolated over the triangle, and `installLights` (`:1822-1870`) then installs one ambient light (travel (0.57735, 0.57735, -0.57735), diffuse 0.3 X, ambient 0.7 X) with vector lights off. The original shows the same: T-107 read 0.3 X / 0.7 X, direction (0.577, 0.577, -0.577) for a shape lit like an interior (`docs/research/world-lighting.md`); light install `bin:0x5cc680`. Under the bda floor the terrain lumel is dark, hence the black bot. Real data exists: the `.ml` zipped block of deadcolony's interior chunks inflates (`work/t-288/vcol.py`): detail-0 counts 18648 / 58060 / 35980 ..., first colours (26,26,26), (154,154,147), (169,169,161).
- **Not found.** The binary's own copy of `getLightingAmbientColor` and `installLights` (constants 0.57735 / 0.3 / 0.7 searched with REA `search_bytes`: the pooled constants have unrelated xrefs; the Synapse build reaches it through a vtable). `HYPOTHESIS`: it is stock's for the interior branch (T-107's observation supports it). Also unverified: that `bin:0x5d6c10` copies the persisted vertex colours to the instance.
- **Built (renderer only).** New `interior-ambient.ts` (`interpolateVertexColor`, `interiorLightChannel`, allocation-free `castDown`, `createInteriorProbe`), `scene-lighting.ts` (`setInteriorProbe`; the dynamic shape colour takes the interior light when the probe hits). With no probe set the shader is unchanged. Tests `bun test src/renderer/interior-ambient.test.ts`: 6 pass (named triangle colours, 0.7/0.3 shares, ray length 100, scaled holder, terrain above interior). eslint and prettier clean on the three files.
- **Not done.** No data reaches the renderer (see Questions), so the capture, the cell score and Classic were not run; the oracle is not met.

### Attempt 1, continued (re-analyst, 2026-11-12, after the coordinator's grant)

- **Binary.** `bin:0x5d6c10` (Ghidra decompile) copies the persisted vertex-colour block to the instance for every detail level, before and whatever the `DAT_009b2a99` branch does (first loop: `memcpy(count * 4)` from the chunk's `+0x48` into the instance vector at `+0x2a0`, alarm vector `+0x2ac` from `+0x54` when `+0x30`). **Not found, `HYPOTHESIS`:** the binary's `getLightingAmbientColor` and `installLights` (vtable calls; the constants 0.57735 / 0.3 / 0.7 are pooled data with unrelated xrefs; `0x5cc680`'s only caller is the thunk `0x409462`, called from `0x5ccd10` / `0x5ccd40`, which have no direct callers). Details in `docs/research/world-lighting.md` "Shapes standing on an interior (T-288)".
- **Data path built.** `dif-to-gltf` `_WINDING` (tests `vertices_carry_their_winding_list_index`, `reversed_polygons_reverse_their_winding_indices`); `asset-pack interior-lighting` writes `<map>_interior<k>_vc.bin` (raw-deflate block: a zlib decoder refuses it; tests synthetic, bad block, and the real deadcolony cache whose first interior has one colour per winding entry, 18648, first colours (26,26,26) x3, (74,74,71)); `astro.config.mjs` serves `.bin`; `match-interiors.ts` / `match-engine.ts` load and install the probe. `cargo clippy --all-targets -D warnings` clean and `cargo test -p botzin-asset-pack -p botzin-dif -p botzin-dif-to-gltf -- --include-ignored` pass (`work/t-288/clippy.log`); `bun test src/renderer/interior-ambient.test.ts` 7 pass; eslint, prettier clean. Pack regenerated for deadcolony only (`work/t-288/regen.sh`: the four building `.glb` were deleted first because the build converts only a missing `.glb`; the old ones are in `work/t-288/old-glb/`; `_lm.webp` rewritten identical).
- **Capture and score.** `work/t-238/capture.ts bda-spawn` (already imports `work/t-271/port-yaw.ts`, `portYaw(rot) = -rot`; port HUD direction 274.1 = -85.9 degrees as T-271 predicts) on the real GPU args of AGENTS.md "Jobs", `OUT=work/t-288/frames/`, log `work/t-288/capture.log`; adapter not re-checked (`HYPOTHESIS`: real GPU). Scored with the bot unmasked (`work/t-288/masks-unmasked.json`, cell 50, bound 13): 95 of 209 compared cells fail (`work/t-288/score/cells-unmasked.txt`, heat `score/heat.png`); the old frame with the bot masked had 88 of 186. The bot is no longer black (viewed: `work/t-288/frames/bda-spawn.png` against `work/t-229/deadcolony/frames/bda-spawn.png`), but its blue pixels average (82,104,147) against the original's (51,65,91): the port is about 1.6x too bright, uniform over R, G and B. Nine failing cells are in the bot box (+86 to +108 luma where the port bot's white shows).
- **Suspects checked from code, none explains the 1.6x.** (a) The colour at the bot is 0.498 (interpolated, by `work/t-288` script on `bda.glb` + `_vc.bin`): vertex colours are 0..1 with 0.5 = unity, the same half-scale convention as the terrain lumel and the `2 * base * lightmap` of the interiors, and the port already applies the combiner scale 2 on top (as in the terrain path T-107 matched at 1.01). (b) Stock `installLights` turns the vector lights off and the port's interior branch uses only the interior light (no sun, no scene ambient: `fromInterior` replaces both). (c) The 0.7/0.3 split is applied once. (d) Space: the colour enters in the encoded domain like the terrain path's `groundColor`; the shader encodes the texel, multiplies, decodes. (e) Stock quirk: `getLightingAmbientColor` projects the hit point with `getWorldTransform()` (which is `mWorldToObj`, `sceneObject.h:325`) and no scale, while the interior is scaled 0.5, so it tests the wrong point of the face; the colour there is 0.467 not 0.498 (computed), and no triangle would give the default 0.5: a 6% effect, not implemented. So the light factor by the rule is about 0.85, the original's about 0.53 (`HYPOTHESIS` candidates: the combiner scale is 1 for an interior-lit shape (ratio 0.5), or another colour is read there; no memory read is possible without Proton).
- **Classic.** `work/runs/ca537fc-c926c3bad177c90a/classic-rows1.result`: `Classic summary: 1/1 rows PASS` (SwiftShader record; the first launch failed on a wrong working directory and was rerun).
- **Not met.** The oracle's last clause (the unmasked bot matches the original's by the cell rule) fails: brightness 1.6x and the pose cells.

### Attempt 2 (re-analyst, 2026-11-12)

- **Cause found in the binary.** The Lighting Pack pref `$pref::OpenGL::sgDynamicDTSVectorLighting` (`bin:0x743824`, default 3) is read by the install routines. There are two, slot 51 of the vtable (xrefs, the thunk targets and a scan of the vtables are in `docs/research/world-lighting.md`, "Attempt 2"): `bin:0x65bbb0` (colour X from vtable `+0xd4`; diffuse `0.8 X` (`bin:0x7278b8`), ambient `0.2 X` (`bin:0x728c88`); no interior branch) is in 52 vtables including every ShapeBase-family one; `bin:0x65eb70` (0.3 / 0.7, direction (0.577, 0.577, -0.577), threshold 0.01) is in only two small vtables (`bin:0x72b514`, `bin:0x72e324`). Attempt 1 had ported the second's constants. A Player on an interior takes the terrain formula `X * (0.2 + 0.8 N.L)` with X the interior vertex colour.
- **Port.** `scene-lighting.ts`: an interior hit only supplies X to the existing `fromGround`; the interior diffuse/ambient shares, `interiorLightChannel`, the interior light direction and the `onInterior` uniform were removed (`interior-ambient.ts`, its test). `bun test src/renderer/interior-ambient.test.ts src/renderer/shape-light`: 10 pass; eslint and prettier clean on the three files; `tsc --noEmit` clean.
- **Capture and score.** `work/t-288/run-capture-a2.sh` (`work/t-238/capture.ts bda-spawn`, real-GPU args of AGENTS.md "Jobs", `capture-a2.log` exit 0; the adapter was not printed in the log, `HYPOTHESIS`: real GPU). Region mean over the bot (470,360,100,160) R/G/B: port now 40.2 / 43.2 / 45.9, original 43.7 / 47.1 / 50.3, attempt 1 85.2 / 94.2 / 107.3 (ratio 1.0 to 0.92 against 1.6 before). Cells (cell 50, bound 13, bot unmasked, `work/t-288/score/cells-unmasked.txt`): the bot cells that were +42 to +91 luma are now -9 to -11; failing cells 92 (95 before), the rest are world cells (sky and ground about -10 to -15, outside this task) plus bot-box cells 155, 157, 176, 177, 180, 218 at -9 to -15 (the bot in the port faces away: pose, T-271). Viewed `work/t-288/frames/bda-spawn.png` against `work/t-229/deadcolony/frames/bda-spawn.png`: the bot is the same blue and grey.
- **Classic.** `work/t-288/classic-a2.log`: `1/1 rows PASS`.
- **Not run:** the completion line (other agents are editing `apps/game/e2e` and the HUD).
- **Open for the validator.** The cell oracle's last clause still lists failing cells with the bot unmasked: the brightness is fixed (0.92 to 1.0), the remainder is the world's -10 to -15 offset and the pose.

### Validation (re-architect, Opus, 2026-11-12, attempt 2): PASS

- **Install routine (REA ghidra, `work/bin/botzin.patch.exe`).** Confirmed: the thunk `bin:0x402b80` is `jmp 0x65bbb0`
  (bytes `e9 2b 90 25 00`) and sits at slot 51 of 51 vtables (xrefs `0x721150` ... `0x747520`; the attempt says 52);
  `bin:0x65bbb0` calls vtable `+0xd4` for X, then installs a type-3 light (`[0x904728] = 3`) with diffuse `X * 0.8`
  (`bin:0x7278b8` = float 0.8 as double) and ambient `X * 0.2` (`bin:0x728c88`), direction from `0x401898`.
- **How X is obtained: now the binary's code, not stock `HYPOTHESIS`.** Slot `+0xd4` of all 51 vtables is `0x406730` ->
  `bin:0x5fef40` (`getLightingAmbientColor`). It casts from the world-box centre (`(min+max) * 0.5`) down
  `bin:0x72b6a0` = 100.0 units (`0x5fbff0`, mask 0xc), dynamic-casts the hit to interior or terrain; the interior branch
  reads the surface's winding indices, finds the triangle containing the hit (edge-cross dot with the plane normal),
  divides the object-space hit by the instance scale (`+0x11c..+0x124`: the binary has no stock "no-scale" quirk, attempt 1
  item (e), and the port's scaled-holder test agrees), takes the vertex colours (`0x5d19f0`; alarm set `0x5d1a30`, chosen by
  the interior's `+0x2b0`) as bytes x `bin:0x71fe40` = 1/255, interpolates over the dominant-axis plane (`0x421880`) and
  clamps each channel to `[0, 1]`; then eases at `0.2` per 100 ms (not ported, as T-107). The port's rule matches.
  The `world-lighting.md` "Not found (`HYPOTHESIS`)" sentence about `getLightingAmbientColor` is now answered by `bin:0x5fef40`.
- **`sgDynamicDTSVectorLighting`: no effect here; the doc's "default 3" is wrong.** `bin:0x5ccf60` registers it as
  `addVariable("$pref::OpenGL::sgDynamicDTSVectorLighting", 3, &byte 0xa0af00)`: 3 is the console type, not a value.
  The byte is 0 in the image and the game's `prefs.cs` writes `"0"` (`work/t-005/game/base/prefs.cs`, `work/t-093/...`),
  so the `+0x94 == 1` average-only branch of `0x65bbb0` never runs and every shape gets the 0.8/0.2 light. Fix
  `docs/research/world-lighting.md` ("default 3" -> type 3, value 0) when closing.
- **Frames (viewed).** `work/t-288/frames/bda-spawn.png` against `work/t-229/deadcolony/frames/bda-spawn.png`: blue armour
  pixels (B > R+25, B > G+10, box 420..620 x 340..540) port (50.1, 64.0, 90.4) against original (51.1, 65.0, 90.7), within
  1 level; light-grey parts 118.5 against 106.6 (+12, under the bound); attempt 1 had (81.5, 104.2, 147.0).
  The lighting clause is met.
- **Bot-box cells 155, 157, 176, 177, 180, 218 are not lighting.** Their deltas (-9 to -15 luma) equal the ground cells
  beside them (175: -15.9, 196: -13.7, 217 passes), i.e. the world's whole-frame offset of T-287/T-289 (ground patch
  560..660 x 250..400: port 47.7 against 59.9). The pose also differs: the port's bot is mid-stride and turned about 90
  degrees right while both HUDs read 265.9 (same heading; T-271's `portYaw` is in the capture, `placed.yaw` 4.7832). That
  pose gap is not T-271's (done) nor this task's: the T-238/T-223 orchestrator should file it (bot animation/facing at
  `bda-spawn`), and the cell rule masks the bot as random state anyway.
- **Tools.** `cargo test -p botzin-asset-pack -p botzin-dif -p botzin-dif-to-gltf -- --include-ignored`: 42 + 8 + 2 + 5 pass
  (`work/t-288-val/cargo-test-ignored.log`). Other maps: only deadcolony's `.glb` were regenerated; a missing
  `_vc.bin` leaves no probe (unchanged path); `_WINDING` loads as `_winding` (r186 `GLTFLoader.js:4871` lower-cases
  unknown names), so a later re-conversion of another map is harmless.
- **Gates.** `bun test` interior-ambient, shape-light, classic-text: 18 pass; eslint clean on the eight touched files;
  `tsc --noEmit` exit 0. Classic full: `work/runs/ca537fc-91292895d4495ad1/classic.result`
  `Classic summary: 10/10 rows PASS` (shared tree, T-272/T-268 edits included; e2e harness default adapter, SwiftShader).
- **Not checked:** the alarm colour set and the 0.2/100 ms easing (not ported, same as T-107); the `+0x24c` byte that
  zeroes X in `0x5fef40` when clear (`HYPOTHESIS`: it is set for Players, since the bot is lit).

### 2026-11-12 orchestrator: closed

Opus validator PASS (entry above). Moved to `done/`.
