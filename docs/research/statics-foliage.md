# Statics and foliage (world_1)

> **Status:** Built (T-097; binary and original-memory verification T-100)

What the port draws for world_1's `TSStatic` objects and its `fxFoliageReplicator`, with the evidence for each rule.

## T-100 attempt 1: binary evidence and comparison

Ghidra identifies the old pixel-size selection branch at `bin:0x64a1b0`: it projects the shape radius at the
supplied adjusted distance, multiplies by pixel scale and `$pref::TS::detailAdjust` (registered against
`bin:0x90745c` at `bin:0x6447a0`), and raises a result at or below the smallest visible size by the small epsilon
before calling `bin:0x647360`. That function chooses the first detail whose size is strictly below the pixel size,
subject to skip-render-detail settings. `TSStatic`'s prep path at `bin:0x4e0720` computes camera-to-object-origin
distance (`bin:0x4e076c`–`0x4e07e5`), obtains the reciprocal of the maximum object scale
(`bin:0x4e082e`–`0x4e0868`), then passes both to detail management (`bin:0x4e087c`); that calls
`bin:0x64a1b0` with their product (`bin:0x5cc0f6`). Ghidra did not form a function at the prep address; Hopper
decompiled it (`work/t-100/static-prep-hopper.txt`), and its x86 instructions were also reconstructed in
`work/t-100/static-prep-decompiled.md` and checked against the original-memory reads below.

At the T-089 camera the existing port's complete 34-object prediction, including names, transforms and selected
detail sizes, is `work/t-097/port-ref-t097-statics.json`; the predicted foliage instances are in
`work/t-097/port-ref-t097-foliage.json`. These are port outputs, not original-memory reads. In particular the
static prediction remains conditional on the budget and preferences, and the foliage list remains unverified.

The executable's foliage creation routine is `bin:0x4f2800` (diagnostic strings at `bin:0x72db08` and
`bin:0x72dbc8`). It makes three random draws per placement attempt (`bin:0x4f2b7b`, `0x4f2bce`, `0x4f2bed`),
casts a ray with mask `0x1d` (`bin:0x4f2d4c`), rejects disallowed terrain, interior, static and water types
(`bin:0x4f2d85`–`0x4f2dc7`), and, when water is allowed but not its surface, repeats the ray with mask `0xd`
(`bin:0x4f2dda`–`0x4f2e00`). It compares the hit normal with the slope threshold, then draws dimensions and
optionally a flip after acceptance (`bin:0x4f2e07`–`0x4f330e`). This establishes the broad stock sequence.

The generator constructed at `bin:0x4f219b` uses the virtual table at `bin:0x73d618`; its integer draw is
`bin:0x5aacb0`, the 16807 / 2147483647 Schrage LCG. Its floating draw at `bin:0x4e97b0` converts the integer,
multiplies by the double constant 2^-31 (`bin:0x72c960`), and stores the result as a float. The seed call is at
`bin:0x4f2a9d`.

### Original-memory comparison

At the end of creation (`bin:0x4f3336`) the original had 800 instances; their pointers, raw bytes, positions,
sizes and flips are in `work/t-100/original-foliage.json`, with all reads and debugger writes described in
`work/t-100/provenance.md`. Against the existing port's water-plus-statics model the third item is the first mismatch:
the original is `(-55.45464, -359.79697, 33.73623)`, the port `(-119.31190, -302.54385, 64.28725)`.
Replaying the placement with terrain and the static collision meshes, but no water hit, matches all 800
positions, widths, heights and flips (`work/t-100/predict-colliders.ts`, `work/t-100/rust-wasm-diff.txt`). This is an
observation for this mission and creation event, not a general rule
that water never participates in foliage placement; the reason that the water hit is absent remains unverified.

A controlled LOD capture overwrote each intercepted call's distance with the distance to the T-089 camera;
the game still used its live camera for visibility. It read 32 distinct objects, not all 34, and the original's
projection globals at those calls were 400 and 1.25 with detail adjustment 1 (`bin:0x939754`, `0x939750`,
`0x90745c`), despite a 1024×768 X window. `ribon_4` selected `detail64` and `ribon_5` `detail32`; the port's
T-089 predictions were `detail128` and `detail64` respectively. With a combined projection scale of 500, the updated
port agrees with all 32 captured levels (`work/t-100/compare-lod.ts work/t-100/port-after-statics.json`), including
`ribon_6` at `detail32`. The remaining two, `alientree_3` and `alientree_4`, are predicted at `detail2` from the
decompiled selector and their shape headers; all 34 predictions and the live port's selections agree
(`work/t-100/predicted-lod.json`, `work/t-100/port-after-statics.json`; checked by `bun work/t-100/verify.ts`).
The historical T-089 frame did not record its projection globals.

An independent T-102 capture on a 1024×768 X display read the active original terrain viewport as `(0, 0, 800, 600)`
and `worldToScreenScale` 400 (`work/t-102/gdb.log`, stopped at `bin:0x62599a`). This supports the 800×600 internal
viewport explanation, but the historical T-089 frame did not record that viewport.

The original startup script conditionally forces the video resolution to 800×600 when `$genrelease` is false
(`script:base/main.cs:8 "defaults.cs"` (lines 8–11)), and `GameTSCtrl(PlayGui)` declares an 800×600 extent
(`script:base/client/ui/playGui.gui:1 "GameTSCtrl"` (lines 1–7)). This explains the captured internal resolution without assuming the X
window size is the viewport; the port now supplies the logical game viewport separately from its output canvas.

## The straight pillar: a detail level, not a mapping or a rotation

The T-089 review (`work/t-089/original/fog.png`, port before the fix) showed a straight pillar with a flat top where
the port drew a curved horn. The static is `ribon_5` or `ribon_6` (`world_1.mis:630`, `:643`), shape
`scene/ribon.dts`. Cause: the port always drew the largest detail level of every shape; the engine picks the level by
projected size every frame.

- `ribon.dts` holds four renderable details, `detail128`, `detail64`, `detail32`, `detail2`, plus a collision detail
  (size -1) (parsed with `tooling/dts-to-gltf` `parseShape`; sizes 128, 64, 32, 2). The sizes are pixels. The header
  `maxError` of every detail is -1, so the old scheme (pixel size) applies (`tsShapeInstance.cc:1296`, stock Torque
  Marble Blast Gold tree, same API as stock TGE 1.4).
- `detail128` is the full horn (mesh 0, 20 vertices, top at z = 11). `detail64` is mesh 1 with 12 vertices of the same
  array and its top cut at z = 7.78 (mesh bounds read from the DTS); the cut gives the flat top of the original.
- Selection, stock: `TSStatic::prepRenderImage` (`tsStatic.cc:127-153`) takes the distance from the camera to the object's
  origin and `invScale = 1 / max(scale)`, then `DetailManager::selectPotential` calls `selectCurrentDetail2`
  (`tsShapeInstance.cc:1372`): `pixelRadius = radius / (dist * invScale) * worldToScreenScale * pixelScale *
smDetailAdjust` (`dglProjectRadius`, `dglMatrix.cc:140`; `pixelScale = width / 640`, `dglMatrix.cc:128`;
  `smDetailAdjust = 1`, `tsShapeInstance.cc:19`, and no script sets `$pref::TS::detailAdjust`, `work/scripts/decompiled`). A size at or
  below `mSmallestVisibleSize` is lifted to it plus 0.01, so the last level still draws. `selectCurrentDetail(F32)`
  (`tsShapeInstance.cc:1396`) takes the first detail, largest first, whose size is strictly less than the pixel size.
- Header facts, read from the DTS memory buffer (version 24: 17 counts, `smallestVisibleSize`, `smallestVisibleDL`, a guard,
  then `radius`): `ribon` radius 5.9127, smallest visible size 2; `skull` 25.8089; `woodbridge` 8.8057; `woodbridge2`
  14.9213; `alientree` 3.8409; `moai` 4.7947 (smallest visible 1).
- The T-097 port prediction at the T-089 original camera (Torque (-142.8579, -260.4836, 79.2854), assuming
  a 1024x768 viewport, `worldToScreenScale` 512 and `pixelScale` 1.6): `ribon_6` is 47.2 m away,
  5.9127 / 47.2 * 819.2 = 103 px, which is
  above 64 and under 128: `detail64`. `ribon_5` (60.4 m) is 80 px: `detail64`. `ribon_4` (30.1 m) is 161 px: `detail128`.
  The T-097 port drew the cut pillar at the same screen position as the original
  (`work/t-089/original/port-ref-t097.png` against `fog.png`).
- The pixel-size selector is `bin:0x64a1b0` and `bin:0x647360`; the capture read detail adjustment 1
  (`bin:0x90745c`). The renderer uses the original's 800-pixel logical width while preserving the output camera's
  horizontal field of view.
- The manager's end routine (`bin:0x5cbf10`–`0x5cbffc`) removes stale entries and records polygon counts; it does not
  reduce selected details, even after comparing the count against the limit. The reduction block is likewise commented
  out in the stock `detailManager.cc:122`–`:161`. The binary instructions are in `work/t-100/detailmanager-end.asm`.
- A static whose `getHazeAndFog` exceeds 0.99 is not drawn (`tsStatic.cc:143`); the port skips it with the same factor
  (`worldFogFactor`). world_1's visible distance is 300 m, so none of the 34 reaches it from the match cameras.

## Statics against the mission

Every `TSStatic` in `world_1.mis` (34: 29 named, 5 unnamed moai; shapes `alientree`, `moai`, `ribon`, `skull`,
`woodbridge`, `woodbridge2`) is in the content pack and in the scene with the mission's shape file, name, position,
rotation and scale. `apps/game/src/renderer/match-statics.test.ts` parses the mission independently and carries a probe
point through the scale, rotation and translation order of the engine. The real scene was also compared in the browser
(`work/t-097/port-ref-t097-statics.json`: 34 of 34, zero mismatch). The two `StaticShape` objects (`outdoorflash`,
`world_1.mis:1098`, `:1129`) are datablock shapes, not `TSStatic`. T-097 said they are not drawn (a flash light, not scenery); that was
wrong: the original draws them and the port does since T-110 (`scene-objects.md`).

## Foliage

world_1 places one `fxFoliageReplicator` (`world_1.mis:316`), and no `fxShapeReplicator`
(`world-foliage.test.ts` checks the only `fx*` objects are it and one `fxSunLight`). Its datablock is
`apps/game/src/render-kit/world/world-foliage.ts`, every value cited to a line of the mission and re-read by a test.

- Class: stock `fxFoliageReplicator` (`vendor/tge14/$HWNDPARENT/engine/game/fx/fxFoliageReplicator.cc`). Botzin's executable has
  the class name and the same field table (`work/bin/botzin.patch.exe`, file offsets `fxFoliageReplicator` 3328842,
  `FoliageRetries` 3328632, `AllowedTerrainSlope` 3328000, `AllowWaterSurface` 3328024, `CullResolution` 3328400). The
  placement and generator functions are at `bin:0x4f2800` and `bin:0x5aacb0`.
- Placement (`CreateFoliage`, `bin:0x4f2800`; ported in `packages/terrain/src/foliage.rs`): `MRandomLCG` seeded with
  `Seed` 1376312289 (`mRandom.cc`: Schrage's `seed * 16807 mod 2^31-1`; the test pins Park and Miller's published values).
  For each of 800 items, up to 100 tries: `HypX`, `HypY` in the radius range (0 to 150), `Angle` in 0 to 2 pi, a point on the ellipse around the
  object's position, a ray from z 2000 to -2000 against the terrain, interiors, statics and water; a hit on a type that
  `AllowOn*` refuses fails the try; a water hit with `AllowWaterSurface` 0 is replaced by the ray's hit below the water; a
  normal under `sin(90 - AllowedTerrainSlope)` fails. Then height in 0.4 to 2, width equal to height (`FixAspectRatio`), a
  mirror flip, and `OffsetZ` 0 added to the hit. Stored fields and results are single precision; the x86 binary uses
  extended-precision intermediates. world_1's
  `AllowOnStatics` 0 and `AllowOnWater` 0 reject hits on those object types.
- Ground model at creation: terrain heights with the `Split45` diagonal rule (`docs/research/physics.md` "Triangle split")
  and loaded static collision triangles. The captured list matches this model without water hits, as described above.
- Drawing (`renderObject`, `fxFoliageReplicator.cc:1280`; `foliage.ts`): one instanced draw of cylindrical billboards, width along the
  camera's right axis and height along world up, the texture `foliage3` (128x128, alpha) unlit, alpha test at `AlphaCutoff`
  0.2, a fade over `ViewClosest` 1 and `FadeOutRegion` 1 below and `ViewDistance` 50 and `FadeInRegion` 10 above, nothing
  beyond 60 m. No sway, no luminance (`SwayOn` 0, `LightOn` 0). The original also fades by fog; world_1's fog starts at
  300 m, so that factor is 0 inside 60 m.
- The Rust/WASM generator's 800 outputs match the captured positions, dimensions and flips within 0.000115 world units
  (`work/t-100/rust-wasm-diff.txt`; `work/t-100/predict-colliders.ts` reconstructs the scene from converted collision
  meshes). The old TypeScript placement module remains as the T-097 test reference and is not imported at runtime.

## world_3's kelp (T-285)

`world_3.mis:677` `fxFoliageReplicator(kelp)`: seed 1376312589, 1000 items, radius 512 around (-52.7, 651.7), `AllowOnTerrain 0`,
`AllowOnWater 1`, `AllowWaterSurface 0`, `AllowedTerrainSlope 20`. Same class and generator as world_1's foliage, so the placement
rule is the one above; what the water map adds:

- The ray meets the water block first (`WaterBlock::castRay`, `waterBlock.cc:967`; surface 291.8, rectangle x -624..1424,
  y 32..2080), the type check passes (`AllowOnWater`), and because `AllowWaterSurface` is 0 the ray is cast again without water
  (`bin:0x4f2dd8..0x4f2e00`, mask 0xd): the hit is the seabed or a static, accepted without a second type check. Terrain
  above the surface is the higher hit and is refused (`AllowOnTerrain 0`).
- Slope test: `sin(deg2rad(90 - slope)) <= normal.z` (`bin:0x4f2e07..0x4f2e52`, stock; `slope` is an `S32`, `fild [ebp+0x3e8]`).
  world_1 sets 90, so its capture never exercised it; world_3's 20 refuses 59% of the candidates.
- **The terrain answers a replicator ray in its block and 2 squares of the tiled copy** (measured, mechanism `HYPOTHESIS`): the original's 1000
  kelp items, read from its memory at `bin:0x4f3336` (`work/t-285/orig/foliage.json`, `work/t-285/run.py`), reach y 1037.2 (the block ends at
  1024); replaying the stream labels 2617 candidates and every candidate at y >= 1040.08 that the ground would otherwise accept was refused
  (82 of 82). With that margin the port's list equals the original's (1000, 1.2e-4). Code read: `TerrainBlock::onAdd` `bin:0x61b880` gives the
  block a +-1e8 box (`bin:0x61ba34..0x61ba60`), `Container::castRay` `bin:0x5fbff0` has an overflow loop and a `collideLine` bin walk without a
  global-bounds clause, `castRayI` `bin:0x6160c0` and `getNormalAndHeight` `bin:0x6173a0` tile without a limit; none stops a ray at y 1040.
  Test: `apps/game/src/render-kit/world/world-foliage-world3.test.ts` (positions against the memory read).
- The candidate stream re-synchronises within a few items after a different accept/reject decision (draws are 3 per candidate
  and 2 per item), so a placement is robust to a small number of wrong decisions, and a frame fits only the decisions near it.
- Inventory of every replicator in the 10 MissionList missions: `work/t-285/inventory.md` (world_1 and world_3 foliage,
  deadcolony shapes; no others).
