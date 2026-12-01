# The reference frames

> **Status:** Planned

What the eight reference captures do, pass by pass, and what each feature costs: the look and the budget the Modern
preset is measured against. This page summarises three capture notes, which hold the evidence (pass and event
numbers, shader line ranges, constant values):
[`research/capture-lighting-shadows-ao.md`](research/capture-lighting-shadows-ao.md),
[`research/capture-fog-volumetrics-underwater.md`](research/capture-fog-volumetrics-underwater.md) and
[`research/capture-water-post-aa.md`](research/capture-water-post-aa.md). How the captures were exported is in
[`research/index.md`](research/index.md).

The captures are of World of Warcraft retail (D3D12 through VKD3D-Proton, RenderDoc 1.46, RTX 3070), owned by
Blizzard Entertainment and kept under `vendor/render-captures/` (`../architecture/vendor.md`,
`../research/modern-shading-references.md`). They are studied for technique only; nothing from them enters the
repository. GPU times below are RenderDoc's per-event durations on replay: good for ranking, not exact.

## The scenes

| Frame         | Scene                  | What it shows the spec                                                      |
| ------------- | ---------------------- | --------------------------------------------------------------------------- |
| `frame3532`   | Sunlit park            | Cascaded shadows with soft edges, contact AO under foliage, probe GI, bloom |
| `frame11769`  | Town square at dusk    | 53 local lights, the most expensive GI update, many draws                   |
| `frame13744`  | Vista into the sun     | Forward-scattering fog around the sun, a horizon haze band                  |
| `frame14144`  | Canal surface          | Water reflection, refraction, sun glints and bloom halos                    |
| `frame14486`  | Under the canal        | Underwater fog, shafts from the shadowed fog volume, screen-edge wobble     |
| `frame1093`   | Deeper under the canal | The same at a lower camera                                                  |
| `frame79782`  | Harbour at sunset      | Six fog layers with drifting noise, glints, a cross-faded colour grade      |
| `frame245819` | Forest at dusk         | Dense coloured fog with canopy shadows cut into it                          |

All eight render at 2720x1288 and are upscaled to 2968x1406 (a render scale of 0.916 per axis). No target in any
frame is multisampled. The look is hand-painted textures under a strongly coloured HDR sun (colour 1.91, 0.89, 0.31
in the park), diffuse materials (only terrain has a specular term), fog in every direction, and a filmic tone curve
with a colour grade.

## The frame, in order

| #   | Step                       | What it does                                                                                                                                                                            | ms (park)  | Spec page                                          |
| --- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | -------------------------------------------------- |
| 1   | Probe GI update (compute)  | Traces 6 to 12 rays per probe for 7,800 to 21,800 probes against a software BVH; misses take the sky cube and the sun; blends into octahedral atlases with long hysteresis              | 2.07       | [`global-illumination.md`](global-illumination.md) |
| 2   | Water simulation (compute) | A 256x256 FFT ocean in 7 to 8 cascades, a GPU quadtree for the water mesh                                                                                                               | 0.28       | [`water.md`](water.md)                             |
| 3   | Light clusters (compute)   | A 17x8x24 cluster grid of up to 32 lights each, read only by fog and transparents                                                                                                       | 0.03       | [`lighting-shadows.md`](lighting-shadows.md)       |
| 4   | Pre-pass                   | Linear view depth (R32F) and view normals (RGBA16F, `n x 0.5 + 0.5`), reversed-Z depth, near plane 0.2 m                                                                                | 0.51       | [`frame.md`](frame.md)                             |
| 5   | Depth pyramid              | 12 levels of min and max linear depth; read only by the water reflection                                                                                                                | 0.10       | [`reflections.md`](reflections.md)                 |
| 6   | Ambient occlusion          | Intel's adaptive SSAO: deinterleaved half resolution, 5 to 32 tap pairs, two blurs per layer, full-resolution interleave                                                                | 0.93       | [`ambient-occlusion.md`](ambient-occlusion.md)     |
| 7   | Point-light buffer         | Each light a screen rectangle; Lambert from the pre-pass normal, `(1 - t)^2` window; additive into RGBA16F; no specular, no shadows                                                     | 0.13       | [`lighting-shadows.md`](lighting-shadows.md)       |
| 8   | Sun cascades               | Three cascades (plus one special slot) of 1536x1536 at 20, 60 and 180 m, every frame                                                                                                    | 0.09       | [`lighting-shadows.md`](lighting-shadows.md)       |
| 9   | Virtual shadow map update  | 9 clipmap levels of 64-texel pages in a 4096x4096 atlas, only invalid pages rendered                                                                                                    | 0 to 0.03  | [`lighting-shadows.md`](lighting-shadows.md)       |
| 10  | Sky                        | A vertex-coloured dome with a sun glow and one cloud layer; also into an 87x87 cube, which is then fogged with a 16-step march                                                          | 0.15       | [`fog.md`](fog.md)                                 |
| 11  | Shadow mask                | One full-screen pass: both shadow systems, 5-tap compare filter, 5% cascade blend, normal-offset bias; writes sun visibility, AO and a surface weight                                   | 0.29       | [`lighting-shadows.md`](lighting-shadows.md)       |
| 12  | Probe GI gather            | Half-resolution gather, full-resolution resolve, a 64x64x128 volume for transparents                                                                                                    | 0.82       | [`global-illumination.md`](global-illumination.md) |
| 13  | Opaque forward pass        | `sun x mask x N.L + albedo x ( light buffer + GI )`; hemisphere ambient switched off; Blinn-Phong on terrain only                                                                       | 0.80       | [`frame.md`](frame.md)                             |
| 14  | Fog volume build           | 320x144x192 cells, cubic slices over 5 km; placed volumes, 3 to 6 layers with one cascade tap and one virtual-map tap per cell, flagged lamps; exact per-cell integration; 0.95 history | 1.47       | [`volumetrics.md`](volumetrics.md)                 |
| 15  | Fog apply                  | One full-screen tap: `scene x T + L`                                                                                                                                                    | 0.14       | [`fog.md`](fog.md)                                 |
| 16  | Water                      | Its own G-buffer (depth, slopes, foam, id), a reflection compute, one full-screen shading pass                                                                                          | 0.6 to 1.2 | [`reflections.md`](reflections.md)                 |
| 17  | Transparents and particles | Soft particles from the pre-pass depth; each fogs itself from the volume                                                                                                                | 0.05       | [`fog.md`](fog.md)                                 |
| 18  | Sun-shaft mask             | A depth-based 512x512 mask with three radial blurs: **read by nothing**                                                                                                                 | 0.07       | [`volumetrics.md`](volumetrics.md)                 |
| 19  | Bloom                      | Soft-knee threshold, 7 levels of R11G11B10F, 13-tap down, 9-tap tent up                                                                                                                 | 0.30       | (built, T-132)                                     |
| 20  | Tone curve                 | CPU-set exposure, saturation, a square root, then a 256-entry filmic curve per channel from the constants                                                                               | 0.14       | [`roadmap.md`](roadmap.md), ADR B                  |
| 21  | Colour grade               | A 32x32x32 LUT stored as a 1024x32 strip; zones cross-fade by blending two strips                                                                                                       | 0.18       | [`roadmap.md`](roadmap.md), ADR B                  |
| 22  | FXAA                       | PC FXAA 3 at render size on the graded image                                                                                                                                            | 0.23       | [`temporal-aa.md`](temporal-aa.md)                 |
| 23  | Upscale and sharpen        | FSR 1 EASU to output size, RCAS at 0.2 stops                                                                                                                                            | 0.25       | [`temporal-aa.md`](temporal-aa.md)                 |
| 24  | Glow and UI                | A quarter-size blur composite (strength 0 outdoors; an edge wobble underwater), UI at output size in display space                                                                      | 0.27       | [`fog.md`](fog.md), "Underwater"                   |
| 25  | Final conversion           | A gamma power (1.0) to BGRA8, blit                                                                                                                                                      | 0.19       |                                                    |

The park frame sums to 10.5 ms; the town to 14.1 ms; the harbour to 10.7 ms.

## Cost by feature

| Feature                          | Park | Town         | Harbour | Share of the frame                             |
| -------------------------------- | ---- | ------------ | ------- | ---------------------------------------------- |
| Probe GI (update and gather)     | 2.9  | 5.6          | 4.0     | 28 to 40%                                      |
| Fog volume (build and apply)     | 1.6  | not measured | 1.9     | 14 to 15% (1.7 to 1.9 in the vista and forest) |
| Ambient occlusion                | 0.93 | 1.02         | 0.64    | 6 to 9%                                        |
| Shadows (cascades, update, mask) | 0.38 | 0.69         | 0.39    | 4 to 5%                                        |
| Pre-pass and depth pyramid       | 0.61 | 0.72         | 0.38    | 4 to 6%                                        |
| Water, when on screen            |      |              | 1.2     | 9 to 11% (1.2 in the canal too)                |
| Post, bloom to final blit        | 1.49 |              | 1.39    | 11 to 14%                                      |
| Point lights                     | 0.13 | 0.16         | 0.02    | about 1%                                       |

Values in ms on an RTX 3070 at 2720x1288. GI is the dominant cost; fog second; everything screen-space is cheap.

## Tone and grade

What turns the reference's HDR scene into the picture (`cap-*`; `research/capture-water-post-aa.md`, sections 4 to 6;
the curve tables decoded from the tone pass's constants, park EID 8321 and harbour EID 10279).

| Step        | Park                                             | Harbour                      | Notes                                                                                  |
| ----------- | ------------------------------------------------ | ---------------------------- | -------------------------------------------------------------------------------------- |
| Bloom added | strength 0.25                                    | strength 0.53                | Soft-knee threshold 0.5 and 0.46, added to the HDR scene before exposure               |
| Exposure    | x 0.283                                          | x 0.218                      | A constant set on the CPU per place; nothing on the GPU measures the image             |
| Saturation  | 1.03                                             | 1.00                         | Mixed against luminance                                                                |
| Encoding    | square root                                      | square root                  |                                                                                        |
| Curve       | 256-entry table, the same for R, G and B         | the same, slightly brighter  | Toe, a steep straight middle, a shoulder that reaches white at an exposed value of 1.0 |
| Grade       | 32x32x32 LUT                                     | blend of two LUTs, 85% / 15% | Zones cross-fade by blending the tables, not the images                                |
| Then        | FXAA, FSR 1 upscale, sharpen, UI, a gamma of 1.0 |                              |                                                                                        |

What the curve does to a grey scene value (after exposure), against three.js r186's operators at exposure 1 and
against no tone mapping (Classic), as the displayed value from 0 to 1:

| Scene value | Reference, park | Reference, harbour | three.js AgX | three.js ACES Filmic | No tone mapping |
| ----------- | --------------- | ------------------ | ------------ | -------------------- | --------------- |
| 0.02        | 0.22            | 0.26               | 0.14         | 0.08                 | 0.15            |
| 0.18        | 0.66            | 0.71               | 0.50         | 0.50                 | 0.46            |
| 1.0         | 1.00            | 1.00               | 0.79         | 0.88                 | 1.00            |
| 16          | 1.00 (clipped)  | 1.00 (clipped)     | 1.00         | 0.92                 | 1.00 (clipped)  |

**What it looks like.** Compared with the same HDR frame shown without a curve, the reference's curve makes the whole
image **brighter and softer**: shadows and mid-tones are lifted strongly (mid grey shows at about two thirds of
white instead of under half), contrast is gentle in the dark half and steep in the middle, and highlights reach white
early and clip instead of rolling off over a long shoulder, so the sun on water and bloom haloes burn to white. The
grade then pushes colour toward the place's mood: warm pink and orange at the harbour, a slight warm green in the
park. three.js's AgX and ACES on the same scene give a darker, flatter, less saturated picture with soft highlights;
they would need a higher exposure and a grade to approach it. So the reference's tone is closer to a **bright,
painterly display curve with a colour grade** than to a filmic camera response. (Side-by-side frames and a chart of
the curves were made from the captures for the owner on 2026-11-10; they stay under `work/modern-rendering/tone/`,
since captured images are not committed.)

ADR B decides whether Modern adopts a curve and grade like this one (a table curve and LUTs per map are cheap: one
full-screen pass, and the grade is content), or one of three.js's operators with a grade. **To try it now**, debug
builds have the `tone` and `grade` lever groups on the Modern preset (`../architecture/levers.md`, "Modern look
development"): the curve inside the `output` stage before the encode (a Lottes curve whose default shape matches the
reference's within about 0.01, or three.js's AgX, ACES, Neutral and Reinhard), and a 3D LUT in the `display` slot
after the encode, procedural or loaded from a `.cube` file. The LUT sits after the encode, as in the reference,
because grading tables are authored on displayed images.

## What the spec takes, changes or leaves

| Reference does                                                                         | Modern spec                                                                                                                                                                      | Why                                                                                                                      |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Probe GI traced in compute against a software BVH                                      | **Takes** the structure and the software BVH (`three-mesh-bvh/webgpu`, ADR 0027) but traces at bake time: at load and per lighting change, many rays per probe (`high`, `ultra`) | The map never changes (T-143) and lighting changes only on events (ADR 0028), so per-frame tracing would pay for nothing |
| Hemisphere ambient switched off                                                        | Sky ambient plus terrain sky visibility on `low` and `medium`; replaced by probes above                                                                                          | Phones cannot afford probes                                                                                              |
| ASSAO, half resolution, no temporal                                                    | **Changes** to three.js's `ssao()` and `ao()` (GTAO) at half resolution, applied to the ambient only                                                                             | Shipped in r186, no slower, more accurate                                                                                |
| Three cascades at 20/60/180 m, 5-tap compare, 5% blend                                 | **Takes** as the `high` starting values, through `CSMShadowNode`                                                                                                                 |                                                                                                                          |
| Cached virtual shadow map for long range                                               | **Changes** to a terrain horizon-shadow texture                                                                                                                                  | Long-range shadows here are terrain; the height grid gives them exactly                                                  |
| Full-screen shadow mask                                                                | **Leaves** for a measured second step (ADR E)                                                                                                                                    | three.js shadows per material; little overdraw in these scenes                                                           |
| Point-light buffer, diffuse only                                                       | **Takes** on tiers with the pre-pass; a batched pool on `low`                                                                                                                    | No material recompiles; one draw for all lights                                                                          |
| Froxel volume for all fog and shafts                                                   | **Takes** on `high` and `ultra`, with reprojected history and a smaller grid; a per-fragment evaluator of the same layers below                                                  | The reference's 212 MB of volumes is too much for a browser default                                                      |
| Fog as 3 to 6 layers                                                                   | **Takes** as the one fog model, as map content                                                                                                                                   | One description for every tier and the sky                                                                               |
| Screen-space reflection over the depth pyramid, sky-cube fallback, cached by direction | **Takes** the march and the fallback; the direction cache is deferred; planar fallback on `ultra`                                                                                |                                                                                                                          |
| FXAA, FSR 1 at 0.916, RCAS; no temporal AA                                             | **Takes** for the spatial tiers; the temporal tiers add a temporal resolve                                                                                                       | Temporal accumulation is what lets three.js's AO, SSGI and contact shadows run on fewer samples                          |
| Filmic table curve, LUT grade, CPU exposure                                            | **Open**: ADR B                                                                                                                                                                  | ADR 0015 Decision 4 requires an ADR to change tone mapping                                                               |
| Radial-blur shaft mask, unused                                                         | **Leaves**                                                                                                                                                                       | It contributes nothing to the frames                                                                                     |
| FFT water, foam, flow and ripples                                                      | **Takes** (owner, 2026-11-10; [`water.md`](water.md))                                                                                                                            | The owner wants the water to look like the reference                                                                     |

## Look calibration

T-467 (owner, 2026-11-20: the all-highest frames "look washed; make it closer to the reference frames"). Every value
below is an **authored Modern look value**, not the original's and not copied from the captures; where a reference
value guided it, the capture note is cited. Classic (every setting `classic`) reads none of them.

**How it is measured.** `frame-compare look` (`tooling/index.md`) on 640-px frames: the reference tiles of
`work/modern-rendering/finals.jpg` cropped to x 2 to 72 %, y 6 to 72 % (clear of the minimap, quest log, bars and chat),
the port's kitchen sinks at the `bot` pose cropped to x 2 to 72 %, y 6 to 95 % (clear of the radar and wind compass),
every setting `ultra`, after a 400-frame settle so the probe GI has baked. Luma is Rec. 601, 0 to 255.

| Frame                  | p1  | p5  | p50 | p95 | p99 | Mean  | Saturation | Local contrast | Below 32 |
| ---------------------- | --- | --- | --- | --- | --- | ----- | ---------- | -------------- | -------- |
| reference park         | 14  | 23  | 51  | 119 | 192 | 60.7  | 0.418      | 13.29          | 0.147    |
| reference town         | 13  | 21  | 45  | 92  | 122 | 48.8  | 0.377      | 11.74          | 0.190    |
| reference vista        | 25  | 38  | 113 | 242 | 246 | 130.0 | 0.282      | 11.92          | 0.024    |
| reference harbour      | 19  | 38  | 95  | 178 | 205 | 98.9  | 0.313      | 9.06           | 0.029    |
| reference forest       | 20  | 29  | 68  | 195 | 202 | 85.2  | 0.456      | 7.39           | 0.101    |
| world_1 before         | 56  | 70  | 156 | 230 | 249 | 156.8 | 0.339      | 11.76          | 0.000    |
| **world_1 after**      | 39  | 45  | 106 | 210 | 238 | 119.3 | 0.348      | 9.93           | 0.001    |
| swamp before           | 131 | 140 | 203 | 251 | 251 | 198.8 | 0.102      | 7.64           | 0.000    |
| **swamp after**        | 96  | 105 | 178 | 239 | 242 | 176.2 | 0.143      | 9.27           | 0.000    |
| metalworld_2 before    | 96  | 111 | 168 | 200 | 222 | 162.3 | 0.278      | 7.13           | 0.000    |
| **metalworld_2 after** | 71  | 78  | 146 | 188 | 210 | 139.6 | 0.322      | 7.92           | 0.000    |
| iceland before         | 128 | 152 | 204 | 237 | 248 | 200.3 | 0.050      | 15.37          | 0.000    |
| **iceland after**      | 68  | 85  | 125 | 216 | 234 | 135.6 | 0.067      | 14.44          | 0.001    |

Before is the same build with the old lever values (`work/t-467/mixes.txt` mix `old`; it already carries the fog
volume edge fix, which no lever reverts: swamp's frame before that fix measured p1 128, p50 190 in
`work/t-467/before-ultra/`). After: the shipped defaults. Nearest references: world_1 to the park and vista, swamp to
the harbour and forest, metalworld_2 to the town, iceland to the vista. Frames and sheets: `work/t-467/proof/`,
`work/t-467/sheet-before-after-ref.png`, `work/t-467/sheet-low-medium-ultra.png`.

**What lifted the blacks (fixed at the cause).**

1. **The Classic light balance in an HDR frame.** The real-time model lit with the mission's `Sun.color` and
   `Sun.ambient` at the same intensity pi, so the flat ambient was about as bright as the sun on flat ground (world_1:
   sun (0.7, 0.7, 0.6) at 25 degrees gives 0.30, ambient 0.30). The reference lights with a strongly coloured sun
   (1.91, 0.89, 0.31 in the park) and no hemisphere ambient at all, only probe GI
   ([`research/capture-lighting-shadows-ao.md`](research/capture-lighting-shadows-ao.md) section 6). Switching the sky
   ambient and probes off took world_1's p50 from 190 to 114 and p1 from 71 to 32, more than any other term.
   Now: the `look` group (`render-kit/stack/modern-look.ts`), applied only under the real-time model, scales the
   mission's sun by `look.sunGain` 2.2, pushes its hue from its own luminance by `look.sunSaturation` 1.8 (world_1's
   (0.7, 0.7, 0.6) becomes (1.56, 1.56, 0.99): warm, its own hue), and sets the sky part of the ambient (the interim
   hemisphere, the Modern sky ambient, the probes' sky misses) to `look.ambient` 0.3 of the mission's. The probes' sun
   bounce is not scaled: it is the reference's whole ambient.
2. **A fog volume bleeding over the playfield.** The seeded volume layers had height edges soft over 4 m (falloff
   0.25 per metre); swamp's volume (10 to 41 m, visible distance 15 m) under a bot on the 40.75 m shore veiled its own
   feet by about 40 % where the original shows about 5 %: the pale lavender frame. Now 2 per metre
   (`world-fog-layers.ts` `VOLUME_EDGE_FALLOFF`; [`fog.md`](fog.md) "Where it lives").
3. **A uniform near-camera haze.** The volumetric beam medium (`volumetrics.airDensity` 0.0015 per metre, ambient
   0.4 of the fog colour) veiled 14 % of a dark surface at 100 m everywhere. Now 0.0005 and 0.2: the shafts stay, the
   playfield clears.

Not causes, checked: the output curve (the Lottes fit maps 0 to 0 and 0.002 scene to luma 12, no raised toe; ADR 0051),
bloom (selective: the emissive MRT only, so its threshold of 0 is no veil), fog applied twice (at `high` and `ultra`
the volume read replaces the analytic evaluator), the fog blend (extinction-weighted, `surface x T + L` with
`(1 - T) / depth`).

**Values (old to new).**

| Lever                              | Was    | Now    | Why                                                                                      |
| ---------------------------------- | ------ | ------ | ---------------------------------------------------------------------------------------- |
| `look.sunGain`                     | (1)    | 2.2    | the sun leads its shaded side as in the reference                                        |
| `look.sunSaturation`               | (1)    | 1.8    | a coloured sun in the mission's own hue (2.5 turned swamp's blue sun violet)             |
| `look.ambient`                     | (1)    | 0.3    | the sky ambient well under the sun; 0.15 to 0.35 measured alike on world_1               |
| `tone.exposure`                    | 0.7    | 0.5    | medians and highlights near the reference's (ADR 0051 amendment 1)                       |
| `tone.saturation`                  | 1      | 1.1    | stands in for the reference's LUT grade (ADR 0051 amendment 1)                           |
| `ambient.aoIntensity` (max 2 to 4) | 1      | 2      | contact darkening; the reference's ASSAO runs at power 3                                 |
| `volumetrics.airDensity`           | 0.0015 | 0.0005 | cause 3                                                                                  |
| `volumetrics.airAmbient`           | 0.4    | 0.2    | cause 3                                                                                  |
| fog volume edge falloff (per m)    | 0.25   | 2      | cause 2                                                                                  |
| `reflections.albedoTint`           | (0)    | 0.7    | metal reflects in its paint's colour ([`reflections.md`](reflections.md) table, retuned) |

**Per map (round 2).** Each map has a row in `modern-look.ts` `MAP_LOOKS` over a default (world_1's calibration);
the `look` levers scale the active row (1 = the row; `look.exposureBias` adds stops). The match selects the row by
map name before it builds the world. The row also selects the [liquid presentation](water.md#liquids-as-built-t-461) for its shores and open water. The lighting values answer each mission's sun, ambient and fog:

| Map          | Sun gain | Sun sat. | Ambient | Ambient hue | Exposure bias | Other                                                                         |
| ------------ | -------- | -------- | ------- | ----------- | ------------- | ----------------------------------------------------------------------------- |
| default      | 2.2      | 1.8      | 0.3     | 0.8         | 0             | fog saturation 1.4; valley haze 0.004/m from 150 m, 6 m below the eye         |
| iceland      | 2.2      | 1.4      | 0.41    | 1           | +0.8          | snow white (p50 174), shadow guard 0.53                                       |
| swamp        | 1.1      | 1.2      | 0.5     | 0.8         | -0.65         | cloud light 0.45; fog saturation 2; valley haze 0.02/m from 120 m, 4 m below  |
| metalworld_2 | 2.2      | 1.8      | 0.4     | 0.8         | 0             | ground bounce (0.03, 0.12, 0.04); zenith hue 1, shade 0.45; fog volumes x 0.4 |
| world_4      | 2.2      | 2        | 0.25    | 0.8         | 0             | ground bounce (0.1, 0.035, 0): not measured (no sink run)                     |

**Round 2 causes (fixed at the source).** (4) The foam took the sun's irradiance through a hard step with no Lambert
1/pi: about 3 times too bright, 6 times the ground under swamp's 10-degree sun (`liquid-surface-nodes.ts`). (5) The
sky ambient and the probes' sky anchored the Modern sky's SH to the mission ambient per channel, which greyed the shade;
`ambientHue` keeps the sky's own hue at the mission's level (`ambient.ts`, `probe-gi-bakes.ts`). (6) The sky SH took
the cube's bright lower half as a second sky on side and down faces; below the horizon it now takes a ground of 0.25 of
the horizon's radiance (`sky-sh.ts`; the cube draws no sun disc, so no second sun). (7) Cloud shadows shaded the whole
playfield at the maps' coverages and low suns; the ground now takes a light-function mask with a capped share
([`clouds.md`](clouds.md) "Ground cloud shadows").

**Round 3.** The shadow guard (`validation/sink.ts` `shadowCheck`) waits for the lighting to settle after each sun it
sets and for a temporal history to clear (32 frames) before each read: the same settings read 0.377 and 0.378 where they
read 0.74 to 0.94. Values: `shadows.contactDistance` 0.95 (was 0.6; under the r187 limit of 1 m), metalworld_2
`abyssShade` 0.3 (the fog's in-scatter on a downward ray darkens toward the nadir: `world-fog-layers-node.ts`), the
weapons' `emissive.effectGain` 1.2 (was 2) and `emissive.additiveGain` 0.4 (was 1): the SingleCannon puff stops blooming
to white and keeps its datablock blue. Tried and left: AO radius 2 and intensity 3 (no measurable change at the sinks),
`localLights.gain` 8 at dusk (the burst's light falls behind a ridge at the `fx` pose), `volumetrics.sunScatter` 4 with
`beamAnisotropy` 0.85 (glare that floods the sky, no shafts: nothing occludes the sun at world_1's sky pose).

**Round 4 (2026-11-21).** (8) The Modern sun direction is a look value per map ([ADR 0057](../adr/0057-modern-sun-direction.md)):
world_1 120/40, swamp 0/28, world_4 120/35, iceland -70/40, metalworld_2 the mission's; the real-time model lights
with it, Classic keeps the mission's. (9) The output curve takes a per-map `contrast` and `outputSaturation` scale
(`output-transform.ts`) and the probe GI a per-map `probeGain` (`probe-gi.ts`). Rows: world_1 contrast 1.25, exposure
-0.25, saturation 1.1; swamp contrast 1.3; world_4 contrast 1.1; metalworld_2 contrast 1.15, `abyssShade` 0.15;
iceland ambient 0.16, probe gain 0.5, sun gain 3.5, exposure -0.15, contrast 1.15 (iceland's wash was the fill: sky and
probe bounce near the sun's level, the exposure pushing snow into the shoulder, where lit and shaded snow both read
white). (10) Lava (`liquid-surface-nodes.ts`): a two-octave warp and a second plate field splitting about half the
plates make the crust irregular; the crust colour darker; the lava block's cover 24 times the Classic coverage (6 left
world_4's lit sand showing through at about half); `lavaScale` 9, `lavaCrack` 0.2, `lavaGlow` 1.6. Measured on the bot
pose, every setting `ultra`, 400-frame settle, real GPU, 640-px tile, crop (13, 22, 448, 320); before = the T-450 final
validator's frames (`work/t-450/validator-final/look-*/`), after = `work/t-467/r4/proof/{ua,ub}/`:

| Sink         | p1 / p5 / p50 / p95 / p99 before | after                     | Saturation before / after | Local contrast before / after |
| ------------ | -------------------------------- | ------------------------- | ------------------------- | ----------------------------- |
| world_1      | 43 / 50 / 115 / 210 / 239        | 48 / 59 / 128 / 209 / 217 | 0.325 / 0.416             | 9.64 / 11.43                  |
| swamp        | 58 / 63 / 82 / 166 / 214         | 35 / 46 / 69 / 191 / 224  | 0.300 / 0.388             | 5.55 / 6.40                   |
| world_4      | 11 / 28 / 114 / 191 / 202        | 12 / 30 / 136 / 209 / 219 | 0.625 / 0.606             | 10.77 / 12.39                 |
| metalworld_2 | 41 / 48 / 153 / 198 / 215        | 24 / 33 / 135 / 193 / 217 | 0.374 / 0.424             | 9.81 / 9.83                   |
| iceland      | 99 / 121 / 173 / 241 / 252       | 55 / 67 / 200 / 222 / 232 | 0.053 / 0.055             | 15.95 / 15.23                 |

world_1's p5 rose (50 to 59): the slope in front of the camera is now in sun, where it stood in its own shade.

**What still differs, and whose it is.** The swamp's water foam field clips to white under the stronger sun, and its
cloud sky stays pale (the clouds and liquids phase owns `features/clouds/`, `features/liquids/` and `sky.ts`).
metalworld_2's frame is dominated by its green sky and fog (mission fog (0.4, 0.7, 0.4)). Missing cast shadows are
another agent's fix and are not compensated here. Per-map fog taste (a coloured band at distance, height fog in
valleys, the playfield kept clear) is proposed in T-467's Questions, not built.

**Round 5 (T-517 Part A, 2026-11-29).** Authored Modern look retune under [ADR 0051 Amendment 2](../adr/0051-modern-output-transform.md#amendment-2-t-517-2026-11-29-khronos-pbr-neutral-unclamped-hdr-and-per-map-procedural-grade):
unclamped linear HDR additive composite (`additive-pass.ts`), Khronos PBR Neutral (`exposure` 0.85, `saturation` 1.05,
0.18-pivoted `contrast` 1.04), bounded per-map procedural 32x32x32 display LUT (`output-transform.ts`), and retuned
`MAP_LOOKS` rows for all 10 shipped maps (including `world_5` ADR 0057 sun `135/38` with `ambientHue` 0.15,
`fog.volumeDensity` 0.25, `probeGain` 0.3; `iceland` `sunGain` 2.15, `exposureBias` -0.22; `swamp` `sunSaturation` 0.4,
`fog.saturation` 0.5, `exposureBias` 0; unused liquid foam fields `openWaterFoam`/`shoreFoam` removed).

T-517 Part J adds two GI fields to the rows, `giSkyBoost` and `giSunBoost` (1 by default; world_4 3 and 3, iceland 3
and 2, swamp 2.5 and 1): the sky's and the sun's share of the indirect light only, chosen against Classic region luma
([`global-illumination.md`](global-illumination.md#indirect-boost-t-517-part-j)).

Measured on the 7 sinks (`bot` pose, `1280x720`, real GPU `nvidia/ampere`, `high=false`, `frame-compare look` crop
`26,43,896,640`; `work/look-pass/a/{ultra,medium}/`, sheets `work/look-pass/a/sheets/*.jpg`, run records
`work/runs/0876599f-0bff7ff8d46782bb/t517a-{ultra,medium}.result`):

| Sink           | Tier   | p5  | p50 | p95 | p99 | Mean  | Saturation | Local contrast | Below 32 |
| -------------- | ------ | --- | --- | --- | --- | ----- | ---------- | -------------- | -------- |
| `world_1`      | ultra  | 46  | 123 | 211 | 242 | 124.2 | 0.454      | 9.77           | 0.020    |
| `world_1`      | medium | 32  | 105 | 209 | 242 | 112.4 | 0.456      | 10.99          | 0.048    |
| `world_3`      | ultra  | 49  | 80  | 125 | 148 | 80.5  | 0.474      | 13.37          | 0.006    |
| `world_3`      | medium | 44  | 72  | 118 | 148 | 73.8  | 0.510      | 14.85          | 0.016    |
| `world_4`      | ultra  | 12  | 87  | 171 | 185 | 86.6  | 0.825      | 8.49           | 0.201    |
| `world_4`      | medium | 8   | 81  | 165 | 182 | 81.2  | 0.837      | 9.21           | 0.239    |
| `world_5`      | ultra  | 118 | 185 | 242 | 244 | 185.2 | 0.345      | 4.77           | 0.001    |
| `world_5`      | medium | 103 | 154 | 238 | 242 | 166.8 | 0.346      | 5.45           | 0.001    |
| `swamp`        | ultra  | 30  | 72  | 192 | 231 | 78.1  | 0.360      | 3.46           | 0.060    |
| `swamp`        | medium | 30  | 75  | 219 | 232 | 81.9  | 0.371      | 3.76           | 0.065    |
| `metalworld_2` | ultra  | 22  | 124 | 148 | 172 | 105.2 | 0.422      | 7.97           | 0.122    |
| `metalworld_2` | medium | 11  | 128 | 161 | 183 | 109.1 | 0.401      | 9.67           | 0.180    |
| `iceland`      | ultra  | 113 | 196 | 236 | 239 | 189.3 | 0.134      | 19.31          | 0.008    |
| `iceland`      | medium | 18  | 159 | 231 | 236 | 140.8 | 0.240      | 20.54          | 0.089    |

Whole-frame 255 clipping across all 28 ultra+medium frames is at most `0.008 %` (budget `<= 1 %`). Region mean hue
deltas vs Classic (ultra): `world_1` hill `3.6°`, `metalworld_2` steel `2.6°` / acid `0.3°` / sky `5.6°`, `world_4`
rock `7.8°` / lava `4.3°` / sky `3.9°`, `world_3` water `1.8°`, `swamp` storm clouds `7.5°` / brown water `13.5°`
(low-sat 0.24), `world_5` tan deck `9.9°` / grey deck `9.8°` (down from `26°`), `iceland` water `11.0°` / snow `14.4°`
(low-sat 0.06-0.11).

## Map moods (T-517 Part I)

The rule later look work on a map is judged against (owner, 2026-12-01, after Blizzard's method in the WoW: Forever
interview: match the original first, then decide each zone's mood from four questions, any deviation true to the
original's intent). Each row answers the four questions from the mission's own data (`<map>.mis` `Sky` and `Sun`) and
the clean Classic frame (`work/look-pass/i/after/sink-<map>/{bot,sky}.classic.png`, Rec. 709 luma of the sRGB bytes,
`work/look-pass/i/classic-mood.txt`), and says what a `MAP_LOOKS` row (`modern-look.ts`) may change. Everything else
stays the original's: the sky's hue (within 10 degrees of the Classic frame's sky band at every level) and the horizon,
which the fog's horizon layer paints in the mission's colour ([`fog.md`](fog.md#the-horizon-layer-t-517-part-i)), the
liquid surfaces ([`water.md`](water.md#surface-colour-through-the-modern-output-t-517-part-g)), and the grade bounds
`clampMapGrade` enforces (white balance within 0.06, tints within 0.035, contrast within 0.1, saturation 0.7 to 1.3).

| Map          | How far you see (fog start to visible distance; volumes) | How dark (Classic luma p5 bot / sky)   | How vivid (Classic mean chroma) | Feeling (sky, sun, fog)                                                    | The Modern grade may                                                                                    |
| ------------ | -------------------------------------------------------- | -------------------------------------- | ------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| world_1      | 300 to 500 m; a storm volume at 0 (off)                  | 30 / 37: deep shade under a bright sky | 40: warm, moderate              | late-afternoon desert: painted sunset box, grey 0.82 haze                  | deepen the canyon shade and warm the sun; never cool or blue the sky (it is the painted sunset)         |
| world_3      | 100 to 1000 m; dense 0 to 75 m volume over the sea       | 104 / 113: nothing dark                | 84: one saturated cyan-blue     | sunken, calm, airy: sky_day, pure blue fog (0, 0.5, 1)                     | add depth below the surface; keep the milky cyan, never cobalt; no darkening of the sea                 |
| world_4      | 300 to 500 m; a thin volume at 190 to 197 m              | 30 / 41: charcoal crevices             | 93 to 131: the most saturated   | volcanic heat: red sky (sky_redsky), orange fog                            | keep the orange saturation and the dark crevices; never neon, never pink                                |
| world_5      | 400 to 500 m; a 0 to 5 m floor volume                    | 70 / 34: a dark sky over a lit deck    | 46: ochre and slate             | a space dock at night: painted sky_space with its moon, amber horizon      | brighten nothing in the sky; keep the amber band and the warm deck; contrast on the deck only           |
| swamp        | 200 to 500 m; a 10 to 41 m mist volume                   | 52 / 37: the darkest, mid-greys only   | 18 to 21: nearly grey           | a storm night: sky_nightsky, blue moon, grey-violet fog                    | moody and dark, low saturation; never violet or purple clouds; the mud stays grey-violet, not red-brown |
| metalworld_2 | 1000 to 1200 m; three green volumes from 0 to 60 m       | 66 / 11: black void under the decks    | 39 to 52: one green             | toxic steelworks: sky_greenclouds, green fog (0.4, 0.7, 0.4)               | the void may go darker (`abyssShade`); the green keeps its hue, never yellow or neon                    |
| iceland      | 300 to 500 m; a 0 to 71 m volume the sink stands in      | 142 / 131: nothing dark, near white    | 8 to 15: pale pink and white    | a calm snowfield: pink sky_iceland with mountains, grey haze, falling snow | keep the snow textured and unclipped; the pink sky and the mountains stay visible; no overcast          |

## Covers

- `apps/game/src/render-kit/stack/modern-look.ts` the per-map look rows, the `look` levers and the resolved look (`windSway`: the foliage sway's wind scale, swamp 2; `time-of-day-weather.md` 6.1)
- `apps/game/src/render-kit/stack/scene-lighting.ts` the real-time sun colour, direction (ADR 0057) and the hemisphere level from the look
- `apps/game/src/render-kit/stack/features/output-transform.ts` the Modern Neutral output stage and bounded per-map procedural 32x32x32 display LUT
- `apps/game/src/render-kit/stack/features/tone-params.ts` the `tone` and `grade` levers, grade clamps and `neutralTone`/`modernTone` CPU twins
