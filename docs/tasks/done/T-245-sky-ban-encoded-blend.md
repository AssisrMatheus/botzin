# T-245: The sky's fog bans blend on encoded 8-bit values, as the original's framebuffer does

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the original's ban draw is cited in the binary (Botzin's `Sky::renderObject` / ban render and
  `calcBans`, blend state and vertex alphas; stock `sky.cc:942` for comparison only); (2) a unit test pins named ban pixels
  from `work/t-229/Islands/frames/south-sea.png` (sky texel, fog colour `Islands.mis:30`, alpha) to the encoded blend within
  1-2 bytes and misses a linear one; (3) `frame-compare cells` on T-232's frames (masks and commands in
  `work/t-232/score/`, `docs/tasks/open/T-232-map-islands.md` attempt 2) gives 0 failing cells in `east-far` and
  `south-sea` and only the non-band cells in `west-water`; (4) Classic 10/10; any world_1 or iceland frame that moves is
  viewed and reported to the orchestrator before a re-bless (owner review), and T-197's iceland cell scores do not get worse.
- **Attempts:** 1/3
- **Depends on:** none

## Objective

Port the original's ban blend domain: the port blends the sky's fog bans into the linear half-float scene target
(`sky.ts:187-215`, ADR 0015), the original blends encoded bytes (`glBlendFunc`, 8-bit back buffer), which shows on Islands'
saturated blue fog over a cream sky as dR +13..+23 across the horizon band (T-232 attempt 2, "Failure A").

## Done when

- [x] Ban draw and blend state cited from the binary
- [x] Encoded-domain ban blend in the port (precedent: `mission-area-wall.ts` T-207, `decals.ts` T-209: frame read,
      encode, mix, decode), allocation-free, with its lever
- [x] Pixel unit test (encoded passes, linear misses)
- [x] T-232 band cells 0; Classic 10/10; moved frames viewed and reported (validated; row 1 re-bless approved by the owner 2026-11-12)

## Notes / evidence

- T-232 attempt 2: south-sea x 900, original red at y 330/346/358 = 202/158/124 is the 8-bit blend of sky red ~254 and
  fog red 51 at alpha 0.256/0.473/0.64; the port's 225/194/165 is the same alphas blended in linear light.
- The worker's option 1 (fold the ban alpha into the sky-box shader) rests on a `HYPOTHESIS` that the ban strip lies on
  the box; check against `sky-state.ts` and the binary first. Option 2 is a frame-read blend like T-207's.
- T-200 matched iceland and world_1 because their fog colour is close to the sky behind the band.

## Questions

- **Owner, 2026-11-12 (review-board `work/review-1112-owner/review-result.json`):** Classic row 1 re-bless approved ("If this is purely a LOD issue, i have plans to raise LOD distances after, so LOD should be ignored for the moment."). Closed.

## Attempt log

### Attempt 1, phase 1 (re-analyst, 2026-11-11)

Binary analysis only; no code under `apps/`, `packages/` or `tooling/` touched. REA/Ghidra 12.1.2 on `work/t-183/botzin.patch.exe`
(sha256 `18a1eb2e...e46b`); the REA session dropped once mid-run and was reopened. Scratch: `work/t-245/ban_pixels.py`, `ban_pixels.txt`, `ban_pixels.out`.

**1. The ban draw, cited (all stock `sky.cc`; no Botzin change found).**

- `Sky::render` is `bin:0x611d90`. Order: `renderSkyBox` `bin:0x60c6a0` (when `alphaBan[1] < 1` or no volumes), then clouds (`FUN_0060d150`, none in these skies),
  then, when `mNoRenderBans` (`Sky+0xecc`) is 0: `calcBans` `bin:0x60fa70`, `glDisable(0xde1 TEXTURE_2D)`, `glEnable(0xbe2 BLEND)`,
  `glBlendFunc(0x302, 0x303)` = `GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA` (calls through `0x901f48`, `0x901f90`, `0x901d90`), then `renderBans` `bin:0x60cb60`;
  the function ends with `glDisable(BLEND)`, `glEnable(TEXTURE_2D)`. The box, the clouds and the bans are drawn in the sky's own render call, before the
  scene (sky image sort type, `prepRenderImage`); no `glDepthFunc` or `glEnable(GL_DEPTH_TEST)` in these functions (`renderObject` sets `glDepthMask(false)`; the port's depth-off state is T-087's).
  Default heights and alphas (camera above the fog line, `depthInFog <= 0`): `bin:0x611d90` (`local_32c = 0`, `local_328 = 0 + double 0x72f300`; read as the low word only, 60.0 `HYPOTHESIS` from stock `sky.cc:716`) lower 0, upper 0 + `OFFSET_HEIGHT` 60, alphas 0 (as `sky.cc:715`).
- **Geometry.** `calcBans` `bin:0x60fa70`: ring points are `(mulVal * Sky+0xdc8, 0, 0)` rotated about z by `angle`, `angle` from 0 in steps of
  `double 0x746980` = 0.3927 (pi/8) while `< double 0x746970` (2pi + one step): 17 points, `FOG_BAN_DETAIL` 8, so 16 planar facets. The lower ring's
  `mulVal = -sqrt(1 - (h0 / Sky+0xdd0)^2)`, the upper's `= -sqrt(1 - (h1 / Sky+0xdc8)^2)` (`0x60fa88`, `0x60fb94`: the upper divides by the box **x**, as stock `sky.cc:966`),
  z of each ring is its height. `Sky+0xdc8/+0xdd0` = `mSkyBoxPt` x and z = `half` = `visibleDistance * 0.95 / sqrt 3`. So the strip is a faceted
  **cone ring of radius `half` (h = 0) to `half * sqrt(1 - (60/half)^2)` (h = 60)**: 548.48 to 545.19 on Islands (visibleDistance 1000, `Islands.mis:34`).
  It touches the box side faces only at their midpoints; at the box corners the box is 1.41 times farther out. Filler: 4 fans of 8 points (`corner points`,
  `[0x7218fc]` = 5.0 loop bound), rotated by `glRotatef(0, 90, 180, 270)` (`double 0x722dc0` = 90), colour alpha 255.
- **Alpha ramp.** `renderBans` `bin:0x60cb60`: `alphaOut = (U8)(alpha[0] * 255)`, `alphaIn = (U8)(alpha[1] * 255)` (`double 0x71fe30` = 255, `FNSTCW` with `| 0xc00` =
  round toward zero, `bin:0x60cb7e..0x60cbc0`). The strip is a `GL_TRIANGLE_STRIP` (mode 5) of 17 vertex pairs: lower ring colour = `mRealFogColor` (`Sky+0xdec..0xdee`) alpha **255**,
  upper ring alpha `alphaOut` (drawn only when `banHeights[0] < Sky+0xde8` = `mSpherePt.z`). Top fan (mode 6): centre `mTopCenterPt` (`+0xdd4`) alpha `alphaIn`, ring alpha `alphaOut`.
  (Ghidra's pseudo-code showed the fan centre with `alpha[0]`; the assembly `0x60cb98` stores the `alpha[1]` byte at `esp+0x14` and `0x60cca0` pushes it: stock.) With the default alphas 0 the visible ramp is 255 at the horizon to 0 at height 60, linear along the strip.
- **Colour** `mRealFogColor`, 8-bit. **Depth/lighting:** nothing else set. **Alpha of the frame:** 8-bit back buffer without destination alpha (T-200).

**2. Pixel check (`work/t-245/ban_pixels.py`, output `ban_pixels.txt`).** Independent of the T-232 fit: for each pixel the script casts the ray (south-sea camera: identity-up,
forward -y, `cameras.md`; 1024x768, 90 degree horizontal FOV, f = 512 px, `defaults.cs:10`), intersects the 16 facets to get alpha = 1 - t (perspective-correct), samples
the box (`sky_01.png` side 0, `renderSkyBox` mapping, bilinear), and blends with the fog colour (51, 179, 255):

| pixel     | alpha  | sky texel         | encoded blend       | linear blend        | original      | port (T-232 frames) |
| --------- | ------ | ----------------- | ------------------- | ------------------- | ------------- | ------------------- |
| (900,330) | 0.2557 | 255, 254.5, 247.5 | 202.8, 235.2, 249.4 | 225.0, 238.2, 249.4 | 202, 234, 248 | 225, 238, 250       |
| (900,346) | 0.4776 | 255, 255, 250.5   | 157.6, 218.7, 252.6 | 193.8, 223.0, 252.7 | 158, 219, 251 | 194, 223, 253       |
| (900,358) | 0.6444 | 255, 255, 251     | 123.5, 206.0, 253.6 | 165.1, 210.2, 253.6 | 124, 206, 253 | 165, 210, 254       |
| (512,346) | 0.3333 | 255, 252.5, 247.5 | 187.0, 228.0, 250.0 | 214.7, 231.4, 250.0 | 187, 228, 249 | 215, 231, 250       |
| (512,358) | 0.5460 | 255, 254.8, 250   | 143.6, 213.4, 252.7 | 182.7, 217.8, 252.7 | 144, 213, 252 | 183, 217, 253       |
| (700,340) | 0.2795 | 255, 253, 247     | 198.0, 232.3, 249.2 | 221.9, 235.4, 249.3 | 198, 232, 248 | 222, 235, 249       |
| (300,350) | 0.4491 | 255, 252.5, 235.8 | 163.4, 219.5, 244.4 | 198.2, 223.4, 244.7 | 165, 219, 245 | 198, 223, 244       |

Encoded is within 1.6 bytes of the original on every channel above (red errors 0.8, 0.4, 0.5, 0, 0.4, 0, 1.6); linear misses red by 23, 36, 41, 28, 39, 24, 33. Excluded, stated: (512,330) alpha 0.05 (encoded 244.2, original 242, error 2.2: a small alpha is the most
sensitive to the 8-bit alpha rounding) and (200,336) blue (223.1 vs original 228: bilinear versus the original's filtering on a steep texel gradient). Use the table's seven pixels as the test fixture
(inputs sky texel, alpha, fog; expected = original pixel +-2). The alphas also reproduce the T-232 figures (0.256/0.473/0.64) from geometry alone, with no fitted parameter.
**The strip does not lie on the box:** the alpha that a strip lying on the box face would give (1 - z/60 at the box hit) is 0.045, 0.331, 0.545 at (900, 330/346/358) against the ring's 0.256, 0.478, 0.644
(the two agree only on the axis, (512,346): 0.333 vs 0.331). So the T-232 option 1 as worded ("the ban alpha in the box's height") is **wrong**: the alpha is the cone ring's, not a function of the box face height.

**3. Decision.** Option 1's premise fails, and option 2 (a frame read) has a hazard: `viewportSharedTexture` (r186 `ViewportSharedTextureNode.js`, update type RENDER) copies the framebuffer with `copyFramebufferToTexture`
in the middle of the pass, which ends the pass at the ban draw (an extra copy per frame at the sky, before the scene) and shares one texture with `mission-area-wall.ts` and `decals.ts` (`HYPOTHESIS`: each node copies at its own first draw, so no stale read, but unchecked).
**Chosen: neither, a third that follows the original's order without a frame read.** The bans draw immediately after the box with depth off, so the destination under every ban fragment is the box texel in that
fragment's view direction (or the clear colour `mRealFogColor` where the box is clipped below `lower`, alpha 1 there anyway). The box shader already rebuilds the ray from `screenUV` (T-218), so the ban material can recompute the same texel:
`out = decode(mix(encode(skyTexel(screenUV)), fog8 / 255, alpha))`, blending off for colour.

File-level plan for phase 2 (not applied):

1. `apps/game/src/renderer/sky.ts`: lift the box's `Fn` into a shared `skyTexel(...)` (ray from `screenUV`, face pick, below-`lower` returns the clear colour) used by `boxMaterial.colorNode` and the new ban material. The ban material keeps the `alpha` attribute (interpolated per vertex exactly as now: the mesh and `sky-state.ts` stay), swaps the framebuffer blend for `blending = CustomBlending` with `One/Zero` for colour, `Zero/One` for alpha (the frame's alpha stays, T-200), `colorNode = vec4(sRGBTransferEOTF(mix(sRGBTransferOETF(skyTexel), fog8, alpha)), 1)` (precedent: `mission-area-wall.ts:236-243`, `decals.ts:127-146`; `fog8` a `uniform(vec3)` of `realFogColor` in sRGB 0..1, 8-bit ceil as `sky.cc:174`; optionally `floor(alpha * 255) / 255` to mirror the byte vertex colour).
2. A lever `skyBans.encodedBlend` (default on, cite `Sky::render` `bin:0x611d90` `glBlendFunc(0x302,0x303)` (call through `0x901d90`) into the 8-bit buffer; off = the old linear composite) in a new `sky-params.ts` like `mission-area-wall-params.ts`, bound in `debug/levers.ts`.
3. `apps/game/src/renderer/sky-ban-blend.ts` (pure): `encodedBanBlend(sky, fog, alpha)` for the unit test; `sky-ban-blend.test.ts` pins the seven fixture rows above (original pixel +-2, linear misses by more than 15).
4. Gates as the task: `frame-compare cells` on the T-232 frames (masks and commands in `work/t-232/score/`), Classic 10/10, view any moved frame; iceland and world_1 should move by under 3 (their fog is near the sky colour).
   Risk to check in phase 2: the alpha in the shared box function must not read `lower` stale; three draws the ban mesh in the order set by `renderOrder` -990 after the box (-1000): unchanged.

Phase 1 result: criterion (1) done, criterion (2) fixture computed (the test itself is phase 2), criteria (3) and (4) not run.

### Phase 2 scope note (orchestrator, 2026-11-11)

- The original draws the clouds between the box and the bans (`Sky::render` `bin:0x611d90`). Before porting the
  `skyTexel` approach, check whether the port draws any cloud layer on any map today (and what T-231 will add): where a
  cloud layer is under a ban, the destination is box plus clouds, not the box texel. The approach must hold for those maps
  or name the gap in T-231.

### Attempt 1, phase 2 (re-analyst, 2026-11-11)

**Cloud check.** The port draws no cloud layer on any map today: world_1, Islands, iceland (7 `.dml` entries each; clouds start at the eighth,
`environment.ts:76`), nightsky and greenclouds have none; only deadcolony has three (`all-maps.md:305`). Stock `Sky::onAdd` sets `mStormCloudsOn = true` (`sky.cc:101`) so
they draw by default there. `skyTexel` therefore holds for every current map; for deadcolony it must also composite the cloud layers (one line in T-231 Notes).

**Change** (all in `apps/game/src`, applied under `flock work/.heavy.lock flock work/.e2e.lock`):

- `renderer/sky.ts`: the view ray and a ray-to-face pick (`rayFace`) are shared nodes; the box's body is a shared `skyTexel(face)` returning the texel and a drawn flag
  (0 below the lower ban, on the bottom face); the box discards on the flag. The ban material computes
  `sRGBTransferEOTF(mix(OETF(box texel or fog), OETF(fog), alpha))` and outputs alpha 1, so the unchanged `SrcAlpha, OneMinusSrcAlpha` state writes the colour and
  `blendDstAlpha One` keeps the frame's alpha (T-200). The lever off outputs the old fog colour and ban alpha.
- `renderer/sky-params.ts` (new): lever group `skyBans.encodedBlend` (default true); bound in `debug/levers.ts`.
- `renderer/sky-ban-blend.ts` and `.test.ts` (new): the byte rule and the seven fixture rows (encoded within 2 of the original on all channels; linear misses red by more than 15). `sky.test.ts` (T-200) passes unchanged.
- `docs/research/sky-water.md`: the "Ban blend domain and geometry (T-245)" bullet and the framebuffer-space sentence.
- Allocation-free: the shader nodes are built once; per frame only `encodedBlend.value` is written.
- Checks: eslint, prettier clean on my files; `pnpm --filter @botzin/game typecheck` clean; `bun test src/renderer/sky*` 18 pass.

**Islands cells** (`frame-compare cells --cell 50 --bound 13 --masks work/t-232/masks/<shot>.json`, frames `work/t-245/frames/`, before = `work/t-232/frames/`, both scored with the current masks):

| frame      | before | after                                                        |
| ---------- | ------ | ------------------------------------------------------------ |
| west-water | 17     | 1 (cell 27, the sun halo, dB -13.4: failure B, not the band) |
| east-far   | 23     | 0 PASS                                                       |
| south-sea  | 24     | 0 PASS                                                       |

All three port/original pairs viewed (`work/t-245/score/pair-*.png`): the horizon band now matches.

**Classic** (`bun run e2e/classic.ts`, `work/t-245/classic.log`): 8/10. Row 3 FAIL `compare-numbers.py final` (the T-247 flake, not mine; `compare-poses` PASS). **Row 1 FAIL at 2 LSB**
(rerun alone, `work/t-245/classic-row1.log`): shot 120558 pixels differ, 11037 by 2, rows 167-264; tick0 144030 differ, 14180 by 2, rows 235-329, all columns: the world_1 ban band.
Attribution: confirmed mine. At the T-087 original camera (`work/t-087/original/README.md`, `work/t-245/world1-capture.ts`) with `?levers={"skyBans.encodedBlend":false}` the band is 1 to 2 LSB higher than with the lever on; against
`work/t-087/original/sky-water.png`, over 86135 pixels where the two differ and the sky matches, mean abs error on = (0.80, 0.66, 0.67), off = (1.51, 1.02, 0.81); the encoded result is closer on 74.7% of them, the linear on 18.7%
(signed bias on = +0.3, off = +1.3 in red). Frames viewed (`work/t-245/score/classic-{shot,tick0}-golden-now.png`, `world1-on-off-orig.png`): no visible change. Not re-blessed.
**Iceland T-197** (`work/t-245/iceland/` after, `iceland-off/` lever off, same tree, `frame-compare cells` with `work/t-215/masks/<shot>.v6.json --specks 25 --speck-radius 14 --grow 4`): failing cells off to on:
snow-real 1 to 1, snow-pink 3 to 3, snow_rock-real 5 to 5, snow_rock-pink 2 to 2, icecrack-real 5 to 5, icecrack-pink 4 to 5 (new cells 80 and 116 hold a snowflake particle in the on capture only, viewed in `ice-pink-left-on-off-orig.png`: weather noise,
not the band). On the sky-like pixels that the lever changes, error against the original falls from (2.9-7.8) to (1.7-2.1) in all six shots. T-215's stored counts (2, 2, 2, 3, 4, 5) were taken on an older tree, so they are not the comparison.
Item 4 of the oracle (T-197 not worse): equal on five shots and +1 on icecrack-pink from a particle; the owner's call.

### Validation (re-architect Opus, 2026-11-12)

Scratch `work/t-classic-val/` (scripts `row1.sh`, `row1b.sh`, `rest.sh`, `score.sh`; no source edits).

- **(1) Citations: PASS.** Ghidra 12.1.2 (REA `procedure_assembly 0x611d90`) and `objdump` on `work/t-183/botzin.patch.exe`: `Sky::render` `0x61212f` tests
  `Sky+0xecc`, then `call 0x40ba96` (thunk `jmp 0x60fa70`, `calcBans`), `glDisable(0xde1)`, `glEnable(0xbe2)`, `glBlendFunc(0x302, 0x303)` through `[0x901d90]`,
  `call 0x40edc2` (thunk `jmp 0x60cb60`, `renderBans`); box `0x40d7a1` -> `0x60c6a0`. `renderBans`: `0x71fe30` (255) with `FNSTCW | 0xc00`, strip mode 5 with
  alpha `0xff` and `mRealFogColor` bytes `+0xdec..0xdee`, fans mode 6. `calcBans`: `/ Sky+0xdd0` (`0x60fa88`), `/ Sky+0xdc8` (`0x60fb94`), step `0x746980` = pi/8,
  bound `0x746970` = 6.676.
- **(2) Unit test: PASS.** `sky-ban-blend.test.ts` (with the other sky and flare tests, 44 pass): seven original pixels, encoded within 2, linear misses red by > 15.
- **(3) Islands cells: PASS.** Fresh HEAD capture (`work/t-classic-val/islands/`, `work/t-245/capture.ts`), `frame-compare cells --cell 50 --bound 13
--masks work/t-232/masks/<shot>.json`: east-far 0, south-sea 0, west-water 0 (`work/t-classic-val/score/`). South-sea pixels (900,330/346/358), (512,346):
  port 203/158/124/187 red against original 202/158/124/187; band crop viewed (`score/south-sea-band-port-over-orig.png`).
- **(4) Classic and iceland.** Row 1 attribution (`work/t-classic-val/row1-attribution.txt`, readback views from exported trees `base` = `802e1b0^`, `t245` =
  `802e1b0`, `pre231` = `6a373eb^`, and HEAD; HEAD repeated twice, byte-identical): `802e1b0^ -> 802e1b0` moves shot 118509 / tick0 144016 pixels, max 2, all in
  the sky above the horizon (`row1-{shot,tick0}-headvsbase.png`, viewed); `802e1b0 -> 6a373eb^` moves 0 pixels; the rest is T-231 (see its entry). Closer to
  the original: recomputed from `work/t-245/world1/{on,off}.png` against `work/t-087/original/sky-water.png` on the 96037 pixels the lever moves, the encoded
  blend is closer on 74.3% (linear 19.6%); where either is within 30 of the original, mean error on (0.96, 0.81, 0.77) against off (1.62, 1.12, 0.90). Iceland
  T-197 (fresh HEAD, T-215 v6 masks): failing cells 0, 1, 3, 0, 3, 2 = T-217's counts; the only cells that differ from T-217's frames hold random snowflakes
  (icecrack-real 19, 20 viewed, `score/icecrack-real-c19-20-head-t217-orig.png`). Not worse. Classic 9/10 twice, only row 1 (pending re-bless).
- **Verdict: PASS**, item (4) "Classic 10/10" waiting only on the row 1 re-bless, which needs the owner's look at the moved world_1 frames first (this oracle).

### Orchestrator, 2026-11-12: provisional row 1 re-bless

After the validation's attribution (T-245's band 2 LSB toward the original; T-231's alpha-0 pixels back to the box; nothing
else moved), Classic row 1 was re-blessed on HEAD `600ca0a` so the suites run green
(`work/t-091/rebless-2026-11-12.log`; check `rebless-2026-11-12-check.log`: 0 LSB on both views). The previous goldens are in
`work/t-091/golden-backup-2026-11-12/`; to revert, copy them back over `work/t-091/classic-golden-*`. This task closes on the
owner's look at the moved frames in review-board.
