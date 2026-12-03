# Shopify's BFCM 2026 skate game: the thread and the shipped code

> **Status:** Built (research notes, 2026-12-02). Evidence paths under `work/` are local, git-ignored copies; "How the
> evidence was gathered" says how to regenerate them. Nothing here is a decision: each section ends with what Botzin
> could take from it, as a candidate for a task or an ADR.

Scope: the technical thread by D. Beauchamp (Shopify) about the browser skate game at `bfcm.shopify.com/skate`, read
in full on 2026-12-02, checked against the game's production JavaScript and extended with outside references. The game
runs on three.js r187 `WebGPURenderer`, TSL and react-three-fiber, which is the same renderer base as this repository
(ADR 0002), so most of its techniques can be compared line for line with ours. The note also covers the thread's
gameplay, animation, audio and networking posts, because the thread is one source; those parts sit outside the Modern
rendering spec and are marked so.

The game's code is proprietary. As with the capture notes ([`index.md`](index.md), "Rules the capture notes follow"),
this note describes behaviour in prose and arithmetic, with sizes, counts and constants, and **reproduces no source
text**.

## How to read this note

- **Thread** paragraphs restate what the authors wrote. They are claims by the authors.
- **Shipped code** paragraphs state what the production bundle does, cited as `<file>:<line>` in the pretty-printed
  copies: `VS` is `VirtualShadows.js` (a shared chunk, not only shadows), `W` is `World.js`, `G` is `Game.js`, `A` is
  `application.js`, `LW` is `worker.js`. Identifiers are minified; names in the text are surviving strings or names
  given here from use.
- `HYPOTHESIS` marks anything inferred and not read.
- **For Botzin** paragraphs are this note's assessment, not a decision.

Where the thread and the code differ, the section says so. The differences are collected in
["Where the thread and the code differ"](#where-the-thread-and-the-code-differ).

## Sources register

| Key       | Source                                                                                                                                    | Used for                                                     | Checked                                             |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | --------------------------------------------------- |
| S-THREAD  | D. Beauchamp (`pushmatrix`), X thread of 17 posts, <https://x.com/pushmatrix/status/2128134410180448618>, 2026-12-02                      | Every "Thread" paragraph                                     | Read in full, each post opened on its own page      |
| S-REPLY   | Replies by the team under S-THREAD: B. Letkeman (`letkma`), D. Macario (`maca_graphics`, 3 posts on IK), D. Beauchamp                     | Blender authoring, the IK scheme                             | Read; logged-out view, see the limits below         |
| S-SITE    | The live game, <https://bfcm.shopify.com/skate>, loaded 2026-12-02 on the host's RTX 3070 (adapter `nvidia/ampere`)                       | Resource list, sizes, one frame                              | Loaded, frame viewed                                |
| S-BUNDLE  | The production chunks served by S-SITE, pretty-printed under `work/skate-thread/pretty/` (about 90,000 lines)                             | Every "Shipped code" paragraph                               | Read by topic; key constants re-read, see below     |
| S-R187    | Installed three.js 0.187.0, `apps/game/node_modules/three/`                                                                               | Which APIs the techniques need                               | Read at the cited files                             |
| S-HOLDEN  | D. Holden, "Simple Two Joint IK", <https://theorangeduck.com/page/simple-two-joint>                                                       | The leg solver the team names                                | Search result and prior knowledge; page not fetched |
| S-SVSM    | J. Stephano, "Sparse Virtual Shadow Maps", <https://ktstephano.github.io/rendering/stratusgfx/svsm>                                       | Virtual shadow map structure with 128-texel pages            | Search summary                                      |
| S-EEVEE   | Blender developer documentation, EEVEE shadow module, <https://developer.blender.org/docs/features/eevee/modules/shadow/>                 | Page allocation on the GPU in three phases                   | Search summary                                      |
| S-HDR129  | Chrome, "What's new in WebGPU (Chrome 129)", <https://developer.chrome.com/blog/new-in-webgpu-129>                                        | Canvas `toneMapping` mode `extended`                         | Search summary                                      |
| S-PR31893 | three.js pull request 31893, <https://github.com/mrdoob/three.js/pull/31893>                                                              | How three.js ties HDR output to `outputType`                 | Search summary, and the r187 line it led to         |
| S-WT      | MDN, WebTransport API, <https://developer.mozilla.org/docs/Web/API/WebTransport_API>; caniuse, <https://caniuse.com/mdn-api_webtransport> | Browser support in 2026                                      | Search summary                                      |
| S-RAST    | M. Schütz et al., compute rasterisation with `atomicMin` (TU Wien, 2019 and 2021), <https://arxiv.org/pdf/2104.07526>                     | Depth written with an atomic minimum instead of a depth test | Search summary                                      |
| S-PRESS   | Secondary coverage: <https://browsergaming.com/games/shopify-bfcm-skate/>, <https://www.landing.love/sites/bfcm-2/>                       | Context only (launch date, quest counts)                     | Search summary; no claim here depends on them       |

### How the evidence was gathered

1. **Thread.** `agent-browser`, headed and muted, opened the thread, then each of the 17 posts on its own page (a
   truncated post shows its full text only there), then every reply that had replies of its own. Raw text is in
   `work/skate-thread/thread.txt`, `p-<id>.txt` and `r-<id>.json`.
2. **Site.** The same browser with the host's real-GPU flags loaded the game and listed its resources
   (`work/skate-thread/resources.json`); one frame is `work/skate-thread/frames/game-2.png`.
3. **Bundles.** The eight JavaScript chunks were downloaded with `curl` to `work/skate-thread/src/` and formatted with
   Prettier (print width 140) into `work/skate-thread/pretty/`. Line numbers in this note are those files' lines. The
   site's file names carry content hashes, so a later download may differ.
4. **Reading.** Three reader passes covered shadows and post-processing, materials and world, and gameplay and
   networking. The orchestrating session then re-read these at their cited lines: the virtual shadow map constants and
   pool formula, the page write, the toon term, the device tiers, the DPR rule, the ink constants, the landing score
   and the pose packet header. Other claims were read once.

### Limits

- X was read without an account. That view shows the whole thread and a few replies per post, not all of them: the
  opening post reports 87 replies and far fewer were visible. Replies by the team that X did not show are missing here.
- The thread's ten-odd videos were not watched; only their posts' text was read.
- The level GLB was not opened, so triangle, mesh and draw-call counts are the thread's, not measured.
- No timing was taken. Costs quoted from the thread are the authors' numbers.

## The thread, post by post

| #   | Topic             | What the post says                                                                                                                                                                                                                                                                                                                                               |
| --- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Headline          | Runs in the browser at 4K and 120 fps, under 20 MB, on mobile too. Three months of work; every 3D asset made by hand.                                                                                                                                                                                                                                            |
| 2   | Base              | Part of Shopify's 2026 live BFCM globe. three.js and react-three-fiber v10 alpha: a React app. The WebGPU renderer "works great". Rapier for physics, with a capsule collider.                                                                                                                                                                                   |
| 3   | Controls and feel | Built with K. (`Der_Kevin`) for the skate feel. WASD moves, Space jumps. Trajectory prediction makes the player land on the best spot; tricks play automatically.                                                                                                                                                                                                |
| 4   | Uber shader       | One uber shader with procedural patterns (checkerboards, woods, concrete and more) keeps draw calls low. Grain and splotches layer on top. Authored in Blender with a custom plugin. Many surfaces have no UVs and use triplanar mapping.                                                                                                                        |
| 5   | Textures          | Hardly any textures, to keep the download small. The few use KTX2, to avoid hitches on load and to lower VRAM. The video shows a PNG load blocking the render thread and a KTX2 load not blocking it.                                                                                                                                                            |
| 6   | Level             | More than 300 hand-made versions of the level (`letkma`). Under 500,000 triangles, mostly one giant merged mesh, no LODs. Every asset gets a simplified toon shader.                                                                                                                                                                                             |
| 7   | Outlines          | An outline pass with thickness and a subtle uneven wobble gives the hand-drawn look. The ink fades with distance so far detail does not become noise. SMAA smooths the edges.                                                                                                                                                                                    |
| 8   | Shadows           | Hard shadows sell the toon look. Baking gave huge or blurry textures; cascaded shadow maps cost too much on mobile. They built virtual shadow mapping: the world is a huge virtual grid of small tiles; WebGPU compute shaders look at what the camera sees, render only newly visible tiles and cache them on the GPU. Cost: 0.1 ms on desktop, 1 ms on mobile. |
| 9   | Characters        | Characters and animations by `mjepezz`. Head, top, bottom and shoes are merged into one skinned mesh at run time (about 0.15 ms).                                                                                                                                                                                                                                |
| 10  | IK                | Inverse kinematics adds motion on top of the base animations: leaning left and right and crouching are procedural.                                                                                                                                                                                                                                               |
| 11  | Details           | Vertex shaders simulate wind through clothes and leaves; ropes sway when the player grinds them (`maca_graphics`).                                                                                                                                                                                                                                               |
| 12  | Benchmarking      | Several phones stayed connected and benchmarked constantly. Agents ran in a loop to find where to trim and combine shaders while keeping memory low.                                                                                                                                                                                                             |
| 13  | Billboards        | The in-world billboards that show Black Friday data all share one shader, with no render textures. A post-processing effect leads back to the dashboard. Design by `athlndr`.                                                                                                                                                                                    |
| 14  | HDR               | WebGPU allows High Dynamic Range output: a brighter sun, stronger glows, and arcs that stand out on the dashboard.                                                                                                                                                                                                                                               |
| 15  | Music             | A custom soundtrack by the artist j3n2000.                                                                                                                                                                                                                                                                                                                       |
| 16  | Multiplayer       | Player positions go to a relay server over the WebTransport API; UDP datagrams suit a fast game. Country flags were added late; more than 170 countries had played.                                                                                                                                                                                              |
| 17  | Close             | The thread "only scratches the surface"; deeper posts are planned for the following weeks.                                                                                                                                                                                                                                                                       |

Replies by the team (S-REPLY):

- **Blender.** All level and character modelling was done in Blender (`letkma`).
- **IK and transitions** (`maca_graphics`, three posts). Each clip animates an IK target placed on each ankle, and
  the leg bones agree with it at every key, so under one clip the IK changes nothing. In a transition the mixer blends
  everything, targets included; then every frame each leg is solved again with two-bone IK so the ankle lands on the
  blended target. The solve is the analytic one from S-HOLDEN.
- **Inspiration.** "The web deserved a Jet Set Radio inspired game" (D. Beauchamp).

## What the page downloads

Measured on S-SITE, dashboard and game together: **134 requests, 18.5 MB transferred**, which agrees with "under
20 MB".

| Part                                                           | Transferred | Notes                                                                      |
| -------------------------------------------------------------- | ----------- | -------------------------------------------------------------------------- |
| Level, `beach-*.glb`                                           | 7.1 MB      | 12.1 MB decoded; meshopt-compressed (`W:15440-15460`)                      |
| KTX2 textures (8 files)                                        | 3.1 MB      | The largest are `Logos_and_Patterns` (1.4 MB) and `concrete_base` (0.8 MB) |
| Rapier                                                         | 0.97 MB     | 2.8 MB decoded                                                             |
| Audio (22 `.webm` sprites, 1 `.m4a`)                           | 1.9 MB      | The music track is 0.73 MB                                                 |
| Animation clips, `clips-*.glb`                                 | 0.70 MB     | Every clip in one file                                                     |
| Game code (`World`, `Game`, `VirtualShadows`, three.js chunks) | 1.2 MB      | `World` alone is 0.52 MB                                                   |
| Character parts (24 GLBs)                                      | 1.4 MB      | 26 to 103 KB each                                                          |
| Side files (`ivy`, `atlas`, `stills`, light bake, loader)      | 0.69 MB     | Gzip-compressed binary, decoded with `DecompressionStream`                 |

## Virtual shadow maps

**Thread.** Post 8.

**Shipped code.** The design is more unusual than the post says. There is no shadow atlas texture and no depth test.
Physical pages live in one large storage buffer of 32-bit words, and the page "rasteriser" is a fragment shader that
writes depth into that buffer with an atomic minimum (the pattern of S-RAST). The whole loop runs on the GPU; the CPU
never learns which pages were drawn.

### Layout

Constants at `VS:11200-11217`:

| Quantity                      | Value                                            |
| ----------------------------- | ------------------------------------------------ |
| Clipmap levels                | 16                                               |
| Page size                     | 128 x 128 texels (as in S-SVSM)                  |
| Pages per level               | 64 x 64, so 8192 x 8192 virtual texels per level |
| Page-table slots              | 4096 per level, 65,536 in all                    |
| Texel size at level 0         | 1/1024 world unit; level L is 2^L times that     |
| Bytes per physical page       | 65,536 (one 32-bit word per texel)               |
| Frames before a page is "old" | 30                                               |

- **Addressing** is toroidal per level: the slot comes from the page coordinates wrapped to 64, so a page keeps its
  slot while the camera moves, and a level is valid within 32 pages of its origin page (`VS:11359-11370`).
- **Pool size** (`VS:11218-11226`, `VS:11293`): megabytes are 12 per megapixel of the screen or window (whichever is
  larger, device pixel ratio capped at 2, height capped at 1440), plus 32, rounded up to a multiple of 32, with a
  minimum of 64. A 2560x1440 display gets 96 MB, which is 1536 pages. The page count is clamped to 64 to 26,000 and to
  the device's buffer limit.
- **Buffers** (`VS:11301-11332`), all 32-bit storage buffers: the page table (8 words per slot: physical page, page
  x and y, the frame it was queued, its index in the dirty list), a "last requested" frame per slot, an owner and
  last-used frame per physical page, a request list, three candidate lists (free, old, recent), the dirty list, a
  dirty rectangle per level, and atomic counters.
- **Light.** The sun is fixed: azimuth -26 degrees, elevation 24 degrees (`VS:9845-9847`). Each level's origin snaps
  to a whole page in light space (`VS:12104-12111`). Nothing handles a moving light.

### One frame

Order from `VS:12043-12127`:

1. **Skip when idle.** Nothing runs if the camera and projection did not change. On mobile the update runs at most
   every second frame, and only if the camera moved 2 m or turned more than 20 degrees (`VS:12067-12078`).
2. **Cull casters.** A compute pass tests caster clusters (64 triangles each, with bounding spheres) against the six
   camera planes (`VS:11780-11821`).
3. **Proxy pre-pass.** The visible casters are drawn into a small target, world normal plus depth, at the drawing
   buffer's size scaled by a height cap (1440 desktop, 720 mobile) and by a "mark scale" (0.5 desktop, 0.25 mobile)
   (`VS:11385-11388`, `VS:12050-12053`). The main scene's depth buffer is not used.
4. **Mark.** One compute invocation per pre-pass pixel rebuilds the world position, drops surfaces facing away from
   the sun, picks a clipmap level from the pixel's footprint, and writes the frame number into that page's "last
   requested" slot. The write is not atomic and does not need to be, because every writer stores the same value; that
   is the whole deduplication. Near the top of a level's range the next level is marked too, for the blend
   (`VS:11413-11435`).
5. **Allocate, in three compute passes** (the three phases of S-EEVEE). Over the slots: free pages whose coordinates
   no longer match, touch pages still wanted, list wanted pages with no physical page. Over the physical pages: sort
   each into free, old (unused for more than 30 frames) or recent. Over the requests: request `i` takes the `i`-th
   candidate, free first, then old, then recent, which needs no lock because each request owns one index. When
   candidates run out, a counter records the overflow and the page stays missing (`VS:11458-11559`).
6. **Clear** every texel of the new pages to depth 1 (`VS:11560-11571`).
7. **Pair.** One compute invocation per caster cluster and level projects the cluster's sphere to a page range, clips
   it to that level's dirty rectangle, and appends one (cluster, page) pair per dirty page it touches. Clusters
   smaller than half a texel of the level are skipped. The pair buffer holds between 131,072 and about 2 million
   entries (`VS:11741`, `VS:11830-11871`).
8. **Draw.** A single indirect draw renders every pair as one instance. The geometry is 64 placeholder triangles;
   the vertex shader pulls the real positions from a storage buffer by vertex index. The target is 128 x 128 with no
   colour, depth test or depth write: every page overlaps in the same viewport, and the fragment shader writes its
   depth into the page's region of the pool with an atomic minimum (`VS:11976-12021`).

There is no per-frame page budget; the limits are the pool and the pair buffer. The only readback is a statistics
block every 500 ms (`VS:12128-12151`).

### Casters

- **Static casters only.** At level load every eligible mesh is baked once, in world space, into triangle clusters
  sorted along a Morton curve, with positions as float bits and octahedral normals (`VS:10899-11151`). Instanced
  meshes are expanded.
- **Excluded:** skinned and morphed meshes, water, glass, transparent meshes, decals, and vertex-animated meshes
  unless tagged with a rest pose. Alpha-tested casters need a tag, and one cut-out texture is supported
  (`VS:10831-10846`).
- **Dynamic casters use ordinary shadow maps**, and the two shadow terms are multiplied (`VS:12221-12226`). The
  rider has its own 768 x 768 map over 3 m either side; other moving casters share a 512 x 512 map over 20 m either
  side; both snap to texel multiples (`G:5137-5189`). The filter is five Vogel-disc taps turned by per-pixel noise,
  and it runs only inside screen rectangles around the casters (`VS:7940-8009`).
- **Invalidation** is all or nothing: a caster change or a cut-out texture change re-renders the marked pages and
  frees the rest (`VS:11704`, `VS:12047`, `VS:12123`).

### Sampling

- World position to light space, a normal offset of 0.6 to 2.0 texels growing with the grazing angle, and a depth
  bias of one texel, both scaled by the level (`VS:11376-11383`).
- A 2 x 2 bilinear-weighted depth compare that may cross page borders, with up to four page-table lookups.
- **Fallback:** start at the level the distance asks for and walk to coarser levels until a resident page is found;
  blend with the next level near the boundary; if nothing is resident the pixel is lit (`VS:11642-11673`).
- Surfaces facing away from the sun return shadow without a lookup.

### three.js APIs it needs (S-R187)

Every piece exists in r187: `StorageBufferAttribute` and `IndirectStorageBufferAttribute`, `geometry.setIndirect`
(`src/core/BufferGeometry.js:253`), storage nodes with `toAtomic()` (`src/nodes/accessors/StorageBufferNode.js:292`),
`atomicMin` and the other atomics (`src/nodes/gpgpu/AtomicFunctionNode.js:297`), `Fn().compute(count)`, and a custom
`ShadowNode` set on the light's shadow.

Two workarounds are worth knowing before copying the design (`VS:11315`, `VS:11718-11727`, `VS:11435`, `VS:12058`):

- The large buffers are created with the raw `GPUDevice` and attached under a four-element placeholder attribute,
  HYPOTHESIS because a typed array of the pool's size on the CPU would double the memory.
- The mark pass is built for one invocation and its count is changed on resize, to avoid rebuilding the compute node.

### For Botzin

- The reference captures already showed a virtual shadow map beside cascades
  ([`../lighting-shadows.md`](../lighting-shadows.md), the reference frame's two sun shadow systems). This game is the
  first working example of one on our exact stack, and its scale differs from that reference: 16 levels of 128-texel
  pages in a buffer, against 9 levels of 64-texel pages in a 4096 x 4096 atlas.
- It fits our long views and static worlds (terrain, interiors, static shapes) and would replace or extend the static
  sun shadow. It does **not** fit as is where we differ: our terrain deforms, so pages need per-region invalidation
  (a dirty rectangle per level already exists in this design, and all-or-nothing invalidation is the part to change);
  and our sun changes with time of day and weather ([`../time-of-day-weather.md`](../time-of-day-weather.md)), which
  this design does not handle at all.
- The split is the reusable idea: **cached static shadows from a GPU-driven structure, small ordinary maps for the few
  moving casters, multiplied.** Our cascades already serve the moving casters.
- three.js has had its own attempt: the pull request that added a `VirtualShadowNode` example was closed in
  November 2026 (key `three-pr-35358` in [`../references.md`](../references.md)); a task should read why before
  choosing a design.
- A task that tries it should start from the parts that need no new renderer feature: the mark pass and page table as
  compute passes, with pages rendered by ordinary depth passes into an atlas, and only then measure whether the
  atomic-write rasteriser is worth its complexity.

## The uber material and procedural surfaces

**Thread.** Posts 4 and 6.

**Shipped code.**

- **Parameters come from a per-vertex slot id that indexes uniform tables.** There is no lookup texture and no
  storage buffer. The Blender plugin writes a JSON description into each glTF material's extras; its kinds are floor,
  chevron, image, wood, servers, concrete, painted, palette, water, tiles (bricks, metal, checker, mosaic), plain,
  flat and decal (`W:33881-34032`). Object extras carry cast, receive, no-batch, regions and outline flags
  (`W:34084`).
- **Merging happens offline.** A build step merges the level and adds a node that lists the groups and the material
  slot tables (`W:32058-32090`). Merged vertices carry a tint colour, and a four-component attribute whose last
  component packs the surface kind (concrete, flat, textured, tiles, metal) and the slot number, and whose first three
  hold emissive or per-kind parameters; an optional wear attribute is four normalised 16-bit values
  (`W:26503-26509`, `W:31653-31658`).
- **Tables** are uniform arrays in one shared uniform group: 160 concrete slots of 6 vectors, 160 paint slots of 3,
  160 rack slots of 3, 64 tile slots of 6 (`W:29966-29967`, `W:30947-30953`, `W:31398-31406`). The fragment shader
  reads its slot's rows; the values travel as flat-interpolated varyings (`W:31069-31106`).
- **Five shader variants, not one:** flat, plain concrete, full (concrete, tiles, textures and racks, branching on
  kind and slot), metal and wood (`W:32140-32156`). Each merged mesh's index buffer is sorted by variant into
  geometry groups, so a merged mesh costs at most five draws (`W:31848-31885`). There is one merged mesh per group,
  split by double-sidedness and polygon offset (`W:32159-32170`).
- **The original meshes stay in the file, hidden,** and feed the colliders (`W:60888-60895`).

Patterns and layers:

| Layer                    | How it is made                                                                                                                                                                | Evidence                         |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| Concrete base            | Two samples of one single-channel texture, the second turned 0.61 rad at 1/1.37 scale, mixed by low-frequency noise; then a tint, contrast and a slow macro variation of 0.06 | `W:30775-30944`                  |
| Slabs and joints         | A hashed tint per slab cell (default 3.2 m) and an anti-aliased joint line 0.018 wide, darkened by 0.42                                                                       | `W:30936-30943`                  |
| Stains (the "splotches") | A 1024 x 1024 two-channel sheet (small and large splats), blended as a multiply toward a warm grey at 0.6 opacity                                                             | `W:30617-30673`, `W:30931-30935` |
| Checker                  | An analytic checker, box-filtered over the pixel footprint so it never aliases, plus a seam line                                                                              | `W:30555-30574`                  |
| Dots, road paint         | A staggered dot grid; edge lines and dashes with a noise wear threshold                                                                                                       | `W:30764-30769`, `W:30908-30924` |
| Planks and plywood       | Procedural planks, or a plywood grain texture with lines; an image mode decides whether the image multiplies the concrete or replaces it                                      | `W:30770-30773`, `W:30878-30879` |
| Tiles                    | Mosaic, checker, bricks and metal; bricks are fully procedural (row height 0.16, mortar 0.14, chips, scratches)                                                               | `W:31193-31205`, `W:31428-31469` |
| Wear                     | Hatch, scratches and chips presets from a three-channel texture, with a manual mip level from the pixel footprint, gated by per-vertex edge distances                         | `W:31660-31766`                  |

- **"Triplanar" is a dominant-axis pick,** in world space and in metres: the largest component of the world normal
  chooses one of the three planes. It is one sample, not a three-way blend (`W:30779-30780`). Slots may instead use
  a cylinder mapping or real UVs (`W:30791-30813`).

**For Botzin.** Classic must keep the original's textures, so this applies to Modern surfaces only.

- The **slot-table scheme** is a way to draw many materials in one draw without texture arrays: a per-vertex slot id,
  parameters in uniform arrays, values passed flat. It suits anything we merge (interior surfaces, static shapes).
- The **filtered analytic checker** and the **footprint-faded patterns** are the right way to write any procedural
  pattern in TSL: fade or filter by `fwidth` so distant detail does not shimmer.
- The **dominant-axis mapping** is one texture sample where a triplanar blend is three; it suits flat-shaded hard
  surfaces and shows seams on curved ones.

## Textures and loading

**Thread.** Post 5.

**Shipped code.**

- One lazy `KTX2Loader` with `detectSupport(renderer)` and a pool of 4 workers (`VS:10744-10752`, `VS:9848`). Each
  texture starts as a 1 x 1 placeholder and is swapped in place when loaded (`VS:10766-10804`, `W:30700-30720`). CPU
  copies are released after upload (`VS:8259-8266`). Anisotropy is 8.
- A second, hand-written KTX2 reader handles uncompressed or Zstandard single- and two-channel files, for masks
  (`VS:12292-12306`).
- Eight KTX2 textures: concrete base, plywood grain, stains, a logo and pattern atlas, a scratch mask for clothing,
  a cloud sprite atlas, the globe's land mask, and the flag atlas. Three more are WebP (noise, splotches, wear).
- Mobile halves the embedded surface atlas (`W:30408`, `W:30434-30440`).
- **Shader warm-up** (`VS:8012-8257`): a queue runs one `renderer.compileAsync` at a time against the real scene
  pass's render target and attachments, so the compiled pipelines match the ones the frame will use. Frustum culling
  is off and every shadow caster is forced visible while it runs. Objects mounted later register themselves in the
  same queue. Events mark the stages (level ready, shaders pending, shaders ready, loader done).
- **Safari only: pipeline compile workers** (`A:69-174`, `A:464-470`). Four workers, each with its own `GPUDevice`,
  replay the page's pipeline descriptors one at a time to fill the browser's shader cache before the main device
  needs them.
- **The loading screen runs in a worker.** The page hands an `OffscreenCanvas` to a worker that draws the animated
  loading typography with WebGL 2, so it keeps moving while the main thread parses and compiles (`A:716-775`,
  `LW:1408`, `LW:4084-4213`).

**For Botzin.** KTX2 with one shared loader is already ADR 0016.

- **Compiling against the real pass target** is worth checking in our own warm-up: a pipeline compiled for a
  different attachment layout is compiled again at first use, which is the hitch the warm-up exists to remove.
- **A loading screen on its own thread** is the direct answer to a frozen progress indicator during WASM and shader
  compilation.
- The Safari compile workers are a workaround to remember if Safari's first-frame stalls show up in our measurements.

## Toon shading

**Thread.** Post 6.

**Shipped code** (`VS:12229-12291`).

- Every standard, physical, Lambert, Phong and toon material is replaced by one toon material with three.js lighting
  turned off; the light is computed in the material from the fixed sun.
- **One band.** The lit factor is a step at N·L = 0.18, anti-aliased over one pixel by half the screen-space
  derivative of N·L, then multiplied by the shadow term.
- **Shadow colour** is the albedo multiplied by a blue-violet (`#9ba8d8`) and resaturated by 1.15. There is no rim
  light and no specular.
- A baked light volume (73 x 110 x 2 texels, half-float) adds interior light in the server room, sampled on the GPU
  and also read on the CPU for characters (`VS:9732-9835`).

**For Botzin.** Not a Modern feature today: the Modern look is painted, not cel-shaded
([`../reference-frame.md`](../reference-frame.md)). The derivative-width terminator is still the correct way to
anti-alias any hard lighting step.

## Ink outlines

**Thread.** Post 7.

**Shipped code** (`G:1409-1427`, `G:1507-1810`; attachments at `VS:13580-13674`).

- **Inputs.** The scene pass writes two extra 8-bit attachments. One is an object id as a hue from the golden ratio,
  with reserved colours for "alpha-cut, no ink" and for a special surface class. The other carries flags: no wobble,
  character, foliage.
- **Tile summary.** A quarter-resolution pass records per tile whether it holds one id only, its flags and its depth
  range, dilated by one tile (twice for thick lines). Uniform tiles skip the edge search, which is where most of the
  saving comes from.
- **Edge test.** Eight directions at the line radius, then again at half the radius; an edge is a different id.
  Some classes also require a depth step: more than 3% relative for the special class, widened at grazing view
  angles; a larger threshold for foliage.
- **Thickness.** 1.7 px, with a 0.75 px floor, all scaled by the smaller of 1 and height/1800. Thickness shrinks
  with distance as 5.2/distance, clamped to 1.
- **Wobble.** The sample position is offset by up to 2.1 px of 3D value noise taken in world space (frequency 1.95),
  and the thickness varies by a factor of 1 ± 0.57 from a second noise. World-space noise keeps the wobble attached
  to surfaces instead of swimming on the screen. Characters get 0.8 of it.
- **Distance fade.** Ink opacity falls from full at 60 m to none at 250 m.
- **Composite.** Scene colour mixed toward black by the ink alpha.

**For Botzin.** Not part of the Modern look. Two ideas carry over to any screen-space edge effect we add (selection
outlines, the aim marker): **an id attachment gives cleaner edges than depth and normals alone**, and **a
quarter-resolution tile summary lets most pixels skip the search**. r187 also ships `OutlineNode` and
`SobelOperatorNode` (`examples/jsm/tsl/display/`) for simpler needs.

## Post-processing chain and resolution

**Thread.** Posts 7, 13 and 14.

**Shipped code** (`G:1832-1961`), in order:

1. Scene pass with three attachments: colour, id, ink flags.
2. Ink tiles, then ink alpha, composited.
3. Bloom: a custom dual-filter bloom on half-float targets, 7 levels on desktop and 3 on mobile, combined with a
   screen-style blend (`G:773-900`, `G:1869`).
4. Output transform with no tone-mapping operator, then a grade: contrast 0.93, saturation 1.35, slight
   temperature and tint (`VS:5757-5783`).
5. The dashboard transition (below).
6. SMAA, with colour-based edges at threshold 0.1. A subclass shrinks the edge target to two 8-bit channels and
   the weight target to four, and does the final blend inside the output node instead of a third pass
   (`G:1026-1395`).

- **Resolution rule** (`G:5363-5368`): the device pixel ratio is the smallest of the device's own, a cap (2 on
  desktop, 1.75 on mobile), and the square root of 8,294,400 divided by the window's pixel count. That is a **fixed
  pixel budget equal to 4K**: a larger window lowers the ratio so the frame never exceeds 3840 x 2160. There is no
  frame-time-driven dynamic resolution.
- The renderer is created with no MSAA and no depth buffer on the canvas (`G:5383-5389`).

**For Botzin.** Our chain is ADR 0015 and [`../temporal-aa.md`](../temporal-aa.md). The **pixel-budget cap** is a
cheap first guard that needs no controller and could sit under the dynamic-resolution controller
([`../dynamic-resolution.md`](../dynamic-resolution.md)) as its upper bound. The merged SMAA blend saves one
full-screen pass against the stock `SMAANode`.

## HDR output

**Thread.** Post 14.

**Shipped code.**

- **When.** A query parameter wins; mobile is always off; otherwise the `(dynamic-range: high)` media query decides
  (`VS:5619-5632`).
- **How.** The renderer is created with a half-float output type and no tone mapping (`G:5383-5389`). In r187 that
  alone makes the backend configure the canvas with tone-mapping mode `extended`
  (`src/renderers/webgpu/WebGPUBackend.js:356`; S-HDR129, S-PR31893). Chrome on macOS takes a second route: the
  canvas is configured as linear sRGB with the standard mode (`VS:5634-5666`).
- **Check.** The page reads the canvas configuration back and turns HDR off when the browser did not grant it
  (`VS:5670-5688`).
- **Where the brightness comes from.** Scene colour is clamped to 1 in HDR. Only materials that opt in (the sun,
  glows, the globe's arcs) and bloom exceed 1. A soft shoulder then limits the excess: the part above 1 passes
  through `1 - exp(-x/t)` scaled by `t`, with `t` between 2 and 4.5, so the peak is about 3 to 5.5 times SDR white
  (`VS:5697-5698`, `VS:5951-5962`, `G:1813-1822`).
- **Grade in HDR.** Applied to the clamped part; the excess is added back afterwards.
- **SDR fallback.** The same graph without the shoulder, with bloom intensities multiplied by 0.6.

**For Botzin.** Our output transform is ADR 0051 and our captures are deliberately plain sRGB (T-415), so HDR output
would be a player option that the harnesses keep off.

- The model to copy is **"SDR image plus opt-in highlights"**: the graded image stays identical on both kinds of
  display, and only chosen emitters (sun disc, muzzle flashes, explosions, lightning) go above white. That fits
  [`../emissives.md`](../emissives.md), which already separates what glows.
- The read-back check is required: asking for HDR and assuming it was granted gives a washed-out image on displays
  that refuse it.

## Wind, ropes and cloth

**Thread.** Post 11.

**Shipped code.**

- **One analytic wind field,** a function of position and time built from sines, with no texture: strength 1.25, a
  14 degree veer, 5 s gust period, gust shaped by a power of 1.7 (`W:6618-6653`).
- **Foliage** reads two vertex attributes: weights along the trunk and along the frond (both squared) with a phase
  mode, and the plant's origin. The trunk rocks at 0.1 Hz, fronds wave at 0.4 to 0.5 Hz with a phase that travels
  along the frond, and seaweed moves in a circle (`W:31529-31600`).
- **Ropes are simulated on the CPU as one damped spring each** (1 Hz, damping ratio 0.05), with a parabolic shape
  along the rope, kicked by the skater. Each frame the endpoints, two curve control points, the displacement and its
  velocity go into a uniform array (120 ropes of 8 vectors), and the vertex shader extrudes a strip along the curve
  (`W:7006-7219`).
- **Cloth and bunting** are analytic: two travelling sines and a bulge, with the sag reduced by wind
  (`W:56709-56805`). Rope, pennant and banner share one material with a mode uniform (`W:56829-56896`).

**For Botzin.** Matches our rule of vertex work on the GPU. The rope shows the split to copy when something must
react to gameplay: **a few numbers per object on the CPU, all vertices on the GPU.** Any wind in Classic must stay
the original's ([`../../research/statics-foliage.md`](../../research/statics-foliage.md)); this is for Modern
foliage and flags.

## Data billboards and the dashboard transition

**Thread.** Post 13.

**Shipped code.**

- **Text is laid out on the CPU into a small float array texture,** four texel rows per line: a per-column bucket
  that says which glyphs can cover that column, each glyph's box, each glyph's current and previous character with
  the time it changed, and style. The fragment shader finds its bucket, tests at most four glyphs and samples a
  signed-distance font atlas (1024 x 1024, 64 cells) (`W:50981-50990`, `W:51176-51316`).
- **Live numbers cost one small texture-layer update**; a changed digit rolls like an odometer over 0.28 s, driven
  by the stored change time (`W:51263-51267`, `W:51323-51329`).
- **Layout is in the shader:** four layouts chosen from the screen's aspect ratio, with boxes and palettes in uniform
  arrays (`W:51858-51940`). Backgrounds are signed-distance patterns.
- **It is one technique shared by five materials** (the stat card, categories, a dot-matrix display, milestones, a
  ticker), not literally one shader (`W:52616`, `W:52870`, `W:53165`, `W:53522`).
- **The transition** (`VS:7049-7253`) is a full-screen node: it rebuilds world position from depth, takes the
  distance to the globe's surface on a log scale, thresholds it against a progress uniform with an ease-out, breaks
  the edge with three octaves of world-space noise, and mixes the scene to the page's paper colour. When it
  completes, only the globe's layer is rendered on a transparent canvas above the DOM dashboard.

**For Botzin.** The glyph-bucket text is the strongest fit in the whole thread: our three.js HUD overlay layer
(radar, wind compass) and any in-world numbers (damage counters, nameplates) could draw changing text with **no
canvas texture, no render target and no per-frame allocation**, which is what the allocation rule asks of the canvas
path. A world-anchored wipe is a ready pattern for scene changes (match to lobby).

## Characters, animation and IK

**Thread.** Posts 9 and 10, and S-REPLY. Outside the rendering spec.

**Shipped code.**

- **Merge** (`W:13745-13812`, `W:14940-15126`). The four parts must have identical attribute sets; their arrays are
  concatenated and indices offset. Per-piece colour is moved into the UVs through a colour table, so one material
  serves every outfit. The result is one skinned mesh bound to the rider's existing skeleton; the board is a second.
  A cache keeps 32 merged geometries, keyed by the outfit. A new outfit is added hidden, compiled, then shown.
- **Skeleton padding.** Skeletons are padded to 60 bones so every skinned mesh shares pipelines (`VS:7655-7681`).
- **Remote players are one rig each,** not instanced; a room holds at most 10. Background characters are batched:
  copies are merged into one mesh with skin indices offset into one padded skeleton (`W:27406-27427`).
- **IK bones.** Ankle targets and knee poles are bones, siblings of the board bone (`W:3838-3847`); arms have the
  same.
- **Solver** (`W:16477-16526`): the law-of-cosines solve of S-HOLDEN, with a soft reach (the last 5% of leg length
  eases in, so the knee never snaps straight) and a bend axis taken from the current knee, falling back to a stored
  hinge axis or the pole when the leg is nearly straight.
- **Lean** is `atan2(speed x yaw rate, 30)`, clamped to 30 degrees and scaled by 0.6, with the yaw rate filtered;
  the collision capsule shifts sideways with it (`W:38609-38628`). **Crouch** ramps in over 0.3 s and out over
  0.15 s (`W:40421-40425`). A two-axis blend space (lean by crouch) of six loops carries the body, with additive
  upper-body poses (`W:16018-16198`).

**For Botzin.** Bot animation is ported from the original and must match it
([`../../research/bot-animation.md`](../../research/bot-animation.md)), so procedural layers are not for Classic.

- **Blending the IK targets, then re-solving** is the general cure for feet sliding or crossing during any blend
  between two clips, and is cheap (two legs, closed form).
- **Padding skeletons to one bone count** removes pipeline variants between skinned meshes, a direct draw-setup
  saving if our bots differ in bone count.

## Skate physics, landing assist and tricks

**Thread.** Posts 2 and 3. Outside the rendering spec, and specific to this game; recorded because it is the part
the authors say took the most tuning.

**Shipped code.**

- **Rapier is used for queries and props; the skater is a hand-written kinematic capsule.** The world steps at a
  fixed 50 Hz with interpolation (`W:9304`, `W:61796-61799`). The capsule is 1.55 m tall with a 0.22 m radius; each
  step is cut so no move exceeds 0.08 m, with depenetration after each (`W:35854-35895`).
- **Level collision** is one triangle mesh per original level mesh, with internal-edge fixing and zero friction
  (`W:60983-60987`). Objects named by convention mark colliders, ramps, boosts and triggers; **rails and copings are
  line objects in the file**, welded into polylines (`W:54284-54290`, `W:60937-60957`).
- **Ground:** five rays under the board give a smoothed normal; the board and velocity turn onto it
  (`W:38103-38193`).
- **Landing prediction** (`W:39726-39759`): the flight is stepped at 0.04 s for up to 3 s with a small sphere cast
  per segment, at take-off and again every 0.06 s in the air.
- **Take-off choice** (`W:39975-40094`): the real velocity and about six variants around it (pitched by 14 to 22
  degrees, turned by 10 degrees, more on vert ramps) are each traced and scored. The score rewards the unassisted
  path (+150), landing along the slope instead of into it (+200 times the tangential fraction, -20 per m/s of
  impact), air time (+1000 at 0.4 s), a landing slope of 15 to 60 degrees (+300), and rejects ceilings and walls
  outright. The winner replaces the launch velocity.
- **Rail magnet** (`W:36513-36710`): for each rail nearby it solves the flight onto the rail, adding lift if the hop
  is too low, and rejects a rail that needs more than 5 m/s of correction, lies more than 1 m off the landing, or
  has under 1.5 m left.
- **Limits that keep it honest:** assistance never adds or removes upward speed on a plain jump; in-air heading
  correction is capped at 150 degrees per second, applies only to errors under 60 degrees, and stops the moment the
  player steers (`W:39909-39927`, `W:40062-40064`).
- **Tricks are picked at random** from six flips when jump is pressed, then the clip's playback rate is fitted to
  the predicted air time (up to 1.75 times); a flip is dropped when the air is under 0.45 s (`W:3929-3952`,
  `W:4260`, `W:37774-37831`, `W:43053`). Jump buffer 0.3 s, coyote time 0.25 s.

**For Botzin.** Our simulation is the original's rules in deterministic Rust, so none of this may enter it. The
pattern that transfers is for **presentation and the CPU player**: trace several candidate trajectories, score them,
pick one. The CPU's aim search does this already in spirit; the scoring terms above are a worked example of weights
that favour the unassisted choice so the assist stays invisible.

## Networking

**Thread.** Post 16. Outside the rendering spec.

**Shipped code.**

- **Two transports, one protocol.** WebTransport when the browser has it, WebSocket otherwise; a WebTransport
  failure forces WebSocket for 5 minutes (`W:2017`, `W:2277`, `W:6342-6349`). S-WT lists WebTransport in every
  current browser since Safari 26.4 (March 2026).
- **WebTransport use:** one bidirectional stream for JSON control messages, datagrams for poses, with an outgoing
  maximum age of 250 ms so stale poses are dropped instead of queued. A 1024-byte probe checks the path, and a
  session with no datagrams for 15 s times out (`W:2068`, `W:2511`, `W:2662-2668`).
- **Pose packet** (`W:5428-5491`): a 25-byte base with a 16-bit timestamp, position in millimetres as three 24-bit
  integers, a quaternion packed in 32 bits, velocity in cm/s as three 16-bit integers, and flag words. Optional
  fields follow, then up to 12 animation layers of 8 bytes (clip, instance, time, weight, start age). The cap is 768
  bytes, and layers are shed first (`W:6290-6303`).
- **Rate:** 15 Hz, falling to one packet per 300 ms when idle (`W:5976`, `W:6233`).
- **Playback** (`W:5776-5881`, `W:21767`): remote players are drawn 170 ms in the past, interpolated between the two
  bracketing samples, never extrapolated. The clock offset is the minimum observed receive-minus-send, slewed
  slowly and snapped when off by more than 250 ms.
- **Rooms** hold up to 10; appearance travels in the JSON state, not in poses; the country code comes from the
  server (`W:1703-1870`, `W:6033-6046`).

**For Botzin.** Our netcode is rollback on inputs over the relay and P2P, not pose broadcast, so the packet does not
apply. What applies is the transport: ADR 0013 names WebTransport datagrams as a later option to remove head-of-line
blocking on the relay path, and this is a shipped example of the shape that option would take: **WebTransport first,
WebSocket as the automatic fallback, a path probe, and a cool-down after failure.** Browser support is no longer the
obstacle; the relay server's QUIC support is the work.

## Audio

**Thread.** Post 15. Outside the rendering spec.

**Shipped code** (`A:1272-1611`, `A:1905-1924`, `A:2098`; `W:18857-18885`).

- Web Audio, created on the first gesture, suspended when the tab is hidden.
- **Sprites:** each `.webm` (Opus, with `.m4a` as fallback) decodes to one buffer; a table maps a sound name to its
  slices, bus, gain, jitter and voice limit. Variants are drawn from a shuffle bag so none repeats back to back.
- **Voices:** 48 in all, 4 per sound, a 30 ms cool-down, and remote players' voices are stolen first.
- **Position:** a panner with equal-power panning and its roll-off disabled; distance is done by hand with gain and
  a low-pass filter.
- **Music** plays through media elements routed into the graph. Only the wheel loop adapts (gain, filter and pitch
  follow speed).

**For Botzin.** Our sounds and their rules come from the original
([`../../research/sounds.md`](../../research/sounds.md)). The voice budget with remote-first stealing is a sound
policy for crowded matches.

## Benchmarking and quality tiers

**Thread.** Post 12.

**Shipped code.**

- **One switch, not tiers:** "mobile" is a coarse pointer with touch points (`A:2387-2392`). No memory or core-count
  checks were found.

  | Setting                     | Desktop     | Mobile                       |
  | --------------------------- | ----------- | ---------------------------- |
  | Device pixel ratio cap      | 2           | 1.75                         |
  | Shadow mark pass height cap | 1440        | 720                          |
  | Shadow mark scale           | 0.5         | 0.25                         |
  | Shadow level bias           | 0           | 1 level coarser              |
  | Shadow update               | every frame | every 2nd frame, on movement |
  | Bloom levels                | 7           | 3                            |
  | Surface atlas               | full        | half                         |
  | HDR output                  | by display  | off                          |

- **Telemetry:** the page reports frame-rate statistics with the backend and pixel ratio (`A:2694-2716`).
- **A shader audit mode** (`G:901-930`): a query parameter hooks the renderer's pipeline creation and records which
  object and material caused each pipeline, and whether during loading or play. HYPOTHESIS: this is the measurement
  behind the "trim and combine shaders" loop of post 12; the thread does not describe the loop itself.
- **Debug switches by query parameter** for nearly every system (shadows off, pool size, HDR mode, pixel ratio,
  warm-up off, WebGL fallback), and objects on `window` exposing statistics.

**For Botzin.**

- **A pipeline audit is a measurement we lack.** A count of render pipelines by cause, split into "created during
  loading" and "created during play", is exactly the list of shader-compile hitches left in a match, and belongs
  beside `--mode allocation` in the e2e harness. It would be a lever-gated debug command (INV-LEVERS-001).
- The agent benchmarking loop on real phones is the method we already use on the desktop GPU, pointed at devices.
  It becomes relevant when phones leave Classic.

## Other effects seen in the code

Not in the thread; noted because they are cheap and reusable.

- **Water** (`W:33338-33440`): unlit, colour only; radial sine wave trains around the island with a domain warp,
  each train faded by its screen-space derivative so it never aliases; two toon thresholds and a foam colour; depth
  tint from shore distance.
- **Sky** (`VS:14459-14490`): a gradient, a 3.5 degree sun disc, and 19 hand-placed cloud billboards from a
  six-sprite atlas.
- **Particles** (`W:26612-26650`): instanced quads whose start state sits in uniform arrays; the vertex shader
  computes the ballistic path, so the CPU writes only at spawn.
- **Ivy** (`W:60330-60682`): a compact binary of quantised strand points and leaves, built into two merged meshes
  at load.
- **Signed-distance text from a mask** (`sdfFromMask.worker.js`, `VS:8835-8937`): a worker pool turns an alpha mask
  into an 8-bit distance field with sub-pixel edge seeding, with a main-thread fallback.
- **GPU compute is used only for the shadows.** Everything else (wind, particles, ropes, text) is vertex and
  fragment work with small uniform arrays.

## Where the thread and the code differ

| Thread                                      | Shipped code                                                                                                 |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| "An uber shader"                            | Five variants; a merged mesh costs up to five draws                                                          |
| "Triplanar mapping"                         | A dominant-axis pick: one sample, no blend                                                                   |
| "Rapier ... with a capsule as the collider" | A hand-written kinematic capsule; Rapier answers queries and moves props                                     |
| "Automatically play sweet tricks"           | A random pick from six flips, with the playback rate fitted to the predicted air time                        |
| Billboards "all share a single shader"      | One technique in five materials                                                                              |
| "Cascaded shadow maps were too costly"      | True for the level; moving casters still use two small ordinary shadow maps, multiplied with the virtual one |
| "Render only the newly visible tiles"       | True, with one caveat: any caster change re-renders every visible page                                       |
| HDR as a WebGPU benefit                     | Off on every mobile device; on desktop only when the display and browser grant it                            |

None of these makes the thread wrong; each is a simplification a short post would make.

## Candidates for Botzin, in order of fit

This is the note's assessment. Each needs a task with an oracle, and a library or structural choice needs an ADR.

| Candidate                                                              | Fits                                          | Why it ranks here                                                                                 |
| ---------------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Pipeline audit by cause (loading or play)                              | e2e harness, both presets                     | A measurement, no look change, finds compile hitches we cannot see today                          |
| Glyph-bucket text in one shader                                        | HUD overlay layer, in-world numbers           | Removes canvas textures and per-change allocation from the canvas path                            |
| Warm-up against the real pass target; loading screen on its own thread | Load path, both presets                       | Removes first-use hitches and a frozen loader; no look change                                     |
| 4K pixel-budget cap on the pixel ratio                                 | Resolution rule, both presets                 | Three lines, and a bound for the dynamic-resolution controller                                    |
| HDR as "SDR image plus opt-in highlights"                              | Modern, player option                         | Small change on top of the emissive attachment; needs the granted-configuration check             |
| Virtual shadow map for static casters                                  | Modern shadows                                | Largest gain for long views, largest cost; needs invalidation for terrain damage and a moving sun |
| Slot-table material for merged statics                                 | Modern surfaces                               | Cuts draws where we merge; needs an asset-pipeline step to write the slots                        |
| WebTransport datagrams with WebSocket fallback                         | Relay transport (ADR 0013's later option)     | Server work; the client pattern is known                                                          |
| Blend IK targets, then re-solve                                        | Presentation only, if blends show foot errors | Cheap, but Classic animation must stay the original's                                             |
| Ink outlines, toon band, skate physics, landing assist                 | Not Botzin's look or rules                    | Recorded for reference only                                                                       |
