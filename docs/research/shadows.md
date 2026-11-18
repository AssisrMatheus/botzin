# Shadows

> **Status:** Built (T-216 attempt 1); the cell-rule result and its one open cause are in "Cell rule"

What the original casts shadows with, how each shadow is drawn, and how the Classic port draws the same. Evidence order:
decompiled binary (`work/unpacked/botzin.patch.exe`, REA/Ghidra 12.1.2), the stock sources (`vendor/tge14/$HWNDPARENT/engine/`,
identical to `vendor/Torque-Marble-Blast-Gold/engine/` in the shadow files; read, nothing copied), then T-211's per-draw GL
capture of the running original (`work/t-211/original/<shot>/calls.txt`, `draws.tsv`).

## What casts

Every shadow the original draws is the stock `Shadow` class (`engine/game/shadow.cc`, `shadow.h`), not a Lighting Pack shadow and
not a stencil shadow. It has two callers in stock, `ShapeBase::renderShadow` (`shapeBase.cc:2525`) and `TSStatic::renderShadow`
(`tsStatic.cc:328`). The binary's `ShapeBase::renderShadow` is `bin:0x4cae90`; its body matches the stock function (the
`noShadowLevel` gate at datablock `+0x300`, the first-translucent-object gate, the lazy `new Shadow` of `0xe4` bytes, `shadowLen =
10 * radius`, the `shadowNode` offset, `pos.convolve(scale)`, `getRenderTransform().mulP`, `prepare`, the bitmap block, `render`).
`LightManager::getShadowLightDirection` (`bin:0x5cca10`) is the stock one: the sun's `mDirection`, else a default.

| Class                                                | Casts?                  | Switch                                                                                               | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Player` (the bot)                                   | yes                     | `mGenerateShadow` set in the constructor                                                             | The only two writes of `mov byte [reg+0x668], 1` in the image are in `bin:0x4a30b0` (1099 bytes, in the Player code, which sits among `0x4a7250` `renderMountedImage` and `0x4a77b0` `renderObject`; stock `player.cc:783`) and `bin:0x520950` (255 bytes, a vehicle-sized object; stock `flyingVehicle.cc:255`, `wheeledVehicle.cc:408`). The Player's `renderObject` calls `renderShadow` (stock `player.cc:3948-3954`). |
| Vehicles                                             | would, none in the game | the same flag                                                                                        | `bin:0x520950`; no `*VehicleData` datablock in the scripts (`work/scripts/decompiled`).                                                                                                                                                                                                                                                                                                                                    |
| `Item`                                               | no                      | `mGenerateShadow` stays false                                                                        | stock `item.cc:179` has the assignment commented out, and no other constructor in the binary sets the flag (the byte search above).                                                                                                                                                                                                                                                                                        |
| `StaticShape`, `TSStatic`                            | no                      | `noShadowLevel = genericShadowLevel = 2.0` (`shapeBase.h:1654-1655`); the global detail is at most 1 | `TSStatic::renderShadow` returns when `getGlobalShadowDetailLevel() < 2.0`. The mission field `castShadows` of a `TSStatic` (`iceland.mis`, `world_1.mis`, all `"0"`) belongs to the Synapse lighting (it feeds the terrain lightmap, not this class).                                                                                                                                                                     |
| `Projectile`, `Actor` (the blimp), particles, debris | no                      | not `ShapeBase` casters of this flag                                                                 | The same two writes; and every captured frame has exactly one `Shadow::render` (`glBlendFunc(GL_ZERO, GL_ONE_MINUS_SRC_COLOR)`: 1 in each of `snow-pink`, `snow-real`, `snow_rock-pink`, `icecrack-pink`, `wall-face-10`, `wall-angle-35`), with a blimp and a SingleCannon in view in several of them.                                                                                                                    |

The global switch is `$pref::shadows = "2"` (`base/client/defaults.cs:18`, the install's `prefs.cs:85`); `base/main.cs:413` calls
`setShadowDetailLevel($pref::shadows)`, which clamps to 1 (`shapeBase.cc:4062-4083`), so the global detail is 1.0. That equals
the values read from the running original: `Shadow::smShapeDetailScale` 1.0 and `smShapeDetailMin` 2 (`research/bot-weapon-rendering.md`,
T-108). With detail 1: smallest visible size 6, no light or length skew from the level. `Player_NoShadowLevel 0.01` and
`Player_GenericShadowLevel 0.4` (`shapeBase.h:1648-1649`) both sit below it, so the player's shadow is the generated one.

The mounted weapon is drawn into the bot's bitmap (`shapeBase.cc:2577-2590`), not given a shadow of its own.

## How a shadow is drawn

From stock `Shadow` (`shadow.cc`) and confirmed call by call in `work/t-211/original/snow-pink/calls.txt` 17514740-17514783:

1. **Bitmap.** The shadow's centre is the shape's `center` (`Bot01Shape`: `(0, 0, 1)`, bounds `(-1,-1,0)..(1,1,2)`, read from
   `player.dts`) moved by the `shadowNode`'s travel in the ground plane (`Bip01 Pelvis`, stock `player.cc:327`;
   the capture's centre is the bot origin plus `(0.0062, -0.0313, 1.0)`), then placed by the render transform. The radius is half
   the bounds' diagonal, 1.7320508. The silhouette of the opaque meshes, at detail level `min(2, smallestVisible)`, is filled
   into a `bmpDim` by `bmpDim` bit bitmap in light space (`TSShapeInstance::renderShadow`, `TSMesh::renderShadow`,
   `BitRender::render_strips/render_tris`, plain OR fill), then expanded to 8 bits: `bitTo8Bit_3` (`bin:0x453c60`) blurs with the
   stock Windows tables (corners 17, sides 34, centre 51 of 255, zero border), `bitTo8Bit` (`bin:0x453b50`) copies a set bit as the
   table at `bin:0x78c1e0` holds it. **That table holds `0x3f`, not stock's 255**: a set bit is worth 63, so a fully covered texel is 63
   of 255. The capture agrees: `glTexSubImage2D(GL_TEXTURE_2D, 0, 0, 0, 64, 64, GL_LUMINANCE, GL_UNSIGNED_BYTE, ...)` (call
   17514741, 64 by 64 blurred tier) uploads a bitmap whose maximum is 63 and whose edge values include 16 and 46 (a straight edge under the
   kernel: 68 and 187 of 255 times 63). `apitrace dump --blobs --calls=17514741-17514775 snow-pink/frame.trace` writes the blobs.
2. **Tiers** (`Shadow::smDefaultPixelSizeDetails`, `shadow.cc:42-48`; `pixelSize = radius / (dist / scale) * projection scale`, 500 at the
   original's 800 pixel view, `research/bot-weapon-rendering.md`): at least 130 px, 64 texels blurred, redrawn every 25 ms; at least
   25 px, 64 blurred, 100 ms; at least 10 px, 32 unblurred, 100 ms; below 10 px the shared 32 by 32 disk
   (`180 - 180 d^2`, zero beyond 0.99 of its radius) at 0.4 of the radius. Below 6 pixels (`smSmallestVisibleSize`, or the shape's own if
   larger) no shadow. A shadow within 6 to 12 px fades: `pseudoFog = 2 * (6 / size - 0.5)`.
3. **Light.** The sun's direction (`snow-pink`: `(-0.3303661, -0.9076734, -0.258819)` = minus `GL_LIGHT0`'s position, call 17514639),
   skewed towards straight down with distance (`smDefaultDistanceDetails`: none to 100 units, full at 500, `lengthSkew` 0.5 to 0.7). The
   shadow volume is `2r` wide by `shadowLen = 10 * radius` (17.32 for the bot) long along the light, starting at the centre. The light
   matrix `[x, L, z, centre]` of call 17514745 is `setLightMatrices` exactly (`z = normalize(0, L.z, -L.y)`, `x = L x z`).
4. **Receivers.** The terrain and interior polygons inside the volume (`smShadowMask = TerrainObjectType | InteriorObjectType`),
   only those whose plane faces the light by more than 0.05 (`DepthSortList::end`, `MIN_Y_DOT`), depth-partitioned so each point of the
   bitmap lands on the polygon nearest the light. The capture shows 4 `GL_POLYGON` draws (4, 4, 4 and 5 vertices) for the bot.
5. **Blend.** `glBlendFunc(GL_ZERO, GL_ONE_MINUS_SRC_COLOR)`, `GL_MODULATE` of the bitmap and the vertex colour, depth mask off,
   `glPolygonOffset(-2, -2)`, lighting off. The vertex colour is `(1.3 - y / length) * (1 - fog)` on all four channels, clamped by GL to
   1 (`updatePartition`; stock has `1 - y / length`: the colour array of call 17514759 fits `1.3 - y / 17.3205` on all 17 vertices to
   1e-3, and the texture coordinates of call 17514758 are exactly `0.5 + 0.5 x / r`, `0.5 + 0.5 z / r` of the vertices of call 17514760,
   which are in light space). The framebuffer is therefore multiplied by `1 - bitmap * value`: with the bitmap at most 0.247 a
   shadow darkens at most about a quarter, fading to 0.3 times that at the end of the volume. The ratio of the original's frame to the
   port's frame without the shadow (`work/t-216/ratio-*.png`) shows a soft band of 15 to 25% darkening along the sun's line, not a black one.

The dark shape under the bot in `snow-real` and the pink one in `snow-pink` are the bot's footprint decal (`research/footprints.md`),
not its shadow.

`world_1` and `iceland` have no `InteriorInstance`; deadcolony (8) and metalworld_2 do, so since T-324 the port draws the shadow on
terrain and on lightmapped interiors ("Interior receivers" below). An interior without a lightmap atlas takes no shadow; whether any
map has one is a `HYPOTHESIS`.

## Port

`apps/game/src/scenes/match/world/projected-shadow.ts` is the rules (tables, tier choice, fade, skew, light matrices, bounds), tested against the
capture's named values in `projected-shadow.test.ts`. `projected-shadow-view.ts` draws it on the GPU with no per-frame allocation: a
64 by 64 target per caster rendered with an orthographic camera along the sun (white, double sided, a layer per slot), one atlas pass
that blurs or copies or draws the disk, and a TSL multiplier the terrain's lightmap material applies to its encoded colour
(`scene-lighting.ts` `applyTerrainLightmap`). The projected shadow is the Classic baked look; ADR 0015's `register(object, {cast,
receive})` and `setShadows` belong to the three.js shadow map of the Modern preset and are not used (the original's method is a projected
bitmap, not a shadow map, so it does not conflict with the seam; `lighting.shadows` stays `'off'` in Classic).

Deviations, each inside the 95% look rule: the receiver multiplies per fragment instead of drawing clipped polygons, so the nearest-surface
partition is replaced by the plane test alone (equal on a heightfield except where a ray crosses the ground twice while facing the light);
the bitmap is rendered from the visible detail level, not level 2; redraws follow the stock expiry on the render clock; the `shadowNode` offset
reads the pelvis bone's local translation (`HYPOTHESIS`: the pelvis' parent adds no translation); interiors take the same receiver since T-324 (lightmapped materials only).

Two orientation facts cost a debugging round and are worth keeping: a three.js render target's first memory row is the top of the image,
so the receiver reads the bitmap at `v = 0.5 - 0.5 z / r` (the original's rows grow with `z`); and the receiver is a TSL term of the terrain's lightmap
material, so it multiplies the encoded colour before the scene fog (the original multiplies after the fog, its colour already scaled by `1 - fog`).

Levers (dev builds): `Projected shadows` in the Inspector: `enabled`, `global detail` (0 to 1, default 1), `strength` (default 1).

## Cell rule (T-216, `work/t-216/`)

Frames: the port at `snow-real`, `snow-pink` and `wall-face-10` (`work/t-216/capture.ts`, a copy of T-215's with the turn loop's sign fixed:
a positive mouse `dx` lowers the yaw, and the record's yaw is `atan2(-m1, m5)`: the original's HUD reads direction 270). Masks `work/t-216/masks/<shot>.v7.json` are T-215's
v6 without `bot-shadow` (the body, `bot-with-tag`, stays masked), written before the first score; scores with `frame-compare cells ... --specks 40
--speck-radius 14 --grow 4` (`work/t-216/scores/`):

| Frame          | Failing cells                            | In the shadow zone (y 380 to 525)                                                                            |
| -------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `snow-pink`    | 42, 43 (the sun's glow, T-218), 149      | 149: port darker by 16.0 luma                                                                                |
| `snow-real`    | 42, 43 (the sun's glow), 151             | 151: port lighter by 15.9; the cell holds the original's footprint print, which the port frames lack (T-209) |
| `wall-face-10` | 51 to 59, 79, 96 (the wall and sky), 157 | 157: port darker by 12.4 luma (blue 16.7)                                                                    |

Before this task T-215's unmasked frames failed cells 149 to 152 on the spots (port brighter by 23 to 46) and the cells right of the bot on the wall shots.
**The shadow logic itself passes**: with the original's own captured bitmap fed to the port's first slot (`window.botzin.match.shadowLevers.setBitmap`, the
bytes of `apitrace dump --blobs`; `work/t-216/scores-origbitmap/`) every shadow-zone cell passes on all three frames except 151 of `snow-real` (+18.5, the
footprint). The three cells above come from the bot's silhouette: the port poses the bot in its idle thread while the original's frame holds
another (legs apart, one arm out), so the bitmaps differ (`work/t-216/tiles-snow-pink.png`). That is T-215's "animation threads of the record are not loaded".

## Interior receivers (T-324)

Deadcolony's `bda-spawn` puts the bot on `bda.dif`; the original darkens that interior floor (port brighter by 8 to 10 luma under the
feet, `work/t-324/before/diff.png`), the port does not, because the receiver node is applied to the terrain material only. Stock
`smShadowMask` holds `InteriorObjectType` (`shadow.cc:17`). Fixed in T-324: `receiver` is multiplied into the lightmapped interior material before the haze; the bda-spawn band is +2.57 luma from the original (was +6.05). The
cell rule passes unmasked (bound 13) in spite of the gap, so a visual check on the `diff.png` is needed.
