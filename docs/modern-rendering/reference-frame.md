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
