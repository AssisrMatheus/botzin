# Reference captures: water, refraction, transparents and the post-processing chain

> **Status:** Built (research notes, 2026-11-09/10). Evidence paths under `work/` are local, git-ignored exports; see [`index.md`](index.md) for how to regenerate them.

Scope: technique study of the RenderDoc exports under `work/modern-rendering/rd/out/` (rules in
`work/modern-rendering/rd/BRIEF-common.md`). No shader text is reproduced; shader behaviour is described in prose
and cited as `shaders/<file>.txt:<lines>`. Shader file names are the ones in `frame3532/shaders/` unless a frame
is named; the same shader appears under another id in every other frame, and row S-MATCH says how the identity
was established. All paths are relative to `work/modern-rendering/rd/out/` unless they start with `work/`.

GPU times are RenderDoc per-event durations on replay (RTX 3070). They are indicative: sub-0.01 ms numbers and the
split between neighbouring passes are not reliable; sums over a feature are usable for ranking.

## Sources register

| Key        | Frame                                 | Pass / EID                                                                                                     | File                                                                                                                     | What it is                                                                   | Used for                                                                 |
| ---------- | ------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| S-BRIEF    | all                                   | -                                                                                                              | `work/modern-rendering/rd/BRIEF-common.md`                                                                               | Common brief                                                                 | Rules, first reading to confirm or correct                               |
| S-P3532    | frame3532                             | p0-p106                                                                                                        | `frame3532/passes.json`, `frame3532/frame.md`                                                                            | Pass table, bindings, timings                                                | Pass order, targets, cost                                                |
| S-P14144   | frame14144                            | p0-p95                                                                                                         | `frame14144/passes.json`, `frame14144/frame.md`                                                                          | Pass table                                                                   | Water in the canal frame, cost                                           |
| S-P79782   | frame79782                            | p0-p100                                                                                                        | `frame79782/passes.json`, `frame79782/frame.md`                                                                          | Pass table                                                                   | Water in the harbour frame, cost                                         |
| S-P245819  | frame245819                           | p75-p107                                                                                                       | `frame245819/passes.json`                                                                                                | Pass table                                                                   | Post chain compared on a 4th frame                                       |
| S-P14486   | frame14486                            | p64-p94                                                                                                        | `frame14486/passes.json`, `frame14486/frame.md`                                                                          | Pass table                                                                   | Post chain compared on a 5th frame (underwater variant of the glow draw) |
| S-MATCH    | all five                              | post and water passes                                                                                          | `work/modern-rendering/rd/scratch-wpa/match.py` (my script)                                                              | Hash of each shader file without its header comments, compared across frames | Proving that two frames run the same shader                              |
| S-WVS      | frame3532                             | p69 (EID 7396)                                                                                                 | `shaders/vs_376788.txt`                                                                                                  | Water vertex shader, quadtree patches                                        | Mesh, displacement, flow, depth attenuation                              |
| S-WVS2     | frame14144                            | p61 (EID 9326)                                                                                                 | `frame14144/shaders/vs_207141.txt`                                                                                       | Second water vertex shader (plain mesh)                                      | Canal water mesh variant                                                 |
| S-WPS      | frame3532                             | p69 (EID 7396)                                                                                                 | `shaders/ps_376804.txt`                                                                                                  | Water G-buffer pixel shader                                                  | Normals, foam, G-buffer layout                                           |
| S-SSR      | frame3532                             | p70 (EID 7410)                                                                                                 | `shaders/cs_371520.txt`                                                                                                  | Compute: reflection rays written into a cube                                 | Reflection method, ray march                                             |
| S-CUBEMIP  | frame3532                             | p70 (EID 7424-7520)                                                                                            | `shaders/cs_366339.txt`                                                                                                  | Compute: cube mip chain                                                      | Reflection pre-filter                                                    |
| S-WCOMP    | frame3532                             | p71 (EID 7543)                                                                                                 | `shaders/ps_376189.txt`                                                                                                  | Full-screen water shading                                                    | Refraction, absorption, Fresnel, glint, shore fade                       |
| S-FFT      | frame3532                             | p2 (EID 398-455)                                                                                               | `shaders/cs_366413.txt`, `cs_366474.txt`, `cs_366623.txt`, `cs_366701.txt`                                               | Wave spectrum, FFT, assembly, mips                                           | How waves are animated                                                   |
| S-RIPPLE   | frame3532                             | p33-p34 (EID 4011, 4022)                                                                                       | `shaders/ps_376138.txt`                                                                                                  | Interaction ripple simulation step                                           | Local ripples                                                            |
| S-LIQ1     | frame3532                             | p64 (EID 7337)                                                                                                 | `shaders/ps_530430.txt`                                                                                                  | Older liquid shader, depth tint pre-draw                                     | Scene copy use, depth fade                                               |
| S-LIQ2     | frame3532                             | p66 (EID 7361)                                                                                                 | `shaders/ps_530433.txt`                                                                                                  | Older liquid shader, surface draw                                            | Reflection from blurred scene, refraction, shore, foam                   |
| S-BLUR1    | frame3532                             | p53 (EID 6902)                                                                                                 | `shaders/ps_363143.txt`                                                                                                  | Scene to 512x512                                                             | Blur chain                                                               |
| S-BLUR2    | frame3532                             | p54-p57 (EID 6918-6969)                                                                                        | `shaders/ps_376148.txt`                                                                                                  | 4-tap box, ping-pong                                                         | Blur chain                                                               |
| S-PART     | frame3532                             | p72 (EID 7592)                                                                                                 | `shaders/ps_376923.txt`                                                                                                  | Particle pixel shader                                                        | Soft particles, dither fade                                              |
| S-SHAFT1   | frame3532                             | p73 (EID 8057)                                                                                                 | `shaders/ps_369450.txt`                                                                                                  | Depth to 512x512 R32F mask                                                   | "Exposure?" question                                                     |
| S-SHAFT2   | frame3532                             | p74-p76 (EID 8072-8106)                                                                                        | `shaders/ps_369441.txt`                                                                                                  | 8-tap radial blur                                                            | "Exposure?" question                                                     |
| S-BLOOM1   | frame3532                             | p77 (EID 8121)                                                                                                 | `shaders/ps_370175.txt`                                                                                                  | Bloom pre-filter                                                             | Threshold curve                                                          |
| S-BLOOM2   | frame3532                             | p78-p83 (EID 8136-8201)                                                                                        | `shaders/ps_370189.txt`                                                                                                  | Bloom down-sample                                                            | Kernel                                                                   |
| S-BLOOM3   | frame3532                             | p84-p89 (EID 8220-8305)                                                                                        | `shaders/ps_370169.txt`                                                                                                  | Bloom up-sample                                                              | Kernel, blend                                                            |
| S-TONE     | frame3532                             | p90 (EID 8321)                                                                                                 | `shaders/ps_370152.txt`                                                                                                  | Bloom composite, exposure, saturation, tone curve                            | Tone mapping                                                             |
| S-LUT      | frame3532                             | p92 (EID 8346, 8351)                                                                                           | `shaders/ps_370090.txt`, `ps_370103.txt` (same body)                                                                     | Colour LUT lookup                                                            | Grading                                                                  |
| S-LUTMIX   | frame79782                            | p2 (EID 498)                                                                                                   | `frame79782/shaders/ps_2116.txt`                                                                                         | Blend of two LUT strips                                                      | Grading                                                                  |
| S-FXAA     | frame3532                             | p94 (EID 8373)                                                                                                 | `shaders/ps_370180.txt`                                                                                                  | Post AA                                                                      | Anti-aliasing                                                            |
| S-EASU     | frame3532                             | p95 (EID 8389)                                                                                                 | `shaders/ps_363859.txt`                                                                                                  | Spatial up-scale                                                             | Upscaling                                                                |
| S-RCAS     | frame3532                             | p96 (EID 8404)                                                                                                 | `shaders/ps_363514.txt`                                                                                                  | Sharpen                                                                      | Upscaling                                                                |
| S-GLOW1    | frame3532                             | p97 (EID 8420)                                                                                                 | `shaders/ps_370005.txt`                                                                                                  | 4-tap down-sample to quarter size                                            | Quarter-size passes                                                      |
| S-GLOW2    | frame3532                             | p98-p99 (EID 8435, 8452)                                                                                       | `shaders/ps_370003.txt`                                                                                                  | 4-tap separable blur                                                         | Quarter-size passes                                                      |
| S-GLOW3    | frame3532                             | p100 first draw (EID 8472)                                                                                     | `shaders/ps_370015.txt`                                                                                                  | Glow composite                                                               | Quarter-size passes                                                      |
| S-GLOW3U   | frame14486                            | p91 first draw (EID 11576)                                                                                     | `frame14486/shaders/ps_3504.txt`                                                                                         | Underwater variant of the glow composite                                     | Quarter-size passes                                                      |
| S-FINAL    | frame3532                             | p101 (EID 9210)                                                                                                | `shaders/ps_362868.txt`                                                                                                  | Final conversion to BGRA8                                                    | Order of UI and gamma                                                    |
| S-CB3532   | frame3532                             | EID 6902, 7396, 7410, 7424, 8057, 8072, 8121, 8136, 8149, 8220, 8321, 8346, 8351, 8373, 8389, 8404, 8472, 9210 | `frame3532/cb/e<eid>_<stage>_<n>.txt`                                                                                    | Constant blocks (dumped as raw 32-bit words; I read them as floats)          | Thresholds, exposure, curve table, FSR constants                         |
| S-CB79782  | frame79782                            | EID 498, 9438, 10015, 10030, 10079, 10094, 10178, 10279, 10304, 10309, 10331, 10347, 10362, 10430, 11494       | `frame79782/cb/`                                                                                                         | Constant blocks                                                              | Same values on a second frame                                            |
| S-CB14144  | frame14144                            | EID 9341, 9953, 9968, 10017, 10217, 10242, 10247, 10285, 10300, 10368, 11432                                   | `frame14144/cb/`                                                                                                         | Constant blocks                                                              | Same values on a third frame                                             |
| S-XML      | frame3532, 14144, 79782, 13744, 11769 | whole command stream                                                                                           | `work/modern-rendering/xml/<frame>.xml`, summarised by `work/modern-rendering/rd/scratch-wpa/vrs.py` (my script)         | RenderDoc XML export of the capture                                          | Shading-rate calls and attachments                                       |
| S-IMG3532  | frame3532                             | p52-p101                                                                                                       | `frame3532/sheets/wpa_water.jpg` (contact sheet of `targets/p052, p057, p062, p064, p066, p069 rt0-3, p071, p072, p101`) | Target images                                                                | Water G-buffer is empty here; blur chain content                         |
| S-IMG14144 | frame14144                            | p53-p93                                                                                                        | `frame14144/sheets/wpa_water.jpg` (`targets/p053, p057, p061 rt0-3, p063, p064, p082, p084, p086, p093`)                 | Target images                                                                | Canal: what each water pass adds                                         |
| S-IMG79782 | frame79782                            | p56-p95                                                                                                        | `frame79782/sheets/wpa_water.jpg` (`targets/p056, p059, p063 rt0-3, p065, p066, p084, p086, p088, p095`)                 | Target images                                                                | Harbour: foam band, glint                                                |

## Frame layout (the part in scope)

Render size 2720x1288, output 2968x1406 in all five frames (S-P3532, S-P14144, S-P79782, S-P245819, S-P14486). Every
colour and depth target in every frame has one sample (`samples=1` is the only value in all five `frame.md` files).

Order after the opaque pass, with frame3532 pass numbers (frame14144 / frame79782 in brackets):

1. Opaque forward pass into RGBA16F + D32S8: p52 (p53 / p56).
2. Scene blur chain 512x512, only when an older-style liquid surface is visible: p53-p57 (absent / absent).
3. Volumetric fog applied full screen: p62 (first draw of p57 / of p59).
4. Scene colour copy, older liquid draws: p63-p66 (absent / absent).
5. Scene colour copy, depth copy, water G-buffer: p65, p67, p69 (p58, p59, p61 / p60, p61, p63).
6. Reflection compute and cube mips: p70 (p62 / p64).
7. Full-screen water shading into the scene target: p71 (p63 / p65).
8. Transparents and particles: p72 (p64 / p66).
9. Sun-shaft mask, 512x512 R32F: p73-p76 (p65-p68 / p67-p70).
10. Bloom: p77-p89 (p69-p81 / p71-p83).
11. Bloom composite + exposure + tone curve: p90 (p82 / p84).
12. Colour LUT: p91-p92 (p83-p84 / p85-p86).
13. FXAA: p93-p94 (p85-p86 / p87-p88).
14. Up-scale to 2968x1406, sharpen: p95, p96 (p87, p88 / p89, p90).
15. Quarter-size blur and glow composite, then UI on top: p97-p100 (p89-p92 / p91-p94).
16. Final conversion to BGRA8, blit to the swap chain: p101, p103 (p93, p94 / p95, p97).

The shaders of steps 5-7 and 9-16 are the same files in frame3532, frame14144, frame79782, frame245819 and
frame14486 (S-MATCH: every post pass hashes to the frame3532 shader; the only exception is the first draw of the UI
pass in the underwater frame, S-GLOW3U).

## 1. Water reflection

### There is no planar reflection

Neither frame14144 nor frame79782 renders the scene a second time. Between the depth pre-pass and the opaque pass
the only scene-like renders are the four shadow cascades and the 87x87 sky cube (frame14144 p34, p37-p48; frame79782
p36, p40-p53; S-P14144, S-P79782). The 2048x2048 RGBA16F target in frame3532 p37 (EID 4046-4053) receives only the two
sky draws (224 triangles) that are also drawn into each face of the sky cube (same shader pair in p37 and p38-p48,
S-P3532); it is read only by the older liquid shader in p66 (cookie 113574 in `frame3532/frame.md` pass 66). It is a
sky map for that shader, not a mirror of the scene, and it does not exist in the two water frames.

### What the water is

Water is deferred. It is drawn in its own pass with four targets, after the fog pass and before transparents:

- frame14144 p61 (EID 9318-9326): 2 draws, 47,722 triangles, 0.276 ms. frame79782 p63 (EID 9416-9423): 2 draws,
  143,538 triangles, 0.455 ms. frame3532 p69 (EID 7396): 1 draw, 88,678 triangles, 0.308 ms, fully hidden behind the
  scene (all four targets are black in S-IMG3532): the one "88k-triangle draw with four targets" of the brief is
  this water mesh, occluded.
- Targets, all 2720x1288, blending off: R32F view depth of the water surface; RGBA16F with (material id and flags,
  vertical wave displacement, accumulated second moments used as foam/roughness input); RGBA16F foam colour and
  alpha; RGBA16F with the summed wave slope in xy and slope variance terms in zw (`ps_376804.txt:1156-1185`).
- Depth: the scene depth buffer is copied to a second D32S8 (frame3532 p67, frame14144 p59, frame79782 p61) and the
  water draws against that copy, so water is depth-tested against the scene without writing the scene's depth.

The mesh is an instanced quadtree of quads. The vertex shader takes a per-instance record (tile index, a level of
0-15, a Morton-coded cell position, four edge flags that move a corner to stitch to a coarser neighbour) and builds
the four corners from the vertex index (`vs_376788.txt:132-340`). One patch cell is 1/36 of a tile at level 0. A
second, shorter vertex shader draws authored water meshes into the same G-buffer with the same pixel shader
(frame14144 p61 second draw, `frame14144/shaders/vs_207141.txt`, 336 lines against 717; S-MATCH shows its pixel shader
is the frame3532 one).

### Reflection: screen-space rays, stored in a cube indexed by reflection direction, sky cube as fallback

One compute pass makes the reflection for the whole frame (frame3532 p70 EID 7410; frame14144 p62 EID 9341;
frame79782 p64 EID 9438; `cs_371520.txt`). It writes mip 0 of an RGBA16F cube of 703x703 per face with 10 mips. It
reads the water G-buffer (depth, id, slopes), the scene colour copy, the 12-mip R16G16F depth pyramid of the
pre-pass (frame3532 p8) and the 87x87 sky cube.

What it does, per cube texel (dispatch 88x88x6):

1. Take the texel's direction, rotate it into view space and project it to the screen
   (`cs_371520.txt:113-225`). The cube is used here as a set of sample directions over the view, not as a mirror.
2. If the direction is off screen, keep the texel's colour from the previous frame and set its alpha to 0
   (`:229-245`). If it is on screen but that pixel has no water (depth 0), do nothing (`:249-253`).
3. Otherwise rebuild the water point's view position from the R32F depth, build the normal from the stored slope
   (normalise of (-sx, -sy, 1), rotated to view space) and reflect the view ray (`:272-343`).
4. Rotate the reflected ray to the cube's frame, find its face and texel (`:359-430`), and sample the sky cube in
   that direction as the fallback colour; a material flag (bit 7 of the id) turns the sky fallback off (`:424-443`).
5. If screen-space reflection is on (a constant, 1.0 in all three frames: `frame3532/cb/e7410_cs_1.txt` element 36,
   same in S-CB14144, S-CB79782) and the ray points upward, march the ray in screen space (`:468-671`):
   - Start 5 units along the ray from the surface; the ray end is where it reaches view depth 200,000 (`:473-483`).
   - Hierarchical march over the min/max depth pyramid. It starts at the coarsest mip (`:468-472`), each step moves
     the ray to the exit of the current pyramid cell (`:617-637`), compares the ray's depth interval against the
     cell's min and max depth (`:638-647`), goes one mip finer when the ray may hit inside the cell and one mip
     coarser when it does not (`:649-658`). Step size is therefore the cell size of the current mip, from the whole
     screen down to one pixel.
   - At most 256 iterations; it stops when the mip index goes below 0 (a hit at pixel level), or when the ray leaves
     the top or bottom of the screen (`:579-609`, `:666-671`).
   - Thickness test: a hit needs the ray depth to be in front of the cell's far depth plus a slack of 0.005 in the
     ray's normalised 1/z parameter; the far depth comes from the second channel of the pyramid, so thickness is
     the depth range inside the cell and not a constant (`:638-647`).
   - A ray that leaves the left or right edge is mirrored back into the screen instead of being ended
     (`:587-600`). No binary-search refinement and no jitter: the pyramid walk ends on a pixel.
   - The hit samples the scene colour copy at mip 0 (`:676`). Edge fade: over the last 10% of the screen height
     (top and bottom) the result fades to the sky fallback (`:684-691`); the fade is multiplied by the strength
     constant and the mix is `fallback + fade * (scene - fallback)` (`:692-700`).
6. Write the colour to the cube texel of the reflected direction, alpha 1. If that texel was already written this
   frame the new colour is blended in at 25% (`:707-725`). The three neighbours (right, down, diagonal) are filled
   with the same colour at alpha 0.5 if they are still empty (`:726-793`), which closes holes where reflected
   directions spread out.

Nine more dispatches build mips 1-9 of the cube, each texel from 3x3 taps weighted 1-2-1 / 2-4-2 / 1-2-1 taken
through the cube sampler (`cs_366339.txt:49`, `:86-191`).

The full-screen water shader then reads the cube once per pixel with the pixel's own reflection vector, at mip
`roughness * log2(cube size)` (`ps_376189.txt:1442-1447`). A reflection vector that points below the horizon is
flattened onto the horizon first (`:358-381`).

So the answers:

- Method: screen-space reflection with a sky-cube fallback, cached in a cube keyed by reflection direction and
  pre-filtered by mips. Not planar. The sky cube is not sampled by the water shader directly; it enters through the
  compute pass.
- Resolution: 703x703x6 texels, RGBA16F, 10 mips. Rays are per cube texel, not per screen pixel. `HYPOTHESIS`
  (arithmetic from the projection constants in `frame3532/cb/e7410_cs_1.txt` elements 8-9, 0.930 and 1.963): the
  view covers about 11% of the sphere, so about 320,000 of the 2.97 million cube texels can start a ray, against
  3.5 million screen pixels.
- What is reflected: whatever is in the scene colour copy on screen (opaque scene with fog, before transparents),
  plus the sky. Nothing off screen except through the left/right mirroring and whatever older frames left in the cube.
- Cost: frame14144 p62 0.279 ms; frame79782 p64 0.272 ms; frame3532 p70 0.183 ms with no water visible (the pass
  runs anyway).
- Temporal behaviour: the cube is not cleared; texels keep their last colour until overwritten (`:239-245`).

### Sun glints

Sun glints do not come from the reflection cube and are not a reflected sun disc in the scene copy. The water
shader computes the angle between the pixel's reflection vector and the sun direction, and looks up a 256x128
R16G16F table with (roughness, square root of the angle scaled to 0-1 over a quarter turn); it skips the lookup
beyond 90 degrees (`ps_376189.txt:1456-1473`). The table value is multiplied by the sun colour, the shadow term and
a constant that is 100,000 in all three frames (`:1479-1487`; `frame3532/cb/e7410_cs_1.txt` element 36, first
value; sun colour element 19, e.g. 1.91, 0.89, 0.31 in frame3532). The table is not written during the frame
(cookie 90999 has one reader and no writer in S-P3532). The result is a very high-range highlight that the bloom
turns into the halo seen in the final image (S-IMG14144: white blobs in p063, haloes from p082 on).

Roughness is what spreads the glint. It is the material's base roughness, pushed toward 0.8 by foam alpha, plus
the fourth root of half the slope variance stored in the G-buffer (`ps_376189.txt:442-466`). The variance comes
from the mip chain of the wave slope texture, so distant water gets a wider, dimmer glint instead of sparkle
aliasing.

### Normals: how many layers, how they move

There are no scrolling normal maps in the new water. The normal is the sum of:

- Up to four wave cascades per water body, selected by index from a 256x256 array texture with 8 layers
  (`ps_376804.txt:333-594`; the loop ends at 4, `:592-593`). Each cascade tiles at its own wavelength. The slope is
  read from an R16G16F array; within 500 units of the camera it is read with a bicubic B-spline filter built from
  four bilinear taps, fading to plain bilinear with distance (`:421-551`). A second RGBA16F array with 9 mips gives
  slope and variance terms (`:378`, `:412-420`).
- Interaction ripples: two 1024x1024 R16G16F height fields, each turned into a slope by two finite differences,
  faded out at the border of the simulated window (`:218-317`).

Animation:

- The cascades are an FFT ocean, recomputed every frame in compute (frame3532 p2 EID 398-455, 0.154 ms; 7 layers in
  frame3532 and frame79782, 8 in frame14144). One dispatch advances the spectrum in time with the deep-water
  dispersion relation (angular frequency = sqrt(9.8067 * k)) (`cs_366413.txt:85-161`); two dispatches run the
  inverse FFT, one per axis, each workgroup transforming one 256-texel row in shared memory with an 8x256 butterfly
  table (`cs_366474.txt:80-200`); one dispatch assembles displacement, slope and a foam term that persists from the
  previous frame; two dispatches build the mips of the slope/variance array (`cs_366623.txt`, `cs_366701.txt`).
- The vertex shader displaces the mesh with the same cascades, scaled down in shallow water by a depth factor
  `tanh(2 * depth * 2*pi / wavelength)` blended with a floor of `800 / wavelength^2`, and faded in over the first
  8 units of view depth (`vs_376788.txt:477-585`). Depth comes from a per-tile 132x132 texture (`:372-392`).
- Flow: a per-tile flow map gives a 2D velocity; the wave lookup position is advected twice with phases half a
  cycle apart and the two results are cross-faded with a triangle weight (`vs_376788.txt:398-447`,
  `ps_376804.txt:384-411`). This is the standard two-phase flow-map scheme, applied to FFT waves.
- Ripples are a two-buffer wave equation on a 1024x1024 grid: new height = (sum of the four neighbours / 2 -
  previous height) * 0.97, faded over the outer 1/16 of the grid (`ps_376138.txt:88-125`; frame3532 p33-p34;
  frame79782 p37-p39, where p38 blends 60 triangles of disturbance into the field).

### Fresnel

Schlick with F0 = 0.02: `F = 0.02 + 0.98 * (1 - cos)^5` (`ps_376189.txt:1488-1497`), used to remove energy from the
light coming from below the surface. The cube reflection is weighted by an analytic environment-BRDF fit that
depends on roughness and the view angle, also for a specular colour of 0.02 (`:1422-1441`). The transmitted sun
light uses the complementary `0.98 - 0.98 * (1 - cos)^5` (`:1223-1233`).

### Pass placement

Not in the opaque pass. Order: opaque, fog, copies, water G-buffer (4 targets), reflection compute, full-screen
water shading (blend off, discard where no water), then transparents. Because the fog was already applied to
what lies behind the water, the water shader removes fog from the refracted colour, shades, and applies fog again
at the water surface's depth (`ps_376189.txt:1316-1349`, `:1539-1573`).

### The older liquid shader (frame3532 only)

frame3532 also has one small surface (23 triangles, drawn twice: p64 and p66) that uses an older path
(`ps_530430.txt`, `ps_530433.txt`). It is where the remaining "legacy" techniques sit:

- Normals from one tiling normal map sampled four times with four scrolling coordinate sets, combined as two
  layers of two samples each and mixed by distance; plus the same ripple fields (`ps_530433.txt:294-483`).
- Reflection from two cheap sources: the blurred 512x512 scene (section 3), looked up at the screen position of a
  point 128 units along the reflection vector, faded near the screen edges and for steep reflection vectors
  (`:702-754`); and the 2048x2048 sky map (`:755-782`). The two are mixed by the fade, then mixed 60% with the
  water colour (`:786-804`). This is a one-sample stand-in for a ray march.
- Fresnel as `(1 - N.V)^2`, used as `0.5 * f + 0.1` for the reflection weight (`:487-490`, `:649-651`).
- Sun highlight from a power of N.H (`:879-899`).

## 2. Refraction and depth effects

### What the copies are for

- frame3532 p63 (EID 7312): scene colour 2720x1288 RGBA16F copied to a second texture, full resolution, for the
  older liquid's first draw p64, which reads it at the pixel's own position and tints it toward a water colour by
  the depth of the scene below the surface (`ps_530430.txt:121-261`).
- frame3532 p65 (EID 7345): the copy is refreshed (it now includes p64's tint) for the older liquid's surface draw
  p66 and then reused by the reflection compute p70 and the water shading p71. frame14144 p58 and frame79782 p60 are
  this copy; those frames have one copy only.
- frame3532 p67 (EID 7369): scene depth to the water's own depth target (section 1). p68 is a buffer copy.

All copies are full render resolution, one mip, made with an image copy (0.06-0.12 ms each).

### How the shaders use the colour copy

New water (`ps_376189.txt`):

- Offset = stored slope x 0.005 x min(50, scene depth - water depth), added to the screen coordinate
  (`:412-419`). The offset grows with the thickness of water under the pixel, so it vanishes at the shore.
- The depth at the offset position is checked; if that sample is in front of the water surface the offset is
  dropped for this pixel (`:426-437`). This stops foreground objects from bleeding into the refraction.
- The colour is read at mip 0 (`:1301`), fog is removed from it (`:1316-1343`), and it is multiplied by a
  per-channel transmittance `exp(-thickness * k * colour coefficient)` (`:1122-1132`, `:1350-1352`).
- In-water scattering is added, scaled by `1 - transmittance`: a scatter colour lit by the sun (with shadow,
  Fresnel transmission and a Henyey-Greenstein-shaped phase term) and by the lowest mip of the reflection cube as
  ambient; the scatter colour shifts between two colours with the wave height (`:1095`, `:1192-1293`).

Older liquid (`ps_530433.txt`): offset = normal.xy * 0.1, scaled by relative depth, same depth rejection
(`:639-648`, `:837-849`).

There is no blurred or mip-mapped refraction, and no chromatic split.

### Shoreline softness

- New water: the whole water result is mixed with the unmodified scene colour by `clamp(2 * thickness)`, a fade
  over the first half unit of water depth (`ps_376189.txt:1510-1529`).
- Foam is written in the G-buffer pass from four sources, each a tiling texture from a 16-layer array:
  whitecaps from the wave foam term (three textures weighted by the term raised to 0.5, 1.5 and 4.5)
  (`ps_376804.txt:598-812`); shallow-water foam from the per-tile water depth through a smoothstep raised to the
  4th power (`:814-911`); shoreline foam from the difference between the scene's linear depth at the pixel and the
  water's depth, same curve (`:913-1016`); and flow foam where the flow is fast (`:1017-1151`). S-IMG79782 shows the
  shoreline band in target 2 of p063.
- Older liquid: alpha is a smoothstep of the depth difference, and a foam texture sampled twice is added near
  the shore (`ps_530433.txt:906-998`).

### Soft particles

The particle shader reads the pre-pass linear depth (R32F, full size) at the pixel, subtracts the particle's view
depth, multiplies by a per-material scale, clamps to 0-1 and raises it to a per-material power; the result
multiplies the particle's alpha (`ps_376923.txt:1544-1561`). The same shader has a noise-threshold discard for
fading (a per-pixel hash compared with a fade value, `:277-294`); with no temporal AA the dither stays visible as
a pattern, softened only by FXAA.

## 3. Scene blur chain (frame3532 p53-p57)

- p53 (EID 6902): the opaque scene (before fog) resampled to 512x512 RGBA16F with one bilinear tap, through a
  power curve whose exponent constant is 1.0 here, so a plain copy (`ps_363143.txt:73-101`;
  `frame3532/cb/e6902_ps_1.txt`).
- p54-p57 (EID 6918-6969): four passes of a 4-tap box average, ping-pong between two 512x512 targets, tap
  positions from the vertex shader (`ps_376148.txt:157-199`).
- Reader: only the older liquid shader in p66, as its blurred "scene reflection" (cookie 113581 in
  `frame3532/frame.md` pass 66; `ps_530433.txt:736`).
- The chain is absent from frame14144, frame79782, frame245819 and frame14486, which have no draw with that
  shader (S-P14144, S-P79782). It is a per-feature cost: 0.079 ms, paid only when such a surface is visible.

It is not for depth of field, not for the new water, not for UI.

## 4. Exposure (frame3532 p73-p76)

The R32F 512x512 passes are not a luminance reduction.

- p73 (EID 8057) reads the pre-pass linear depth with one 4-texel gather and writes 1 minus the fraction of the
  four depths that are below a threshold; the threshold is 100,000 (`ps_369450.txt:75-110`;
  `frame3532/cb/e8057_ps_1.txt`). It is a sky mask.
- p74-p76 (EID 8072-8106) blur that mask radially: 8 taps stepped from the pixel toward a screen point given in
  the constants, summed and multiplied by 0.075, three rounds (`ps_369441.txt:89-230`). The point is (0.599, 1.769)
  in frame3532 and (0.439, 1.220) in frame79782 (`frame3532/cb/e8072_ps_1.txt`, `frame79782/cb/e10030_ps_1.txt`),
  consistent with the sun's screen position.

This is a sun-shaft occlusion mask. No pass in the same frame binds its result (the last target has no reader in
S-P3532, S-P79782 or S-P14144 as far as the export's first-use binding lists show); see "Not determined".

There is no histogram, no luminance mip chain and no 1x1 luminance target anywhere in the five frames. Exposure is
a constant handed to the tone-map pass: three equal multipliers applied to the colour before the curve
(`ps_370152.txt:152-154`). Its value differs per frame: 0.283 in frame3532, 0.218 in frame79782, FRAME14144_EXPOSURE in
frame14144 (`cb/e8321_ps_1.txt`, `frame79782/cb/e10279_ps_1.txt`, `frame14144/cb/e10217_ps_1.txt`, element 5). So
exposure is decided on the CPU (per area, per time of day, or adapted there); nothing on the GPU measures the image.

## 5. Bloom

- Format and levels: R11G11B10F. Level 0 is at render size (2720x1288), then 1360x644, 680x322, 340x161, 170x80,
  85x40, 42x20: 7 targets, 6 down-sample steps, 6 up-sample steps (frame3532 p77-p89; same sizes in frame14144
  p69-p81 and frame79782 p71-p83).
- Pre-filter (p77, `ps_370175.txt:73-107`): one tap; luminance with Rec. 709 weights; a soft-knee threshold: below
  `threshold - knee` nothing, a quadratic ramp across the knee, `luminance - threshold` above; the colour is
  scaled by that over the luminance. Threshold 0.5 and knee factor 1.0 in frame3532, 0.461 and 1.0 in frame79782,
  FRAME14144_THRESHOLD in frame14144 (`cb/e8121_ps_1.txt`, `frame79782/cb/e10079_ps_1.txt`,
  `frame14144/cb/e10017_ps_1.txt`).
- Down-sample (p78-p83, `ps_370189.txt:75-147`): 13 bilinear taps: a 3x3 grid at two source texels spacing plus
  four taps at one texel on the diagonals. Two weightings in one shader, chosen by a constant:
  - first step only (flag 1 in `cb/e8136_ps_1.txt`, 0 in `cb/e8149_ps_1.txt`): the taps form five 4-tap groups;
    each group is weighted by `1 / (1 + luminance)` of its average (luminance taken after a 1/2.2 power), and the
    sum is normalised (`:156-324`). This suppresses single very bright pixels (fireflies) entering the chain.
  - other steps: fixed weights, centre group 0.5 in total and the four corner groups 0.125 each (`:325-371`).
- Up-sample (p84-p89, `ps_370169.txt:75-165`): 9 taps, 3x3 tent weighted 1-2-1 / 2-4-2 / 1-2-1 over 16. The tap
  spacing is a constant 0.001 in texture coordinates at every level (`cb/e8220_ps_1.txt`,
  `frame79782/cb/e10178_ps_1.txt`), far less than one texel of the small levels, so the tent is close to a single
  bilinear tap there. Each up-sample is drawn with additive blending (source 1, destination 1) onto the next
  larger level, which already holds its own down-sampled content.
- Composite (p90, `ps_370152.txt:96-144`): reads the scene and level 0. With a threshold in use it is additive:
  `scene + intensity * bloom`. Without one the shader takes the other branch, a mix
  `scene + factor * (intensity * bloom - scene)` with factor 0.04. Intensity is 0.25 in frame3532, 0.532 in
  frame79782, FRAME14144_INTENSITY in frame14144 (element 1 of the tone-map constant block). So this game runs the
  threshold form; the energy-conserving mix exists in the shader but is not the path taken in these frames.
- Placement: on the HDR scene before exposure and the tone curve, at render resolution, before AA and up-scale.
- Cost: frame3532 p77-p89 0.299 ms (0.162 down, 0.137 up); frame14144 0.259 ms; frame79782 0.262 ms. The two
  full-resolution steps (pre-filter and the last up-sample) are about 0.18 ms of it. The composite pass that also
  tone-maps is 0.142 ms (0.323 ms in frame14144).

## 6. Tone mapping and colour grading

### The tone-map pass (frame3532 p90, frame14144 p82, frame79782 p84)

One full-screen pass, RGBA16F in and out, at render size (`ps_370152.txt`). After the bloom add it does, in order
(all enabled by one flag, on in all three frames):

1. Multiply by the exposure constant (`:152-154`).
2. Saturation: mix between the luminance (weights 0.375, 0.5, 0.125) and the colour by a factor, 1.03 in frame3532
   and 1.0 in frame79782; clamp at 0 (`:162-175`).
3. Encode: a mode constant selects none, square root, or fourth root; it is 1 (square root) in all three frames
   (`:177-241`).
4. Curve: each channel indexes a 256-entry table with linear interpolation between entries; the table lives in the
   constant block, one table per channel (`:242-392`). The three tables are identical in both dumps.

Shape of the curve (table values read from `cb/e8321_ps_1.txt` and `frame79782/cb/e10279_ps_1.txt` elements 7-198):
monotonic, 0 at 0 and 1 at 1; a short toe (slope below 1 for the first few entries); a straight middle with slope
about 1.58 in frame3532 and 1.62 in frame79782; a shoulder that begins near input 0.5 and reaches 0.99 at input
0.87. With the square root in front, a scene value v maps to about `1.58 * sqrt(exposure * v)` in the straight
part and rolls off to white where `exposure * v` reaches 1. It is a filmic S-curve applied per channel in a
gamma-2 domain, delivered as a table. I could not match it to a named operator from the table alone; it is not
plain Reinhard (which has no straight section) and the table differs between the two frames, so it is rebuilt from
parameters.

The output is display-referred (0-1, already gamma-encoded by the square root and the curve).

### Colour LUT (frame3532 p91-p92, frame14144 p83-p84, frame79782 p85-p86)

- The tone-mapped image is copied (p91), then two full-screen draws with the same shader write it back
  (`ps_370090.txt:84-147`). The shader clamps to 0-1 and looks up a 1024x32 strip: 32 slices of 32x32, the blue
  channel picks two neighbouring slices and mixes them, red and green address inside a slice with a half-texel
  inset. This is a 32^3 LUT stored as a 2D strip.
- The first draw applies the LUT, the second has its bypass constant set and only clamps (`cb/e8346_ps_1.txt` is 0,
  `cb/e8351_ps_1.txt` is 1). The pass has the scene depth-stencil bound, so the two draws split the screen by a
  depth or stencil test; which pixels are excluded from grading is in "Not determined".
- The strip is a BGRA8 asset in frame3532. In frame79782 a pass at the start of the frame mixes two BGRA8 strips into
  an RGBA16F 1024x32 strip with weights 0.846 and 0.154 (p2 EID 498, `frame79782/shaders/ps_2116.txt:84-116`,
  `frame79782/cb/e498_ps_1.txt`) and p86 reads that. Grading cross-fades between two LUTs by blending the LUTs, not
  the images.

### Order

HDR scene (water, transparents) -> bloom -> (bloom add, exposure, saturation, square root, curve) -> clamp + LUT ->
FXAA -> up-scale -> sharpen -> glow composite -> UI -> final conversion.

### UI

The UI is drawn at output size into the RGBA16F up-scaled target, after sharpening, in the same pass as the glow
composite (frame3532 p100: 127 draws; frame14144 p92: 185; frame79782 p94: 184). That target already holds
display-referred values, so the UI is composited in display space, not in linear HDR. The final pass (p101) reads
it and writes BGRA8 through a power curve whose exponent constant is 1.0 in all three frames, a no-op that is the
user gamma setting (`ps_362868.txt:73-101`; `cb/e9210_ps_1.txt`, `frame79782/cb/e11494_ps_1.txt`). UI is therefore
not tone-mapped, not graded, not anti-aliased by FXAA and not up-scaled; it is only subject to the gamma setting.

## 7. Anti-aliasing

- MSAA: none. Every target and every bound texture in the five frames has 1 sample.
- Post AA: FXAA, one full-screen pixel shader at render size, after the LUT and before the up-scale (frame3532 p94
  EID 8373, 0.154 ms; with its input copy p93, 0.229 ms). Evidence in `ps_370180.txt`: luma as red + 1.963 * green
  (`:96-105`); early exit when the local contrast of the 5-tap cross is below max(1/24, max luma / 8)
  (`:106-119`); sub-pixel blend from the difference between the neighbour average and the centre, trimmed at 1/4
  and capped at 3/4 (`:128-138`); 3x3 box average and a horizontal/vertical edge test (`:141-240`); an end-of-edge
  search of up to 16 steps of one texel in both directions (`:272-333`); one final tap shifted across the edge and
  mixed with the box average (`:338-392`). That is the original PC FXAA 3 design, not CMAA2: no compute pass, no
  edge or candidate lists.
- Temporal AA: **none**. No pass in the post chain reads a texture from the previous frame; the chain is
  scene -> bloom -> tone -> LUT -> FXAA -> up-scale with each input written earlier in the same frame (S-P3532
  p77-p101 bindings). The projection has no sub-pixel offset: its third row has zero x and y terms in
  `frame3532/cb/e7396_vs_1.txt` elements 12-15. The up-scaler is spatial (section 8).
- Things that do persist between frames, none of them AA: the reflection cube (section 1), the wave foam term,
  the ripple fields.

## 8. Upscaling

- p95 (frame3532 EID 8389; 2720x1288 -> 2968x1406 RGBA16F; 0.168 ms): FSR 1 EASU. `ps_363859.txt`: four 4-texel
  gathers per colour channel, 12 gathers for 12 distinct texels (`:140-208`); luma as green + (red + blue) / 2
  (`:211-246`); per-quadrant gradient direction and edge length, bilinearly weighted (`:247-413`); the
  half-precision reciprocal and reciprocal-square-root approximations; a 12-tap windowed kernel elongated along the
  edge with the constants 0.4, -1, 0.625, -1.5625 and the 0.29 lobe term (`:400-478`); normalisation and a clamp
  to the minimum and maximum of the four nearest texels (`:761-773`). Constants (`cb/e8389_ps_1.txt`): scale
  0.9164 x 0.9161 (= 2720/2968, 1288/1406), offsets -0.0418, texel size 1/2720, 1/1288 and the three tap offset
  vectors: exactly the four EASU constant vectors.
- p96 (EID 8404; 0.083 ms): FSR 1 RCAS. `ps_363514.txt`: 5 texel fetches in a cross (`:80-112`); per-channel
  minimum and maximum; the two limiters `min / (4 * max)` and `(1 - max) / (4 * min - 4)`; the lobe clamped to
  -0.1875 at most negative (`:116-164`); multiplied by the sharpness constant; one normalised 5-tap filter
  (`:165-204`). The sharpness constant is 0.8706 = 2^-0.2, i.e. the RCAS sharpness setting of 0.2 stops
  (`cb/e8404_ps_1.txt`, `frame79782/cb/e10362_ps_1.txt`, `frame14144/cb/e10300_ps_1.txt`). No noise-detection branch.
- Both shaders end with an optional squaring of the output, off in these frames (`ps_363859.txt:776-784`,
  `ps_363514.txt:207-215`; element 4 is 0). The input is the tone-mapped, graded, FXAA'd image, which is what FSR 1
  expects (perceptual space, anti-aliased).
- Render scale: 0.916 per axis, 84% of the pixels. Cost of the pair: 0.25 ms in all three frames.

Quarter-size passes (742x351, a quarter of the output per axis):

- p97 (EID 8420): the sharpened image down-sampled with 4 taps (`ps_370005.txt:119-160`).
- p98-p99 (EID 8435, 8452): a 4-tap blur weighted 0.125, 0.375, 0.375, 0.125, run twice (one per axis)
  (`ps_370003.txt:119-172`).
- First draw of p100 (EID 8472): `out = sharp + a * (blurred - sharp) + b * blurred^2`, written to the target the
  UI is then drawn on (`ps_370015.txt:90-130`). Both a and b are 0 in frame3532, frame79782 and frame14144
  (`cb/e8472_ps_1.txt`, `frame79782/cb/e10430_ps_1.txt`, `frame14144/cb/e10368_ps_1.txt`), so in these frames the
  draw is a copy and the three blur passes are wasted work.
- It is a full-screen glow / soft-focus effect with a strength set by game state, not a UI background blur: its
  only reader is that one full-screen draw, before any UI draw. In the underwater frame the same slot runs a
  variant that also offsets the lookups by a tiling 128x128 two-channel noise texture, a screen wobble
  (`frame14486/shaders/ps_3504.txt:118-176`; `frame14486/frame.md` pass 91).

## 9. Variable-rate shading

Not used. In the command stream of frame3532, frame14144, frame79782, frame13744 and frame11769, every
`vkCmdSetFragmentShadingRateKHR` call (14, 15, 17, 14 and 19 per frame) sets a fragment size of 1x1 with both
combiners set to keep, and every rendering-begin record (98-106 per frame) carries a shading-rate attachment whose
image view is null (texel size field 16x16) (S-XML). No frame has an R8_UINT target or compute output (`grep
R8_UINT` over `frame3532/frame.md` and `frame79782/frame.md` finds nothing). The calls are a per-command-list state
reset to full rate, which is what the D3D12-to-Vulkan layer emits; there is no shading-rate image and no pass
consumes one.

One trace that the engine has such a path: the particle shader has a branch that takes the screen-space derivative
of the pixel position, which is the coarse pixel size under variable-rate shading (`ps_376923.txt:297-309`). It is
gated by a material mode and has nothing to act on here.

## 10. Cost tables

Sizes: render 2720x1288, output 2968x1406 in all three. "ms" is the sum of RenderDoc event durations.

### frame3532 (park, no water visible), all passes 10.467 ms

| Feature                                | Passes                | ms    |
| -------------------------------------- | --------------------- | ----- |
| Planar reflection                      | none                  | 0     |
| Wave FFT (compute)                     | p2                    | 0.154 |
| Ripple simulation                      | p33-p34               | 0.041 |
| Sky map 2048x2048 for the older liquid | p37                   | 0.113 |
| Scene blur chain 512x512               | p53-p57               | 0.079 |
| Older liquid: 2 scene copies           | p63, p65              | 0.239 |
| Older liquid: 2 draws                  | p64, p66              | 0.007 |
| Water: depth copy + buffer copy        | p67-p68               | 0.072 |
| Water G-buffer (occluded)              | p69                   | 0.308 |
| Reflection compute + cube mips         | p70                   | 0.183 |
| Water shading, full screen             | p71                   | 0.026 |
| Transparents, particles                | p72                   | 0.048 |
| Sun-shaft mask                         | p73-p76               | 0.065 |
| Bloom chain                            | p77-p89               | 0.299 |
| Bloom add + exposure + tone curve      | p90                   | 0.142 |
| LUT (copy + 2 draws)                   | p91-p92               | 0.176 |
| FXAA (copy + draw)                     | p93-p94               | 0.229 |
| Up-scale (EASU)                        | p95                   | 0.168 |
| Sharpen (RCAS)                         | p96                   | 0.083 |
| Glow: quarter blur                     | p97-p99               | 0.092 |
| Glow: composite draw                   | p100, first draw      | 0.116 |
| UI                                     | p100, other 126 draws | 0.056 |
| Final conversion + blit                | p101-p103             | 0.188 |
| Sum of the rows above                  |                       | 3.084 |

### frame14144 (canal), all passes 12.983 ms

| Feature                                    | Passes               | ms    |
| ------------------------------------------ | -------------------- | ----- |
| Planar reflection                          | none                 | 0     |
| Wave FFT (compute, 8 layers)               | p4                   | 0.175 |
| Ripple simulation                          | p35-p36              | 0.041 |
| Water: scene copy, depth copy, buffer copy | p58-p60              | 0.161 |
| Water G-buffer                             | p61                  | 0.276 |
| Reflection compute + cube mips             | p62                  | 0.279 |
| Water shading, full screen                 | p63                  | 0.292 |
| Transparents, particles                    | p64                  | 0.044 |
| Sun-shaft mask                             | p65-p68              | 0.062 |
| Bloom chain                                | p69-p81              | 0.259 |
| Bloom add + exposure + tone curve          | p82                  | 0.323 |
| LUT (copy + 2 draws)                       | p83-p84              | 0.176 |
| FXAA (copy + draw)                         | p85-p86              | 0.211 |
| Up-scale (EASU)                            | p87                  | 0.169 |
| Sharpen (RCAS)                             | p88                  | 0.091 |
| Glow: quarter blur                         | p89-p91              | 0.093 |
| Glow: composite draw                       | p92, first draw      | 0.083 |
| UI                                         | p92, other 184 draws | 0.116 |
| Final conversion + blit                    | p93-p94              | 0.117 |
| Sum of the rows above                      |                      | 2.969 |

Water as a whole (FFT, ripples, copies, G-buffer, reflection, shading): 1.224 ms with the water covering most of the
screen.

### frame79782 (harbour), all passes 10.734 ms

| Feature                                    | Passes               | ms    |
| ------------------------------------------ | -------------------- | ----- |
| Planar reflection                          | none                 | 0     |
| LUT blend (2 strips into 1)                | p2                   | 0.016 |
| Wave FFT (compute)                         | p4                   | 0.155 |
| Ripple simulation                          | p37-p39              | 0.044 |
| Water: scene copy, depth copy, buffer copy | p60-p62              | 0.127 |
| Water G-buffer                             | p63                  | 0.455 |
| Reflection compute + cube mips             | p64                  | 0.272 |
| Water shading, full screen                 | p65                  | 0.153 |
| Transparents, particles                    | p66                  | 0.034 |
| Sun-shaft mask                             | p67-p70              | 0.058 |
| Bloom chain                                | p71-p83              | 0.262 |
| Bloom add + exposure + tone curve          | p84                  | 0.142 |
| LUT (copy + 2 draws)                       | p85-p86              | 0.147 |
| FXAA (copy + draw)                         | p87-p88              | 0.191 |
| Up-scale (EASU)                            | p89                  | 0.168 |
| Sharpen (RCAS)                             | p90                  | 0.075 |
| Glow: quarter blur                         | p91-p93              | 0.078 |
| Glow: composite draw                       | p94, first draw      | 0.097 |
| UI                                         | p94, other 183 draws | 0.120 |
| Final conversion + blit                    | p95-p97              | 0.185 |
| Sum of the rows above                      |                      | 2.780 |

Water as a whole: 1.206 ms.

The post chain from bloom to the final blit is 1.49 ms in frame3532, 1.52 ms in frame14144 and 1.39 ms in
frame79782. About 0.4 ms of that is full-screen copies (LUT input, FXAA input, final blit) and the unused glow.

## What a three.js WebGPU port should take from this

- Make water a deferred, two-step effect: a geometry pass that writes depth, slope, foam and a material id, then one
  full-screen shading pass. All expensive work (reflection lookup, refraction, absorption, shadows, fog) then runs
  once per water pixel regardless of overdraw and mesh density. Evidence: S-WPS, S-WCOMP; frame14144 p61, p63.
- Give water its own copy of the depth buffer to test against, and write the surface depth to a colour target, so
  the scene depth stays readable by the water shader and by the soft particles after it. Evidence: frame3532 p67;
  `ps_376804.txt:1156`.
- Place water after fog and before transparents; un-fog the refracted colour and re-fog at the water surface so
  fog is not applied twice or at the wrong depth. Evidence: `ps_376189.txt:1316-1349`, `:1539-1573`.
- Do not build a planar reflection. A shipping game with large flat water gets by with screen-space rays and a sky
  fallback; the planar pass is the single most expensive thing avoided. Evidence: no second scene render in
  frame14144 or frame79782.
- Trace reflection rays on a fixed budget that is independent of screen size, and store the result where it can be
  pre-filtered. Here that is a cube indexed by reflection direction with a mip chain, read once per pixel at a mip
  chosen by roughness. It turns a noisy per-pixel effect into a stable, blurrable lookup and needs no temporal
  filter. Evidence: S-SSR, S-CUBEMIP; `ps_376189.txt:1442-1447`.
- March screen-space rays over a min/max depth pyramid rather than with fixed steps: cell-sized steps, one mip finer
  on a possible hit, one coarser on a miss, a hard iteration cap (256 here), thickness from the cell's depth range.
  The same pyramid serves the ambient-occlusion pass. Evidence: `cs_371520.txt:566-671`; frame3532 p8.
- Fade screen-space hits to the fallback near the screen border and mix the fallback in before storing, so missing
  data shows as sky, not as a hole. Evidence: `cs_371520.txt:684-700`.
- Make sun glints analytic: a lobe around the reflection vector from a small pre-computed table, driven by
  roughness, with the sun at a very high radiance so bloom produces the halo. No dependence on the reflection
  source. Evidence: `ps_376189.txt:1456-1487`; S-IMG14144.
- Derive water roughness from the variance of the wave slopes in the mip chain, so distant water turns glossy-wide
  instead of aliasing; this replaces the temporal filter the game does not have. Evidence: `ps_376189.txt:442-466`;
  `cs_366701.txt`.
- Animate water with a small FFT in compute (256x256, a few cascades, about 0.15 ms) for both vertex displacement
  and normals, plus a cheap two-buffer ripple grid for interaction; advect the wave lookup with a two-phase flow
  map for rivers. Scrolling normal maps are the fallback tier (the older shader). Evidence: S-FFT, S-RIPPLE,
  `vs_376788.txt:398-447`.
- Scale wave height by water depth and fade the whole water result in over the first half unit of depth; write
  shoreline foam from the scene-depth difference. These three depth-driven terms are what hide the water/terrain
  intersection. Evidence: `vs_376788.txt:504-520`; `ps_376189.txt:1510-1529`; `ps_376804.txt:913-1016`.
- Refraction: one full-resolution copy of the scene colour, an offset proportional to slope and water thickness,
  and a depth check that drops the offset when it would pick up something in front of the water. Per-channel
  exponential absorption plus a `1 - transmittance` scatter term gives depth colour. Evidence:
  `ps_376189.txt:412-437`, `:1122-1132`, `:1285-1293`.
- Pay for optional inputs only when a consumer is on screen: the 512x512 blur chain and the 2048x2048 sky map exist
  only in the frame that has the older liquid surface. Evidence: section 3; S-P14144, S-P79782.
- Soft particles from the pre-pass linear depth with a per-material scale and power. Evidence:
  `ps_376923.txt:1544-1561`.
- Bloom as a 7-level chain in R11G11B10F: a 13-tap down-sample with luminance-weighted averaging on the first
  step only, a 9-tap tent up-sample added level by level, a soft-knee threshold in front. Under 0.3 ms at this
  resolution. Evidence: section 5.
- Keep exposure a CPU-set scalar and the tone curve a small table in the uniform block (256 entries per channel,
  applied after a square root). The curve can then be authored or changed per zone without a shader change, and no
  luminance-measurement pass is needed. Evidence: section 4, section 6; `ps_370152.txt:242-392`.
- Grade with a 32^3 LUT stored as a 1024x32 strip, after tone mapping, and cross-fade zones by blending two strips
  into a third once per frame. Evidence: `ps_370090.txt:103-134`; frame79782 p2.
- Order the tail as: tone map -> LUT -> FXAA at render size -> spatial up-scale (12-tap, edge-adaptive) -> 5-tap
  contrast-adaptive sharpen (0.2 stops) -> UI at output size -> gamma. AA and up-scale both work on
  display-referred colour; UI is never up-scaled or sharpened. No temporal history is needed anywhere in this
  chain. Evidence: sections 6-8.
- A 92% render scale with this up-scale and sharpen pair costs 0.25 ms and removes 16% of the shaded pixels from
  every earlier pass. Evidence: section 8.
- Avoid what the capture wastes: three full-screen copies made only so a pass can read its own target (0.08-0.12 ms
  each), and a glow blur that runs with zero strength. In WebGPU, ping-pong two targets instead of copying, and
  skip passes whose strength is zero. Evidence: frame3532 p91, p93, p97-p99; `cb/e8472_ps_1.txt`.

## Not determined

- Whether the sun-shaft mask (R32F 512x512 after three radial blurs) is consumed, and where. No pass in frame3532,
  frame14144 or frame79782 lists it as an input. The export records a shader's bindings at its first use only, so a
  later draw that reuses a shader with this texture bound would not show; it may also be read in the next frame.
  frame13744 (the frame for sun shafts) was not in my scope.
- Which pixels the second LUT draw (bypass) covers. The pass binds the scene depth-stencil, but the export does not
  record depth or stencil test state, so I cannot say what is excluded from grading.
- The named operator behind the tone curve, if any. Only the 256-entry table is visible; the function that fills
  it runs on the CPU.
- How the CPU chooses the exposure scalar (fixed per zone or adapted over time). One frame per place cannot show
  adaptation.
- The contents of the reflection cube and how much of it is filled in a frame. The cube is not a render target, so
  the export has no resource id for it and I did not save its faces; the 11% / 320,000-ray figure is arithmetic,
  not a measurement.
- The glint table's exact function (which lobe it tabulates, and what its two channels are; a flag picks one). It
  is a static texture whose id is not in the export.
- Per-material water values (absorption coefficients, scatter colours, base roughness, foam scales). They are in a
  structured buffer that the constant-block dump does not cover.
- UI blend states and whether any UI element samples the scene (the glow target is read only by the first draw of
  the UI pass at first use; the export lists one blend state per pass, that of its first draw).
- The purpose of the two 0.099 ms clears next to the sky passes (frame3532 p35-p36, frame14144 p49-p50) and of the
  616x616 two-target pass in frame79782 (p34-p35); neither is read by a pass in scope.
- Exact GPU cost. Event durations on replay under-report passes that overlap in the pipeline (the 487-draw opaque
  pass reads 0.8 ms); use the tables for ranking only.
