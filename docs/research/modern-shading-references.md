# Modern shading references (RenderDoc captures)

> **Status:** Reference only

Frame captures from another game, kept as references for the **Modern** graphics preset (ADR 0018,
`requirements.md` G1): how a current shipping renderer orders and costs its underwater, reflection, lighting, fog and
GI passes. They are **not** evidence about Botzin, and nothing here is a rule, value or behaviour of the original.

## Source

- **Game:** World of Warcraft retail, Direct3D 12, run through Proton-CachyOS (VKD3D-Proton, so D3D12 shown as Vulkan).
- **Captured:** 2026-11-09 by the owner, in two sessions (16:49 and 18:05), RenderDoc 1.46 (Vulkan layer, `ENABLE_VULKAN_RENDERDOC_CAPTURE=1`),
  NVIDIA GeForce RTX 3070, driver 615.78.
- **Licence:** proprietary, Blizzard Entertainment. Study only: read the draw order, pass structure, render-target
  formats and timings. **Copy nothing**: no shader code (not even translated to WGSL or TSL), no textures, meshes or
  captured images enter the repository or a build.
- **Where:** `vendor/render-captures/` (git-ignored, about 2 GB each; `docs/architecture/vendor.md`). Thumbnails
  extracted with `renderdoccmd thumb` are in `work/render-captures/`.
- The first test capture of the session (`frame3121`, 16:25) was left out.

## Captures

The topic of each capture was read from its thumbnail, then checked against its passes in the exports
(`../modern-rendering/research/`).

| File (`wine64-preloader_2026.11.09_16.49_…`) | Topic      | Scene                                                                                  |
| -------------------------------------------- | ---------- | -------------------------------------------------------------------------------------- |
| `frame11769.rdc`                             | Lighting   | Town square at dusk: many local point lights (lamps), shadowed buildings, characters   |
| `frame13744.rdc`                             | Fog        | Open vista into the sun: sun disc, distance and atmospheric haze over towers and trees |
| `frame14144.rdc`                             | Reflection | Canal surface: sky and building reflections, sun glint highlights, the shoreline       |
| `frame14486.rdc`                             | Underwater | Under the canal: underwater fog tint, light shafts, stone walls                        |
| `frame1093.rdc`                              | Underwater | Same canal, deeper and murkier: thicker fog, visible light shafts                      |
| `frame3532.rdc`                              | GI         | Sunlit park: dappled tree shadows on grass, sky ambient, bounce light on walls         |

Second session (file prefix `wine64-preloader_2026.11.09_18.05_…`):

| File              | Topic           | Scene                                                                                                                       |
| ----------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `frame79782.rdc`  | Fog, reflection | Harbour shore at sunset (captured 18:23): pink haze over the sea, distant ships fading into fog, sun glint on shallow water |
| `frame245819.rdc` | Fog             | Forest at dusk (captured 19:41): dense coloured height fog, backlit tree silhouettes, light scattering through the canopy   |

## How to use them

- Open with `qrenderdoc <file>`. In the Event Browser, the clock button gives each event's GPU time; the
  Performance Counter Viewer gives more counters. Replay needs the same kind of GPU (NVIDIA, Vulkan).
- Shaders show as SPIR-V decompiled from DXIL; read them for technique, never copy them.
- A Modern feature task cites the capture and event IDs it studied, and records the costs it measured, next to its own
  measurements of the port (`docs/best-practices/threejs.md`).
- Headless exports of every capture (pass tables, per-pass GPU time, shader disassembly, target images) and the
  analysis of what each pass does are described in
  [`../modern-rendering/research/index.md`](../modern-rendering/research/index.md); the Modern specification built on
  them is [`../modern-rendering/index.md`](../modern-rendering/index.md). The topics in the tables above were
  confirmed there: every capture renders at 2720x1288 and upscales to 2968x1406.
