# world_1 lighting (T-093, attempts 2-3)

`script:base/data/missions/world_1.mis:52 "color"` gives `(0.7, 0.7, 0.6)`,
`script:base/data/missions/world_1.mis:53 "ambient"` gives `(0.3, 0.3, 0.25)`, and
`script:base/data/missions/world_1.mis:54 "direction"` gives `(0.57735, 0.57735, -0.57735)`.

The unpacked executable's `bin:0x5da9f0` constructs and loads a mission lighting cache. The reader at
`bin:0x5d83f0` checks its version and chunk types; the terrain proxy at `bin:0x5d5c40` copies `0x80000` bytes of
terrain bitmap. The 1.4 reference `sceneGraph/sceneLighting.cc:263-315,614-659` describes a version 16 file and a
512×512 RGB PNG holding three five-bit channels, repacked as RGB5551. `tooling/asset-pack` supports the particular
two-chunk layout of world_1 and iceland (T-195, below). A full read of the loaded original's terrain bitmap exactly matched its decoded cache:
`work/t-093/provenance.md` records the run, addresses and SHA-256. This establishes the cache contents, not visual
parity of a port.

Stock `terrain/blender.cc:680-795` interpolates neighbouring RGB5551 lumels and applies them to terrain texture
components through `alphaTable` (`blender.cc:112-123`). The original's `bin:0x624380` passes the terrain bitmap
to `bin:0x602860`, which gathers four adjacent 512-wide lumels and invokes the texel blenders. The binary has
Synapse's `sgLightMap` and `sgTerrainLightMap` RTTI (`bin:0x907a2c`, `bin:0x907a74`), while that observed terrain
path uses the bitmap verified above. `bin:0x5cc680` installs vector-light position, diffuse and ambient through
the OpenGL light API and calls Synapse helper `bin:0x659b50`; the stock `game/tsStatic.cc:220-293` and
`game/shapeBase.cc:2279-2342` install lights for shape rendering. The port interpolates diffuse lighting per vertex,
modulates texture colours in the encoded domain and retains the material's alpha and scene fog. Terrain blends
the layer colours and bilinearly sampled lumels in the encoded domain; the original also quantizes and constructs
mip levels in its CPU blender, which this material graph does not reproduce exactly.

## iceland's terrain lightmap (T-195)

iceland's cache `iceland_95f9a6e5.ml` (93,663 bytes, SHA-256 `6b8fe7da...fb12`, written by the original at the T-185
mission load, copied to `work/t-189/iceland.ml`) has the same layout as world_1's: version 16, two chunks, a mission
chunk (tag 0, one CRC word `0x53e44637`) and a terrain chunk (tag 2, CRC word `0x4b0daa2c`, then a 512×512 RGB8 PNG).
In both files the PNG's `IEND` chunk ends the file (iceland 93,663, world_1 85,015 bytes), so neither carries a further
chunk; iceland has no interiors. `asset-pack lighting` requires the PNG to end where its `IEND` ends and (T-229 attempt 4) skips interior chunks by size; see
"Interior layouts" below.

A live read on the original, one Proton launch with only a breakpoint at `bin:0x5dacaa` (`work/t-195/provenance.md`),
walked the same chain as T-093 (SceneLighting vtable `0x743c7c`, one terrain proxy with vtable `0x743d30`, terrain
`+0x2d4` bitmap with vtable `0x7205c0`, `+0x0c` pixels, `0x80000` bytes, 512×512, mip-1 offset 0) and dumped the
bitmap. It equals the decoded cache byte for byte (SHA-256 `67962c38...f5e9`). The port loads
`iceland_light.webp` (lossless, `work/converted/data/terrains/`) through the same path as world_1; with it the snow bot
is lit from its ground lumel and draws dark, as in the original's frame (`work/t-195/frames/iceland.png` against
`work/t-185/original/frames/snow-real.png`; different spots, a look check only).

## Islands and world_5 terrain lightmaps (T-229)

Both were captured from one Proton launch each of the unpatched original (`work/t-229/provenance.md`). No cache existed, so the original lit the mission itself
(about a second per map, console `Lighting mission....`, ` Successfully saved mission lighting file: 'base/data/missions/Islands_5012219a.ml'`) and wrote the
cache; the cache name is `<stem>_<hash>.ml` with the mission file's stem case kept (`Islands`) and the hash printed with `%x` (`world_5_56f82ba`: no zero padding).

- Reading the live bitmap on a cache miss: break at `bin:0x5db077` (`push 1; mov ecx,esi; call completed` in `SceneLighting::processEvent`, right after
  `savePersistInfo`; stock `sceneLighting.cc:1146-1160`), `$esi` = SceneLighting, path at `+0x58`. The chain to the terrain bitmap is the one T-093 and T-195 used
  (`+0x30/+0x38` proxies, vtable `0x743d30`, `+0x2d4`; 512x512, `0x80000` bytes, mip-1 offset 0), so the terrain bitmap is final once the cache is written.
- Cache layout, both maps: version 16, two chunks, mission chunk (tag 0, one CRC word) and terrain chunk (tag 2, CRC word, 512x512 RGB8 PNG), the PNG's `IEND`
  ends the file. Islands 23385 bytes, mission CRC `0x38db8e1c`, terrain CRC `0x716a2ce4`; world_5 13435 bytes, `0xfb5a57d9` and `0x1239cf18`. `asset-pack lighting`
  accepted both unchanged.
- Byte-exact: decoded `.rgb5551` equals the live bitmap, Islands SHA-256 `e22a7fdbaa48ee168d0c3e801160c869587aaf4c0f91da1545ebe6626053ba5e`, world_5
  `c65e883c809741c7a52d1a3501d0d1747dffaee1ddb68d657114e4c894607c4a`. WebP: `work/t-229/Islands/Islands_light.webp` (`dfa63d9c...c93c`), `work/t-229/world_5/world_5_light.webp`
  (`6c5cf998...583e`).
- Frames of the original at four spots per map and their cameras: `work/t-229/<stem>/frames/`.

## Attempt 3: channel order, overbright and sun direction

- **Lumel channels.** `bin:0x603e02` (the level-0 lighting step of the blender `bin:0x602860`) masks the lumel with
  `0xF800`, `0x07C0` and `0x003E` (`bin:0x904c0c`, `0x904c14`, `0x904c1c`) into 16-bit lanes 2, 1 and 0, multiplies the
  texel bytes lane by lane, and packs lane 0 to output bits 15-11, lane 1 to bits 10-6 and lane 2 to bits 5-1 (an RGBA5551
  word). Bits 5-1 therefore light the red texel and bits 15-11 the blue one, as in stock `convertColor`
  (`sceneLighting.cc:36-39`). In the cache, bits 5-1 and 10-6 are identical at every lumel and bits 15-11 are lower, which
  fits a sun of colour R = G > B only with this order. `tooling/asset-pack` now writes the decoded image in display order
  (the packed `.rgb5551` is unchanged and still matches the live dump byte for byte).
- **Brightness.** The same step computes `out = min(255, 4 * ((t * v << 10) >> 16))` per channel (`PMULHW`, `PADDW`,
  `PADDUSB`), which is `t * v / 16` with `v` the 5-bit lumel: 16 is unity and 31 is about 1.94, saturating. The
  mip path `bin:0x603b2b` uses the same scale on interpolated lumels. The texture blend `bin:0x603190` is a plain
  alpha weighting (`Σ t·a/256`). The port used `v * 2 / 63` (stock's `alphaTable`), about half.
- **Shapes.** `bin:0x5cc680` is stock `installGLLight` for point (cases 0 and 4), spot-like (1, 5), vector (2) and
  ambient (3) lights; the vector case attenuates the diffuse by `attenuation - mean(ambient)` through `bin:0x40cc66`
  (clamp). `HYPOTHESIS`: the disassembly (`0x5cc799..0x5cc7ae`) adds a `1.0` slot where stock adds the blue ambient;
  the data (bone texels read 239-255 blue) fit stock's `1 - 0.283`. `bin:0x659b50` only copies the colours into Synapse's
  shader uniform at `bin:0x907a0c` when the shader flag `bin:0xa0aeff` is set. Synapse's texture environment
  (`bin:0x633b10`) sets `GL_RGB_SCALE` to the constant at `bin:0x71c7cc`, 2.0, for its combiner modes, so lit
  shape colours are `clamp(texel * clamp(light) * 2)`. Which combiner mode the DTS draw uses is not traced; the bone
  samples are the evidence that it is the scaled one (`HYPOTHESIS` on the mode).
- **Sun direction.** The `Sun` field table at `bin:0x612cc0..0x612d4a` registers `azimuth` (offset `0x98`, string
  `bin:0x746a8c`), `elevation` (`0x9c`, `bin:0x746a80`), `color` (`0x68`) and `ambient` (`0x78`) and no `direction`,
  matching stock `terrain/sun.cc:88-99` (`direction` commented out). The direction is `-getVectorFromAngles(azimuth,
elevation)` = (0.785, 0.453, -0.423) for 240/25, not the mission's (0.577, 0.577, -0.577). Independent check from the
  baked data: `work/t-093/direction-check.py` correlates the cache's lumels with N.L on the `.ter` heightfield; azimuth
  240 is the best of a 180..280 sweep (r = 0.90 against 0.876 for the mission direction), the mirrored sense is
  negative, elevation is flat between 25 and 40.
- **Residual.** Shaded close slopes were about 1.5x brighter than the original; T-099 settled why (next section).

## Terrain detail pass (T-099)

Stock `vendor/tge14/$HWNDPARENT/engine/terrain/terrRender.cc:2158-2188` sets `GL_MODULATE` and
`GL_DST_COLOR, GL_ONE_MINUS_SRC_ALPHA`. Botzin initially sets those states (`bin:0x626b35`, `bin:0x626b9f`),
but overrides them before the detail draw, as described in **Detail pass combine** below.

- **Blend.** The original computes `clamp(dst * (2 * T * c + 1 - c))` in the encoded framebuffer, where `T`
  is the detail texel and `c` the vertex alpha (`bin:0x65c880`, `bin:0x65c96a`).
- **File.** `world_1.mis:63` names `~/data/terrains/detail1`. The extension table at `bin:0x8f9758` is `""`, `.jpg`,
  `.png`, `.gif`, `.bmp`, `""` (read by `bin:0x46a4f8`), the stock `gTexManager.cc:74` order, so the engine loads
  `detail1.jpg`: 256 x 256, mean 0.359, standard deviation 0.089 (`detail1.png` is 0.503, 0.19). It is the file the pack
  already converts (`detail1.ktx2`).
- **Scale.** Texture coordinates are `x * 62 / width` and `y * 62 / height` of the terrain object space (`bin:0x7473b0`
  holds the double 62.0; stock `terrRender.cc:1730`): one repeat every 4.13 units.
- **Weight and fade.** Per vertex `c = U8(((1 - haze) * clamp((Z - d) / Z, 0, 1)) * 255 + 0.5)` (`bin:0x6263f8-0x62646c`;
  255.0 at `bin:0x71fe30`, 0.5 at `bin:0x71c730`), `d` the Euclidean distance to the camera, `haze` the same
  `getHazeAndFog` as the other passes. `Z = squareSize * worldToScreenScale / 64 - (squareSize >> 1)`
  (`bin:0x625948-0x625993`; 2^-6 at `bin:0x745e80`; the divisor slot `[esp+0xa4]` at `bin:0x6263f8` is this value once
  the 8 bytes of pending cdecl arguments are counted). `worldToScreenScale` is `dglProjectRadius(1, 1)` (`bin:0x463f90`)
  = `near * width / (right - left)` (`bin:0x463d40`, `0x463ec0`), which is 512 for a 1024 pixel, 90 degree horizontal view,
  so `Z = 60` by code.

**Runtime follow-up (T-102).** At `bin:0x62599a` in world_1, a live 1024×768 viewport yielded `bin:0x939754` = 512, square size `bin:0x9b4f18` = 8, stored fade `[esp+0xac]` = 60, and bump handle `[bin:0x9ba47c]+0x2fc` = 0. This confirms the coded fade formula at that viewport; the camera was not the T-093 reference. Complete provenance: `work/t-102/provenance.md`, continuation run 2.

**Runtime follow-up (T-099 attempt 2).** The two follow-up runs rendered world_1 at 800×600 inside a 1024×768 X display; neither camera position matched the T-093 reference. Read-only six-second polling of `bin:0x939754` and the viewport found repeated scale 400 with viewport 800×600; the final GUI pass replaces it with about 84.102 and an 81×81 viewport. The square size was 8 (`bin:0x9b4f18`), and the terrain's bump exponent at `[bin:0x9ba47c]+0x30c` was 8. `bin:0x625948-0x6259a6` therefore gives detail distance 46 and bump distance 8.5 at this projection. A second run's unsynchronised stack samples found 8.5 and 46.0 separated by the same 0x58 bytes as the two locals; stale stack data cannot be excluded. Full reads, writes and limitations: `work/t-099/provenance-attempt2.md`. The earlier fitted 12-unit profile is not an established engine fade; whether the bump pass explains that profile remains unresolved. At a true 1024×768 projection with the same FOV the formula gives 60 and 12. The fitted 0.25 multiplier has been removed.

**Port.** `apps/game/src/render-kit/stack/terrain-detail.ts`: pure `detailFadeDistance`, `detailWeight`, `detailBlend`,
`detailRepeatsPerUnit` (tested in `terrain-detail.test.ts`) and the TSL factor `terrainDetailFactor`, multiplied into
the baked terrain colour after its clamp, in the encoded domain, through `createSceneLighting().applyTerrainLightmap`
(ADR 0015, decision 5). The weight is per fragment: per vertex over the port's full-resolution grid left the nearest
ground 1.2x too bright. The shadows-on terrain material (`terrain-view`) has no detail pass yet.

**The blue patch at (900,370).** The cause is not the terrain. `port-ref-attempt3.png` was captured before T-097
changed the statics; its 9 x 9 window at (900,370) covered the tip of a bone horn that the original does not show
there and the current port does not draw (`work/t-099/crop-flat.png`: original, attempt 3, current). On the current
port the same window is (159,126,84) against the original's (157,121,77): 1.02, 1.04, 1.09. The detail pass does not
reach it (ray cast distance 195 units).

**Attempt 1 ratios, port to original (`work/t-099/ratios.txt`, `work/t-093/original/port-ref-t099.png`):** near shaded slope
0.87/0.92/0.95, near ridge 0.85/0.91/0.93, nearest slope 0.94/0.94/1.06, near right ground 1.09/1.14/1.20 (port/original),
against 1.48-2.03 before. Not all within 10%: the profile of the original is flatter than a linear fade of 12 (best
single fade and depth leave a 19% worst case over these four points), and part of the near-ground colour difference
is not the detail pass (channel ratios differ before it).

**Attempt 2 capture** (`work/t-099/ratios-attempt2b.txt`, `work/t-093/original/port-ref-t099b.png`): near shaded slope 0.65/0.69/0.72, ridge 0.57/0.61/0.62, nearest 0.69/0.68/0.77, right ground 0.65/0.67/0.71; distant flat (900,370) 1.02/1.04/1.09. The near values fail the oracle. The 1024×768 port projection and the observed 800×600 original projection have different fade distances, and the original camera position was not reproduced during the runtime read. The bump contribution and residual colour difference remain unresolved.

## Bump pass (T-099 attempt 3): not drawn on world_1

The attempt-2 note called the bump pass the missing contribution. The binary says it never runs for this mission.

- **Gate.** Stock `terrRender.cc:2043-2076,2118` draws bumps only when the terrain's bump and inverted-bump handles
  have a GL name. `bin:0x61bae0-0x61bb71` (the client `onAdd` of the terrain block) builds them only when the name at
  `[block+0x2f8]` is non-null and non-empty (`test eax,eax; cmp byte [eax],0`, `bin:0x61bb04-0x61bb15`), with texture types 8
  and 9 (`bin:0x61bb1d`, `0x61bb79`); a failed load prints `Error: missing bump map texture` (`bin:0x746f30`, xref
  `bin:0x61bb62`). The same gate is in the render path: the weight loop and the pass are skipped unless `[block+0x2fc]`
  and `[block+0x300]` hold a texture object (decompile `work/t-099/f6255ac.c`, `if (... *(DAT_009ba47c + 0x2fc) != 0)`,
  and the `0x306, 0x300` blend at the end of the bump block).
- **Name is empty.** The constructor zeroes `[block+0x2f8]` (`bin:0x61aca4`, `mov [esi+0x2f8], ebx`, with `ebx` the same
  zero used for the neighbouring fields) and sets `[block+0x30c] = 8` (`bin:0x61acaa`, `zeroBumpScale` default).
  `script:base/data/missions/world_1.mis:63 "detailTexture"` (lines 63-69) sets `detailTexture`, `bumpScale 1`, `bumpOffset 0.01` and
  `zeroBumpScale 8` and **no `bumpTexture`**; no mission under `work/scripts/` names one, and `detail1bump` occurs in no
  script, `.mis` or string of the executable. `TextureHandle(NULL or "")` returns no object: the loader's first test
  (`bin:0x46a820-0x46a82b`, reached by `bin:0x47e392` through thunk `bin:0x40fd8f`) is `test eax,eax; je` / `cmp byte
[eax],0; je` to `xor eax, eax; ret` (`bin:0x46a878`), as stock `gTexManager.cc:1387`. So `detail1bump.png` is an
  unused asset and no bump texture needs packing.
- **Even if drawn it would not darken.** The bump textures are halved on load (`gTexManager.cc:1185-1196`) and the
  pass writes `T/2 + (255 - T')/2` with alpha-faded 127 grey, then the base is blended with `GL_DST_COLOR, GL_SRC_COLOR`
  (`2 * src * dst`). That is about 1.0 apart from the emboss, so it cannot be the near-ground darkening profile.
- **Distances at the T-093 reference.** The 46 and 8.5 of attempt 2 belong to its 800x600 run (scale 400). The T-087
  reference capture is 1024x768 with the 3D control the whole screen (`sun-bot.png`: terrain visible behind the HUD panel;
  query FOV 90 degrees horizontal), so scale 512: detail `8 * 512 / 64 - 4 = 60` and the dead bump distance
  `8 * 512 / 256 - 4 = 12`. The loop at `bin:0x6263f8` reads `[esp+0xa4]`; with `sub esp, 8` and the callee-cleaned
  `ret 8` of the haze helper (`bin:0x5df94f`) that is the slot stored at `bin:0x625993` (the detail value), not the
  one at `bin:0x6259a6`. The detail value is therefore 60 by code.

**Unexplained term.** With detail Z = 60 the port is 0.57-0.77 of the original at the twelve near values
(`work/t-099/ratios-attempt3.txt`, `work/t-093/original/port-ref-t099c.png`; code unchanged from attempt 2). The
original darkens only within about 12-20 units of the camera: dividing `sun-bot.png` by the port (per-pixel ray
distance, `work/t-099/scatter.py`) and removing the port's own detail factor gives an original darkening of about 0.5 at
3 units, 0.7 at 7, 0.8 at 9, about 0.9 at 25 and 1.0 at 37 (rough: the port's factor taken as `1 - c * (1 - 0.359)`, mean
texel of `detail1.jpg`). The code's `c = (60 - d) / 60` gives a factor of 0.4 at 3 units and 0.6 at 25. The 12
matches the dead bump distance, but nothing in the live pass uses it, and the bump pass is brightness neutral. The
cause is not in the traced terms (blend, texture, scale, gate, divisor, weight byte). Candidates left, all `HYPOTHESIS`:
(a) the live `worldToScreenScale` during `renderBlock` at 1024x768 is not 512 (this was later disproved; a read had never
been taken; every live read was 800x600); (b) Synapse's terrain lighting changes the near base pass; (c) the base
texture of the nearest level-0 chunks differs from the port's sampled base. A read of `bin:0x939754` and `bin:0x9ba47c+0x2fc`
at 1024x768 settles (a) and re-checks the gate.

## Detail texture mip and filtering (T-102 static phase)

Both stock references use the ordinary `extrudeMipLevels`, not `extrudeMipLevelsDetail`, for a non-palettized DetailTexture (`vendor/Torque-Marble-Blast-Gold/engine/dgl/gTexManager.cc:1179–1181`, `vendor/tge14/$HWNDPARENT/engine/dgl/gTexManager.cc:1241–1243`; the separate neutralizing extruder is at `gBitmap.cc:442` and `:465`, respectively). Botzin agrees: terrain's detail handle is created with type 10 at `bin:0x61bac2–0x61baee`; the manager checks type 10 and non-palettized bitmap at `bin:0x46a2d5–0x46a2f2` and calls `bin:0x464990` via `bin:0x46a314–0x46a316` with clear-borders false. That function dispatches the ordinary adjacent-level extrusion by bitmap format (`bin:0x464990–0x464b42`), without the stock detail extruder's per-level pull toward 0x80. Thus the proposed neutralizing mip chain is not the original's detail path.

The manager initializes first mip to zero and type 10 bypasses texture-quality mip skipping (`bin:0x46a325–0x46a37b`); upload uses successive levels beginning at that first mip (`bin:0x469bd0–0x469c25`). A newly created texture object's nearest flag is zero (`bin:0x46a27f–0x46a282`), so with multiple mips type 10 uses `GL_LINEAR_MIPMAP_NEAREST` (`0x2701`) if `$pref::OpenGL::textureTrilinear` is false and `GL_LINEAR_MIPMAP_LINEAR` (`0x2703`) if true (`bin:0x469c37–0x469cae`, preference registration `bin:0x468af2–0x468afe`, name `bin:0x7207a4`). Single-mip and explicit nearest cases have separate branches at `bin:0x469c37–0x469c57`, `0x469c71–0x469c83` and `0x469ced–0x469cfc`. The T-093 work-copy prefs set trilinear to 0 (`work/t-093/game/base/prefs.cs:56`); runtime state for the future capture remains to be checked. REA/Ghidra 12.1.2, `work/unpacked/botzin.patch.exe`, SHA-256 `18a1eb2e67ffddffa8e3a70b68331c98cbb6c4d93c4f26dbdb7c14ecd393e46b`.

**Natural-camera A/B (T-102, attempt 1).** On a further run, the original's on/off captures and read-only camera queries were used to place the port; no original camera write. At near-terrain 9×9 samples (130,450), (230,500), (425,530), (850,490), original on/off RGB ratios were respectively 0.840/0.835/0.854, 0.662/0.663/0.671, 0.742/0.738/0.730, 0.728/0.720/0.729. Port/original off ratios were 1.013/0.916/0.839, 1.125/1.102/1.093, 1.075/1.163/1.237, 0.995/1.023/1.116; on ratios 0.574/0.524/0.468, 0.467/0.455/0.447, 0.670/0.728/0.784, 0.701/0.729/0.782. The off comparison indicates a base-pass mismatch and the on comparison a larger residual, but the game camera drifted a few hundredths of a world unit, a moving red light was present, and query/screenshot frames were not synchronized; these numbers are diagnostic and do not identify the cause or satisfy the reference-camera oracle. Full means and port on/off: `work/t-102/ratios-run4.txt`; complete memory reads and writes: `work/t-102/provenance.md`.

## Detail pass combine (T-102 review and attempt 3)

Before the detail draw, `bin:0x626baf` calls `bin:0x65c880`, which sets `GL_COMBINE` with
`GL_INTERPOLATE`: texture and constant 0.5 (`bin:0x71c89c`) interpolated by primary alpha `c`
(`bin:0x65c898–0x65c93f`). RGB_SCALE is 1 (`bin:0x65c95a`). The blend is changed to
`GL_DST_COLOR, GL_SRC_COLOR` (`bin:0x65c96a`) before the draw (`bin:0x626bd1`, `bin:0x626bee`).
Thus `src = T*c + 0.5*(1-c)` and `out = clamp(2*dst*src)`. The clamp is on the framebuffer result.
The Synapse RGB_SCALE explanation in attempt 2 was refuted: its setters bracket DTS-side draws, and the
terrain dynamic-light pass resets its own scale (T-102 review). The detail texture uses the ordinary mip chain;
only texture types 8 and 9 are halved at load (`bin:0x46a1d5`).

**Texture orientation.** Stock texgen is `s = x * 62 / width`, `t = y * 62 / height`
(`terrRender.cc:1730-1735`), image row 0 at `t` = 0. `work/t-102/phase.py` correlates per-pixel
on/off with the predicted pattern: the original's best orientation has no flip (0.208; next 0.105),
and the port after removing the flip also has no flip (0.490).

The port evaluates weight per fragment, while the original interpolates vertex weights. The detail-off base
pass mismatch is tracked by T-103; the natural camera and original pair are documented in `work/t-102/provenance.md`.

## T-103 attempt 2: base draw and framebuffer clamp

The base pass sets unit 0's environment to `GL_REPLACE` (`bin:0x625fee–0x625ffd`) and draws the base at `bin:0x62696a` via the render-cache thunk `bin:0x4074aa`. `GL_REPLACE` selects the texture directly, so the combiner's `GL_RGB_SCALE` does not multiply this base draw. In the non-multitexture branch the fog pass is drawn after the base (`bin:0x62697e–0x626a27`); in the multitexture branch fog was configured on unit 1 (`bin:0x625f79–0x625f88`) for the base. The detail setup then calls `bin:0x65c880` via `bin:0x626baf` and renders at `bin:0x626bd1` or `bin:0x626bee`, disabling the fog texture on unit 1 for that draw. The fixed-function blend's final result is clamped by the normalized framebuffer, so the port now clamps the encoded base-times-detail result before its own subsequent fog and output processing. This ordering in the port is an approximation: the original's base fog precedes the detail draw; the detail weight also includes haze (`bin:0x6263f8–0x62646c`).

A read-only WineDbg run intended to validate the active GL state disconnected on a hardware breakpoint at `bin:0x62696a`, without a stop or readable GL state (`work/t-103/provenance.md`). The effective `GL_REPLACE` scale is settled statically; actual framebuffer colour-space state, generated base texels and active texture unit at the intended stop were not observed. No claim of a live colour-space read is made.

The shadows-on material now applies the same detail factor to its encoded diffuse colour. Its dynamic three.js lights are evaluated afterwards, so this is not yet proven equivalent to the original's post-light framebuffer blend, especially at saturation. Shadows-on parity remains unverified.

## T-103 attempt 3: base pass settled (static)

The base texel is fully determined by the blender's code, with no live read needed. `bin:0x602860` walks squares and picks
materials by grid flags (`bin:0x602a06`, `[terrain+0x34c]` squares of 8 bytes, flags at +6; bit `0x8 << i`): with 0 or 1
flagged material the source texel is copied and alpha is ignored; with 2, 3 or 4 it calls `bin:0x6038f4`, `0x6035bf`,
`0x603190`. `0x603190` loads each corner alpha as `a << 7`, steps it per row and per texel by `>> 5` (32 texels per
square), multiplies each texel with `PMULHW` (`floor(t * a / 512)`), sums and doubles (`PADDB`). Lighting at levels with more
than one texel per lumel is `bin:0x603b2b`: lumel lanes `v << 10` (lane 0 = bits 5-1 for red, lane 1 = bits 10-6, lane 2 =
bits 15-11), stepped by `>> 4`, `byte = min(255, 4 * floor(t * lane / 65536))`, then packed to RGBA5551 with `byte & 0xf8` and
the constants at `bin:0x904c64-0x904c7c` (R at bits 15-11). Only the coarsest level uses `bin:0x603e02` (one lumel).

`work/t-103/ref_base.py` implements exactly that and, ray-cast from the run-4 camera (`ref_points.py`), is within 3% of the
original's detail-off frame per channel at the four points (0.985/0.980/0.993, 0.998/0.991/0.992, 0.988/0.986/0.970,
1.002/0.980/1.032). Flipping the material image makes it 0.85-1.34, so the orientation is read off the code and confirmed.

Why the port was off by 0.84-1.24 (`port_model.py` reproduces the old capture): layers were tiled from the mesh UV (texel
centres, half a square off) and sampled v-flipped for KTX2, and the original's 5-bit texel loss (about 2 bytes in the
floor of the multiply plus 3.5 in the pack) was missing. The port now tiles from the square corner, uses the compressed
texture's native row order, and takes `c5 = clamp(255 * T * v / 128 - 1/2, 0, 31)`, `out = c5 / 31`, the mean of the floor
(smooth, where the original's bilinear filtering of quantised texels is also smooth). Remaining differences: the original
filters each texel's blend in bytes at the chunk's LOD (lower levels use lower source mips and 1-lumel steps), the port
filters continuously with hardware mips; the shadows-on material uses the same layer mapping but no 5-bit step.
Port ratios (own captures, `work/t-103/ratios-a3.txt`): detail off 1.002-1.086, detail on 0.979-1.070, on/off quotient
0.974-1.018 of the original's.

## Terrain level of detail (T-105 attempt 2)

The original draws terrain chunks (4 by 4 squares) at a level chosen from the chunk's height deviation and its distance, as stock
`TerrainRender` does (`vendor/tge14/$HWNDPARENT/engine/terrain/terrRender.cc:426-458`): `bin:0x620010` (`emitTerrChunk`) divides the
chunk's `heightDeviance` by `mPixelError`, which `renderBlock` sets at `bin:0x6258dd..0x62591e` from `pref::Terrain::screenError`
(registered in `bin:0x61f800`, default 4.0 at `bin:0x722820`, same value in the prefs). At a 1024-wide viewport and 90 degree horizontal FOV
the allowed height error is 3.5 units at 450 units of distance, so far chunks are drawn as one fan over their corners and centre. The port
draws the full mesh (`packages/terrain-view` `buildTerrainGeometry`); the effect on far ridges is a 2 to 5 unit hit-distance shift, about
0.01 in the fog amount (`research/sky-water.md`, "High-haze terrain residual", model `work/t-105/lod/lodmodel.py`). The per-texel lighting
filter above already follows the chunk's level; the geometry does not.

### T-112: the level of detail ported, and what it moves

`packages/terrain/src/lod.rs` ports the rule and the triangulation (rustdoc table: addresses). Binary: `emitTerrChunk` `bin:0x620010`
(constants `bin:0x7232d0` 0.03125, `0x722ea8` 0.75, `0x7252b0` 0.25, `0x73062c` 1e6; level -1 under distance 1), `mPixelError`
`bin:0x6258dd..0x62591e` (`screenError >= 0.001` at `bin:0x7241f8`, else 1e-6 at `bin:0x72165c`; `mScreenError` `bin:0x9ba48c`),
`fixEdge` `bin:0x621650` (levels at `+0x10`, grow at `+0x14`, `minLevel == 2` gives no points at `0x6216b9`), `renderChunkOutline`
`bin:0x622970` (the four level-0 fans at `0x6235e2`, `0x6237b6`, `0x623976`, `0x623b34`), and the per-vertex detail weight over the
transformed vertex list at `bin:0x6263d4..0x62646c` (vertex stride 0x20, distance at `+0x14`). All match stock `terrRender.cc`.

- **Levels (T-089 camera, `world_1`).** 89 level -1, 31 level 0, 55 level 1, 3921 level 2: T-105's model, now from the code
  (`packages/terrain/tests/lod_world1.rs`, 24 hand-worked rows from `work/t-112/hand.py`). The whole block is 19826 triangles
  against 131072 for the full grid (23086 vertices).
- **Level -1 is the full grid** (each 2 by 2 block is a fan of eight triangles whose diagonals are Torque's split), so the LOD mesh
  differs from the full mesh only where a chunk is coarser. Level 0 is four fans around the quadrant centres, level 1 and 2 one fan; the
  chunk centre is always a real height, the quadrant and inner edge points morph by `grow` toward the average of their two anchors.
- **Far ridge (held camera, `work/t-089/run3/s2_on.png`, `s1_off.png`).** With the LOD mesh the fog-off silhouette at x 900-1019 is
  within 1 pixel of the original in 120 of 120 columns (mean -0.24 px, max 1); the full mesh was 89 of 120 (mean -1.04, max 5).
  f-map patches with original f > 0.75 and x >= 900: mean |df| 0.0403 -> 0.0282, patches over 0.03 17 -> 6 (`work/t-112/`).
  The remaining six are the diagonal edge of the white bone static (x 936-954, y 372-402; sd 20-72), unchanged by the LOD
  (e.g. (954, 402) 0.980 / 0.756 with and without it).
- **T-258 cause B is only partly the LOD.** The hit chunk of world_4 `masked-rect`'s cliff band is **level -1** (deviance 398-803
  raw, 12-25 units), not a coarse fan, so the per-vertex weight differs from the per-fragment one only through the steep full-grid
  triangles (c 0.375 against 0.453 at (336, 250), `lod_detail_world4.rs`). Port/original there goes from 1.12-1.20 (full mesh) to
  1.10-1.13 (LOD): about half of the excess; the rest is not the triangulation (the original's implied c at 30-35 units is
  about 0.17-0.32, an apparent fade distance of 44 instead of 60: `HYPOTHESIS`, open in T-258).

## T-107: how a player and its mounted image are lit

Read from the running original, offline `world_1`, `Bot01Shape` holding `SingleCannon` (four launches under Proton, scripts and
data in `work/t-107/`: `capture.py`, `run/capture-1.json` .. `run/capture.json`; no memory write, breakpoints and reads only; the
game copy is `work/t-028/game/botzin.patch.exe`, SHA-256 `18a1eb2e67ffddffa8e3a70b68331c98cbb6c4d93c4f26dbdb7c14ecd393e46b`).

- **One light per object.** Breakpoints at the `glLightfv` call sites of the light-install routine (`bin:0x5cc7f8` position,
  `0x5cc809` diffuse, `0x5cc81a` ambient; routine `bin:0x5cc680`) show the bot and its cannon (the mounted image is drawn inside the
  player's light set) each get one light in the sun's direction (position (-0.7849, -0.4532, 0.4226), the T-093 direction) with
  **diffuse = 0.8 X and ambient = 0.2 X**, X the terrain lightmap colour under the object. Three launches: (D, A) = (0.3325, 0.0831),
  (0.5396, 0.1349), (0.6431, 0.1608) for R and G, every value A = D / 4. In the fourth launch the bot stood at
  (25.3198, -327.8601), lumel (262, 174), raw channels (25, 25, 21), and D = 164/255, 164/255, 137.6/255, A = 41/255, 41/255, 34.4/255:
  X = `U8(v5 * 255 / 31) / 255` = (205, 205, 172)/255, as stock `SceneObject::getLightingAmbientColor`
  (`vendor/tge14/$HWNDPARENT/engine/sim/sceneObject.cc:2096-2140`: lumel under the object's world-box centre, scale 255/31, lightmap
  cell `squareSize * 256 / 512` = 4). The lumel's red is bits 5-1 (as the blender reads it), not stock's bits 15-11.
- **Global ambient is zero.** The `glLightModelfv(GL_LIGHT_MODEL_AMBIENT)` at `bin:0x5ccdc5` was read as (0, 0, 0, 1) in every
  frame, so the light is `X * (0.2 + 0.8 max(N.L, 0))` with no other term.
- **Other objects differ.** Mission statics (`TSStatic`) and the scene shapes got the unscaled sun vector light (diffuse 0.5017,
  0.5017, 0.43, ambient 0.3, 0.3, 0.25: the stock vector case with attenuation 1); a shape lit like an interior got
  0.3 X diffuse and 0.7 X ambient with X = 0.5 (direction (0.577, 0.577, -0.577)). Only the first two matter to the port.
- **`GL_RGB_SCALE` at `bin:0x633b10` is not the 2.0.** That function is Synapse's rewrite of `TSShapeInstance::setupTexturing`
  (stock `ts/tsMesh.cc:350-377`: the 2.0 scale belongs to the detail-map unit, `DETAIL_MAP_MULTI_1`). It is entered from
  `bin:0x649cae` (and `bin:0x63d58d`) once per shape instance; `[bin:0x9bd2d0]` (the detail-map method, written at
  `bin:0x644b73`, `0x644c35`, `0x644c68`, `0x644c90`, `0x644d2e`) was 4, the plain method that sets no scale, in all 40 calls over
  four frames (bot, weapon and the other shapes in view), `[bin:0x9bd2cc]` (the environment-map method) 1 for the bot and the weapon.
  So T-093's `HYPOTHESIS` that this combiner gives shapes their factor 2 is refuted for the draws read.
- **The factor 2 is `GL_RGB_SCALE` 2.0 in unit 0's combiner at the draw (attempt 2, read from the running original).** With the
  port's light set to `X * (0.2 + 0.8 N.L)` and no factor, the original's pixels over the bot's body were 2.04, 2.00, 1.96, 1.90
  times the port's at T-028's two poses (`work/t-107/ratio-bins.txt`), which is the factor. Attempt 2 read it: a breakpoint at
  `bin:0x63a722` (the `glDrawElements` of the mesh renderer, `bin:0x63a5d0`) called the game's own GL getters (`glGetTexEnviv`
  `[0x902114]`, `glGetTexEnvfv` `[0x90210c]`, `glIsEnabled` `[0x9021d0]`, `glGetIntegerv` `[0x902098]`, `glGetFloatv` `[0x902088]`,
  `glGetMaterialfv` `[0x9020c8]`, `glGetTexLevelParameteriv` `[0x902140]`) on the first three draws of each shape per frame, frames 0 and
  1 (16 dumps: the bot, the cannon, two other shapes; `work/t-107/a2/capture.json`, `run.txt`). In every dump unit 0 (`GL_TEXTURE0`,
  also the active unit) is:

  | State                                                | Value read                                             |
  | ---------------------------------------------------- | ------------------------------------------------------ |
  | `GL_TEXTURE_ENV_MODE`                                | `GL_COMBINE` (0x8570)                                  |
  | `GL_COMBINE_RGB`                                     | `GL_MODULATE` (0x2100)                                 |
  | `GL_SOURCE0_RGB` / `GL_SOURCE1_RGB`                  | `GL_TEXTURE` (0x1702) / `GL_PREVIOUS` (0x8578)         |
  | `GL_OPERAND0_RGB` / `GL_OPERAND1_RGB`                | `GL_SRC_COLOR` (0x300) / `GL_SRC_COLOR`                |
  | `GL_RGB_SCALE`, `GL_ALPHA_SCALE`                     | 2.0, 1.0                                               |
  | texture 2D, internal format, size                    | enabled, `GL_RGB8` (0x8051), 256 x 256 (bot 512 x 512) |
  | `GL_COLOR_MATERIAL`, current colour                  | off, (1, 1, 1, 1)                                      |
  | material front ambient and diffuse, emission         | (1, 1, 1, 1), (0, 0, 0, 1)                             |
  | `GL_LIGHTING`, `GL_LIGHT0`, `GL_LIGHT_MODEL_AMBIENT` | on, on, (0, 0, 0, 1)                                   |
  | `GL_BLEND`, `GL_ALPHA_TEST`, `GL_FOG`                | off, off, off                                          |

  So the colour at the framebuffer is `clamp(2 * texel * lit vertex colour)`, the lit colour clamped per vertex (the independent
  review's brightness-bin test above is this). The setter: `bin:0x633b10` (Synapse's per-instance texture setup, whose tail the earlier
  attempt took only as far as its mode-5 branch) ends at `bin:0x6347bc` with `glTexEnvi(TEXTURE_ENV, MODE, GL_MODULATE)` on the
  active unit (it selects `[bin:0x9bd2e4]` + `GL_TEXTURE0` at `bin:0x6344dd`; the read shows unit 0 active, and the state read on unit 0 is the helper's) and then
  calls `bin:0x65c570` at `bin:0x6347d1` (thunk `bin:0x40d8e6`; its only caller). `bin:0x65c570` sets `GL_COMBINE`, `GL_COMBINE_RGB`
  `GL_MODULATE`, source 0 `GL_TEXTURE`, source 1 `GL_PREVIOUS` (both `GL_SRC_COLOR`), `GL_RGB_SCALE` = `[bin:0x71c7cc]`
  (= 2.0, bytes of the unpacked exe) at `bin:0x65c602` (`push 0x8573` at `bin:0x65c5f8`), and the alpha combine `GL_MODULATE` of
  texture and previous. Every shape instance goes through `bin:0x633b10` (mode 4 here, so its mode-5 and mode-6 branches do not
  run), so the scale applies to the bot, the cannon and every other shape alike. T-093's `HYPOTHESIS` (a Synapse combiner with scale
  2.0 gives shapes their factor) therefore holds, through `bin:0x65c570` and not the detail branch `bin:0x633c7f`. The material setter
  `bin:0x6366d0` (per primitive group) only touches the scale for unlit materials: `bin:0x636a85` sets it to 1.0 together with
  `glDisable(GL_LIGHTING)`; the lit materials read here keep 2.0.
  `GL_COMBINE_ALPHA` was not read (the first probe list used a wrong pname); the alpha is not used by the opaque draws read.

- **Environment map.** The bot and the weapon also run the environment-map unit (`[bin:0x9bd2cc]` = 1: sphere-map texgen and an
  interpolate against the base colour's alpha, `bin:0x63401d-0x634173`); the port draws no environment map. At the first three
  draws of each shape per frame, units 1 to 3 had `GL_TEXTURE_2D` disabled for the bot and the cannon (unit 1 had `GL_TEXTURE_GEN_S/T`
  enabled and a bound texture, 256 x 256 `GL_RGBA8`, but texturing off), so the environment map is not in those draws
  (`work/t-107/a2/capture.json`; later material groups of the same shape were not read). Over the bot's silhouette the port is within 2% of the original without it (below), so its
  effect is not visible at these poses.

**Port** (`apps/game/src/render-kit/stack/shape-light.ts`, `scene-lighting.ts` `dynamicShapeColor`, `node-materials.ts` kind `dynamic`,
`match-model.ts`): bot and weapon materials read the terrain lightmap's 5-bit lumels once (`applyTerrainLightmap`, decoded image),
take X at the object's world position per draw (`onObjectUpdate`), and light `clamp(SHAPE_TEXENV_RGB_SCALE * X * (0.2 + 0.8 max(N.L, 0)) * texel)` in the
encoded domain. Without a lightmap the sun's vector light is used. Statics and scene shapes keep T-093's model unchanged.

**Measured (mean RGB over the intersection of both silhouettes, `work/t-107/measure.py`):**

| Pose (camera)                                              | Surface    | Original          | Port              | Port / original   |
| ---------------------------------------------------------- | ---------- | ----------------- | ----------------- | ----------------- |
| 1 (`work/t-028/run/stop-6.png`, `port/pose1.png`)          | bot body   | 127.8 142.1 150.5 | 129.6 144.1 153.1 | 1.014 1.014 1.018 |
| 1                                                          | cannon     | 99 75 36          | 98.7 74.4 35.1    | 0.997 0.993 0.976 |
| 2 (`work/t-028/run3/a3b-fire-fire1.png`, `port/fire.png`)  | bot body   | 105.5 101.6 104.4 | 106.4 102.1 105.2 | 1.009 1.005 1.008 |
| 2                                                          | cannon     | 46.8 35.6 17.4    | 46.0 34.8 16.6    | 0.984 0.977 0.954 |
| T-093 reference camera (`sun-bot.png`, `port/statics.png`) | bone props | 233.4 231.0 221.2 | 222.1 220.5 211.1 | 0.952 0.955 0.954 |

Not modelled: the original eases an object's ground colour toward the target at 0.2 per 100 ms of virtual time
(`sceneObject.cc:2150-2170`), and tests the ground by a 100-unit ray (the port samples the lumel at the object's position without
the ray); both only matter for a moving bot. The original drew `Bot01Shape` at detail level 0 with intra detail 0.277 when the
light hooks ran (`[inst+0xb8]`, `[inst+0xbc]` at the setup call), where T-028's frame read said level 2: both are right, the shadow pass writes level 2 after the draw (T-108, `bot-weapon-rendering.md`).

**Provenance of the attempt-2 run** (`work/t-107/a2/capture2.py`, from `work/t-107/capture.py`; one failed launch on a script bug before any
read, `run-launch1-bug.txt`, one launch that produced `capture.json`): Proton GE-Proton10-34, the prefix `work/t-054/proton-prefix`, `flock
work/.proton.lock`, own Xvfb `:152`, a per-run copy of the game folder `work/t-107/a2/game` (the exe SHA-256 `18a1eb2e...`). Writes to the
original: (1) the heap buffer and the console script `action-1.txt` that equips the cannon (Con::evaluate, as T-028/T-107 attempt 1);
(2) a 1024-byte scratch buffer from the engine's return-buffer allocator `bin:0x40f817` at 0x1d46830, written by the GL getters; (3) a
`glActiveTextureARB` call per unit that was not active, restoring the active unit (0x84c0) after each dump. The state reads are
GL getters only; no code or data was patched.

## Interior layouts (T-229 attempt 4)

`metalworld_2_d9ae051.ml` (419,989 bytes: mission, terrain, 5 interiors) and `deadcolony_561bd144.ml` (1,543,863 bytes: mission, terrain, 8 interiors) hold interior chunks. Layout, walked to the last
byte of both files with `work/t-229/mlwalk.py` (shape per stock `sceneLighting.cc:263-336` `PersistInfo`, `:339-352` `PersistChunk`, `:380-470` `InteriorChunk`, reference only): `u32` version 16, `u32` count `n`,
then per chunk `u32` type (0 mission, 1 interior, 2 terrain) and `u32` CRC. Mission: nothing more. Terrain (always chunk 1): a PNG with no length field, ended by `IEND`. Interior: `u32` mini-chunk size,
`u32` c and c detail-lightmap counts, `u32` i and i indices, `u32` l and l PNG lightmaps, `u32` z and z bytes (zipped vertex-light block).

`asset-pack lighting` (`tooling/asset-pack/src/lighting.rs`) now takes `n >= 2` with chunk 1 of type 2 and chunks 2..n of type 1, ends the terrain PNG at its `IEND`, skips each interior by the sizes above
and requires the file to end exactly at the last chunk; an unknown type, a cut chunk, a count mismatch or a trailing byte is an error. Interior lightmaps and vertex colours are **not decoded** (T-012). The
terrain decode is unchanged.

Results: the full caches decode to output `cmp`-equal to the live bitmaps (`work/t-229/<stem>/original-terrain.rgb5551`; metalworld_2 `be71209e...4e49`, deadcolony `de694144...fd0e`), and `_light.webp`
from the full caches is byte-identical to the one made from the derived two-chunk copy (`work/t-229/before-webp.sha`, all seven maps unchanged). The unit test `real_caches_equal_the_live_bitmaps` repeats the
`cmp` for all seven caches (and the two derived copies) and prints `SKIP` lines when `work/t-229` is absent.

## Interior lighting (T-270)

**Read** (`bin:0x5d64a0`, `InteriorChunk::read`, vtable `0x743cec`; chunk created by `bin:0x5d83f0` case 1, `0x5d63d0`): after type and CRC (`bin:0x5d0e90`), with `DAT_009b2a99` (vertex lighting) false: mini-chunk size, detail-level lit-page counts, page indices, page count and that many RGB8 PNGs, then the zipped vertex-colour block (alarm flag, per-detail vertex counts, colours). Same layout as stock `sceneLighting.cc:377-490`; the vertex-colour renderers (`bin:0x597be0`, `0x598140`) are the other path.

**Apply** (`bin:0x5d6c10`, `InteriorProxy::setPersistInfo`): checks the chunk's detail count and each page's size against the interior's own pages, duplicates the base page of every listed index and writes `dest = base + diff` per byte (three bytes per texel, wrapping), for all detail levels; unlisted pages keep the base. The chunk CRC is the `.dif` file's CRC-32 with initial value `0xFFFFFFFF` and no final complement (`platform.dif` 0xeb31528e, `pier.dif` 0x1ed46525, `bda/bdb/bdc/bdd` match the deadcolony chunks). Chunk order is the mission file's `InteriorInstance` order (CRC sequences A,B,A,B,A on metalworld_2 and A,D,C,A,C,A,B,B on deadcolony; which of two equal-CRC instances holds which diff is `HYPOTHESIS`, file order).

**DIF pages (T-012 `HYPOTHESIS` settled).** The `.dif`'s own pages (256x256 or 128x256 RGB8, about 850 bytes as PNG) are the unlit base: zero at lit texels, with `(0,255,0)` or `(255,0,255)` as the unused-texel fill. The light is entirely in the `.ml` diff: instance texel = base + diff (named lumels: `metalworld_2` instance 0 page 0 texel (10, 20) = (51, 64, 51); page 1 texel (128, 200) = (255, 0, 255), the fill with a zero diff; `asset-pack` test `named_lumels_of_the_real_cache`).

**Bind** (`bin:0x598aa0`, stock `renderARB`): page of surface `s` is `mNormalLMapIndices[s]` of the instance's handle; unit 0 (lightmap) `GL_REPLACE`, unit 1 (base) modulate, then `bin:0x65c1d0` sets unit 1 to `GL_COMBINE`, `GL_MODULATE` of texture and previous, `GL_RGB_SCALE` = `*(float*)0x71c7cc` = 2.0, alpha replace; blend `GL_ONE`/`GL_ZERO`, colour (1, 1, 1, 1); `bin:0x65c430` resets the scale to 1.0 afterwards. So the colour is `2 * base * lightmap` on 8-bit encoded values, saturated. Lightmap coordinate: `(planeX . p + dX, planeY . p + dY)` over `mLMTexGenEQs[surface]` (stock `readLMapTexGen`: axis pair, two log2 scales, two offsets), a fraction of the page (stock `rebuildVertexColors` asserts it keeps half a texel inside); all points of all surfaces of the seven `.dif` files land inside their pages (`packages/dif/tests/assets.rs`). Fog on interiors: after the lightmap pass `bin:0x598aa0` draws the polygons again with the fog texture (`getFogTexture`), blend `GL_SRC_ALPHA`/`GL_ONE_MINUS_SRC_ALPHA`, colour = the fog colour, texture coordinates per vertex of the interior's points (`sgFogTexCoords`); attempt 2 ports it, see "Interior fog and base mips" below.

**Port.** `asset-pack interior-lighting` decodes the chunks (`tooling/asset-pack/src/interior_lighting.rs`), checks CRC, counts, sizes and the mini-chunk size, rebuilds the instance pages and stacks the pages of detail level 0 into one atlas (`botzin_dif::atlas_layout`: top to bottom, left aligned) written lossless as `<map>_interior<k>_lm.webp`; `dif-to-gltf` writes `TEXCOORD_1` with the atlas coordinates (`Interior::lightmap_coordinate`). The renderer (`interior-materials.ts`) multiplies the encoded base colour by the raw atlas and 2.0 and decodes the product.

**Trap found.** Materials of instances that share a model share a node cache key, and three.js clones the texture binding from the first build, so every instance sampled the first instance's atlas (bright `(0,255,0)` fill lines on faces whose own chart was fine). Each instance's material now has `customProgramCacheKey()` from its atlas id.

### Interior fog and base mips (T-270 attempt 2)

**What was missing.** (1) _Base texture mips._ The original's base bitmaps are byte bitmaps whose mip levels are box-averaged in bytes (stock `extrudeMipLevels`), and the fixed-function pipeline multiplies those bytes. A glTF colour texture is sRGB, so three.js's hardware mip chain averages in linear light and the far deck read about 25 % too bright with less contrast (metalworld_2 `platform-pier`, rows 430 to 470: port 134/142/109 against the original 100/105/79). The renderer now samples a byte-domain copy of the base (`rawBaseTexture`, `NoColorSpace`, same image, mip chain generated in bytes): the same rows read 99/106/78. (2) _The fog pass._ The original draws every interior twice: the lightmap pass, then the fog pass (`bin:0x598aa0`, `DAT_009495ff` true): vertex pointer = the interior's points, texture unit 0 the scene's 64x64 fog texture (`getFogTexture`) with per-vertex `(u, v)` (`DAT_00949618`), `GL_REPLACE`, blend `GL_SRC_ALPHA`/`GL_ONE_MINUS_SRC_ALPHA`. The scene fog the port applied to interiors before (a per-fragment distance ramp) is not what that draws.

**Which fog renderer.** `Interior::render` (`bin:0x59ab30`) picks the fog-coordinate renderer `bin:0x599660` when `bin:0x576350` is true (`DAT_009b0d3a` fog-coord extension, `DAT_009b0d74` pref off, `DAT_009495fe` clear) and the texture renderer `bin:0x598aa0` otherwise. The frames of the original show the texture renderer (`HYPOTHESIS`: the capture machine's driver path did not enable the extension; on a machine that did, `bin:0x579220` would write one `getHazeAndFog` per vertex into the point's `w` and `bin:0x597a30` would set linear `GL_FOG` 0..1 on the fog coordinate). The evidence: on the near deck the original has a flat haze of about 0.1 (the darkest grating texels read `(13, 23, 13)`, which is the fog colour `(102, 179, 102)` times 0.127, where the base texels are black and the lightmap multiplies them to 0), which a per-fragment distance model cannot give for 4 to 9 m (it gives 0.04 to 0.09 and rising).

**The texture** (`bin:0x5cd890`, stock `SceneGraph::buildFogTexture`, `sceneGraph.cc:216-285`): 64 columns, column `i` at the distance `visible * (1 - (i + 0.5) / 64)` (u = 0 is the visible distance, u = 1 the camera); 64 rows over the terrain's root square (`mHeightOffset` = minimum height, range `max(max - min, 5)`), row `j` the camera-relative height `minHeight + (j + 0.5) * step - cameraZ`. Byte = `trunc((fog + haze) * 255)` clamped to 255, `haze = getHaze(distance)` (`bin:0x5cd630`) and `fog` the volume term `getFog(dist0, ht)` (`bin:0x5df840`) at the first column, multiplied by the ratio of successive distances per column (so linear in distance). The handle clamps to the edge: for metalworld_2 the terrain spans 0 to 18.25 and the deck sits at 51.5, so every deck vertex has v past the last row (camera-relative height -34.7): the nearest column (9.375 m) holds `trunc(255 * 0.0666)` = 17, and u past 1 (depth under 9.4 m) clamps to it. That is the flat haze.

**The coordinates** (`bin:0x579220`, stock `Interior::setupActivePolyList` with `interiorInstance.cc:815-884` as the caller `bin:0x58d660`): `u = (visible * 1.0 - (depth + boxDistance)) * invVisible` with `depth = p . n / scale - n . closest` (no absolute value in this branch; `DAT_00903188` = 1.0f), `v = (worldZ - heightOffset) * invHeightRange`; `closest` = the interior's box point nearest the camera (`bin:0x4c04f0`, a clamp), `n` the unit vector from the camera to it scaled by the object scale, or inside the box `osCamVector`: column 1 of `state->mModelview` (rows right, forward, up in Torque's axes: `precipitation.cc:872` reads rows 0 and 2 as right and up) moved to object space and scaled. That column is not the view direction (it is `(right.y, forward.y, up.y)`); the port reproduces it (`interior-fog.ts`). The pass is skipped unless a box corner has haze above `bin:0x728100` (`DAT_009495ff`). The port builds the texture on the CPU when the camera height changes (`buildFogTexels`, tests with hand-worked bytes) and samples it per fragment with the vertex `(u, v)` interpolated.

**Result** (metalworld_2 `platform-pier`, left band, port before the fog pass / after, original): rows 590 to 630: 74/73/52 and 62/64/46 before, 74/76/54 and 63/67/48 after, 77/84/58 and 67/75/52 original. A residual of about 4 on every channel near the camera remains (`HYPOTHESIS`: lightmap or base rounding; not the fog, which adds only to green).

**Not found.** No environment map pass is active: it needs `MaterialPropertyMap` entries (`interior.cc:375-395`), and no script of the game calls `addMaterialMapping` (`docs/research/footprints.md`), so `mValidEnvironMaps` is 0 (`bin:0x579220` `DAT_0094960c`). The zipped vertex-colour block is read by the vertex-colour renderers only (`bin:0x597be0`, `0x598140`, `DAT_009b2a99`). `IRO_RenderDynamicLights` (`bin:0x58d660`) draws lights in range; whether any reaches the deck was not checked (`HYPOTHESIS`: none, the deck pixels match without one).

## Shapes standing on an interior (T-288)

**Rule** (stock `SceneObject::getLightingAmbientColor` / `installLights`, `vendor/tge14/$HWNDPARENT/engine/sim/sceneObject.cc:1822-1870`, `:1884-2090`, reference only): the shape's world-box centre casts a ray 100 units down at interiors and terrain; on an interior face the colour X is the instance's per-vertex colour (`getVertexColorsNormal(0)`, indexed by winding-list entry `windingStart + k`) interpolated over the triangle under the hit (box-mapped planar interpolation, clamped to 0..1); the shape then gets one ambient light (travel (0.57735, 0.57735, -0.57735), diffuse 0.3 X, ambient 0.7 X) with the vector lights off. The terrain case is the lumel of T-107 (0.8 X diffuse, 0.2 X ambient, Synapse's variant). T-107 read 0.3 X / 0.7 X and that direction from the running original for a shape lit like an interior.

**Binary evidence.** `bin:0x5d6c10` (`InteriorProxy::setPersistInfo`, Ghidra decompile) copies the persisted vertex-colour block to the instance for every detail level (`memcpy` of `count * 4` bytes from the chunk's `+0x48` vector into the instance's vector at `+0x2a0`, and the alarm vector at `+0x2ac` from `+0x54` when the chunk's `+0x30` alarm flag is set), before and whatever the lightmap branch (`DAT_009b2a99`) does. `bin:0x5cc680` installs the light (type 3 takes the vector-light branch). **Not found (`HYPOTHESIS`):** the binary's own `getLightingAmbientColor` (the 100-unit cast, the interior branch) and `installLights`: the Synapse build reaches them through vtables, the constants 0.57735, 0.3 and 0.7 are pooled data whose xrefs are unrelated code (`0x4da460`, `0x4be6e0`, `0x612d80`, `0x55d3a0`), and `0x5cc680`'s only caller is the thunk `0x409462` called from `0x5ccd10` and `0x5ccd40`, both reached through a vtable. The interior branch rests on stock and on T-107's observed 0.3 X / 0.7 X.

**Data.** The `.ml` interior chunk's vertex-light block is a **raw deflate** stream (`ZipSubWStream`; a zlib decoder refuses it): `u32` alarm flag, `u32` detail count, per-detail counts, per detail the four-byte colours (and the alarm colours when flagged). Detail 0 has one colour per winding-list entry of the `.dif`'s detail 0 (deadcolony `bda.dif` 18648; first colours (26, 26, 26) x3, (74, 74, 71)). `asset-pack interior-lighting` writes `<map>_interior<k>_vc.bin` (RGB bytes), `dif-to-gltf` writes `_WINDING` (the winding-list index of each vertex).

**Port.** `interior-ambient.ts` (`castDown`, `interpolateVertexColor`, `interiorLightChannel`, `terrainHeightAt`, `createInteriorProbe`), `scene-lighting.ts` (`setInteriorProbe`, the dynamic shape colour), `match-interiors.ts` (loads the colours, keeps the meshes), `match-engine.ts` (builds the probe). The terrain wins when its height under the shape is above the interior hit.

**Attempt 2: the binary's `installLights` (T-288).** The Lighting Pack pref `$pref::OpenGL::sgDynamicDTSVectorLighting` (string `bin:0x743824`, flag byte `bin:0xa0af00`; the 3 passed to `addVariable` is the console type, not the value: the byte is 0 and `prefs.cs` sets `"0"`, so the pref has no effect here, T-288 validator) leads to two install routines:

| Routine        | Light                                                                                                                                                                                                                                                                                                                                                                                                                      | Where it is installed                                                                                                                              |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bin:0x65bbb0` | colour X from the object's vtable `+0xd4` (`getLightingAmbientColor`); type-3 light, diffuse `0.8 X` (double `bin:0x7278b8`), ambient `0.2 X` (`bin:0x728c88`), direction from the light manager (call `bin:0x401898`); no interior branch. When the object's `+0x94 == 1` and the pref flag is set it instead stores `clamp((R+G+B)/3, 0, 1)` (`bin:0x7221c0` = 3.0) at the light manager's `+0x18` and installs no light | vtable slot 51 through the thunk `bin:0x402b80` in 52 vtables (every ShapeBase-family vtable of 117 to 123 entries, and the small base-class ones) |
| `bin:0x65eb70` | the stock ambient light: direction (0.57735, 0.57735, -0.57735) (`bin:0x749574`, `bin:0x72c7c4`), diffuse 0.3 (`bin:0x723008`), ambient 0.7 (`bin:0x749568`), only when the colour sum exceeds 0.01 (`bin:0x721900`); also the Synapse colour override (`+0x2aa..+0x2b8`) copied to the shader uniform `bin:0x907a0c`                                                                                                      | slot 51 through `bin:0x40277f` in two vtables only (`bin:0x72b514`, `bin:0x72e324`, constructed at `bin:0x4e0e49`, `bin:0x4f8ec8`)                 |

Slot 51 is the same index in both. Attempt 1 ported the second routine's constants (0.7 / 0.3 and the fixed direction, from stock and T-107's read of "a shape lit like an interior") for a Player, which gave a light factor of about 0.85 against the original's about 0.53. The Player family goes through the first, which has no interior case: an interior only changes X (the vertex colour under the shape, 0.498 at the bda spawn). The light is the terrain formula `X * (0.2 + 0.8 max(N.L, 0))` with the sun direction, and the combiner scale 2 applies as for every shape. Ported: `scene-lighting.ts` now uses `fromGround` for an interior hit as well; the interior constants and direction were removed from `interior-ambient.ts`. `HYPOTHESIS`: which two classes own `bin:0x65eb70` (not named; they are not the ShapeBase family).

### Interior fog: the fog-coordinate path is the one the original runs (T-287)

A read of the running original (Proton, `work/t-287/run.py`, breakpoints at `bin:0x579508` and `0x57a103` of `Interior::setupActivePolyList`, three frames, `work/t-287/original/run/probe.json`, `points0.bin`, deadcolony `bda-spawn`) overturns the T-270 renderer choice. For the bda instance holding the camera: `rPoint` (-33.499, 5.475, 26.574) in the interior's units, box (-72.25, -40.25, -12) to (48.25, 32.25, 28.75), scale (0.5, 0.5, 0.5), `osCamVector` (-0.99749, 0.07074, 0) (so the port's column-1 mapping is right), `osZVec` (0, 0, 0.5), camera z 143.4619, `DAT_009b28ec` fields: `+0xa4` 800, `+0xc` 0.00125, `+0x14` (height offset) 65.25, `+0x18` 0.003925 (range 254.75). The points' `w` holds a haze (0.0696 at depth 48.4, 0.1087 at 62.4) and the `(u, v)` array holds stale data: `bin:0x576350` was true, so `bin:0x579220` took the fog-coordinate branch (`getHazeAndFog(|p . n/s + d| + boxDistance, z - cameraZ)` per vertex, with the `abs`), and the fog-coordinate renderer `bin:0x599660` draws it. The earlier "texture renderer" `HYPOTHESIS` came from the metalworld_2 near deck, whose flat haze a linear interpolation of vertex haze also gives. `vertexHaze` (`interior-fog.ts`) reproduces the four stored `w` to 3 decimals (test). The port now follows `'fogCoord'` (default; the texture path stays behind the `path` argument). With scale 0.5 the stock `p . n / scale` makes the distance four times the world displacement along `n`, and `abs` makes points ahead of the camera (negative along `osCamVector`) hazy: the flat 0.2 over the floor.

Result (deadcolony `bda-spawn`, bot unmasked, cell 50, bound 13): failing cells 92 to 45; the floor -12 to -1 per channel. Not fixed: the sky (-10 to -16) and the left far wall (-11 to -17), one smooth gradient over both (T-289). Other frames: metalworld_2 platform-pier 6 to 6, platform-far PASS, dirigible-sky 58 to 58, deadcolony bdd-flare PASS, bdb-lightning 6 to 0, rocks-terrain 82 to 17. The box was also taken in world space before (`Box3.setFromObject`); `interiorBox` now works in the root's frame.
