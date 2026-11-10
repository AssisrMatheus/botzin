# Reference captures: fog, volumetric fog, sun shafts, sky, underwater

> **Status:** Built (research notes, 2026-11-09/10). Evidence paths under `work/` are local, git-ignored exports; see [`index.md`](index.md) for how to regenerate them.

Scope: technique study of the RenderDoc exports under `work/modern-rendering/rd/out/` (rules in
`work/modern-rendering/rd/BRIEF-common.md`). No shader text is reproduced; behaviour is described in prose and maths
and cited as `shaders/<file>.txt:<lines>`. Shader file names are the `frame3532/shaders/` ones unless a frame is
named; every other frame runs the same shader body under another id (row S-MATCH). Paths are relative to
`work/modern-rendering/rd/out/` unless they start with `work/`. Pass numbers are export pass indices (`pN`), EIDs are
RenderDoc event ids.

GPU times are RenderDoc per-event durations on replay (RTX 3070), indicative only; sums are usable for ranking.
Constant values come from an art-tuned scene; read them as orders of magnitude, not as rules. World units are the
game's (the camera stands about 100 units above the map datum in the park).

The sibling report `work/modern-rendering/research/capture-water-post-aa.md` (S-SIB) covers water, the post chain
and the quarter-size glow composite. This report does not repeat it.

## Sources register

| Key        | Frame                                   | Pass / EID                                                           | File                                                                                                                                                                                   | What it is                                                                | Used for                                                 |
| ---------- | --------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------- |
| S-BRIEF    | all                                     | -                                                                    | `work/modern-rendering/rd/BRIEF-common.md`                                                                                                                                             | Common brief                                                              | Rules, first reading                                     |
| S-SIB      | all                                     | -                                                                    | `work/modern-rendering/research/capture-water-post-aa.md`                                                                                                                              | Sibling report                                                            | Frame layout, glow composite, water                      |
| S-P3532    | frame3532                               | p35-p76                                                              | `frame3532/frame.md`, `frame3532/passes.json`, `frame3532/summary.txt`                                                                                                                 | Pass table, bindings, timings                                             | Pass structure, blend states                             |
| S-P13744   | frame13744                              | p36-p96                                                              | `frame13744/frame.md`, `passes.json`                                                                                                                                                   | Pass table                                                                | Vista into the sun                                       |
| S-P245819  | frame245819                             | p38-p78                                                              | `frame245819/frame.md`, `passes.json`                                                                                                                                                  | Pass table                                                                | Forest at dusk                                           |
| S-P79782   | frame79782                              | p40-p70                                                              | `frame79782/frame.md`, `passes.json`                                                                                                                                                   | Pass table                                                                | Harbour at sunset                                        |
| S-P14486   | frame14486                              | p37-p94                                                              | `frame14486/frame.md`, `passes.json`                                                                                                                                                   | Pass table                                                                | Underwater                                               |
| S-P1093    | frame1093                               | p45-p99                                                              | `frame1093/frame.md`, `passes.json`                                                                                                                                                    | Pass table                                                                | Deeper underwater                                        |
| S-P14144   | frame14144                              | p48-p95                                                              | `frame14144/frame.md`, `passes.json`                                                                                                                                                   | Pass table                                                                | Surface frame of the same canal, for the underwater diff |
| S-MATCH    | all 8                                   | fog, sky, shaft passes                                               | `work/modern-rendering/rd/scratch-fog/match.py` (mine)                                                                                                                                 | Hash of each shader body without header comments, compared with frame3532 | Same technique in every frame                            |
| S-COST     | all 8                                   | fog, sky, shaft passes                                               | `work/modern-rendering/rd/scratch-fog/cost.py` (mine)                                                                                                                                  | Per-group summed event time, classified by S-MATCH hashes                 | Cost table                                               |
| S-UWONLY   | 14486, 1093                             | all                                                                  | `work/modern-rendering/rd/scratch-fog/uwonly.py` (mine)                                                                                                                                | Shader bodies used in both underwater frames and in no surface frame      | Underwater extras                                        |
| S-ID       | all                                     | -                                                                    | `work/modern-rendering/rd/scratch-fog/cookie2id.py` (mine) over `work/modern-rendering/xml/<frame>.xml`                                                                                | Maps texture names (cookies) to resource ids                              | Replay requests; barrier search                          |
| S-VRAST    | frame3532                               | p59, p60 (EID 7080, 7093)                                            | `shaders/vs_369303.txt`, `ps_369307.txt` (`vs_369286`, `ps_369293` same body)                                                                                                          | Fog-volume rasterisation                                                  | Placed volumes                                           |
| S-VPLACE   | frame3532                               | p61 (EID 7107)                                                       | `shaders/cs_365746.txt`                                                                                                                                                                | Placed-volume injection, 4x4x4 groups                                     | Placed volumes                                           |
| S-VGLOBAL  | frame3532                               | p61 (EID 7116)                                                       | `shaders/cs_365603.txt`                                                                                                                                                                | Global fog-layer injection with sun shadow                                | Density, sun, phase, jitter                              |
| S-VGLOBALN | frame245819                             | p63 (EID 8987)                                                       | `frame245819/shaders/cs_3307852.txt` (`frame79782/shaders/cs_2704.txt` same body)                                                                                                      | Same, plus 3D noise                                                       | Noise layers                                             |
| S-VLOCAL   | frame3532                               | p61 (EID 7125)                                                       | `shaders/cs_365292.txt`                                                                                                                                                                | Local-light injection                                                     | Local lights                                             |
| S-VINT     | frame3532                               | p61 (EID 7133)                                                       | `shaders/cs_366867.txt`                                                                                                                                                                | Front-to-back integration and history blend                               | Integration, temporal                                    |
| S-VAPPLY   | frame3532                               | p62 (EID 7151)                                                       | `shaders/ps_369302.txt`                                                                                                                                                                | Full-screen fog apply                                                     | Apply                                                    |
| S-FWD      | frame3532                               | p52                                                                  | `shaders/ps_376844.txt:9940-10075`                                                                                                                                                     | Forward material's own volume lookup                                      | Transparents                                             |
| S-WATERV   | frame3532                               | p71 (EID 7543)                                                       | `shaders/ps_376189.txt:1320-1330, 1545-1570`                                                                                                                                           | Water shader's volume lookups                                             | Water fog                                                |
| S-PARTV    | frame3532                               | p72 (EID 7592)                                                       | `shaders/ps_376923.txt:1850-1860`                                                                                                                                                      | Particle shader's volume lookup                                           | Particles                                                |
| S-SKY1     | frame3532                               | p37, p38-p48, p52 (EID 4046, 4067, 6879)                             | `shaders/ps_375934.txt`, `vs_375915.txt`                                                                                                                                               | Sky dome                                                                  | Sky                                                      |
| S-SKY2     | frame3532                               | same (EID 4053, 6886)                                                | `shaders/ps_376045.txt`                                                                                                                                                                | Cloud layer                                                               | Sky                                                      |
| S-CUBEFOG  | frame3532                               | p49 (EID 4190-4230)                                                  | `shaders/ps_369312.txt`                                                                                                                                                                | Fog marched into each face of the sky cube                                | Sky cube                                                 |
| S-SHAFT1   | frame3532                               | p73 (EID 8057)                                                       | `shaders/ps_369450.txt`                                                                                                                                                                | Sky mask from depth, 512x512                                              | Shafts                                                   |
| S-SHAFT2   | frame3532                               | p74-p76 (EID 8072-8106)                                              | `shaders/ps_369441.txt`                                                                                                                                                                | 8-tap radial blur                                                         | Shafts                                                   |
| S-UWGLOW   | frame14486                              | p91 first draw (EID 11576)                                           | `frame14486/shaders/ps_3504.txt`, `vs_3489.txt`                                                                                                                                        | Underwater glow composite with screen wobble                              | Underwater                                               |
| S-UWDRAW   | frame14486                              | p63 (EID 11149)                                                      | `frame14486/shaders/ps_270322.txt`; texture `frame14486/tex/e11149_r94945_s0_m0.jpg`                                                                                                   | Textured blended mesh only in the underwater frames                       | Ruled out as an underwater technique                     |
| S-WSHADE   | frame14486                              | p62 (EID 11065)                                                      | `frame14486/shaders/ps_9823.txt:393-407, 1398-1568`                                                                                                                                    | Full-screen water shading, from below                                     | Underwater surface                                       |
| S-CB3532   | frame3532                               | EID 4190, 7080, 7107, 7116, 7125, 7133, 7151, 8057, 8072, 8089, 8106 | `frame3532/cb/e<eid>_<stage>_<n>.txt`, decoded with `work/modern-rendering/rd/scratch-fog/cb.py` (mine)                                                                                | Constant blocks                                                           | Fog layers, grid, shafts                                 |
| S-CB13744  | frame13744                              | EID 10736, 11746, 11761, 11778, 11795                                | `frame13744/cb/`                                                                                                                                                                       | Constant blocks                                                           | Fog layers, shaft sun point                              |
| S-CB245819 | frame245819                             | EID 8987                                                             | `frame245819/cb/e8987_cs_1.txt`                                                                                                                                                        | Constant block                                                            | Fog layers, noise                                        |
| S-CB79782  | frame79782                              | EID 9041                                                             | `frame79782/cb/e9041_cs_1.txt`                                                                                                                                                         | Constant block                                                            | Six fog layers                                           |
| S-CB14486  | frame14486                              | EID 10510, 11065, 11576                                              | `frame14486/cb/`                                                                                                                                                                       | Constant blocks                                                           | Underwater fog layer, wobble                             |
| S-CB1093   | frame1093                               | EID 10585                                                            | `frame1093/cb/e10585_cs_1.txt`                                                                                                                                                         | Constant block                                                            | Deeper underwater fog layer                              |
| S-CB14144  | frame14144                              | EID 9474                                                             | `frame14144/cb/e9474_ps_*.txt`                                                                                                                                                         | Water shading constants at the surface                                    | Underwater diff                                          |
| S-VOLIMG   | 3532, 13744, 245819, 79782, 14486, 1093 | after integration                                                    | `<frame>/tex/e<eid>_r<id>_s<slice>_m0.jpg` (integrated volume slices 8/48/96/144/191, scatter volume slice 96); sheets `work/modern-rendering/rd/scratch-fog/img/vol1.jpg`, `vol2.jpg` | 3D texture slices                                                         | What is stored, shafts in the volume                     |
| S-LUTIMG   | frame3532, 13744, 245819                | EID 7116, 10736, 8987                                                | `frame3532/tex/e7116_r363847_s0_m0.jpg`, `e7116_r369068_s0_m0.jpg`, `frame245819/tex/e8987_r3306013_s0_m0.jpg`                                                                         | Phase table, blue noise, 3D noise slice                                   | Inputs                                                   |
| S-UWIMG    | frame14486                              | p53-p92                                                              | `work/modern-rendering/rd/scratch-fog/img/uw14486.jpg` (from `frame14486/targets/`), `work/modern-rendering/rd/scratch-fog/img/uwdist.jpg`                                             | Target images; wobble textures                                            | Underwater                                               |
| S-FINAL    | all                                     | -                                                                    | `work/modern-rendering/rd/scratch-fog/img/finals.jpg` (from `work/render-captures/small-*.png`)                                                                                        | What the player saw                                                       | Look                                                     |
| S-XML      | frame13744                              | chunks 74448, 74507                                                  | `work/modern-rendering/xml/frame13744.xml`                                                                                                                                             | Barriers on the shaft mask image                                          | Shaft consumer search                                    |

## Frame layout (fog, sky, shafts)

S-SIB "Frame layout" places the opaque pass, fog apply, water, transparents and post. The parts in scope, with
frame3532 numbering (S-P3532):

1. p35-p36: clear two of the three 320x144x192 RGBA16F volumes (the export prints them as 320x144).
2. p37: sky into a 2048x2048 map, only when an older-style liquid that reads it is on screen (frame3532, frame245819;
   S-SIB "older liquid").
3. p38-p48: sky dome and cloud layer into each face of an 87x87 RGBA16F cube; p49: fog marched into each face.
4. p52: opaque forward pass; its last two draws are the sky dome and cloud layer (EID 6879, 6886).
5. p58: ten transparent draws that bind the volume before it is built this frame (see 1.8).
6. p59-p60: fog volumes rasterised into 320x144 targets.
7. p61: four compute dispatches build the froxel volume.
8. p62: full-screen fog apply.
9. p66-p72: water, transparents and particles; each samples the volume in its own shader.
10. p73-p76: sun-shaft mask, 512x512 R32F (no consumer found).
11. Post (S-SIB); the glow composite at the start of the UI pass has an underwater variant.

Every frame has the same structure (S-MATCH: the fog, sky and shaft shader bodies hash equal in all eight frames,
except the global-injection variant with noise in frame245819 and frame79782).

## 1. Volumetric fog volume

### Resources

- Three RGBA16F 3D textures of 320x144x192 (70.8 MB each, 212 MB in total): a scatter volume (written by
  injection), and two integrated volumes used alternately as this frame's output and last frame's history
  (frame11769 writes cookie 442 and reads 446; frame13744 writes 446 and reads 442; `frame11769/frame.md` pass 82 and `frame13744/frame.md` pass 57).
- Both the scatter volume and this frame's output volume are cleared every frame (frame3532 p35-p36, 0.099 ms each;
  same pair in every frame, S-COST "vol-clears"). The scatter clear is needed (the injection passes add to it). The
  output clear is wasted: the integration writes every cell of it.

### Grid

- 320x144x192 in all eight frames (S-MATCH dispatch sizes; constants `cb/e7116_cs_1.txt` `[20]` = 1/320, 1/144, 320,
  144 and `[18].z` = 192). All eight frames render at 2720x1288, so the captures cannot show whether the grid follows
  resolution. 2720/320 = 8.5 and 1288/144 = 8.94 pixels per cell are not equal, so the grid is not render size
  divided by a tile size. `HYPOTHESIS`: a fixed quality setting.
- Cell rays: a cell (x, y) uses the view direction through its centre, built from two tangent constants (`[17]` =
  0.430, 0.204) and a forward component 0.2 (`cs_365603.txt:143-169`). There is no x/y jitter.
- Depth slices are cubic: the view depth of slice coordinate s (0 to 192) is
  `z(s) = Zmax * (s / 192)^3`, with Zmax = 5000 units (`[18].x` = 5000; `cs_365603.txt:191-201`). The inverse,
  `w = cbrt(z / Zmax)`, is the third texture coordinate every reader uses (`ps_369302.txt:88-98`). Slice 48 ends at
  78 units, slice 96 at 625, slice 144 at 2109, slice 191 at 4922: very thin slices near the camera, 192 slices
  over 5 km.
- Depth jitter: each cell samples a 128x128 blue-noise texture at ((x + 5)/128, (y + 5)/128), adds
  0.618 x frame index (`[18].w`) and keeps the fraction; the cell's sample sits at `s + 0.5 + (that - 0.5)`, so it
  moves inside its slice every frame on a golden-ratio sequence (`cs_365603.txt:170-201`). The noise texture is
  `frame3532/tex/e7116_r369068_s0_m0.jpg` (S-LUTIMG); it is the 128x128 BGRA8 input of the brief. The same texture
  dithers the sky (`ps_375934.txt:178-262`).

### The four dispatches (frame3532 p61, in event order)

| EID  | Shader                     | Groups x local size     | Reads                                                                                                                                         | Writes                             | ms    |
| ---- | -------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | ----- |
| 7107 | `cs_365746` placed volumes | `[80,36,48]` x (4,4,4)  | blue noise, phase table, front/back depth (2x R32F 320x144), volume id (R8G8_UINT)                                                            | scatter volume, read-add-write     | 0.095 |
| 7116 | `cs_365603` global layers  | `[40,18,192]` x (8,8,1) | blue noise, phase table, front/back depth, cascaded shadow map (D32 1536x1536x4), paged shadow (R32F 4096x4096 + R32_UINT 64x64x9 page table) | scatter volume, read-add-write     | 0.542 |
| 7125 | `cs_365292` local lights   | `[40,18,192]` x (8,8,1) | blue noise, light-cluster lists and light records                                                                                             | scatter volume RGB, read-add-write | 0.248 |
| 7133 | `cs_366867` integrate      | `[40,18,1]` x (8,8,1)   | scatter volume, history volume                                                                                                                | output volume                      | 0.381 |

(`frame3532/frame.md` pass 61; groups and local sizes from the shader headers `cs_*.txt:20-35`.) The placed-volume
dispatch is the 4x4x4 one of the brief; it is absent in frame79782, which rasterises no volume (S-P79782 p57-p58).

### What a cell stores

Scatter volume: RGB = in-scattered light times optical depth of the cell, A = optical depth of the cell (density x
the cell's length along the ray). Each injection adds `(colour x d, d)` for its optical depth d
(`cs_365603.txt:806-861`, `cs_365746.txt:350-416`), and the local-light pass adds RGB only, weighted by the A already
there (`cs_365292.txt:348-383`).

Output volume: for each cell, RGB = in-scatter accumulated from the camera up to the far side of that cell, A = 1 -
transmittance to that point (`cs_366867.txt:86-129`). One trilinear tap at (screen uv, cbrt(z/Zmax)) gives both
for any depth.

The volume slices confirm it (S-VOLIMG): in-scatter grows with depth, a bright band at the horizon appears in the
last slices, and the sun's forward-scatter glow sits at the sun's screen position (frame13744 slices 96-191).

### Density: global fog layers (`cs_365603.txt:641-861`)

The constant block holds a count (`[22]`.x: 3 in most frames, 6 in frame79782) and one record of nine float4 per
layer starting at `[23]`. Per layer and per cell, at ray distance r (view depth over the ray's forward component) and
world height h:

- Start: `ramp = clamp((r - start) / L)`, L = the cell's length along the ray, so a layer switches on at `start`
  within one cell.
- Base: `sigma = ramp * L * density * (1 + k2 * clamp(r / Zmax)^k1)`, a distance growth term (k1, k2 in record
  +8).
- Height (flag bits 32, 64, 128): `* clamp(exp(a * (h - h0)))` for a floor fade and `* clamp(exp(-c * (h - h1)))`
  for a ceiling fade (record +2). The shader multiplies by 1.4427 and uses exp2, the same thing.
- Shadow coupling (flag bit 2): `sigma *= mix(m, 1, shadow)`, so fog thins in shadow down to m (record +7.w).
- Noise (flag bits 4, 8, 16; only in the variant, `frame245819/shaders/cs_3307852.txt:803-958`): two octaves of a
  tiling 32x32x32 R8 noise texture sampled at world position times a scale, offset by a scroll (record +3, +4),
  summed, scaled, pushed through an S-shaped contrast curve, and mixed in by a strength (record +6.w); the noise
  also blends the colour toward a second colour where it is thin. The scroll offsets equal time (`[21].y`) times 10
  and times 6 per axis in frame245819 and frame79782 (`frame245819/cb/e8987_cs_1.txt` `[35]`, `[36]`, `[21]`), so the
  noise drifts with a wind of about 10 and 6 units per second. The noise texture: S-LUTIMG
  `frame245819/tex/e8987_r3306013_s0_m0.jpg`, smooth blobs.

Values read (S-CB3532 `cb/e7116_cs_1.txt` `[22]`-`[49]`; orders of magnitude):

| Frame            | Layer | Start  | Density /unit  | Distance growth   | Height terms                                    | Phase row | Notes                                                                                        |
| ---------------- | ----- | ------ | -------------- | ----------------- | ----------------------------------------------- | --------- | -------------------------------------------------------------------------------------------- |
| 3532 park        | 1     | 0      | 3e-4           | none              | above camera height, falloff 0.001              | 0.84      | sky-blue ambient, orange sun colour                                                          |
| 3532             | 2     | 3000   | 1e-2           | none              | band at camera height (0.01 below, 0.005 above) | 0         | grey-beige, the horizon band                                                                 |
| 3532             | 3     | 0      | 1.1e-3         | x(1 + 5 r/Zmax)   | above camera height, 0.008                      | 0.6       | dark blue ambient                                                                            |
| 245819 forest    | 1     | 200    | 1.5e-3         | none              | above 0, 0.001                                  | 0.9       | grey ambient, pink-red sun (1, 0.25, 0.17)                                                   |
| 245819           | 2     | 0      | 1e-3           | x(1 + 50 r/Zmax)  | band 0-50 (0.01, 0.02)                          | 0.45      | 3D noise, periods 300 and 400 units                                                          |
| 245819           | 3     | 0      | 1e-3           | x(1 + 100 r/Zmax) | above 0, 0.02                                   | 0.6       |                                                                                              |
| 79782 harbour    | 1-6   | 0-3000 | 5e-5 to 2.3e-3 | up to x51, x101   | several                                         | 0.24-0.9  | pink and orange sun colours, two noise layers (`frame79782/cb/e9041_cs_1.txt` `[23]`-`[76]`) |
| 14486 underwater | 3     | 0      | 1.5e-2         | x(1 + 10 r/Zmax)  | above camera height, 0.01                       | 0.6       | blue-green ambient, teal sun colour (section 5)                                              |

In frame3532, frame13744, frame14486 and frame1093 the height references equal the camera's world height (102.154 in
frame3532: the same number is the translation of the view-to-world row `[6].w`; 101.206 in frame13744, 89.81 and 90.47
underwater). `HYPOTHESIS`: those zones set fog heights relative to the camera. In frame245819 and frame79782 the
heights are absolute (0, 100, 300).

### Sun injection (`cs_365603.txt:245-657, 770-826`)

- Shadow: one comparison tap in the cascaded shadow map (four cascades, picked by depth against split distances in
  the shadow block, with a fade to lit near each cascade's border), times one comparison tap in a paged shadow
  atlas (4096x4096 R32F, 64x64 page table per level, 9 levels; the level is picked from log2 of the distance and the
  first resident page is used). So at most two shadow taps per cell, no filtering beyond the hardware comparison
  (`:258-424`, `:433-640`; constants `cb/e7116_cs_2.txt` `[5]`, `[11]`, `[17]`, `[135]`, `[136]`, `[142]`). Both are on in
  every frame studied (`[142]` = 1, 1, 1).
- Phase: a 128x64 R16F table (the brief's 128x64 R16F input; S-LUTIMG `frame3532/tex/e7116_r363847_s0_m0.jpg`),
  sampled at `u = 1 - cbrt((1 + cos theta) / 2)` where theta is the angle between view ray and sun direction
  (`[16]`), and `v` = the layer's phase row (record +0.w). u concentrates table columns near forward scattering. The
  image shows rows near v = 0 broad and rows near v = 1 sharply forward-peaked. `HYPOTHESIS`: v indexes an
  anisotropy parameter of a Henyey-Greenstein-like lobe.
- Per layer, the colour injected is `mix(shadowColour, ambient, shadow) + sunColour * sunWeight * shadow * phase`,
  times sigma (record +1 ambient and sun weight, +5 sun colour, +7 shadow colour). The ambient part is isotropic and
  unshadowed except through that mix.
- Inside a placed volume (next section) the global layers skip the shadow lookup and use shadow = 1
  (`cs_365603.txt:235-245, 424`).

### Placed fog volumes (p59-p60, `cs_365746`)

- p59 and p60 draw the same mesh pair (2 to 24 triangles depending on frame; S-P3532, S-P13744, S-P14486) into two
  sets of 320x144 targets with their own depth buffer. The pixel shader writes the slice index
  `ceil(192 * cbrt(z / Zmax))` and the instance id into R8G8_UINT, and the view depth into R32F
  (`ps_369307.txt:59-80`). With separate depth buffers per set, one set keeps the nearest surface and the other the
  farthest. `HYPOTHESIS` (depth test state is not in the export): front faces into p59, back faces into p60, giving
  per-column entry and exit depths and the id of the volume; one volume per column.
- `cs_365746` adds fog only for cells whose depth lies between entry and exit (`:118-196`). The volume id indexes a
  record list of up to two sub-layers, each with its own colour, density, height falloffs (exp scaled by 0.0144 =
  1.4427 / 100) and phase row, faded in over one cell after the entry (`:196-416`).
- Cost: 0.004-0.014 ms for the raster, about 0.096 ms for the dispatch in every frame that has it (S-COST).

### Local lights (`cs_365292`)

- Uses the forward renderer's light clusters (17x8x24 grid, logarithmic in depth from 0.2 to 2048 units;
  `cb/e7125_cs_2.txt` `[0]`, `[1]`); each cluster holds a count and up to 32 light indices (`:205-237`).
- Per light, only those with a volumetric flag set (`:282-287`): distance attenuation `(1 - clamp((d - r0) * k))^2`,
  a colour that blends between two colours with a smoothstep over distance, and a phase lobe
  `((1 - g) / sqrt(1 + g^2 - 2 g cos))^3` with g = 0.8, which is 1 straight ahead (`:288-357`). Scale 12 in
  frame3532 (8 in frame245819, 11.7 in frame79782; `[19]`).
- The light's colour is multiplied by the cell's optical depth, so lights only show where fog already is. No
  shadows for local lights. The underwater slices show the lamps as orange glows (S-VOLIMG frame14486).

### Integration and history (`cs_366867`)

- One thread per (x, y) column walks the 192 slices front to back in a fully unrolled loop (the file is 9,876
  lines; 192 reads and 192 writes).
- Per slice, with the cell's optical depth d and in-scatter S: `T_cell = exp(-d)`;
  `L += T * S * (1 - T_cell) / d`; `T *= T_cell`. This is the analytic integral of constant in-scatter across the
  cell, so thick cells do not over-brighten (`:86-129`).
- It writes `0.95 * history + 0.05 * (L, 1 - T)` for every slice, where history is the same cell of last frame's
  output (`:109-129`; 768 constants of 0.95 and 0.05 in the file). There is no reprojection: no matrix is read,
  only the grid size. So the result is an exponential average over about 20 frames at a fixed froxel. Combined with
  the per-frame depth jitter it removes banding along depth; under camera motion it must lag. The capture cannot
  show how visible that is.
- In frame3532 the ten draws of p58 (EID 6995-7044) bind this frame's output volume before p61 builds it; it was
  cleared at p35, so any fog they read is none (S-P3532 pass 58).

### How the result is applied

- p62 (EID 7151), one full-screen triangle, 0.10-0.15 ms (S-COST "fog-apply"): reads the pre-pass linear depth,
  computes `w = cbrt(clamp(z / Zmax))`, takes one trilinear tap of the output volume at (uv, w), and outputs it
  unchanged (`ps_369302.txt:84-111`). Blend: source x 1 + destination x (1 - source alpha), so
  `scene * T + L` (`frame3532/frame.md` pass 62: factors 1 and 7, Vulkan ONE and ONE_MINUS_SRC_ALPHA). No
  upsampling filter, no depth-aware weighting. Sky pixels (depth beyond Zmax) get the full 5 km column.
- Transparents, particles and water look the volume up themselves, with the same `cbrt(z / Zmax)` mapping:
  - Forward materials with a fog flag apply it by blend mode (`ps_376844.txt:9940-10050`): additive
    `c * T`; multiplicative `(c - 1) * T + 1`; modulate-2x `(c - 0.5) * T + 0.5`; alpha `c * T + L * alpha`;
    otherwise `c * T + L`. That keeps fog from being added twice under blending.
  - Particles: one tap per pixel (`ps_376923.txt:1850-1860`).
  - Water: two taps, at the water surface and at the refracted bottom (`ps_376189.txt:1320-1330, 1545-1570`;
    underwater frame `frame14486/shaders/ps_9823.txt:1541-1568`), because the water pass overwrites the fogged
    scene behind it.
  - The older liquid shader (`frame3532/frame.md` pass 66 binds the volume).

## 2. Analytic fog

There is no per-pixel analytic fog in any forward shader I read. Searching every frame3532 shader for the
fog-layer loop (count at `[22]`, nine-float4 records from `[23]`) finds only two files: the volume injection
(`cs_365603`) and the sky-cube fog (`ps_369312`). The forward shaders that fog a pixel do it through the volume
(section 1, "How the result is applied"). Distance, height, sun tint and colour gradient all live in the layer
records and reach a pixel only through the froxel volume, or through the cube for reflections.

The one analytic path is the sky-cube fog (p49, `ps_369312.txt:63-376`), which marches the same layers:

- For each texel of each 87x87 face, the ray direction from the face index and texel position (`:63-151`).
- 16 uniform steps of Zmax / 16 = 312.5 units from the camera position (`:152-365`; `cb/e4190_ps_2.txt` `[0]` is the
  camera's world position).
- Per step, every layer's density with start ramp, distance growth and height terms exactly as in the volume,
  colour = ambient + sun colour x weight x phase(table) with shadow fixed to a constant (`[1].w` = 1). No noise, no
  placed volumes, no local lights.
- The same per-step integral as the volume, stopping when transmittance falls below 0.001; output (L, 1 - T),
  blended over the sky already in the face with source x 1 + destination x (1 - source alpha) (`:333-376`;
  `frame3532/frame.md` pass 49).

So the main view and the reflection cube share one description of the fog; their difference is resolution,
shadowing and 16 against 192 steps.

## 3. Sun shafts and the depth-based "sunshafts and glare"

### What the player sees

The visible shafts are in the froxel volume. Each cell's sun term is multiplied by one or two shadow taps, so
shadow-map occluders carve dark streaks into the in-scatter, and the 0.95/0.05 history average with depth jitter
smooths them. The integrated slices show this directly: canopy silhouettes in the scatter volume of frame245819
(slice 96) and radial shadow streaks from the sun underwater (frame14486 slices 48-191) (S-VOLIMG). In frame13744
(into the sun) the sun appears as a forward-scatter glow in the volume around the sun's screen position and a
horizon band from layer 2; no streaks are visible in that frame's output (S-FINAL).

### The depth-based mask (p73-p76 in frame3532; same shaders in all eight frames)

- p73: one 4-texel gather of the pre-pass linear depth per 512x512 texel; output = fraction of the four that are
  sky (depth at or beyond 100,000) (`ps_369450.txt:75-110`; `cb/e8057_ps_1.txt` `[1]`).
- p74-p76: three radial blurs, ping-pong between two 512x512 R32F targets. Each pass takes 8 taps from the pixel
  toward the sun's screen point (stored in NDC with y flipped; frame13744: (-0.35, 0.90), u, v = 0.32, 0.05, where
  the sun is in the final image), at distances k x s x (pixel - sun) for k = 1..8, and outputs the sum times 0.075
  (`ps_369441.txt:76-230`). The step factor s per pass is 135 x 30 / 512 x c with c = 1/1024, 3/1024, 5/1024 in
  the three passes (`frame13744/cb/e11761_ps_2.txt`, `e11778_ps_2.txt`, `e11795_ps_2.txt`; same in
  `frame3532/cb/e8072`, `e8089`, `e8106`), so the three passes reach about 6%, 19% and 31% of the way to the sun;
  8 x 8 x 8 = 512 effective taps.
- Cost: 0.042-0.065 ms per frame (S-COST "shaft-mask" + "shaft-blur").
- Consumer: none found in any of the eight frames. No later pass lists the final target as an input
  (S-P3532 to S-P1093). In frame13744 the image's only barriers are the ones between the blur passes (S-XML chunks
  74448, 74507). After the last blur writes it there is no transition to shader read, and there is no copy to a
  CPU buffer. So in these frames it is computed and never composited. The mask image is still meaningful: in the
  underwater frame it holds clear radial rays (S-UWIMG `p067`).
- Reading of the options text: "depth-based sunshafts" fits this mask exactly (it is built from depth only).
  `HYPOTHESIS`: "glare" is the squared-blur term of the quarter-size glow composite (S-SIB section 8: `out = sharp +
a (blur - sharp) + b blur^2`), whose strength b is 0 in every frame dumped.

## 4. Sky

### Dome and clouds

- Two draws, 224 triangles in total, drawn three ways: into each cube face, last in the opaque pass for the main
  view, and into the 2048x2048 map when the older liquid needs it (S-MATCH; frame3532 p37, p38-p48, p52).
- Dome (`ps_375934.txt:100-278`): the base colour is a per-vertex attribute, optionally gamma-expanded. The vertex
  shader only transforms and passes it through (`vs_375915.txt`), so the sky gradient is in the vertex buffer.
  `HYPOTHESIS`: the CPU writes time-of-day band colours into the dome vertices. On top: a sun glow
  `glowColour * clamp((cos theta - c0) / (1 - c0))^3`, faded near the horizon by a vertex term, then
  triangular-distributed dither from the 128x128 blue noise.
- Cloud layer (`ps_376045.txt:115-275`): one 128x128 BGRA8 cloud texture at the mesh's UVs, times vertex colour;
  alpha from texture and vertex; a silver-lining term `sunColour * clamp(N.L)^2 * (1 - alpha)` added; the same
  dither. One layer, one texture, no ray marching.
- The 2048x2048 RGBA16F target of p37 is that sky alone, read only by the older liquid as its sky reflection
  (S-SIB "There is no planar reflection"; `frame3532/frame.md` pass 66 binds it). 0.113 ms when present.

### The 87x87 cube

- Rendered from the sky (p38-p48, six faces, dome + clouds) and then fogged by p49 (section 2), not filtered: p49
  is the fog march, and the export shows no mip chain for this cube (`frame3532/frame.md` pass 49: 87x87, 6 layers,
  1 mip).
- Readers: the probe ray-trace compute at the start of the next frame, `cs_371600` (frame3532 p0, binds the cube),
  and the water reflection compute `cs_371520` as the fallback for rays that leave the screen
  (`frame3532/frame.md` pass 70; S-SIB "Reflection"). No forward or fog shader reads it.
- So the fog colour does not come from the cube. The cube gets the fog, through the same layer records, so that
  reflections and sky lighting see a fogged sky.
- Cost: about 0.035 ms for the six faces and the fog (0.056 ms in frame79782, six layers) (S-COST).

## 5. Underwater (frame14486, frame1093)

Underwater frames run the same passes as the surface (S-UWONLY: only two shader bodies are used in both underwater
frames and no surface frame). Diff against the canal surface frame14144 (S-P14144 against S-P14486):

| Item                                 | Surface frame14144           | Underwater frame14486                                                                                                                                                                                  |
| ------------------------------------ | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Fog volume build                     | p54-p56, 1.40 ms             | p54-p56, 1.34 ms, same shaders                                                                                                                                                                         |
| Fog layer 3                          | park-like (1.1e-3, blue)     | density 1.5e-2, ambient (0.014, 0.134, 0.231), sun colour (0.16, 0.35, 0.47), weight 3, growth x(1 + 10 r/Zmax), height above camera with falloff 0.01 (`frame14486/cb/e10510_cs_1.txt` `[41]`-`[49]`) |
| Transparents before water            | p57: 6 shader sets, 17 draws | p57: 22 sets, 52 draws                                                                                                                                                                                 |
| Water G-buffer                       | p61, 0.276 ms                | p61, 0.189 ms, same shaders; the surface is seen from below (S-UWIMG `p061`)                                                                                                                           |
| Reflection-ray compute and cube mips | p62, 0.279 ms                | absent                                                                                                                                                                                                 |
| Full-screen water shading            | p63, 0.292 ms                | p62, 0.122 ms, same shader                                                                                                                                                                             |
| Transparents after water             | p64: 29 sets, 64 draws       | p63: 4 sets, 8 draws                                                                                                                                                                                   |
| Glow composite                       | plain, strength 0            | variant with screen wobble and 33% soft focus                                                                                                                                                          |

frame1093 (deeper) matches frame14486: same layer 3 values, camera height 90.47 instead of 89.81
(`frame1093/cb/e10585_cs_1.txt` `[41]`-`[49]`). Depth below the surface changes nothing in the fog, because the
height reference follows the camera.

- Fog: only parameters change; layer 3 becomes the water medium, about 14 times denser than the park's third layer.
- Light shafts underwater: from the volume. The sun term is shadowed by the cascaded and paged shadow maps, so
  walls and bridges cut streaks, and the forward-peaked phase row (0.6) makes them bright toward the sun (S-VOLIMG
  frame14486 and frame1093 slices). No projected caustics: no shader exists only underwater apart from the two
  below, and the opaque pass output shows no caustic pattern on the canal floor (S-UWIMG `p053`). No screen-space
  ray pass: the 512x512 shaft mask holds rays but has no reader (section 3).
- Water surface from below: drawn by the normal water G-buffer pass and the normal full-screen water shader. The
  region seen through the surface (sky and buildings in the opaque image) comes out dark blue (S-UWIMG `p057` to
  `p062`). A G-buffer flag bit (256) switches off a sun-dependent term (`frame14486/shaders/ps_9823.txt:393-407`).
  `HYPOTHESIS`: that bit marks the underside. The reflection cube is not refreshed underwater (no p62 compute).
- Full-screen effect: the glow composite variant (`frame14486/shaders/ps_3504.txt:118-176`, `vs_3489.txt`;
  constants `frame14486/cb/e11576_*`). A two-channel signed 128x128 noise, tiled about 23 x 10 times across the
  screen through a rotation-scale matrix with offsets (`vs_3489.txt:70-120`; `HYPOTHESIS`: offsets animate per
  frame), times a screen-space mask that is zero at the centre and highest at the edges (S-UWIMG `uwdist.jpg`;
  `HYPOTHESIS` on which texture is which: the signed one is the offset), displaces both the sharp and the blurred
  lookups by up to 0.0010 x 0.0021 of the screen (about 3 pixels). Then `out = sharp + 0.329 (blur - sharp)`.
  It runs at output resolution after up-scaling, before UI, 0.086 ms against 0.083-0.116 ms for the plain composite
  (S-SIB cost tables). It replaces the plain draw, so it costs nothing extra.
- Not underwater-specific: the other underwater-only draw (p63, EID 11149, 0.02 ms) is a textured, blended effect
  mesh whose texture is a sprite atlas of fire sparks (S-UWDRAW). It is a spell or object effect that happened to
  be in both underwater frames.
- No colour-grade change was found in scope. The LUT and tone-map passes are the same shaders (S-SIB); their
  constants for the underwater frames were not dumped.

## 6. Cost table

Render size 2720x1288, output 2968x1406 in every frame. Values in ms, summed event times (S-COST). "Volume build" =
the two clears + volume raster + all p61-equivalent dispatches. "Sky main" = dome + cloud draws in the opaque pass.
"Sky cube" = six faces of dome + cloud + the fog march.

| Frame                 | Volume build (passes)  | Apply       | Shafts (passes) | Sky main | Sky cube (passes) | 2048 sky map | Underwater extras                                     | Frame total |
| --------------------- | ---------------------- | ----------- | --------------- | -------- | ----------------- | ------------ | ----------------------------------------------------- | ----------- |
| frame3532 park        | 1.471 (p35-36, p59-61) | 0.142 (p62) | 0.065 (p73-76)  | 0.027    | 0.036 (p38-49)    | 0.113 (p37)  | -                                                     | 10.467      |
| frame13744 vista      | 1.611 (p50-51, p55-57) | 0.118 (p58) | 0.056 (p66-69)  | 0.039    | 0.039 (p38-49)    | -            | -                                                     | 11.726      |
| frame245819 forest    | 1.787 (p38-39, p62-63) | 0.133 (p64) | 0.061 (p75-78)  | 0.020    | 0.036 (p41-52)    | 0.115 (p40)  | -                                                     | 12.724      |
| frame79782 harbour    | 1.746 (p52-53, p57-58) | 0.100 (p59) | 0.059 (p67-70)  | 0.033    | 0.056 (p40-51)    | -            | -                                                     | 10.734      |
| frame14486 underwater | 1.537 (p49-50, p54-56) | 0.101 (p57) | 0.042 (p64-67)  | 0.019    | 0.033 (p37-48)    | -            | 0 net (wobble glow 0.086, p91; no reflection compute) | 11.657      |
| frame1093 deeper      | 1.574 (p57-58, p62-64) | 0.103 (p65) | 0.046 (p72-75)  | 0.024    | 0.035 (p45-56)    | -            | 0 net (wobble glow 0.087, p99)                        | 11.612      |

Volume build breakdown (frame3532 / frame245819 / frame79782): clears 0.198 / 0.199 / 0.196; raster 0.007 / 0.009 /
0.013; placed 0.095 / 0.095 / -; global layers 0.542 / 0.799 / 0.905; local lights 0.248 / 0.286 / 0.245;
integrate 0.381 / 0.399 / 0.387. The global-layer injection is the variable part: it grows with layer count and
noise (3 layers 0.54-0.63 ms; 3 layers with noise 0.80 ms; 6 layers with noise 0.91 ms). Fog is about 14-15% of
each frame's summed GPU time.

## What a three.js WebGPU port should take from this

1. One froxel volume, built by compute and read by everything (S-VGLOBAL, S-VAPPLY, S-FWD): opaque through one
   full-screen apply, transparents, particles and water through one tap each in their own shaders. In TSL: storage
   3D textures written by compute nodes, read as `texture3D` nodes.
2. Store integrated in-scatter in RGB and opacity (1 - T) in A, so every reader needs one trilinear tap and one
   premultiplied blend `scene * T + L` (S-VINT `:86-129`, S-VAPPLY, `frame3532/frame.md` pass 62).
3. Cubic depth slicing `z = Zmax (s/N)^3`, readers use `w = cbrt(z/Zmax)` (S-VGLOBAL `:191-201`, S-VAPPLY
   `:88-98`). Start from 160x72x96 for WebGPU and keep the grid a setting; the reference 320x144x192 at RGBA16F is
   212 MB for three volumes (section 1), too much for a browser default.
4. Integrate with the closed-form per-cell term `S (1 - e^-d) / d` (S-VINT), not a plain sum.
5. Jitter the sample depth inside each slice per frame with blue noise plus a golden-ratio sequence (S-VGLOBAL
   `:170-201`) and blend history; the reference blends 0.95/0.05 without reprojection (S-VINT). Add reprojection
   (previous view-projection, one extra matrix) to avoid the lag the reference accepts.
6. Do not clear the output volume every frame; only the accumulation volume needs it (frame3532 p35-p36; S-VINT
   writes every cell).
7. Describe fog as a short list of layers (start distance, density, distance growth, floor and ceiling height
   falloffs, ambient colour, sun colour and weight, phase row, shadow coupling, optional noise) and expose each as a
   lever (S-CB3532 `[22]`-`[49]`). The reference look of the five scenes comes from 3-6 such layers.
8. Phase function from a small 2D table (cos theta, anisotropy) sampled at `1 - cbrt((1 + cos)/2)` (S-VGLOBAL
   `:641-657`; S-LUTIMG). Build it once on the GPU from Henyey-Greenstein; one texture covers every layer's
   anisotropy.
9. Shafts come from shadowing the sun term per cell: one cascaded-shadow comparison per cell is enough when jitter
   and history smooth it (S-VGLOBAL `:258-424`; S-VOLIMG frame245819 and frame14486 show the streaks). Reuse the
   three.js CSM shadow maps rather than a separate shaft pass.
10. Local lights in the volume: reuse the forward renderer's cluster lists, distance falloff times a forward-peaked
    lobe, scaled by the cell's density (S-VLOCAL). Unshadowed is acceptable.
11. Optional fog volumes: rasterise their meshes at froxel resolution into entry and exit depth plus an id, then
    inject only between them (S-VRAST, S-VPLACE). A cheaper start is an analytic box or ellipsoid test per cell in the
    injection compute node.
12. Noise for drifting fog: a 32^3 tiling noise in world space, two octaves scrolled by time, through a contrast
    curve, only for layers that ask for it (S-VGLOBALN); it adds about 0.25 ms in the reference.
13. Fog the sky reflection cube with a 16-step march of the same layer list (S-CUBEFOG), so reflections and probe
    lighting match the main view at little cost (about 0.02 ms).
14. Sky: a vertex-coloured dome with a sun glow and one textured cloud layer, dithered with blue noise (S-SKY1,
    S-SKY2). Cheap and enough for this look; the haze over the sky is the volume's far end, not part of the sky
    shader.
15. Skip the depth-mask radial-blur shafts. The reference computes them and never uses them (section 3). If a
    screen-space glare is wanted later, three 8-tap passes at 512x512 cost about 0.06 ms (S-SHAFT2).
16. Underwater needs no separate fog system: switch the fog layers (one dense blue-green layer whose height is
    relative to the camera) and swap the final glow composite for an edge-masked noise wobble with a soft-focus mix
    (S-CB14486, S-UWGLOW). Skip reflection updates while under water (S-P14486 has no reflection compute).
17. Budget: about 1.5-1.8 ms for build + apply on an RTX 3070 at 2720x1288 with the full grid (section 6); the
    global-layer injection dominates and scales with layer count and noise.

## Not determined

- Whether the grid size follows render resolution or a quality setting: all eight frames render at the same size.
- Depth-test and cull state of the volume raster passes (p59/p60), hence which of the two R32F targets is the entry
  and which the exit; the export records no depth or raster state.
- Exact phase function in the 128x64 table and the mapping of its row parameter. The JPG export clips values above
  1; the numeric texels were not read.
- Whether history lag is visible in motion: one frame per scene cannot show it.
- The consumer of the 512x512 shaft mask, if any, outside these eight frames (for example under another option).
- What "glare" refers to in the options text; the glow composite's squared term is a guess.
- Why the global layers ignore the sun shadow inside placed volumes (`cs_365603.txt:235-245, 424`): intent unknown.
- How the water shader switches to the underside; flag bit 256 is a lead only, and per-material water data is in a
  structured buffer the constant dump does not cover (S-SIB "Not determined").
- Whether exposure, bloom or grading constants change underwater: not dumped for frame14486 or frame1093.
- The animation of the underwater wobble's noise offsets (one frame shows one offset).
- The source of the sky dome's vertex colours (CPU-side; not in the capture's shaders).
