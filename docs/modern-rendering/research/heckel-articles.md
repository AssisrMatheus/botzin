# Maxime Heckel's articles: research notes

> **Status:** Built (research notes, 2026-11-17)

Date: 2026-11-17. Scope: the web articles by Maxime Heckel that the owner asked the Modern rendering pages to
reference, and the sources those articles link to. They are worked, public examples of techniques the spec pages
already weigh, several of them in three.js TSL and WebGPU compute, which is this project's base (ADR 0002).

How to read this note:

- A digest states **what the article says**, in prose and arithmetic. No code is copied from an article. A code
  sketch in this note or on a spec page is the port's own, written against the installed three.js r186 from the
  formulas, in the port's style (TSL nodes, uniforms for every tunable value, compute before CPU loops).
- Numbers here are **published by the cited source**. An article's demo is a small scene of spheres and boxes, not a
  game map: none of its numbers is a measurement of this port.
- "What it means for the port" is a **proposal** of this note. The spec pages state the decisions.
- The articles were read through a fetcher on 2026-11-17. `opened` means the page was fetched and says what is
  cited; `opened (partial)` names what was missing; `UNVERIFIED` means the page could not be opened, so the row is a
  pointer, not evidence.

Two articles by the same author were already registered and stay where they are: `heckel-light-2025` and
`heckel-clouds-2023` ([`volumetrics-fog-godrays-raymarching.md`](volumetrics-fog-godrays-raymarching.md), section 0).

## 0. Sources register

### 0.1 The articles

| Key              | Authors / org | Title                                                                           | Venue / year     | URL                                                                 | Kind    | Verified | Used for                                                                                                                   |
| ---------------- | ------------- | ------------------------------------------------------------------------------- | ---------------- | ------------------------------------------------------------------- | ------- | -------- | -------------------------------------------------------------------------------------------------------------------------- |
| `heckel-gi-2026` | M. Heckel     | Lighting That Feels Just Right: An Exploration of Real-Time Global Illumination | blog, 2026-11-17 | https://blog.maximeheckel.com/posts/lighting-that-feels-just-right/ | article | opened   | Screen-space bounce, temporal accumulation, a probe atlas in compute with hysteresis, traced mirror reflections, sky light |

### 0.2 Sources linked by `heckel-gi-2026`

| Key                       | Authors / org   | Title                                                                    | Venue / year                    | URL                                                                                                                           | Kind      | Verified                                                              | Used for                                                                                   |
| ------------------------- | --------------- | ------------------------------------------------------------------------ | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `ciechanowski-lights`     | B. Ciechanowski | Lights and Shadows                                                       | blog, 2020-07-01                | https://ciechanow.ski/lights-and-shadows/                                                                                     | article   | opened                                                                | Irradiance and the cosine term, the inverse square law, radiance, Lambertian surfaces      |
| `halladay-raysphere`      | K. Halladay     | Ray-Sphere Intersection with Simple Math                                 | blog, 2013-12-24                | https://kylehalladay.com/blog/tutorial/math/2013/12/24/Ray-Sphere-Intersection.html                                           | article   | opened                                                                | The geometric ray-sphere test of a proxy tracer                                            |
| `scratchapixel-raybox`    | Scratchapixel   | Ray-Box Intersection (lesson of "A Minimal Ray-Tracer")                  | scratchapixel.com, undated      | https://www.scratchapixel.com/lessons/3d-basic-rendering/minimal-ray-tracer-rendering-simple-shapes/ray-box-intersection.html | article   | opened                                                                | The slab test for a ray against an axis-aligned box                                        |
| `pema-cosine`             | pema.dev        | Cosine weighted sampling                                                 | notes, undated                  | https://pema.dev/obsidian/math/light-transport/cosine-weighted-sampling.html                                                  | article   | opened (partial: the formulas are images or scripts and did not load) | Why hemisphere rays are importance-sampled by the cosine                                   |
| `wiki-bvh`                | Wikipedia       | Bounding volume hierarchy                                                | revision 1375585542, 2026-09-18 | https://en.wikipedia.org/wiki/Bounding_volume_hierarchy                                                                       | reference | opened                                                                | What a BVH is, how it is built and traversed                                               |
| `wiki-path-tracing`       | Wikipedia       | Path tracing                                                             | revision 1385048417             | https://en.wikipedia.org/wiki/Path_tracing                                                                                    | reference | opened (partial: the first quarter read in full, the rest in summary) | The reference algorithm; the statement that the cosine and the sampling probability cancel |
| `three-webgl-lightprobes` | three.js        | `webgl_lightprobes.html`, "light probe volume"                           | example, present at tag r186    | https://github.com/mrdoob/three.js/blob/r186/examples/webgl_lightprobes.html                                                  | example   | opened (title and description only; file listed at r186)              | The probe-grid example the article recommends over its own demo                            |
| `heckel-sky-2026`         | M. Heckel       | On Rendering the Sky, Sunsets, and Planets                               | blog, 2026-05-12                | https://blog.maximeheckel.com/posts/on-rendering-the-sky-sunsets-and-planets/                                                 | article   | opened (partial: the last third in summary)                           | The atmosphere function the article's sky pass calls                                       |
| `bennett-rc-post`         | C. Bennett      | Post on Radiance Cascades (embedded in the article)                      | X, 2026                         | https://twitter.com/CodyBennett/status/2101979551500816730                                                                    | post      | UNVERIFIED (redirects to x.com, which did not open)                   | Pointer only: radiance cascades named as a technique the article does not explore          |
| `heckel-pt-post`          | M. Heckel       | Post showing path-traced frames (linked from the article's introduction) | X, 2026                         | https://x.com/MaximeHeckel/status/2098782063734161447                                                                         | post      | UNVERIFIED (HTTP 402)                                                 | Pointer only: the path-traced look the article approximates                                |

The article also links `majercik-2019-ddgi` (already registered in [`gi-ao-ssr.md`](gi-ao-ssr.md), section 0.3; the
article links its landing page, which is empty to a fetcher, so the register keeps the PDF) and `heckel-light-2025`.

### 0.3 The other articles

| Key                      | Authors / org | Title                                                             | Venue / year                          | URL                                                                                                    | Kind    | Verified                                                                                     | Used for                                                                                                                                |
| ------------------------ | ------------- | ----------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `heckel-tsl-2025`        | M. Heckel     | Field Guide to TSL and WebGPU                                     | blog, 2025-10-14                      | https://blog.maximeheckel.com/posts/field-guide-to-tsl-and-webgpu/                                     | article | opened (partial: the page past the start of its custom post-processing example did not load) | TSL node hooks, renderer setup, compute, workgroups and dispatch, storage buffers, post-processing passes                               |
| `heckel-motion-2026`     | M. Heckel     | Shading Motion                                                    | blog, 2026-08-18                      | https://blog.maximeheckel.com/posts/shading-motion/                                                    | article | opened                                                                                       | Compute ping-pong on two state textures, temporal decay, a small per-frame readback, a hand-built velocity buffer, motion blur's limits |
| `heckel-caustics-2024`   | M. Heckel     | Shining a light on Caustics with Shaders and React Three Fiber    | blog, 2024-01-23                      | https://blog.maximeheckel.com/posts/caustics-in-webgl/                                                 | article | opened                                                                                       | Caustics from refracted normals and an area ratio, fitting the caustics plane, the method's limits                                      |
| `heckel-raymarch-2023`   | M. Heckel     | Painting with Math: A Gentle Study of Raymarching                 | blog, 2023-09-12                      | https://blog.maximeheckel.com/posts/painting-with-math-a-gentle-study-of-raymarching/                  | article | opened                                                                                       | Sphere tracing against distance fields, normals, soft shadows, noise terrain, height fog                                                |
| `heckel-refraction-2023` | M. Heckel     | Refraction, dispersion, and other shader light effects            | blog, 2023-01-24 (updated 2023-06-14) | https://blog.maximeheckel.com/posts/refraction-dispersion-and-other-shader-light-effects/              | article | opened                                                                                       | Refraction of a scene copy, per-channel dispersion and its cost, Blinn-Phong and Fresnel terms                                          |
| `heckel-particles-2022`  | M. Heckel     | The magical world of Particles with React Three Fiber and Shaders | blog, 2022-11-08                      | https://blog.maximeheckel.com/posts/the-magical-world-of-particles-with-react-three-fiber-and-shaders/ | article | opened                                                                                       | Particle positions in a float texture updated by a simulation pass: the pattern compute replaces                                        |

`heckel-clouds-2023` (Real-time dreamy Cloudscapes with Volumetric Raymarching, 2023-10-31, updated 2023-11-11) was
read again in full on 2026-11-17; its row stays in
[`volumetrics-fog-godrays-raymarching.md`](volumetrics-fog-godrays-raymarching.md), and section 7 below adds what
that note did not record.

### 0.4 Sources linked by the other articles and cited by a spec page

| Key                | Authors / org | Title                                | Venue / year         | URL                                                                               | Kind    | Verified                                                  | Used for                                                                                       |
| ------------------ | ------------- | ------------------------------------ | -------------------- | --------------------------------------------------------------------------------- | ------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `wallace-caustics` | E. Wallace    | Rendering Realtime Caustics in WebGL | Medium, undated here | https://medium.com/@evanwallace/rendering-realtime-caustics-in-webgl-2a99a29a0b2c | article | UNVERIFIED (linked by `heckel-caustics-2024`, not opened) | Pointer: the origin of the area-ratio caustics method                                          |
| `drei-caustics`    | pmndrs        | drei, `Caustics` component           | GitHub README        | https://github.com/pmndrs/drei?tab=readme-ov-file#caustics                        | library | UNVERIFIED (linked by `heckel-caustics-2024`, not opened) | Pointer: the component the article calls "far more production-grade"; WebGPU support unchecked |

### 0.5 Other technical links of the articles (not opened; pointers for a later task)

| Key                    | URL                                                                                                                                                                                                                                                                                                                                                           | Linked by, and for what                                                                                                                                          |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `three-tsl-wiki`       | https://github.com/mrdoob/three.js/wiki/Three.js-Shading-Language                                                                                                                                                                                                                                                                                             | `heckel-tsl-2025`: the TSL specification                                                                                                                         |
| `three-tsl-transpiler` | https://threejs.org/examples/webgpu_tsl_transpiler.html , https://threejs.org/examples/webgpu_tsl_editor                                                                                                                                                                                                                                                      | `heckel-tsl-2025`: GLSL to TSL transpiler and editor                                                                                                             |
| `three-pr-31402`       | https://github.com/mrdoob/three.js/pull/31402                                                                                                                                                                                                                                                                                                                 | `heckel-tsl-2025`: `computeKernel`                                                                                                                               |
| `sideris-threads`      | https://medium.com/@josh.sideris/mastering-thread-calculations-in-webgpu-workgroup-size-count-and-thread-identification-6b44a87a4764                                                                                                                                                                                                                          | `heckel-tsl-2025`: workgroup size, count and thread identification                                                                                               |
| `fugaro-normals`       | https://discourse.threejs.org/t/calculating-vertex-normals-after-displacement-in-the-vertex-shader/16989                                                                                                                                                                                                                                                      | `heckel-tsl-2025`, `heckel-caustics-2024`: normals after vertex displacement                                                                                     |
| `cusa-motionblur`      | https://www.osar.fr/notes/motionblur/                                                                                                                                                                                                                                                                                                                         | `heckel-motion-2026`: "Motion All the Way Down", the analytic smear                                                                                              |
| `n8-caustics`          | https://github.com/N8python/caustics                                                                                                                                                                                                                                                                                                                          | `heckel-caustics-2024`: the earlier implementation it credits                                                                                                    |
| `otoy-chaos-caustics`  | https://help.otoy.com/hc/en-us/articles/14458811751067-Caustics-and-the-Photon-Tracing-Kernel , https://www.chaos.com/blog/what-are-caustics-and-how-to-render-them-the-right-way                                                                                                                                                                             | `heckel-caustics-2024`: what caustics are in offline renderers                                                                                                   |
| `iq-articles`          | https://iquilezles.org/articles/distfunctions/ , https://iquilezles.org/articles/normalsSDF/ , https://iquilezles.org/articles/rmshadows/ , https://iquilezles.org/articles/smin/ , https://iquilezles.org/articles/menger/ , https://iquilezles.org/articles/morenoise/ , https://iquilezles.org/articles/fog/ , https://iquilezles.org/articles/derivative/ | `heckel-raymarch-2023`, `heckel-clouds-2023`: distance functions, normals, soft shadows, smooth minimum, noise derivatives, fog, directional derivative lighting |
| `bookofshaders-13`     | https://thebookofshaders.com/13/                                                                                                                                                                                                                                                                                                                              | `heckel-raymarch-2023`: fractal Brownian motion                                                                                                                  |
| `codrops-multiside`    | https://tympanus.net/codrops/2019/10/29/real-time-multiside-refraction-in-three-steps/                                                                                                                                                                                                                                                                        | `heckel-refraction-2023`: back-face then front-face refraction                                                                                                   |
| `barradeau-fbo`        | http://barradeau.com/blog/?p=621                                                                                                                                                                                                                                                                                                                              | `heckel-particles-2022`: particles simulated in a render target                                                                                                  |
| `demofox-bluenoise`    | https://blog.demofox.org/2020/05/10/ray-marching-fog-with-blue-noise/ , https://www.ea.com/seed/news/egsr-2022-blue-noise                                                                                                                                                                                                                                     | `heckel-clouds-2023`: blue-noise offsets for a march; the second is `wolfe-2022`'s project page                                                                  |
| `wallis-volumetric`    | https://wallisc.github.io/rendering/2020/05/02/Volumetric-Rendering-Part-2.html                                                                                                                                                                                                                                                                               | `heckel-clouds-2023`: volumetric rendering walkthrough                                                                                                           |
| `pbrt-phase`           | https://pbr-book.org/3ed-2018/Volume_Scattering/Phase_Functions                                                                                                                                                                                                                                                                                               | `heckel-clouds-2023`: the Henyey-Greenstein phase function                                                                                                       |

The cloud article's other links (the Frostbite sky and cloud course, the Horizon Zero Dawn cloud talk) are already
registered as `hillaire-2016` and `schneider-2015` in the notes that used them. Shadertoy pages, videos, demos on the
author's own site and social posts linked by these articles are not listed: none is cited.

### 0.9 Read or linked but not used

| Key                 | URL                                                                                                                       | Why not used                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `glass-gap`         | https://vimeo.com/85040589                                                                                                | Ira Glass on creative work, linked from the introduction. Not technical |
| `heckel-gi-embeds`  | https://twitter.com/MaximeHeckel/status/2112909030318551231 , https://twitter.com/MaximeHeckel/status/2107836682561372506 | Embedded progress posts by the author; not opened, nothing cited        |
| `heckel-site-links` | https://twitter.com/pemathedev , https://twitter.com/CodyBennett , https://bsky.app/profile/maxime.bsky.social            | Profile and support links                                               |

## 1. `heckel-gi-2026`: real-time global illumination in TSL

**Code type.** WebGPU and TSL. Shader bodies are WGSL-style functions; the JavaScript uses TSL nodes (`pass`, `mrt`,
`output`, `normalWorld`, `materialColor`, `uniform`, `texture`, `Fn().compute( n, [ 64 ] )`, `instanceIndex`) and
`RenderTarget`, `StorageTexture` and `PostProcessing`. The page does not say which three.js revision it targets, so
every API name is checked against the installed r186 before use
([`threejs-r186-inventory.md`](threejs-r186-inventory.md)). Several constants (`HISTORY_CAP`,
`PERSISTENT_HISTORY_CAP`, the sky texture's size, the march's step count and distance, the grid size) have no value
on the page.

**Sections, in order:** Lighting Intuition; Tracing Light from Pixels (Pixels to surfaces, Hemisphere and rays,
Temporal accumulation); Estimating Light with Probes (World space probes, Rendering light from our probe atlas,
Hysteresis); Reflections, Sky Light, and Final Touches (Tracing reflections, Adding sky light, Final Thoughts).

### 1.1 Lighting intuition

Direct lighting only (a Blinn-Phong diffuse term, `max( dot( normal, lightDirection ), 0 )`) leaves everything the
light does not reach black, and a constant ambient is the usual fake. Light bounces: indirect light is what tints a
wall next to a coloured object and lights the back of things. Path tracing (`wiki-path-tracing`) is the reference
and is too expensive for the author's target; the article approximates its indirect light in real time.
`ciechanowski-lights` is the article's pointer for the physics.

### 1.2 Screen-space global illumination

| Step           | What the article does                                                                                                                                                                                                      |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Inputs         | One scene pass with multiple render targets: lit colour, world normal, albedo, and depth                                                                                                                                   |
| Position       | View position from depth and the inverse projection matrix, then world position through the camera's world matrix                                                                                                          |
| Rays           | 8 per pixel, cosine-weighted (`pema-cosine`): `r = sqrt( u1 )`, `a = 2 pi u2`, direction `t r cos a + b r sin a + n sqrt( 1 - u1 )`; stratified, `u1 = ( i + random ) / 8`; another tangent axis when `abs( n.z ) > 0.999` |
| Origin         | The surface position plus the normal times 0.05                                                                                                                                                                            |
| March          | Fixed steps of `maxDistance / stepCount`; at each, compare the ray's view depth with the depth buffer's                                                                                                                    |
| Hit            | The difference changes sign from negative to non-negative and is within a thickness of 0.2; accepted only when the hit's normal faces the ray                                                                              |
| Result         | The hit's lit colour, averaged over the rays, times the surface's albedo, added to the scene colour                                                                                                                        |
| Random numbers | A blue-noise texture, read at a pixel offset that advances with the frame index, a different channel triple per ray; the same noise dithers the march                                                                      |
| Accumulation   | Two half-float render targets, nearest filtering, no depth, swapped each frame. Running average `previous + ( current - previous ) / ( count + 1 )`; `count` capped at 127 (the code's comment says a 128-frame window)    |

**Limits the article states.** The result at 8 rays is very noisy without accumulation. The cost grows with the
pixel count; half resolution with upscaling is possible at a cost in quality. The accumulation resets when the
camera moves, and the author did not like the look of reprojection. Screen space sees nothing off camera, and
reflections miss the back of objects.

### 1.3 World-space probes

| Part            | What the article does                                                                                                                                                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Layout          | A box grid between two corners with a fixed spacing                                                                                                                                                                                                    |
| Storage         | Six lobes per probe, one per signed axis (an ambient cube), in a 2D atlas: width `grid.x * 6`, height `grid.y * grid.z`. Two storage textures, swapped each update                                                                                     |
| Update          | A 1D compute dispatch over the atlas texels, workgroup 64. Probes inside a solid are skipped                                                                                                                                                           |
| Tracing         | A world tracer over analytic spheres and boxes only (`halladay-raysphere`, `scratchapixel-raybox`)                                                                                                                                                     |
| Shading a hit   | Emission, plus the sun's diffuse term `albedo * ( 1 - metalness ) * sunIntensity * cosine / pi` unless a shadow ray from the hit (offset 0.005 along the normal) is blocked. Misses count in the average and, once the sky pass exists, add the sky    |
| First averaging | `count = min( history.a + 1, HISTORY_CAP )`, new value mixed in at `1 / count`                                                                                                                                                                         |
| Gather          | The 3x3x3 probes around the shaded point (offset 0.005 along the normal); a probe is rejected when a ray to it is blocked short of its distance minus 0.01                                                                                             |
| Weights         | Per axis a quadratic B-spline of the distance `d` in cells (`0.75 - d^2` under 0.5, else `0.5 ( 1.5 - d )^2`), multiplied over the axes; per lobe, the squared component of the normal on that axis; the sum divided by the total weight, times albedo |
| Hysteresis      | `window = min( 1 / ( 1 - hysteresis ) + stableFrames, PERSISTENT_HISTORY_CAP )`, `retention = min( 1 - 1 / window, 1 - 1 / count )`. At 0.95 the probes keep 95% history. `stableFrames` grows while nothing changes and resets on a change            |
| Night           | Emission scaled by a night factor is added at hits; no extra tracing                                                                                                                                                                                   |

**What the article states about it.** Emitters off screen light the scene from the first frame. The march's noise is
gone (a grain pass can put texture back). A higher hysteresis is quieter and adapts more slowly, with ghosting on
abrupt changes, so it suits slowly moving lights. A denser grid resolves more and costs more to update and store.

### 1.4 Reflections and sky light

- **Reflections.** One reflected ray per pixel from the surface (offset 0.005), traced by the same world tracer. At
  the hit: emission, the shadow-tested sun diffuse term, and the probes' indirect light. One bounce, no recursion.
  The weight is Schlick's Fresnel (`f0 = mix( 0.04, albedo, metalness )`) times `( 1 - roughness )^2`, with an early
  exit below 0.0001. The author states that this is not a rough reflection model. The material's roughness and
  metalness come from a second attachment of the scene pass.
- **Sky.** The atmosphere (`heckel-sky-2026`) is evaluated into a latitude-longitude texture by its own compute
  pass, run only when the sun changes. Probe rays and reflection rays that miss read it, bilinearly; the lookup
  guards `atan2( 0, 0 )` at the poles, because one invalid value would enter every later average.
- **Final thoughts.** The author calls the result not production-grade, points to three.js' own probe-grid example
  (`three-webgl-lightprobes`) as more usable, names a BVH over triangles (`wiki-bvh`) as the next step for the
  tracer, and names radiance cascades (`bennett-rc-post`) as unexplored.

### 1.5 What it means for the port (proposal)

| Article                                             | Port                                                                                                                                                                                                                | Page                                                                                       |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Screen-space bounce, 8 rays, accumulated            | The same family as r186's `ssgi()`, which the spec keeps optional on `ultra`. The article's stated limits (pixel-bound cost, reset on camera motion, nothing off screen) are the spec's reasons                     | [`../global-illumination.md`](../global-illumination.md), section 4                        |
| Probes traced every frame, hysteresis               | The dynamic form of the spec's probe GI. The port's lighting changes only by event, abruptly, which is the case hysteresis handles worst; so the port bakes with many rays and blends two finished copies           | [`../global-illumination.md`](../global-illumination.md), section 3; `lighting-rebakes.md` |
| Six-lobe storage                                    | Six RGB values per probe against nine for second-order spherical harmonics. A cheaper candidate if the `high` gather needs fewer reads; not chosen now                                                              | [`../global-illumination.md`](../global-illumination.md), "Options considered"             |
| Sphere-and-box tracer; BVH named as the next step   | The port's fallback tracer is of this kind; its chosen tracer is the BVH of ADR 0027                                                                                                                                | [`../global-illumination.md`](../global-illumination.md), "Fallback"                       |
| Visibility ray per probe at gather time             | Too costly per fragment for a game frame (27 rays per pixel). The port's leak control is geometric: probes above the terrain, relocation at load, and on `ultra` a stored distance tile                             | [`../global-illumination.md`](../global-illumination.md), "Shading"                        |
| Traced mirror reflection with probe-lit hits        | Not chosen: a per-frame ray for a reflection is outside the owner's rule (screen space first; rays for GI, low ray counts and bakes only, 2026-11-17). Water keeps screen-space reflection with the planar fallback | [`../reflections.md`](../reflections.md), "Options considered"                             |
| Ping-pong storage textures, 1D dispatch, sparse sky | The shape of the port's 2D compute jobs, and of "runs only on a change"                                                                                                                                             | [`../compute-and-threads.md`](../compute-and-threads.md)                                   |
| Frame-indexed blue noise                            | Right for a per-frame accumulated effect; **wrong for a bake**, which must be a function of its inputs only                                                                                                         | [`../raymarching.md`](../raymarching.md), "Jitter"; `lighting-rebakes.md`, oracle 4        |

## 2. How the seven articles map to the spec pages

| Article                  | Code                                       | Spec pages that cite it                                                                |
| ------------------------ | ------------------------------------------ | -------------------------------------------------------------------------------------- |
| `heckel-gi-2026`         | WebGPU, TSL, compute                       | `global-illumination.md`, `reflections.md`, `raymarching.md`, `compute-and-threads.md` |
| `heckel-tsl-2025`        | WebGPU, TSL, compute (React Three Fiber 9) | `compute-and-threads.md`, `frame.md`                                                   |
| `heckel-motion-2026`     | WebGPU, TSL, compute (React Three Fiber)   | `compute-and-threads.md`, `temporal-aa.md`                                             |
| `heckel-caustics-2024`   | WebGL, GLSL (React Three Fiber, drei)      | `water.md`, `volumetrics.md`                                                           |
| `heckel-raymarch-2023`   | WebGL, GLSL                                | `raymarching.md`                                                                       |
| `heckel-refraction-2023` | WebGL, GLSL                                | `water.md`, `global-illumination.md`                                                   |
| `heckel-particles-2022`  | WebGL, GLSL                                | `compute-and-threads.md`, `global-illumination.md`                                     |
| `heckel-clouds-2023`     | WebGL, GLSL                                | `fog.md`, `raymarching.md`, `clouds.md`                                                |

The WebGL articles are references for **technique only**: the port is WebGPU and TSL only (ADR 0002,
INV-PLATFORM-001), so none of their GLSL, render-target plumbing or React Three Fiber code applies as written.
The articles use React Three Fiber; the port's shell does not, and nothing here proposes it.

## 3. `heckel-tsl-2025`: Field Guide to TSL and WebGPU

**Read status.** Everything up to the start of the custom post-processing example; the page after that point, and
its footnotes, did not load. The page names no three.js revision. It pins two three.js commits for its links and
calls `computeKernel` "recently added" (`three-pr-31402`).

**Sections:** Terminology (TSL and WebGPU, The Node System); Writing Shaders for WebGPU with TSL (Using the WebGPU
renderer, Displacement and Normals, Glass Material); Compute Shaders (Creating Compute Shaders in TSL, Leveraging
compute shaders for your 3D scene, Workgroup and dispatch sizes); Powering Particles with Compute Shaders;
Post-Processing with TSL.

What it states, by topic:

| Topic           | Statement                                                                                                                                                                                                                                                  |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TSL             | One shader source for the WebGL and WebGPU backends. GLSL with `ShaderMaterial` still works, on WebGL only. Raw WGSL is reachable only through TSL (`wgslFn`, `code`)                                                                                      |
| Node hooks      | Each node material has slots: `colorNode`, `normalNode`, `positionNode`. Each classic material has a node twin (`MeshStandardNodeMaterial` and so on). They replace `onBeforeCompile`                                                                      |
| Renderer        | Imported from `three/webgpu`; `WebGPURenderer` needs `await renderer.init()`; it falls back to WebGL when WebGPU is missing, and `forceWebGL: true` forces that                                                                                            |
| Uniforms        | `uniform()` takes booleans, numbers, colours, vectors and matrices, not textures; a texture goes through `texture()`. In WGSL a texture read also needs a `sampler()` node, which the author found undocumented                                            |
| Varyings        | `varying( vec3(), 'name' )`, assigned in the vertex stage; used to pass a recomputed normal after displacement (finite differences along a tangent and bitangent, step 0.001; `fugaro-normals`)                                                            |
| `wgslFn`        | Takes a WGSL string and a list of dependency nodes; called with an object of arguments                                                                                                                                                                     |
| Compute         | A stage with no vertices or fragments: inputs, workgroups of invocations, outputs in buffers that a render stage or the CPU can read                                                                                                                       |
| Storage         | `instancedArray( count, 'vec3' )` for per-instance data; `storage( buffer, type, count )`; read in a material with `buffer.element( instanceIndex )`                                                                                                       |
| `instanceIndex` | A per-invocation index in compute; the drawn instance's index in a vertex stage                                                                                                                                                                            |
| Workgroups      | `compute( count, [ x, y, z ] )`; the default is `[ 64, 1, 1 ]`; at most 256 invocations per workgroup; total invocations are workgroup size times dispatch size per axis; `computeKernel( [ 8, 8, 1 ] )` with an explicit dispatch size is the manual form |
| Particles       | 25,000 sprites; spawn positions written once by a compute pass, offsets advanced every frame by another (a Thomas attractor, `b = 0.19`, `dt = 0.015`). The author says this replaces the render-target particles of `heckel-particles-2022`               |
| Post-processing | `pass( scene, camera )`, `getTextureNode( 'output' )` and `'depth'`; other names (`normal`, `emissive`) exist only after `setMRT`; `PostProcessing` with an `outputNode`. The author found this area thinly documented                                     |

**One name is out of date.** The article builds its chain with `PostProcessing`. three.js renamed that class to
`RenderPipeline` in r183 and deprecated the old name; the port uses `RenderPipeline`
([`../../best-practices/threejs.md`](../../best-practices/threejs.md), "WebGPU and TSL"). `heckel-gi-2026` and
`heckel-motion-2026` use the old name too.

**For the port (proposal).** It is the introduction to hand a new contributor before
[`../compute-and-threads.md`](../compute-and-threads.md) and [`../frame.md`](../frame.md). Its WebGPU limits match
the ones that page takes from the specification (`maxComputeInvocationsPerWorkgroup` 256). Its statements about API
shape are checked against r186 in [`threejs-r186-inventory.md`](threejs-r186-inventory.md) before any task relies on
them, because the article names no revision. The WebGL fallback it describes is not a route for the port
(INV-PLATFORM-001).

## 4. `heckel-motion-2026`: Shading Motion

**Sections:** Detecting, Extracting, and Stylizing Motion (Comparing frames, Smoothing out the motion, Stylizing the
motion); Blob Tracking (Detecting motion blobs, Drawing blobs, Using blobs as masks, CPU readback); Optical Flow
(Extracting the direction of motion, Drawing a motion field); Motion Blur (Capturing object motion, Wagon-wheel
effect); Afterword.

- **Frame differencing in compute.** Luminance (weights 0.299, 0.587, 0.114) of the current frame against the stored
  previous one; `smoothstep( threshold, 4 x threshold, difference )` is the motion. Run at a detection scale of 0.5,
  sometimes 0.25. Raw, it flickers.
- **Temporal decay.** `trail = max( max( previous x decay - 0.025, 0 ), motion )`, the two state textures swapped
  each frame. Shown with thresholds 0.02 to 0.1 and decays 0.8 to 0.98.
- **Two textures, not one.** One sampled, one write-only storage texture, because Safari's WebGPU has no read-write
  storage texture. One invocation per pixel, workgroup 8.
- **Blob tracking.** A fixed number of slots (5 to 12), each searching 25 samples around its last position and
  writing centre, size and confidence to a storage buffer of 192 bytes; drawn with distance functions.
- **Readback.** The 192-byte buffer is read on the CPU every frame with `getArrayBufferAsync` to drive sound. The
  author calls it bending the rules and names readback as a usual bottleneck.
- **Optical flow.** Direction from the luminance of four neighbours in the previous frame, stored signed in two
  channels with the same decay; a Sobel kernel is named as the more robust estimate.
- **Velocity buffer and motion blur.** Object motion in screen space (the projected position's change, halved to UV
  units, Y flipped) drawn into a nearest-filtered off-screen target through a second copy of the mesh; the blur reads
  it. Past a speed the blur breaks into a wagon-wheel pattern, because the motion is sampled at discrete intervals;
  the fix shown is an analytic smear of copies along a known path (`cusa-motionblur`), which works only for
  predictable trajectories.
- **Afterword.** The author has no concrete use for these beyond visuals, and calls the motion-blur route a hack.

**For the port (proposal).** Motion blur is not a Modern feature today. What transfers: the two-texture ping-pong
and its browser reason ([`../compute-and-threads.md`](../compute-and-threads.md)), the cost of a readback (rule 3
there), and a plain picture of what a velocity buffer holds ([`../temporal-aa.md`](../temporal-aa.md)). The port's
velocity comes from three's `velocity` node in the scene pass, not from a second scene.

## 5. `heckel-caustics-2024`: caustics

**Sections:** Anatomy of a Caustic Effect in WebGL; Extracting Normals; Building our Caustics material (Calculating
caustics intensity, Creating beautiful swirls of light); Scaling and positioning our Caustic Plane; Dynamic Caustics;
Conclusion.

- **Method** (credited to `wallace-caustics`; the same family as `drei-caustics`). Render the refracting mesh's
  normals from the light's point of view into a 2000x2000 target. In a second full-screen pass, refract the light
  direction through each normal (ratio 1 / 1.25) and compare the area of a small patch before and after, from
  screen-space derivatives: `intensity = area before / area after`. Above 1 the light converges and is brighter.
- **Shaping.** The value is clamped to 0..1, scaled and squared; unclamped it produced artifacts. A 16-sample
  chromatic offset softens it. The result is drawn on a plane with a custom additive blend to hide the plane's frame.
- **Placement.** The plane's centre is the mean of the mesh's eight bounding-box corners projected along the light
  onto the ground; its size is the distance to the farthest projected corner times a safety factor of 1.75.
- **Animated surfaces.** Displacing vertices does not change the normals, so the caustics do not move until the
  normals are recomputed from displaced neighbours (`fugaro-normals`).
- **Limits the author states.** It is a cheat, not ray tracing; front-face normals only; the plane fit fails on some
  meshes and needs hand tweaks; grain follows the mesh's vertex density; he recommends drei's component for
  production and names WebGPU as the route to better quality.

**For the port (proposal).** Caustics are a required, unspecified Modern water feature
([`../water.md`](../water.md), "Future required features"). The area-ratio idea fits the port better than the
article's plumbing does:

- The water's FFT slope texture already is the surface's normal field seen from above, so there is no normal render
  from the light and no fitted plane.
- The pattern is computed in **texture space**, in one compute pass, with no rays against the world. That is the
  owner's rule (screen space and textures before ray tracing, [`../index.md`](../index.md)).
- "Normals must follow the displacement" holds by construction: the slopes are the displacement's own derivatives.
- A compute shader has no screen-space derivatives, so the patch area comes from central differences of where
  neighbouring surface points send their light.

Sketch, written against the installed r186 API; not run. It is the gather form: each texel asks how much the light
passing through its own piece of surface is squeezed (above 1) or spread (below 1) on a plane `depth` below. The
result is stored at the surface texel, not at the landing point, which is exact for a flat sea and close for the
small offsets of a shallow focus depth; the spec pass measures whether that is enough.

```ts
import {
  Fn,
  float,
  globalId,
  If,
  ivec2,
  normalize,
  refract,
  Return,
  textureLoad,
  textureStore,
  uniform,
  vec3,
  vec4
} from 'three/tsl';
import {
  HalfFloatType,
  StorageTexture,
  Vector3,
  type WebGPURenderer
} from 'three/webgpu';

const GROUP = 8;
/** Air to water: 1 / 1.33. */
const ETA = 0.75;

/**
 * A caustics map from the water's slope texture, one compute pass, no rays against the world.
 * `slopes` holds the surface slope ( dh/dx, dh/dz ) per texel; `size` is its side. Created once per match.
 */
export const createCaustics = (slopes: StorageTexture, size: number) => {
  const map = new StorageTexture(size, size);
  map.type = HalfFloatType; // values above 1 where light converges

  // Every tunable value is a uniform: the Water setting and the levers write `.value`, nothing recompiles.
  const sunDirection = uniform(new Vector3(0, -1, 0)); // the way the light travels, unit, world space
  const focusDepth = uniform(4); // metres below the surface where the pattern is focused
  const cellSize = uniform(0.5); // metres per texel of the slope texture
  const strength = uniform(1); // look value

  /** Horizontal offset, in metres, at which the sun ray through the surface at `cell` meets the focus plane. */
  const landing = (cell: ReturnType<typeof ivec2>) => {
    // The FFT tile repeats; a real version wraps the coordinate instead of clamping it.
    const slope = textureLoad(slopes, cell.clamp(ivec2(0), ivec2(size - 1))).xy;
    const normal = normalize(vec3(slope.x.negate(), 1, slope.y.negate()));
    const ray = refract(sunDirection, normal, float(ETA));
    // A grazing ray would land far away; the floor on its vertical part bounds the offset.
    return ray.xz.mul(focusDepth.div(ray.y.negate().max(0.05)));
  };

  const compute = Fn(() => {
    const cell = ivec2(globalId.xy);
    If(cell.x.greaterThanEqual(size).or(cell.y.greaterThanEqual(size)), () => {
      Return();
    });
    // Jacobian of ( position + landing( position ) ), by central differences.
    const span = cellSize.mul(2);
    const dx = landing(cell.add(ivec2(1, 0)))
      .sub(landing(cell.add(ivec2(-1, 0))))
      .div(span);
    const dz = landing(cell.add(ivec2(0, 1)))
      .sub(landing(cell.add(ivec2(0, -1))))
      .div(span);
    const area = float(1)
      .add(dx.x)
      .mul(float(1).add(dz.y))
      .sub(dx.y.mul(dz.x))
      .abs();
    // Area before over area after. The floor on the area is the clamp the article found it needed.
    const intensity = float(1).div(area.max(0.125)).mul(strength);
    textureStore(map, cell, vec4(intensity, 0, 0, 1)).toWriteOnly();
  })()
    .compute([Math.ceil(size / GROUP), Math.ceil(size / GROUP)], [GROUP, GROUP])
    .setName('water: caustics');

  return {
    dispose: () => {
      compute.dispose();
      map.dispose();
    },
    map,
    /** Called by the water feature after its slope update, at the rate the setting allows. */
    run: (renderer: WebGPURenderer) => {
      renderer.compute(compute);
    },
    uniforms: { cellSize, focusDepth, strength, sunDirection }
  };
};
```

How it would keep the frame inside the all-max budget ([`../frame.md`](../frame.md), "The all-max rule"), as
proposals for the spec pass:

| Lever                 | Meaning                          | Why it bounds the cost                                                               |
| --------------------- | -------------------------------- | ------------------------------------------------------------------------------------ |
| `caustics.resolution` | Side of the map: 128, 256, 512   | Four texture loads per texel; 256 squared is 262,144 loads per run                   |
| `caustics.rate`       | Runs per second: 15, 30, 60      | The pattern is soft; a run every second or fourth frame, blended, is a `live` change |
| `caustics.focusDepth` | Depth of the focus plane, metres | Look value; also sets how far the gather form's error can reach                      |
| `caustics.strength`   | Scale of the pattern             | Look value, the same at every level                                                  |

The receiving materials (terrain and statics under water, and the underwater fog volume's `visibility`,
[`../volumetrics.md`](../volumetrics.md)) read the map at the world position projected up to the surface along the
sun direction: one texture read, no extra pass. `drei-caustics` is the pmndrs candidate to list first in that spec
pass's ADR (owner rule, 2026-11-07), and it must be checked for WebGPU before it can be chosen.

## 6. `heckel-raymarch-2023`, `heckel-refraction-2023`, `heckel-particles-2022`

**`heckel-raymarch-2023`** (sections: Snapshots of Math; Our first raymarched scene; SDF operations, complex scenes,
and fractals; Building Worlds with Raymarching and noise derivatives; Sky, fog, and Martian landscape; Final
thoughts).

- Sphere tracing: step by the distance the scene's distance function returns; 100 steps at most, 100 units at most,
  a hit under 0.01.
- Normals from the distance function's gradient by differences of 0.01 (four evaluations).
- Soft shadows by marching toward the light and keeping `min( k x h / t )`, up to 256 iterations (`iq-articles`).
- Smooth minimum for joins; translate, rotate and scale by transforming the sample point (a scale divides the
  returned distance back, or the ray steps inside the object); repetition by `mod`.
- Terrain from fractal noise: 12 octaves in the first version, 8 with analytic noise derivatives that damp the sum on
  slopes. More octaves cost frame rate, because the noise runs inside the march.
- Height fog in closed form, after Beer-Lambert: `0.2 x exp( -origin.y x b ) x ( 1 - exp( -d x dir.y x b ) ) / dir.y`
  with `b = 1.3`, tinted toward the sun by `pow( sunAmount, 2 )`.

For the port: the closed-form height fog is the same integral as the per-layer evaluator of
[`../fog.md`](../fog.md), which keeps its own sources; the rest is the distance-field kind of march the port does
not use ([`../raymarching.md`](../raymarching.md), "Two kinds of march").

**`heckel-refraction-2023`** (sections: Bending light with refraction; Chromatic Dispersion; Saturating and
expanding our color space; Adding volume and shininess to our dispersion; Conclusion).

- Refraction: draw the scene without the mesh into a target, then shade the mesh by reading that target at the
  fragment's screen position plus the refracted direction's offset (ratio 1 / 1.31 in the example).
- Dispersion: one ratio per colour channel; a loop of samples smooths it and costs frame rate ("the fps can drop a
  lot").
- Blinn-Phong with the half-vector term squared before the exponent; Fresnel as `pow( 1 - abs( dot( eye, normal ) ),
power )`; back faces rendered first into their own target for thickness.
- Pixel ratio capped at 2.

For the port: the first bullet is the forward refraction the water already specifies ([`../water.md`](../water.md),
section 9), where three's viewport texture replaces the hand-made target. Dispersion is not specified for water.

**`heckel-particles-2022`** (sections: An introduction to attributes; Particles in React Three Fiber; Customizing
and animating Particles with Shaders; Going beyond with Frame Buffer Objects; Conclusion).

- Per-vertex attributes updated on the CPU every frame are expensive and scale poorly; move the motion to the
  vertex shader.
- When a particle's next position depends on its last, keep positions in a float texture (128x128 for 16,384
  particles) and update it with a full-screen simulation pass into a render target each frame. The author reports
  over a million particles on a 2020 laptop this way.
- Additive blending for overlapping points.

For the port: the same conclusion (particle state stays on the GPU), reached with compute and storage buffers
instead of a render target ([`../compute-and-threads.md`](../compute-and-threads.md); T-126). The article does not
use two swapped targets, although `heckel-gi-2026` cites it for that pattern.

## 7. `heckel-clouds-2023`: additions to the earlier note

The earlier note recorded the step counts, the Henyey-Greenstein formula and the blue-noise saving. From the full
read:

| Item              | What the article gives                                                                                                                                                                                         |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| March             | Constant steps through a density field (a distance function negated, plus noise): 100 steps of 0.08, then 50 of 0.16                                                                                           |
| Density noise     | Six octaves, amplitude halved per octave, frequency factor from 2.02 rising by 0.21                                                                                                                            |
| Compositing       | Front to back: `result += colour x ( 1 - result.a )`                                                                                                                                                           |
| Cheap lighting    | One extra density sample 0.3 toward the sun; the difference over 0.3 is the diffuse term. Stated to suit a single light only                                                                                   |
| Physical lighting | Beer's law `exp( -distance x absorption )`, absorption 0.9; a 6-step march toward the light; one Henyey-Greenstein phase value per ray. A constant 0.025 added to the luminance is called a hack by its author |
| Dither            | Blue noise read by pixel coordinate over 1024, offsetting the ray start by a fraction of a step; the temporal form adds `( frame % 32 ) / sqrt( 0.5 )` before the fraction                                     |
| Upscale           | A 16-tap bicubic filter as a post pass; the author found half resolution close to full                                                                                                                         |
| Powder term       | Described as an aesthetic approximation, not physical; the author's attempt was "still not great"                                                                                                              |

For the port: these agree with the levers of [`../raymarching.md`](../raymarching.md) (fewer steps with jitter,
reduced resolution with a filter) and with the lighting terms of [`../clouds.md`](../clouds.md), section 4, which
takes its formulas from the papers and uses two lobes.
