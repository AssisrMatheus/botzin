# Sky and water

> **Status:** Partial. Parameters and the render rules are cited and ported (T-087); fog on shapes and water measured (T-105); the visual comparison with the
> original and the points marked `HYPOTHESIS` are open.

What world_1's `Sky` and `WaterBlock` are and how the port draws them. Code: `apps/game/src/render-kit/world/world-environment.ts`
(parameters, each cited), `sky-state.ts`, `sky.ts`, `water-depth.ts`, `water.ts`, `environment.ts`. The constants are
re-read from the mission file by `world-environment.test.ts`, so a citation cannot drift.

## Stock check

Both classes are stock TGE 1.4: `vendor/tge14/$HWNDPARENT/engine/terrain/sky.cc` and `waterBlock.cc` (with
`fluid.h`, `fluidRender.cc`, `fluidQuadTree.cc`, `fluidSupport.cc`). Botzin's unpacked executable
(`work/unpacked/botzin.patch.exe`) carries the same persistent-field tables: `Sky` (`SkySolidColor` at file offset
`0x345a08` through `cloudHeightPer` `0x345b40`, console variables `pref::SkyOn`, `pref::NumCloudLayers`,
`pref::CloudsOn` `0x345b78`-`0x345ba4`) and `WaterBlock` (`TessSurface` `0x346a48`, `SurfaceParallax` `0x346a28`,
`specularMaskTex` `0x346ac0`, `envMapUnderTexture` `0x346ae8`, `envMapOverTexture` `0x346b00`, `UseDepthMask`
`0x346b3c`, `toggleWireFrame` `0x346bf0`). The 1.4 `WaterBlock` is the Melv May depth-map version (`vendor/Torque-Marble-Blast-Gold/engine/terrain/waterBlock.cc:758` has the same `UseDepthMask` field). That the render functions themselves are unmodified is `HYPOTHESIS`:
nothing here decompiled `Sky::render` or `fluid::Render` in the binary.

## Sky

- **Parameters** (`script:base/data/missions/world_1.mis:18 "new Sky(Sky)"`): material list `sky_day.dml` (line 22),
  `visibleDistance` 500 (29), `fogDistance` 300 (30), `fogColor` 0.82 grey (31), `fogVolume1` = `300 0 71` (35),
  `fogStorm1` 1 (32), `useSkyTextures` 1, `renderBottomTexture` 0, `noRenderBans` 0 (44-46), cloud fields (23-28),
  `windVelocity` (41; wind is the sim's, not drawn). `$pref::visibleDistanceMod = 1.0`
  (`script:base/client/defaults.cs:47 "$pref::visibleDistanceMod"`).
- **Material list** (`sky_day.dml`, converted to `work/converted/data/skies/sky_day.json`): `sky_01` to `sky_05`,
  `cloud1`, `cloud1`. `Sky::loadDml` (`sky.cc:1214`) takes entries 0 to 5 as the six box faces, entry 6 as the
  environment map and every entry from the eighth on as a cloud layer (`sky.h:176` `CloudMaterialOffset = 7`). Seven
  entries, so no cloud layer: `cloudHeightPer` and `cloudSpeed` are inert, and with `renderBottomTexture = 0` only
  `sky_01` to `sky_05` are drawn (four sides and the top; `cloud1` as face 5 is never drawn). Every other `.dml`
  in `work/assets/data/skies` has at most seven entries too.
- **Box.** `calcPoints` (`sky.cc:1162`): radius `visibleDistance * 0.95` = 475, corners at radius over root three
  (274.2), centred on the camera. Sides run `P[i]`, `P[i+1]` and the matching bottom corners; the top is
  `P[3], P[2], P[1], P[0]`; `u` runs 0.5/d to 1 - 0.5/d with d the width of face 0 (`sky.cc:1198-1203`). A side's
  texture is clipped at the lower ban height and its `v` there is `(top - z) / floor(2 * half)` (`sky.cc:865`).
- **Clear colour.** The sky first fills the viewport with `mRealFogColor`, the fog colour rounded up to 8 bits
  (`sky.cc:174`, `renderObject` `sky.cc:619`): 210/255, not 0.82.
- **Fog bans.** `Sky::render` (`sky.cc:682`) with no fog volume around the camera uses heights 0 and 60 and alphas 0
  (`HORIZON`, `OFFSET_HEIGHT`, `sky.cc:21-22`); a camera under the fog line (the highest volume top, 71) goes through
  `calcAlphas_Heights` (`sky.cc:777`). `fogStorm1 = 1` makes volume 1 a storm volume, which `Sky::onAdd` starts at
  percentage 0 (`sky.cc:132`) and nothing changes (no script calls `stormFog`; the only sky calls in
  `work/scripts/decompiled` are `setWindVelocity`), so the final heights scale to 0 and 60 whatever the camera height
  and the scene's fog bands add nothing (`factor = ... * percentage`, `sceneState.cc:788`). A ban is a strip from the lower
  ring (fog colour, alpha 1) to the upper ring (alpha `alphaBan[0]`), a fan on top and four corner fillers
  (`calcBans` `sky.cc:942`, `renderBans` `sky.cc:981`, filler rotations 0, 90, 270, 180 from the cumulative
  `glRotatef`). `sky-state.ts` ports it as pure functions with tests.
- **Ban alpha (T-200).** The bans blend the colour only; the frame's alpha stays the destination's (`blendSrcAlpha Zero`,
  `blendDstAlpha One`). The original's back buffer has no alpha (`CreatePixelFormat` `bin:0x5c9f30`, `cAlphaBits = 0`),
  and three's `renderOutput` unpremultiplies and re-premultiplies the frame, so the stock alpha term left the band at
  `encode(c / A) * A`, darker than its colour (`scene-objects.md`, "Frame alpha"). At the original captures' cameras
  (5x5 means): iceland (960, 300) was 171, now 196, original 195 (`work/t-185/original/frames/snow-real.png`); (60, 320)
  169, now 193, original 190; world_1 (250, 320) was 206, now 215, original 214 (`work/t-087/original/sky-water.png`).
- **Ban blend domain and geometry (T-245).** The bans are drawn with `glBlendFunc(0x302, 0x303)` into the 8-bit sRGB-encoded back buffer
  (`Sky::render` `bin:0x611d90`: box `0x60c6a0`, clouds, then `calcBans` `0x60fa70` and `renderBans` `0x60cb60`), so the result is
  `dst * (1 - a) + fog * a` on encoded bytes. The strip is **not** on the box: it is a 16-facet cone ring of radius `half` (height 0) to
  `half * sqrt(1 - (60/half)^2)` (height 60), `half = visibleDistance * 0.95 / sqrt 3` (`0x60fa88`, `0x60fb94`; constants `0x746970`, `0x746980`),
  alpha 255 at the lower ring to `(U8)(alpha * 255)` at the upper (round toward zero, `bin:0x60cb7e..0x60cbc0`), and the box's height at the same ray
  gives a different alpha (Islands south-sea (900, 330): 0.256 on the ring, 0.045 on the box). Check at seven pixels of
  `work/t-229/Islands/frames/south-sea.png` (`work/t-245/ban_pixels.py`): the encoded blend is within 1.6 bytes of the original, the linear one misses
  red by 23 to 41. The port's ban material recomputes the box texel along its ray (`skyTexel`, `sky.ts`) and mixes encoded
  (`sky-ban-blend.ts` is the rule, `skyBans.encodedBlend` the lever). Clouds sit between box and bans in the original (T-231 below).
- **Cloud layers (T-231).** Botzin's `Cloud` code is stock TGE 1.4 with one change. `Sky::loadDml` takes every material from the eighth entry on as a
  layer (`CloudMaterialOffset` 7, clamp off, at most 3). `Sky::initSkyData` `bin:0x6108a0` sets per layer `setHeights(h, h - 0.05, 0.05)`
  (`h` = `cloudHeightPer[i]`; `0x722090` double 0.05, `0x7289d4` float 0.05) and `setSpeed(windDir * cloudSpeed[i])` with `windDir` the wind's xy
  normalised. `Cloud::setPoints` `bin:0x60ffb0`: a 5 x 5 grid over `[-R, R]` (`R = visibleDistance * 0.95`, `Cloud::mRadius` `bin:0x9b4840`), z from the
  stock `zValue[25]` table (edge `0.05 R`, ring `(h - 0.05) R`, centre `h R`), the four corners moved onto the plane of their neighbours (so for
  `h = 0.5` they sit at z = -0.35 R, below the horizon; the clip planes remove that part). `Cloud::calcAlpha` `bin:0x60dec0`: `1.3 - |xy| / R`,
  under 0.4 -> 0, over 0.8 -> 1 (`0x746828`, `0x728c98`, `0x7278b8`). `Cloud::render` `bin:0x611790`: 16 quads, each a `GL_TRIANGLE_FAN` of grid points
  `+0, +5, +6, +1`, clipped to the four planes `(+-sin a, 0, cos a)`, `(0, +-sin a, cos a)` with `a = atan(lowerBan / half)` (`Sky::render`
  `bin:0x611d90`), colour `(1, 1, 1, vertexAlpha)` `GL_MODULATE` with the RGBA texel (`0x2100`, `0x2200`, `0x2300`), `glBlendFunc(0x302, 0x303)` (call
  `0x901d90`). Texture coordinate of grid point `(x, y)`: `(x + base.x, y + base.y)` (scale 1: the constructor `bin:0x60dade`; `setTextPer` is never
  called, `bin:0x60e190` is not even a function). **The y offset is added** (`FADD [ESI + 0x1b8]`, `bin:0x61185e`); stock 1.4 `sky.cc:1505` subtracts it, while the 1.2-based Marble Blast Gold tree adds it too (`sky.cc:1428-1429`), which fits a pre-1.4 engine (T-231 validation).
  `Cloud::updateCoord` `bin:0x60dc50`: `base += speed * offset`, each axis wrapped to `[0, 1)` (toward `(-1, 0]` for a negative speed), `offset =
(now - last) / 32` ms (`0x7232d0`), 1 on a layer's first draw. Layers `0 .. min(smNumCloudsOn, count)` draw when `smCloudsOn && mStormCloudsOn && smSkyOn`
  (`bin:0x904e2c..0x904e30` = 1, 1, 1, 3), after the box and before the bans, while `alphaBan[1] < 1 || depthInFog < 0`. The clip cone `z >=
lower / half * max(|x|, |y|)` is the box sides' clip, so a ray keeps its cloud exactly where it keeps its box texel.
  **Wind (`HYPOTHESIS` on the timing):** the client's first `initSkyData` (`bin:0x610af0`, the InitMask block) runs before the packet's wind is read, with the
  constructor wind (1, 0, 0); the VisibilityMask block calls it again after, so the scroll direction is the wind the server sent when the sky ghosted,
  which the port takes as the mission's `windVelocity` (`setWindVelocity` `bin:0x60b090` writes `Sky + 0xed8` and never recomputes `mWindDir`, so the
  per-round `updateWind()` wind of `game.cs:1500` does not turn the clouds).
  Port: `sky-cloud-rules.ts` (pure rules and a CPU ray cast), `sky-clouds.ts` (TSL: the view ray against the layer's 16 cells, slab test then two triangles, vertex
  alpha and grid coordinate interpolated, texture read at level 0), composited inside `skyTexel` in the encoded domain (`skyClouds.encodedBlend`), so a fog
  ban's recomputed destination already holds the clouds (T-245's note) and the bans discard fragments of alpha 0 (the top fan on a clear camera) instead of
  recomputing them. `sky-clouds.ts` needs one scrolled uniform per layer, updated from the match clock only while the layers draw.
- **`renderBottomTexture` and `noRenderBans` (T-231).** `Sky::renderSkyBox` `bin:0x60c6a0` loops `side < (Sky+0xe2d != 0) + 5`; side 5 draws `index = 5`,
  `val = 1`: `P[5], P[6], P[7], P[8]` with texture `(0, 0), (1, 0), (1, 1), (0, 1)` (stock `sky.cc:921`), so the bottom's `u = x / |y|`, `v = -z / |y|` in scene
  axes. `sgUtil_clipToPlane` of the sides at the lower ban runs only while `Sky+0xecc` (`mNoRenderBans`) is 0 (`bin:0x60c6a0`), so with `noRenderBans` the sides
  draw whole, down to the box bottom; `Sky::render` skips `calcBans`/`renderBans` (`bin:0x611d90`: `if (*(char *)(Sky + 0xecc) == 0)`). The clouds are clipped by their
  own planes either way.
- **`fxSunLight` `BlendMode` (T-231).** The switch at `bin:0x500660` reads `fxSunLight + 0x2b0`: 0 -> `glBlendFunc(0x302, 1)` (`bin:0x50068a`), 1 ->
  `(0x302, 0x303)` (`bin:0x5007b0`), 2 -> `(1, 1)` = `GL_ONE, GL_ONE` (`bin:0x5007a7`), else the message `Invalid Blend Mode Selected` (`bin:0x72eb54`) and mode 0.
  The source is texture times the flare colour with alpha the texture's (`glColor3f`), so mode 2 adds `src` whatever the alpha. `sun-flare-blend.ts` is the byte rule;
  `sun-flare.ts` builds the factors at material creation (the mode is a mission constant).
- **Seen in the match:** the camera sits about 5 above a bot (z 79 to 88 in world_1), above the fog line, so the
  default 0/60 bans apply.

## Water

- **Parameters** (`script:base/data/missions/world_1.mis:865 "new WaterBlock(River)"`): position
  `-112 -592 -6.7925`, scale `512 512 50` (866-868), `UseDepthMask` 1 (869), `water2` as surface and shore texture
  (870-871), `TessSurface` 50, `TessShore` 60, `SurfaceParallax` 0.5, `FlowRate` 0, `DistortGridScale` 0.1,
  `DistortMag` 0.05, `DistortTime` 0.5, `ShoreDepth` 20, `DepthGradient` 1, `MinAlpha` 0.03, `MaxAlpha` 1,
  `specularPower` 6, `envMapIntensity` 0.4 (873-892).
- **Region.** `fluid::SetInfo` (`fluidSupport.cc:365`): fluid space is the world plus 1024; the block covers fluid x
  912 to 1424, y 432 to 944 (64 by 64 squares, high-resolution mode) at height `position.z + scale.z` = 43.2075
  (`waterBlock.cc:123`). The kill volume's top is 43.06
  (`script:base/data/missions/world_1.mis:903 "new Trigger(KillTrigger)"`: z 23.06 + 20).
- **Depth maps.** `GenerateDepthTextures` (`waterBlock.cc:180`) samples the terrain at 512 by 512 points over the block and
  writes an alpha byte per texel: `minAlpha` at or below the water line, a linear ramp to `maxAlpha` at `ShoreDepth`
  (`DepthGradient` is the exponent's divisor), 255 beyond it; the shore map follows the same ramp and then falls to
  `minAlpha` by twice the shore depth; a texel over an empty square is 0. None of world_1's empty squares
  (`script:base/data/missions/world_1.mis:66 "emptySquares"`: runs at squares (32, 134) and (2, 195-197)) lies under the
  block. The port builds the same maps from the heightfield in `water-depth.ts` (`TerrainBlock::getHeight`, `terrData.cc:421`).
- **Passes** (`fluid::Render`, `fluidRender.cc:139`, the multi-texture path because `UseDepthMask` is 1): surface
  texture at `local * TessSurface + distortion`; the same texture rotated 30 degrees; the shore texture at
  `TessShore`; specular; environment; fog. Each textured pass multiplies its alpha by the depth map's; fog does not. `m_Opacity` is forced
  to 1 inside this path (`fluidRender.cc:144`), so `surfaceOpacity = 0.75` is not used. `FlowRate` is 0, so the
  surface does not scroll; the waves, the distortion and the environment swing do move with the clock. Waves lift
  vertices by `(sin(0.05 X + t) + sin(0.05 Y + t)) * waveMagnitude / 4` (`fluidQuadTree.cc:840`).
- **Opaque where deep.** The second surface layer has alpha 1 where the depth map is 1 (water2 has no alpha channel:
  `work/assets/data/textures/water2.png` is RGB), so it replaces the first there: deep water is `water2` rotated 30
  degrees plus the specular and environment terms plus fog.
- **The environment map.** The mission sets `envMapTexture = "fps/data/skies/sunset_0007"`
  (`script:base/data/missions/world_1.mis:893 "envMapTexture"`), a file outside `base/` that no install file matches.
  The engine's `WaterBlock` has no field of that name: its fields are `envMapOverTexture` and `envMapUnderTexture`
  (`waterBlock.cc:706-720`; Botzin's table `0x346ae8`, `0x346b00`). `envMapTexture`, `extent`, `floodFill`,
  `params0` to `params3`, `seedPoints` and `textureSize` (lines 893-901) appear in the executable only inside the
  editor's default-water template (`0x3922e6`, `0x3a8a45`), which is where an older or editor-only water declared
  them; the engine ignores them. So the over-water map is unset, and the specular mask (`specularMaskTex`) is unset
  too. An unset `TextureHandle` binds GL texture 0. The image-upload audit below finds no image supplied to that texture;
  fixed-function OpenGL therefore bypasses the incomplete unit, equivalent to white modulation in these passes. The port
  fetches no environment texture.
- **Blend state correction (T-087 attempt 2).** `bin:0x607e20` matches the stock dual-texture pass sequence:
  the specular pass calls `glBlendFunc(0x302, 1)` at `bin:0x60899e`, then the depth texture setup calls
  `glBlendFunc(0x302, 0x303)` at `bin:0x608ad4` before drawing; the environment pass repeats this at
  `bin:0x608c62` and `bin:0x608d59`. `bin:0x5b9b49..0x5b9b6a` identifies the function pointer as
  `glBlendFunc`. Blend state is global, so both draws use source-over, not additive blending. The prior port added
  these contributions and produced too much blue and brightness. With source-over and the existing null-texture
  white hypothesis, the matched camera's 9x9 RGB means changed from (154.6,194.0,214.1) to (137.0,167.6,183.4)
  at (20,520), original (136.4,166.8,181.7); the other samples and capture are in the task attempt log.
  `bin:0x46a820` returns null for an empty texture name.
- **Reflection vertex terms (T-205).** `bin:0x607bd0` normalizes the sun direction, the eye-to-vertex vector and
  their half vector; `bin:0x607cf3..0x607d2b` takes the nonnegative Torque Z component to `specularPower`, and
  `bin:0x607d3f..0x607d8e` multiplies all four `specularColor` components. This agrees with stock
  `fluidRender.cc:806-845`. In the dot-product instructions `dc c9` multiplies ST1 by ST0; reading it as a multiply
  of ST0 gives the wrong result. `bin:0x6053ad..0x6053d4` writes environment vertex RGB 1 and
  `(cos(X/150 + phase) + sin(Y/150 + phase)) * 0.15 + 0.5`, times intensity, to alpha, as in stock
  `fluidQuadTree.cc:950-975`. `bin:0x6088f8..0x60891f` binds GL name 0 for a null specular handle;
  `bin:0x608082..0x6080b2` chooses name 0 for a null over/under handle, bound at `0x608bf2..0x608bf8`.
  [OpenGL 1.4 section 3.8.13](https://registry.khronos.org/OpenGL/specs/gl/glspec14.pdf) passes incoming colour
  through an incomplete texture unit.
- **Texture-zero upload audit (T-205).** Ghidra xrefs to the resolved `glTexImage2D` pointer `0x9026c0` find
  image calls at `0x4694b1`, `0x4695f4`, `0x469859`, `0x4699a4`, `0x469c12`, `0x469e11` and `0x589135`.
  The first six belong to texture-manager upload routines `0x4693a0`, `0x469750` and `0x469b1b`, which generate
  and bind the texture object's name before uploading (compare stock `gTexManager.cc:680-708`). The seventh is
  interior lightmap update `0x588ee0`, which reads a lightmap handle and binds its name before the upload (stock
  `interiorInstance.cc:1670-1750`); it has already dereferenced that handle's bitmap. The resolved
  `gluBuild2DMipmaps` pointer `0x9028f8` and `glCompressedTexImage2DARB` pointer `0x902840` have no call xrefs.
  These paths do not upload an image to texture 0 during normal successful texture creation; GL allocation failure is
  not a normal render path.
- **Near-water grid (T-205).** `bin:0x604cd0` chooses full LOD below 75 and low LOD beyond 150; `0x606d80`
  dispatches the high, morph, transition and low block paths. High LOD `0x6058e0` builds 25 vertices and 32 triangles
  using the index table at `0x904d20`, as in stock `fluidQuadTree.cc:420-556`. Botzin's `0x6296c0` passes the terrain
  square size to `0x60a7d0`, then `0x628d00` calls `0x60a410`; `0x60a682..0x60a6ca` uses twice that size per high-detail cell and eight times it per
  block. Both missions set square size 8 (`iceland.mis:64`, `world_1.mis:65`), so those dimensions are **16 and 64**,
  not the stock high-resolution dimensions 8 and 32. The port now uses the binary's grid and fog-block dimensions,
  interpolates UVs and reflection colours, and alternates diagonals. Beyond 75 units its fixed grid still differs from
  the original's morph and low-LOD paths.
- **Fog.** Botzin's fog texture builder at `bin:0x5cd890` calls `bin:0x5cd630`, which returns 0 up to the fog
  distance, 1 beyond the visible distance, and `1 - ((d - fogDistance) * fogScale - 1)^2` between. It calls
  `bin:0x5df840` for the volume bands, summing each fog band's distance times its factor. The two stock references
  agree (`Torque-Marble-Blast-Gold/engine/sceneGraph/sceneState.cc:915`, `tge14` `sceneState.cc:934`); in world_1
  the distances are 300 and 500 and the storm volume has percentage 0 (Sky above). The terrain's stock renderer
  measures eye-to-vertex distance (`terrRender.cc:306`). The port evaluates this haze per fragment in
  `world-fog.ts`; the original terrain uses a sampled fog texture and interpolated vertex coordinates. The visible
  difference was measured in T-089 attempt 2 (next section).

### Fog volumes (T-204, 2026-11-11)

The volume term of the haze, ported from the binary (`apps/game/src/renderer/world-fog-volumes.ts`, tests `world-fog-volumes.test.ts`).

- **Band construction is stock.** `SceneState::setupFog` is `bin:0x5e00f0` (stock `sceneState.cc:744-828`; `FogVolume` is 0x20 bytes
  `{visibleDistance, minHeight, maxHeight, percentage, color RGBA}`, `FogBand` 0x1c bytes `{isFog, cap, factor, color}`): from the camera's
  height (`SceneState+0x120`) it walks the volumes up (first volume with `camZ < maxHeight`; a gap band `cap = minHeight - previous` when the
  previous height is below a volume's floor; then a fog band `cap = maxHeight - previous`, `factor = 1 / (visibleDistance * visFactor) * percentage`,
  visFactor at `+0x138` = `smVisibleDistanceMod` = 1) and down (last volume with `camZ > minHeight`, mirrored), into the two vectors at
  `+0x70` and `+0x7c`. `SceneState::getHazeAndFog` is `bin:0x5df920`: the ramp (`+0x158` fog distance, `+0x15c` visible distance, scale `+0x160`),
  then the band loop (`height < cap`: add `dist * factor` and stop; else take `dist * cap / height` of the distance), clamp 1. `bin:0x5df840`
  is `getFog(dist, deltaZ)`, the same loop without the ramp. Every comparison and operation matches stock; no Botzin-specific change.
- **Sky volumes.** `Sky` fields `fogVolume1..3` at `Sky+0xe4c`, `+0xe6c`, `+0xe8c` (`bin:0x60b3f0-0x60b4a0`, stride 0x20 = `FogVolume`), colours at
  `+0xe5c`, `+0xe7c`, `+0xe9c` (`TypeColorF`, 0xd); the count is `Sky+0xe48`. `Sky::onAdd` (the loop at `bin:0x611c4f`; the same loop in `inspectPostApply`, `bin:0x60be60`) counts volumes from the first
  until a visible distance equal to -1.0 (`bin:0x71c754`) or 0, at most 3 (`cmp edx, 3`), as stock `sky.cc:126`. `Sky::calcAlphas_Heights`
  is `bin:0x60bed0` and matches stock `sky.cc:777` (the inner loop over volumes `0..n-2` with `distance < setVis`, `visValue`, the same
  arithmetic up to the order of float multiplications); `Sky::render` is `bin:0x611d90`.
- **A zero-thickness volume (`300 150 150`, Islands, world_3 volumes 2 and 3).** It counts (visible distance 300), so the sky's fog line is 150 and
  `setupFog` builds, for a camera below 75, a gap band of cap `150 - 75` and a fog band of cap 0 and factor 1/300. A band of cap 0 takes
  `dist * 0 / height = 0` of the ray: it adds exactly 0 to the haze and the walk continues past it. The gap band does matter: a ray that
  ends inside the gap (between 75 and 150 above the camera) stops there and never reaches higher volumes. So the two empty volumes change
  the haze only through that gap, and the sky's fog line and last-volume `setVis` (`calcAlphas_Heights`). Only `height == 0` with a cap-0 band
  would divide 0 by 0 (stock does too); no point sits exactly at the camera's height after a positive-cap band is exhausted in practice.
- **Volume colour: not used.** `bin:0x5e00f0` copies `FogVolume.color` (offset 0x10..0x1c) into the band (`+0xc`). `bin:0x5df920` and `bin:0x5df840`
  read only `+0` (isFog), `+4` (cap), `+8` (factor). The terrain fog texture builder `bin:0x5cd890` takes its colour from the scene's `mFogColor`
  (`ColorI`, call `0x459910`) and only the alpha from the haze (`(volume + ramp) * 255`, clamped 255). The only readers of a band's colour in stock
  are `getFogs` (the unused `buildFogTextureSpecial`, `sceneGraph.cc:361`) and `terrRender.cc:478-480` (which reads `isFog`). The garbage alphas
  (`-2.2e38`, `-1.7e38`) and the RGB 128 of the missions are uninitialised `ColorF` text, never drawn. The port reads no `fogVolumeColorN` field.
- **Consumers (all take `getHazeAndFog(dist, deltaZ)` in the original).** Terrain fragments and the terrain detail pass (`terrRender.cc:2025`),
  statics, bots, weapons and projectiles by their origin (`tsStatic.cc:175`, `player.cc:3793/3914`, `projectile.cc:1193`), foliage
  (`fxFoliageReplicator.cc:1540`), water per vertex (`waterBlock.cc:36-39`: `Distance`, `surfaceZ - eyeZ`), interiors (`interior.cc:1117`; the port
  has no interiors yet: when they land, their per-vertex fog coordinate takes `hazeAndFog(distance, deltaZ)` from the model). The port builds the bands
  on the CPU once per render from the camera height and walks them in the shader with six fixed steps and a live mask (`volumeHazeFixed` is the
  same algebra on numbers, held equal to the loop by test). A map whose volumes are all at percentage 0 (world_1, iceland) builds none of it.
- **Checks.** Parity tests by hand from the code (swamp, deadcolony, metalworld_2, Islands) in `world-fog-volumes.test.ts`. World_1 is unchanged: a readback of the
  HEAD fog files against the new ones on one tree snapshot differs in 0 of 921,600 pixels, Classic rows 1, 4, 6, 7, 8 pass. A live volume was viewed on world_1 with a
  hacked volume (visible distance 60, heights 60 to 200, camera at 80; `work/t-204/vol/`): terrain, foliage, statics, bots and the sky bans fog together. No
  live-volume map loads in the port yet, so the comparison with the originals' frames (`work/t-229/<map>/frames/`) waits for T-232, T-233, T-235.
- **Known limit.** The terrain's volume term in the original comes from a 64x64 fog texture (distance by height rows, `bin:0x5cd890`); the port
  evaluates it exactly per fragment, so it differs by the texture's quantisation only.
- **`buildFogTextureSpecial` and `$specialFog` (T-244).** The band colour has one reader: `buildFogTextureSpecial` `bin:0x5cdcf0` (stock
  `sceneGraph.cc:361`), which reads the colours through `SceneState::getFogs` `bin:0x5df5e0` (thunk `bin:0x406edd`). Its only caller is the render
  function `bin:0x5cf570`, at `bin:0x5cf923`, behind `cmp byte [0x9b28f4], 0` (`bin:0x5cf910`, `jnz` at `bin:0x5cf91a`): the byte is `SceneGraph::useSpecial`
  (stock `sceneGraph.cc:98`, `= false`; zero in the unpacked image at `bin:0x9b28f4`), and the console variable `$specialFog` (string at
  `bin:0x72345c`, registered at `bin:0x487531`-`0x48753d`, which pushes `0x9b28f4`, type id 3 and that string and calls `0x4063fc`: the stock
  `Con::addVariable("specialFog", TypeBool, &useSpecial)` shape, found by `objdump`, which Ghidra missed; the callee's name and the type id's meaning stay `HYPOTHESIS`) switches it. The other branch, `bin:0x5cf91c`, is the
  ordinary `buildFogTexture` path the port ports. No script under `work/scripts` sets `$specialFog`, so the switch is off in every match and the band
  colours stay unread.
- **The CPU consumers take the full haze (T-244).** Three call sites use `getHazeAndFog(dist, deltaZ)` with the volume term, and the port gave
  the first two the ramp alone until T-244:
  - _Statics cull._ `TSStatic::prepRenderImage` is `bin:0x4e0720` (not a Ghidra function; reached from the vtable `bin:0x72b5b8` slot through the thunk `bin:0x403594`;
    the slot before it, `bin:0x72b5b4`, is `renderObject` `bin:0x4e11d0`). It raises a distance under 0.01 to 0.01 (`bin:0x4e07fa`), calls
    `getHazeAndFog` (thunk `bin:0x40cc57`, `bin:0x4e0818`) with the object's origin height minus the camera's (`[esp+0x10]`) and returns false when the
    result exceeds `0.99f` (`fcomp` against the double at `bin:0x726798` = `0x3fefae1480000000`, `bin:0x4e081d`; stock `tsStatic.cc:175`). `ShapeBase::prepRenderImage`
    `bin:0x4ca840` does the same against the same constant.
  - _Projected shadows._ `ShapeBase::renderObject` `bin:0x4ce0a0` computes the origin distance and `getHazeAndFog` of it (`bin:0x5df920`) and passes the whole
    amount to the shadow call at its end (`bin:0x4cae90`, `renderShadow(dist, fogAmount)`; stock `shapeBase.cc:2493,2520`). The shadow therefore fades by the same
    volume-included amount as the shape, except that it gets the raw value (stored `bin:0x4ce3e9`, reloaded unchanged `bin:0x4ce51a`): the 1/64 cut-off is
    `TSShapeInstance::setupFog` only. The height argument is passed (`bin:0x4ce3d5`, T-244 validation).
  - The port: `FogModel.hazeAt(cameraZ, distance, deltaZ)` is `getHazeAndFog` on the packed bands (no allocation), used by `match-statics.ts` (cull) and
    `projected-shadow-view.ts` (`shadowFogAmount`, the raw haze with no 1/64 cut-off; `projected-shadow-view.test.ts` pins it, T-254); the water already passed `sFogZ` (`water.ts`, `world-fog-water.ts`), now with a test on a live volume
    (`world-fog.test.ts`). The band rebuild writes in place (`buildFogBandsInto`), proved by the counter test and by `world-fog-alloc.test.ts` (a GC-trace of 2,000,000 rebuilds against a closure-free control, which sees a per-call closure), not a heap reading (the collector hides heap growth).

### Water vertex layout near the eye (T-272, 2026-11-12)

The T-105 text above says any block with haze is a far block (five vertices). That holds only without a live fog volume. With one
(swamp: eye 0.28 above the `15 10 41` volume) the near water is fogged within a few units, so the layouts of the blocks near the eye
matter. From the binary: `fluid::ComputeLOD` is `bin:0x604cd0` (`d > 150` gives 0, `d < 75` gives 1, else `(150 - d) / 75`; floats
150.0 `0x74652c`, 75.0 `0x727528`, doubles `0x721f80`, `0x746520`). The node loop `bin:0x607250..0x60742f` calls it for the four block
corners (`bin:0x6073c0..0x6073f3`) and calls `ProcessBlock` (thunk `bin:0x40413d`, body `bin:0x606d80`, block LODs at `+0x20..0x2c`):
all four above 0 gives the 25-vertex layout (`bin:0x6058e0` all 1, `bin:0x605b20` otherwise, the morph), some above 0 the transition layout
(`bin:0x606000`), none the five-vertex layout (`bin:0x606bd0`); as stock `fluidQuadTree.cc:423-486`. `SetupVert` (`bin:0x6050d0`) stores the fog colour
(`this+0xa4..0xac` to vertex `+0x34..0x3c`) and the alpha from the indirect call `bin:0x60525b` (`this+0x140` = `getHazeAndFog`, second
argument the static `bin:0x9b480c` = `sFogZ`) at vertex `+0x40`: this closes the earlier `HYPOTHESIS` on `SetupVert`. The morph blends Z
and UV only (stock `InterpolateVerts`), never the alpha. Port: `waterBlockTriangle` and `waterBlockHaze` (`world-fog-water.ts`) pick the
triangle of the layout that holds the fragment (checkerboard quarter cells for 25 vertices; centre fan with quarter vertices on an edge only when
both its corners are near for the transition) and interpolate the three vertex hazes; the TSL node does the same. Tests:
`world-fog.test.ts` (T-272). Result: swamp `smoke-water` failing cells 94 to 26, `shore-tomb` 21 to 10 (the water haze cells pass; the rest are sky,
the bot's shadow on the water, and the port's splash particles).

### Fog, held-camera measurement (T-089 attempt 2, 2026-10-31)

- **The formula is unchanged.** `world-fog.ts` already had the cited haze `1 - (1 - clamp((d - 300) / 200))^2`, zero
  storm volume; it needed only the encoded-space blend above. Evidence that the formula is what the engine runs: the
  original's 64-float cache at `0x9b25e8` read back as `0.9996, 0.9966, 0.9905, ...` (first sample at d = 496.1 gives
  `1 - (0.02)^2`) and 0 below 300, and the 64x64 fog bitmap row was `254, 254, 252, 250, 247, ...` down to 0 (alpha =
  `(haze + volume) * 255`, `bin:0x5cd890`); the rows of the bitmap were all equal (volume term 0 at the camera's height).
- **A clean fog-off switch, no code patch.** `bin:0x5cd890` is `SceneGraph::buildFogTexture` (stock `sceneGraph.cc:216`):
  it rebuilds the cache only while `this+9` (`mHazeArrayDirty`, stock `sceneGraph.cc:1051`) is set, then clears it. The
  per-frame `SceneState` takes its fog distance from the graph's `mFogDistance` (`this+0xa0`; `mVisibleDistance` at
  `+0xa4`, read as `in_ECX[0x29]` in the decompilation). Writing `mFogDistance := mVisibleDistance` (500.0) and setting
  the dirty byte makes the game's own code recompute the cache as 0 for every distance up to 500 and rebuild the
  bitmap alpha as 0; the dirty byte cleared within 5 to 10 ms in all four toggles, the cache and bitmap changed as
  stated, and writing 300.0 back restored the cache byte for byte. Provenance: `work/t-089/run3/provenance.md`.
- **Result.** Camera held (400-read mode, eye (-147.07, -254.09, 81.34), forward (0.958, -0.269, -0.100), best pair moved
  0.03), port at the same camera, f = (fogged - unfogged) / (210 - unfogged):

  | Where (pixel column, rows)                       | original f                | port f                                       |
  | ------------------------------------------------ | ------------------------- | -------------------------------------------- |
  | far ridge, x 380, y 336/342/348/354              | 0.81 / 0.67 / 0.33 / 0.14 | 0.78 / 0.66 / 0.33 / 0.15                    |
  | horizon ridge, x 700, y 354/360/366/372          | 1.00 / 0.93 / 0.75 / 0.56 | 0.99 / 0.94 / 0.75 / 0.57                    |
  | far terrain and water, x 960, y 372 to 396       | 0.95 to 0.70              | 0.91 to 0.68                                 |
  | band sums, mid ridge (x 600-760) port / original |                           | 1.02 (four pairs 0.99 to 1.05)               |
  | band sums, left ridge (x 340-480)                |                           | 1.11 (four pairs 0.60 to 1.11, camera drift) |

  With the first, linear-space blend the same sums read 1.04 and 1.33, and the ramp points were 0.42, 0.22, 0.65. The
  encoded blend removes that excess (`work/t-089/run3/blend-check.py`).

- **Water and statics are not settled.** On the water at distance 280 to 350 the original reads about 0.1 to 0.2 above
  the port (x 960, y 414 to 426: 0.29, 0.22, 0.13 against 0.19, 0.01, 0.00), but the on/off frames differ in wave
  animation by about +-0.1 in f (on/on and off/off pairs, same columns), so this is not proven. `HYPOTHESIS`: the
  original's water fog is per vertex on its quadtree and a linear interpolation across a tile that spans the 300
  start rises before the true haze does. No static is farther than 300 in this view (the far tower is nearer, f 0 in both),
  so the original's static fog (`bin:0x5df920`, per object) is not measured; the port fogs statics through the same node.

### Fog on shapes and water (T-105, 2026-10-31)

Stock checked first: `tsStatic.cc:264-280`, `shapeBase.cc:2412-2435`, `player.cc:3793-3834` and `:3914-3923`,
`projectile.cc:1193-1201`, `tsShapeInstance.cc:1067-1069`, `fluidQuadTree.cc:897-900`, `fluidRender.cc:763-780`,
`waterBlock.cc:36-39`. Botzin runs the same code (`work/unpacked/botzin.patch.exe`, all by Ghidra decompilation):

- **Haze function.** `bin:0x5df920` is `SceneState::getHazeAndFog(dist, deltaZ)` (quadratic ramp between `+0x158` and
  `+0x15c`, scale `+0x160`, then the fog bands), so `bin:0x5df920` is the per-distance haze, not "per object" by itself;
  the thunk `bin:0x40cc57` is what the render functions call.
- **Per object, four call sites.** `TSStatic::renderObject` `bin:0x4e11d0` (origin = object transform translation, length at
  `bin:0x4e145d`, haze `bin:0x4e1490`, `setupFog` with the fog colour at `SceneState+0x148` at `bin:0x4e14e7`);
  `Projectile::renderObject` `bin:0x4b3be0` (fade 1: `setupFog(fog)`; else `setupFog(0)` and alpha `(1 - fog) * fade`);
  `Player::renderObject` `bin:0x4a77b0` (string "PlayerRenderPrimary"; zero fog for the controlling player when its
  first-person flag is set and while a fade value is above 0); `Player::renderMountedImage` `bin:0x4a7250` ("PlayerRenderMounted";
  the weapon takes the player's amount). Bots in Botzin are `Player`. `TSShapeInstance::setupFog` is `bin:0x644e40`:
  `fogOn = fogAmount > _DAT_00747f50`, and `bin:0x747f50` holds `0x3c800000` = 1/64; the 8x8 fog bitmap alpha is
  `255 * fogAmount` (`bin:0x644e40`, 0xff stored via `(int)ROUND(x * 255.0)`; stock truncates, a one-level `HYPOTHESIS` difference).
  Four more callers of the thunk (`bin:0x480d20`, `0x4c72c0`, `0x4ca840`, `0x4ce0a0`) are not analysed (debris, items, vehicles
  or `ShapeBase`; not in the match's shapes).
- **Terrain fog is a texture environment, not a framebuffer blend.** `TerrainRender::renderBlock` is `bin:0x625350`: the
  multitexture branch sets unit 1 to `GL_DECAL` (`glTexEnvi(0x2300, 0x2200, 0x2101)` at `bin:0x625f79`) with the 64x64 fog
  texture and per-vertex coordinates (stock `terrRender.cc:1915-1930`, `getFogCoordPair`, `sceneGraph.h:249`); the
  `glBlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA)` at `bin:0x626049` (stock `terrRender.cc:1943`, after `glDisable(GL_BLEND)` at
  `bin:0x626039`) is the setup for the following passes and the non-multitexture fog pass (`bin:0x62697e-0x626a27`); the
  other `glBlendFunc` calls are `bin:0x625f1d` (`GL_ONE, GL_ZERO`, stock `:1909`), `0x626750`, `0x6267ea`, `0x626ba9`, `0x626c08`,
  `0x626d70`, `0x626e58`. Both fog paths blend 8-bit encoded values, so the encoded-domain blend of T-089 stands.
- **Water fog is per vertex, from code.** `fluid::Render` `bin:0x607e20`: the last pass enables the colour array and points it at
  the vertex struct (`glColorPointer(4, GL_FLOAT, 0x5c, base + 0x34)` at `bin:0x608e5b`), enables blending,
  `glBlendFunc(0x302, 0x303)` at `bin:0x608e76`, `glDrawElements(GL_TRIANGLES, ...)` at `bin:0x608e90`. The alpha written by
  `SetupVert` is `getHazeAndFog(eye-to-vertex distance at the flat surface height, surfaceZ - eyeZ)` (stock
  `fluidQuadTree.cc:897-900`; the `SetupVert` and `FogFunction` bodies themselves are `HYPOTHESIS` from stock: Ghidra lists no
  water caller of the thunk). A 64-unit block (`m_Step[4]`) wholly beyond 150 units has level of detail 0 and is four triangles
  over its corners and centre (`fluidQuadTree.cc:35-42, 781-804`), and any block with haze is such a block, so the fog alpha is
  that five-vertex interpolation (`world-fog-water.ts`).
- **Port.** `world-fog-shapes.ts` gives each marked holder (statics, bots with their weapon, projectiles) a per-object uniform of its
  origin; `installFog` uses the origin's distance and the 1/64 cut-off for them and the per-fragment distance for everything else
  (terrain, foliage). The water's pass 6 uses `waterBlockHazeNode`. Tests: `world-fog.test.ts` (cut-off at 1/64 and the haze values,
  fog origin lookup, block interpolation on vertices, edges and the centre).

**Held-camera measurement** (two Proton launches, `work/t-105/run1`, `run2`; provenance `work/t-105/provenance.md`). The world_1
spawns are all within 300 units of every `TSStatic` (computed from the mission), so no static is farther than 300 from any
camera that a match offers; the equivalent test writes the fog start instead (`mFogDistance := 0`, then 180) and compares with
the port at `?debug&fogstart=`. f = (fogged - unfogged) / (210 - unfogged), 7x7 means.

| Object (fog start 0, run1; static pixels, 7x7) | original f (std over pixels) | port f (std)  |
| ---------------------------------------------- | ---------------------------- | ------------- |
| moai, interior 10x20 px                        | 0.454 (0.012)                | 0.449 (0.013) |
| near bridge deck, 20x7 px                      | 0.421 (0.005)                | 0.418 (0.005) |
| moai, lower 12x12 px                           | 0.443 (0.005)                | 0.439 (0.005) |
| far platforms, 13x5 px (edge pixels included)  | 0.411 / 0.398 (0.084)        | 0.421 (0.073) |

**Correction (2026-10-31, T-105 independent review):** the object labels in this table don't match the patches
measured. At fog start 0 (run1) the moai (63.9 units) reads 0.238 original / 0.238 port and the woodbridge deck (56.0
units) 0.209–0.211 / 0.210, both equal to the haze at the object origin's distance within 0.002. The conclusion
(per-object fog, port within 0.005) stands; see `docs/mail/T-105.md`.

The original's f is constant across a static's pixels (std 0.005 on interior patches), which a per-fragment fog would not be, and the
port's per-object amount matches it within 0.005 on three statics (two original frames each). Terrain in the same pair agrees
within 0.01 on every cell of a 15x15 grid where f > 0.5 (rows y 320 to 380: 0.99/0.98 ... 0.79/0.79).

Water (run2, fog start 180, camera held, water at 170 to 231 units; 17 fog-free frames against 5 start-180 frames, because each
frame is another wave phase and the pairs are not phase-matched): original / port f by distance bin 150-180 0.034/0.040,
180-195 0.109/0.095, 195-210 0.184/0.177, 210-225 0.247/0.250, 225-240 0.311/0.302; leave-one-out spread of the original 0.02
to 0.05. Single pairs scatter from -0.16 to +0.36, so a pair needs a held water clock, which the original does not offer
(`SECONDS` is `Sim::getCurrentTime()`, `fluid.h:74`; a phase match by shot timestamps was tried and did not separate matched from
unmatched pairs, mean |difference| 7 against 10). The water's per-vertex interpolation and the per-fragment haze differ by at
most 0.03 anywhere in these views (and by 0.03 to 0.02 at the T-089 water pixels, from the model), so the measurement cannot tell
them apart; the code evidence above is what settles per vertex. T-089's "original 0.1 to 0.2 above the port" at 280 to 350 is
inside this phase noise and is not explained by block interpolation (model values 0.0 to 0.03 there).

**Water at 280 to 353 units, phase-averaged (T-105 attempt 2, `work/t-105/run3`).** A spawn that sees far water: eye
(-157.99, -273.94, 79.57), forward (0.933, -0.345, -0.105), game spawn "Brave River", yaw 110 and pitch -6 by mouse steering. The
water reaches 353 units at most in this view (heightfield march of every spawn and yaw: no view of world_1 has more than about 1% of
its rays on water beyond 280, and none beyond 353 here), so 280 to 450 is covered up to 353 only. The original's wave clock cannot be
held (`SECONDS` is `Sim::getCurrentTime()`, `fluid.h:74`), and single on/off pairs scatter from -0.8 to +0.56 per bin. So the original is
phase-averaged (12 fog-start-300 frames against 13 fog-off frames, camera held to 0.3, drift of each frame at most 0.1) and the port is
phase-matched (8 fed-time phases, each with the same phase fog on and off, `?debug&fogstart=500` for off; the water clock is now the
match clock, below). f = Σ(on - off) / Σ(210 - off), 7x7 means, median over water pixels of the bin that are in both
images' water masks (denominator above 45):

| distance bin | original f (split halves) | port f (phase range) | per fragment | per vertex (model) | pixels |
| ------------ | ------------------------- | -------------------- | ------------ | ------------------ | ------ |
| 280 to 300   | 0.017 (0.033, 0.004)      | 0.018 (0.013-0.024)  | 0.000        | 0.011              | 949    |
| 300 to 320   | 0.094 (0.110, 0.081)      | 0.113 (0.104-0.121)  | 0.091        | 0.094              | 786    |
| 320 to 340   | 0.254 (0.266, 0.243)      | 0.271 (0.265-0.278)  | 0.270        | 0.270              | 566    |
| 340 to 360   | 0.398 (0.404, 0.393)      | 0.388 (0.368-0.409)  | 0.396        | 0.393              | 181    |

The port was within 0.019 of the original in every bin (the original's own half-to-half spread is up to 0.03). The first bin is where
per vertex and per fragment differ (haze 0.011 against 0.000 in the then-assumed 32-unit block model): the original
reads 0.017, on the per-vertex side, which agrees with the code evidence (`bin:0x607e20` colour array) without proving it.

**High-haze terrain residual (T-089 review, 0.03 to 0.06 low where f > 0.75): explained from code, half modelled.** Botzin's terrain is the
stock level-of-detail renderer. Evidence: `pref::Terrain::screenError` is registered in `bin:0x61f800` (`TerrainRender::init`) on
`DAT_009ba48c` with default `_DAT_00722820` = `0x40800000` = 4.0 (stock `terrRender.cc:152`, also `$pref::Terrain::screenError = "4"` in the
prefs); `bin:0x6258dd..0x62591e` in `renderBlock` computes `mPixelError = 1 / dglProjectRadius(mScreenError, 1)` (stock `terrRender.cc:1788`,
1e-6 below 0.001, `bin:0x72165c`) into `DAT_009b4f00`; `bin:0x620010` (read of that cell at `bin:0x620152`) is
`TerrainRender::emitTerrChunk` with the stock subdivision loop (`heightDeviance[sub] * 1/32 / mPixelError`, clamp 0.75
`_DAT_00722ea8`, grow factor divisor 0.25, level -1 below distance 1; stock `terrRender.cc:426-458`). `mPixelError` is 1/128 at a
1024-wide viewport and 90 degree horizontal FOV, so the allowed height error is 0.0078 per unit of distance, 3.5 units at 450. Every
chunk of 4 by 4 squares is drawn at level 2 (one fan around the centre) when its deviation is below that: of the block's 4096 chunks
(those beyond the visible distance included) 3921 are level 2, 55 level 1, 31 level 0 and 89 full resolution from the T-089 camera. A lowered ridge moves a grazing ray's hit away from the camera.
`work/t-105/lod/lodmodel.py` rebuilds the chunk levels from `world_1.ter` (stock `terrData.cc:1388-1433` deviations), builds the
fan surface per level, and ray-marches both it and the full mesh the port draws from the T-089 camera for every patch of the
original/port f map: where f > 0.6 and the port is not fogged by a static, the full-mesh model matches the port within 0.01 (median), and the LOD
model's f shift against the original-minus-port residual has correlation 0.88 over the 13 patches at x >= 900 (distance 380 to 420; the model moves the hit
2 to 5 units farther, +0.008 in f on average against a measured +0.016, rms residual 0.009 against 0.017) and none at x < 900 (15 patches,
measured +0.002, model -0.003). Not modelled: the chunk edge points between different levels and the grow-factor morph (stock
`terrRender.cc:718-836`), the original's eye jitter of 0.2 units. Every patch with f > 0.75 in this analysis is within 0.03 of the original after
the invalid ones (static, no terrain hit) are excluded; the rows `x 380, y 336-354` and `x 700, y 354-372` of the T-089 table are within
0.03. The port draws the full mesh and does not port the chunk levels: that is a per-frame chunk selection, edge fixing and morph (a
terrain-renderer task), for a gain of about 0.01 in f at 400 to 450 units. Recorded; not ported here.

**T-087 water point (560, 420).** The 6.5-step "drift" was the port's wave phase: six identical captures of the port gave R
143.6, 136.1, 136.9, 129.9, 130.8 and 141.9 (mean (136.5, 167.8, 183.5) against the original (135.0, 165.5, 180.8)); the haze
there is 0 (drawn as colour) and the terrain changes of T-102 to T-104 play no part. The cause was `match-engine.ts` feeding the water the frame
loop's wall-clock seconds even with `clock=manual`. **Fixed (T-105 attempt 2):** `water-clock.ts` `animationSeconds` takes the match driver's
fed milliseconds under `clock=manual` (and the frame timestamp otherwise); three loads of the same camera at `clock=manual` now render pixel-identical
(`work/t-105/clock/c0..c2.png`, no differing pixel; (560, 420) = (137, 168, 183) every time, original (135.0, 165.5, 180.8)). `match.advance(ms)` moves
the water phase on purpose; `match.capture(seconds)` still sets it. See `docs/mail/T-105.md`.

## Several blocks and the liquid looks (T-226)

Every `WaterBlock` of a mission is drawn, each with its own mesh (`water:<object name>`), material, depth maps, textures and bounds, from
its own fields (`apps/game/src/render-kit/world/environment.ts` loops over `environment.waters`; `water-liquid.ts` decides the look; `water.ts` builds
the material). The tests re-read every mission's blocks from the content fixture (`water-liquid.test.ts`).

- **Two paths in `fluid::Render` (`bin:0x607e20`).** `bin:0x6080b4..0x6080d5` tests the block's `m_UseDepthMap` byte (`this+0xcc`) and the
  multitexture flags `0x9b0d34`, `0x9b0d73`; with the depth map off it jumps to `bin:0x608ee7`, the single-texture path (stock
  `fluidRender.cc:632-780`); otherwise the depth-map path of T-087 and T-205. Equal to stock, checked pass by pass:
  - **Opacity.** The depth-map path writes 1.0 to `this+0xb8` (`bin:0x6080fb..0x608102`), so `surfaceOpacity` is unused there. The single-texture
    path draws with `glColor4f(1, 1, 1, this+0xb8)` (`bin:0x609025..0x609039`), and `fluid::SetInfo` (`bin:0x60a410`) stores it clamped to 0..1
    (stock `fluidSupport.cc:430`). Islands 0.8, world_3 0.4, world_4's two blocks 1.
  - **Single-texture passes.** (1) the surface texture by `GL_OBJECT_LINEAR` texgen of the vertex's fluid-space x and y at 1/48 (`bin:0x608f80..0x608fce`,
    the plane constant `0x3caaaaab` at `0x74658c`), translated by the drift, `GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA`; (2) the same texture through
    `T(drift) R(30) T(drift * SurfaceParallax)` (`bin:0x609001..0x6090b9`); (3) the environment map, `GL_SRC_ALPHA, GL_ONE`, alpha `envMapIntensity`
    (`bin:0x609190..0x6091aa`); (4) the fog, the same per-vertex pass as the depth-map path. No depth map, shore or specular pass, no distortion, no
    `FlowRate`.
  - **Drift without the depth map** (`bin:0x607f0a..0x607f4e`): `x = seconds * 0.02`, `y = cos(fmod(seconds * pi/4, 2 pi)) * 0.03` (constants at
    `0x746580`, `0x746570`, `0x72db70`, `0x746560`, read back from the executable by `water-liquid.test.ts`); with it, `FlowRate * seconds` along `FlowAngle`.
  - **Environment pass inert.** Every `UseDepthMask 0` block of the missions sets `envMapIntensity 0` (Islands, world_3, `Magma_1`, `Magma_2`), so the
    additive environment pass adds nothing: `envMapOverTexture sky_05` (Islands, world_3) and `envMapUnderTexture lavapool` (world_4) never show. A
    future block with a positive intensity would need `UV3` (`fluidQuadTree.cc:925-966`) and the environment texture; the port does not build the pass.
- **Specular mask (`specularMaskTex`).** The depth-map specular pass binds the handle at `this+0x128` on unit 0, modulated with the vertex specular colour, at
  `UV1` through `R(30) S(0.2)` and no drift (`bin:0x6089bb..0x6089f1`: `glRotatef(30)`, then `glScalef(0.2)` from `0x721f8c`, on `UV1`; mask handle `[esi+0x128]`, bound at `bin:0x6088f8`; T-243 corrected the range, which had pointed at the single-texture second-layer rotate `0x609076`). world_5 and metalworld_2 name `water_green`,
  swamp `water_brown`; the port multiplies the mask's RGB and alpha into the specular colour. A block that names none (world_1, iceland) keeps the null
  handle, drawn as white: the T-205 audit stands, and `T-087`'s measured camera match (original (136.4, 166.8, 181.7), port (137.0, 167.6, 183.4)) was taken
  with that rule. The `ShoreTexture` (`this+0x11c`) is its own handle, loaded separately; it equals the surface texture in every mission.
- **Liquid types.** `liquidType` changes no pixel of the surface: stock `WaterBlock::renderObject` only records `mSubmergedType` for an eye inside
  (`waterBlock.cc:668-671`) and `GameRenderFilters` picks the effect (`game.cc:803-840`): the cyan tint for `isWater`, `gLavaFX` for `isLava`, nothing for quicksand.
  **Corrected by T-246:** the binary's `GameRenderFilters` (`bin:0x4841d0`) is not stock: water gets a (0.2, 0.6, 0.6) quad at alpha 0.6, and **lava gets a (1, 0, 0) quad at alpha 0.6**
  (`bin:0x484854..0x484873`), quicksand nothing (`player-water.md`, "The camera under the water"); the earlier "a camera in lava shows no tint" followed stock `gLavaFX`, which draws only a
  `submergeTexture` no mission sets. The port draws both quads (`water-eye.ts`, `underwater-filter.ts`, `frameFilter`). The lava look is therefore `lavapool` at opacity 1 on the single-texture path, `waveMagnitude 1`, `DistortMag` unused.
- **Accept mask and tiling (`water-mask.ts`).** `fluid::RunQuadTree` draws only the 8 x 8-square blocks that have a wet grid point (`bin:0x60a140`, with the
  `removeWetEdges` flood fill `bin:0x609dc0`; the sim's copy is T-227's `fluid_mask.rs`), and pushes the nine terrain periods around the eye
  (`bin:0x607610..0x6077c8`; stock `fluidQuadTree.cc:206-236`: reps `I - 1 .. I + 1`, `I = trunc(eyeX / 2048)`, 0 for any eye inside the terrain). Botzin has no "outside the
  range" test in `IsFluidAtXY` (`bin:0x60abc0`), so the mask wraps and **a 2048-wide ocean covers the whole world and the periods beyond**: Islands, world_3
  and `Magma_1` (world_4) show water west and south of their rectangle, where the terrain's own heights repeat. The port builds the accepted cells of the three
  by three periods, cut to the sky's visible distance (`tiledCells`); `Magma_2` (`removeWetEdges 1`) keeps only the 64 x 64 crater block (test against `world_4.ter`).
  `EyeSubmerged` uses the same query (`fluidQuadTree.cc:184`; `acceptsFluidSpace`). A depth map of a block as wide as the period repeats (`HYPOTHESIS`: stock sets no clamp on it).
- **Pack.** The three new surface textures are sampled raw like `water2` (`asset-pack`, `is_raw_texture`; ADR 0016); `lavapool` stays a WebP in the pack's manifest.
- **Several blocks.** Blocks are drawn in file order (ties in three.js' transparent sort resolve by creation order; all meshes sit at the origin).
  `Magma_2`'s `removeWetEdges 1` is modelled by the renderer's mask (`water-mask.ts`), the same rule as the sim's (`fluid_mask.rs`).

## How the port differs, on purpose

- **Framebuffer space.** The original blends each pass into an 8-bit sRGB-encoded framebuffer. three.js composites in a
  linear half-float target and encodes at the end (`Renderer.needsFrameBufferTarget`, three r186). The water
  composes its six passes in the encoded domain in the shader and converts once, as a premultiplied blend; opaque water
  preserves the pass blend domain, while translucent shallows approximate it. The fog bans blend on the encoded bytes (T-245, "Ban blend domain" above).
- **Water grid.** UVs, specular and environment are per vertex in the original's quadtree (`fluidQuadTree.cc`); the port
  interpolates them on a regular grid of the binary's high-detail spacing. The original morphs and coarsens blocks beyond
  75 units (`bin:0x604cd0`), which remains unported. The fog uses the low-LOD block corners and centre
  (`world-fog-water.ts`).
- **World fog blending.** Fixed in T-089 attempt 2: the world fog node now encodes the lit colour, mixes it with the
  encoded fog colour by the haze and decodes (`installFog`, `renderer/world-fog.ts`), as the original's framebuffer blend
  does. The first version mixed in linear light and measured too much haze in the middle of the ramp (see "Fog, held-camera
  measurement"). The per-fragment curve still does not reproduce the original's 64-by-64 fog texture sampling and vertex
  interpolation (`bin:0x5cd890`, stock `terrRender.cc:306`).
- **Eye warp and underside (T-184).** The surface is flattened near the eye, drawn from below when `EyeSubmerged`, and a camera under it gets the binary's `.2 .6 .6 .6`
  filter (T-246; stock is 0.3) (`player-water.md`, "The camera under the water"); the match camera in world_1 stays far above the surface (camera z 79 to 88 against 43.2), so the match
  never shows it, and only the debug camera does.
- **Sky clip seam.** The sky's side texture `v` after the lower-ban clip differs from the original's by under 0.002.
- **World fog.** The world materials use the same scene fog node (marked statics, bots, weapons and projectiles by their
  origin's distance, T-105); the sky retains its own fog passes and the water its per-vertex pass.

- **Water clock.** Under `clock=manual` the water, its distortion and the sky objects' clips read the fed match time (`water-clock.ts`), not the page's
  wall clock; in play they follow the frame timestamp. The original's water runs on `Sim::getCurrentTime()` and cannot be held for a capture.
- **Terrain level of detail.** The original draws chunk levels (stock `emitTerrChunk`, `bin:0x620010`, screen error 4); the port draws the full mesh. The
  difference is a 2 to 5 unit hit-distance shift on far ridges, about 0.01 in fog f (above).

## Open

- `HYPOTHESIS`: the render functions in the binary match stock 1.4 (not decompiled).
- Null texture unit behaviour is resolved by the texture-zero upload audit above.
- The orientation of the box faces follows the engine code (`P[i]` to `P[i+1]`, `u` increasing). The sun disc in
  `sky_01.png` (right of centre) lies on the south-east side of the box by that mapping while the `Sun` object's
  direction (`script:base/data/missions/world_1.mis:54 "direction"`) points the light from the south-west; a capture
  of the original settles which is right.

- **Sun flare blend domain (T-217).** The sky is white around a low sun because the flare quad is added to the encoded bytes: `fxSunLight::renderObject` `bin:0x5004e0`, mode 0 `glBlendFunc(GL_SRC_ALPHA, GL_ONE)` at `bin:0x50068a..0x500691`, into the 8-bit sRGB-encoded framebuffer. In linear light the same term (21 bytes on a G 227 sky) moves the pixel by one byte instead of 21. The port's flare now reads the frame, adds `texel * colour`, clamps at 1 and decodes (`sun-flare.ts`, lever `sunFlare.encodedBlend`); iceland cells 42-43 and Islands `west-water` cell 27 pass. Open `HYPOTHESIS`: the port's flare is about 1.6 times the original's at the sampled pixels, the animated brightness phase.

### Lava is fogged like water (T-260, 2026-11-12)

`fluid::Render` (`bin:0x607e20`) has no liquid-type branch. Lava blocks (`UseDepthMask 0`) take the single-texture path (`bin:0x608ee7..0x6092a0`), whose last
phase is the stock fog phase: `glBlendFunc(0x302, 0x303)`, vertex colour array at `vertices + 0x34` (fog colour, alpha = `getHazeAndFog`), drawn when `m_ShowFog`
(`+0x238`) is set; `fluid::fluid` (`bin:0x6097c0`, `MOV [ESI+0x238], EBX` at `0x6098c7`, `EBX = 1`) sets it. So a lava vertex past the visible distance is exactly
the fog colour (world_4: `(166,86,0)`). The world_4 frames' brighter horizon is not distant lava: the checked pixels are above the horizon or past the lava
block's edge, and the original is at or above the fog colour in 99.8 % of the port's flat fog pixels (additive emitter light, `HYPOTHESIS`; T-261). Test:
`apps/game/src/render-kit/world/water-lava-fog.test.ts`; numbers in `docs/tasks/done/T-260-lava-distance-fog.md`.
