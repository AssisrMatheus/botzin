# Modern rendering research notes

> **Status:** Built

The research behind the Modern rendering pages, kept as written so a later task can check a claim at its source.
Each note opens with its own **sources register**; [`../references.md`](../references.md) is the merged register the
spec pages cite. The notes are inputs to the spec, not the spec: where a note and a spec page disagree, the spec page
states the decision and why.

| Note                                                                               | Covers                                                                                                                                                                                                                                                                                                 | Method                                                                                                                       |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| [`threejs-r186-inventory.md`](threejs-r186-inventory.md)                           | Every three.js r186 node, material and API the Modern features use: signatures, defaults, passes, targets, costs, limits, with `path:line` in the installed package                                                                                                                                    | Read from `apps/game/node_modules/three/` (0.186.1)                                                                          |
| [`volumetrics-fog-godrays-raymarching.md`](volumetrics-fog-godrays-raymarching.md) | Froxel fog, analytic and height fog, light shafts, raymarching practice, WebGPU storage constraints                                                                                                                                                                                                    | Papers, engine documentation, three.js sources and PRs, web                                                                  |
| [`gi-ao-ssr.md`](gi-ao-ssr.md)                                                     | Ambient occlusion, global illumination options, screen-space and planar reflections, what the reference game ships as options                                                                                                                                                                          | Papers, engine documentation, three.js sources and PRs, web                                                                  |
| [`shadows-taa-dynres-compute.md`](shadows-taa-dynres-compute.md)                   | Cascaded and soft shadows, many lights, temporal AA and upscaling, dynamic resolution, WebGPU compute and threads                                                                                                                                                                                      | Papers, engine documentation, specs, three.js sources, web                                                                   |
| [`water-surface.md`](water-surface.md)                                             | FFT oceans in WebGPU, lower-tier water, foam, ripples, forward against deferred water, absorption and scattering                                                                                                                                                                                       | Papers, talks, open-source oceans, three.js sources, web                                                                     |
| [`foam.md`](foam.md)                                                               | Openly licensed sea-foam textures, procedural foam from write-ups and social media, a baked three-layer pattern; the reference foam combine checked                                                                                                                                                    | CC0 libraries and their licence pages, repositories, articles, X posts, the r186 source, the reference shader                |
| [`clouds-sky.md`](clouds-sky.md)                                                   | Clouds from baked 2.5D layers to raymarched volumes, sky maps refreshed over frames, cloud lighting, cloud shadows                                                                                                                                                                                     | Papers, talks, engine docs, three.js sources and PRs, web                                                                    |
| [`time-of-day-weather.md`](time-of-day-weather.md)                                 | Time of day and the sky model, sun colour at altitude, rain, lightning flashes, wind easing, the sky library behind ADR 0025 (accepted with conditions R1 to R9)                                                                                                                                       | Papers, talks, sky libraries and their sources, three.js sources, the original's missions, reference functions run under Bun |
| [`capture-water-post-aa.md`](capture-water-post-aa.md)                             | The reference frames' water, reflection, refraction, bloom, exposure, tone curve, grading, anti-aliasing, upscaling                                                                                                                                                                                    | RenderDoc exports of the reference captures                                                                                  |
| [`capture-lighting-shadows-ao.md`](capture-lighting-shadows-ao.md)                 | The reference frames' pre-pass, ambient occlusion, sun shadows, local lights, lighting model                                                                                                                                                                                                           | RenderDoc exports                                                                                                            |
| [`capture-fog-volumetrics-underwater.md`](capture-fog-volumetrics-underwater.md)   | The reference frames' fog volume, analytic fog, sun shafts, sky, underwater                                                                                                                                                                                                                            | RenderDoc exports                                                                                                            |
| [`heckel-articles.md`](heckel-articles.md)                                         | Eight web articles by M. Heckel as worked examples: real-time global illumination in TSL, the TSL and WebGPU field guide, motion and velocity buffers, caustics, raymarching, refraction, particles, clouds; and the sources they link                                                                 | The articles and their linked sources, read through a fetcher on 2026-11-17                                                  |
| [`upscalers-dlss-fsr.md`](upscalers-dlss-fsr.md)                                   | Whether DLSS, FSR 3 or FSR 4 can upscale the dynamic-resolution image in a WebGPU page, the browser "DLSS 5" demo, the FSR 3.1 upscaler as a design to port; a last-of-all item                                                                                                                        | Web search and the opened pages, 2026-11-17                                                                                  |
| [`shopify-skate-game.md`](shopify-skate-game.md)                                   | Shopify's BFCM 2026 browser skate game on three.js r187 WebGPU: the authors' thread post by post, checked against the shipped code (virtual shadow maps written with atomics, slot-table uber material, ink outlines, HDR output, glyph-bucket text, warm-up, WebTransport), and candidates for Botzin | The X thread read with `agent-browser`, the production bundles read at `file:line`, web search, 2026-12-02                   |

## Rules the capture notes follow

- The captures are proprietary (`../../architecture/vendor.md`). The notes describe what a pass or shader does in
  prose and arithmetic, with tap counts, loop bounds, sizes, formats and constants; **no shader text is reproduced**,
  translated or not, and no captured image is in the repository.
- Shader evidence is cited as `shaders/<file>.txt:<lines>` inside a frame's export directory, and passes as
  `frame<id> pass N (EID a-b)`. Those exports are under `work/` (git-ignored, regenerable as below).
- GPU times are RenderDoc's per-event durations on replay on the RTX 3070. They rank features; they are not exact.

## How the exports were made (2026-11-09)

The captures are D3D12 frames recorded through VKD3D-Proton, so they replay as Vulkan on an NVIDIA GPU.

1. **Structure without replay.** `renderdoccmd convert -f <capture>.rdc -o <out>.xml -c xml` writes every API call of
   the frame as XML (about 120 MB per capture), useful for debug labels and command parameters.
2. **Replay.** `qrenderdoc --python <script.py>` runs a script inside RenderDoc's embedded Python with the
   `renderdoc` module. It opens a window, so it runs under `xvfb-run` with a scratch profile directory
   (`XDG_DATA_HOME` under `work/`). On a profile's first run RenderDoc shows an analytics dialog that blocks the
   script; it was answered "Do not gather or submit any statistics".
3. **What the scripts write**, per capture, into `work/modern-rendering/rd/out/<frame>/`: `frame.md` and
   `passes.json` (passes grouped by render targets: formats, sizes, draw and triangle counts, blend state, per-event
   GPU duration from `EventGPUDuration`, and the resources bound to each unique shader set), `shaders/*.txt`
   (SPIR-V disassembly per unique shader with its bindings), `targets/*.jpg` (each pass's colour targets after the
   pass), `summary.txt` and `sheets/*.jpg` (a compact table and labelled contact sheets). A second script extracts
   constant-buffer values and texture slices at given events.
4. **Host rules applied.** Each replay ran alone under `flock work/.heavy.lock` and
   `systemd-run --user --scope -p MemoryMax=16G` (`AGENTS.md`, "Host memory"); a replay takes 2.5 to 5 minutes and
   6 to 9 GB.

The scripts are scratch files (`work/modern-rendering/rd/`). If the captures are read again, those scripts should
become a tool under `tooling/` (a Rust CLI that drives RenderDoc's Python, per INV-STRUCTURE-006), listed in
`tooling/index.md`; that is a task of its own, not part of the spec.

## Capture summary

| Frame         | Scene                      | Passes | Summed GPU ms | Render size | Output size |
| ------------- | -------------------------- | ------ | ------------- | ----------- | ----------- |
| `frame3532`   | Sunlit park                | 107    | 10.5          | 2720x1288   | 2968x1406   |
| `frame11769`  | Town square at dusk, lamps | 131    | 14.1          | 2720x1288   | 2968x1406   |
| `frame13744`  | Vista into the sun         | 97     | 11.7          | 2720x1288   | 2968x1406   |
| `frame14144`  | Canal surface              | 96     | 13.0          | 2720x1288   | 2968x1406   |
| `frame14486`  | Underwater                 | 95     | 11.7          | 2720x1288   | 2968x1406   |
| `frame1093`   | Deeper underwater          | 108    | 11.6          | 2720x1288   | 2968x1406   |
| `frame79782`  | Harbour at sunset          | 101    | 10.7          | 2720x1288   | 2968x1406   |
| `frame245819` | Forest at dusk, dense fog  | 108    | 12.7          | 2720x1288   | 2968x1406   |

All eight render at 2720x1288 (the size of their scene targets in `summary.txt`) and upscale to 2968x1406, a render
scale of 0.916 per axis.
