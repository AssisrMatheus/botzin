# Render kit

> **Status:** Partly built (the stack, shape templates and world views, T-368; the drivers, T-370; the match's frame and draw in `scenes/match/frame.ts` over the kit's stack, T-393). Page 8 of the [engine series](index.md). Depends on [`engine-and-scene.md`](engine-and-scene.md)
> and [`asset-loading.md`](asset-loading.md). Pipeline: ADR 0015. Presets: ADR 0018. Textures: ADR 0016. Instancing:
> ADR 0026.

The rendering code every scene reuses, so a menu backdrop, the customisation turntable and the match draw a bot, a map
or a weapon exactly the same way. The kit is **code reuse, not a shared system**: a scene calls its factories, owns
what they return, and drives it from its own `frame`. The kit decides how things look; it never decides what they do.

## Same preset, same pixels

- `createRenderStack(context, preset, environment)` builds a scene's lighting, fog model and render pipeline from a
  graphics preset (ADR 0018), with the pipeline's fixed stage slots (ADR 0015). `context` is the page's renderer and
  the scene's own three.js scene, camera and disposer; `environment` is the map's sun and sky fog (the match's defaults
  when absent). It returns `render()`, `readFrame` (offscreen render and readback, the test seam; it allocates, so it is
  never on the frame path), `dispose`, and the `lighting`, `fog` and `pipeline` that views and the sky are built with.
- The pipeline's scene pass is built over the scene and camera at creation, so `render()` takes no arguments. There is
  no `resize`: the renderer belongs to the engine, and the pipeline's targets follow the canvas size.
- The stack has three **overlay layers** (`render-kit/stack/overlay-layers.ts`): a scene's 2D-over-3D elements render
  into their own targets and show them on a layer, which the output stage composites over the encoded frame as a
  texture sample (premultiplied source-over). A layer costs no extra render call, and every stack has the same graph,
  so two scenes with one preset still draw alike. `readFrame(width, height, layers)` composites only the layers whose
  bit is set.
- The sky is map content, not part of the stack: a scene builds it (`render-kit/stack/sky.ts`) with the stack's fog
  model, as it builds terrain and interiors.
- A preset asking for a feature the stack does not build yet (lighting other than baked, shadows, a fog model other than
  the original) returns an `UnsupportedPresetError` rather than a different look.
- Two scenes built with the same preset and the same scene content produce the same image (visual parity, 95%, as
  `architecture/validation.md` defines). That is the guarantee "draws exactly like the match" rests on: the customisation
  scene passes the Classic preset and gets the match's lighting, fog model, tone mapping and output.
- A scene may pass a different preset (a menu that wants a softer look). It never patches the stack after building it;
  a variant is a preset value.
- **Settings and seams (ADR 0050, T-451).** A scene's per-setting graphics state is `createGraphicsSettings({ device,
target: pipeline })` (`render-kit/stack/graphics-settings.ts`): it starts with every setting at `classic` (the Classic
  preset the stack was built with), resolves a change through `@botzin/graphics-presets` once per change, and applies
  only the built part through `pipeline.setFeatures` (today, Bloom intensity); the rest is reported `not-built`
  ([`modern-rendering/quality-tiers.md`](../../../modern-rendering/quality-tiers.md#levers)). The pipeline's slots are
  `scene`, `volumetrics`, `godrays`, `resolve`, `bloom`, `output`, `display`, and a `lighting` feature adds a context
  contribution to the scene pass (`pipeline.addLighting`, `lighting-contributions.ts`) instead of a stage
  ([`modern-rendering/frame.md`](../../../modern-rendering/frame.md#how-features-plug-in)). With no contribution and
  every setting at `classic`, `describe()` lists no contributions and the frame is the Classic frame.
- Each scene has its own stack instance, because the pipeline holds per-scene render targets. The compiled pipelines
  behind it are shared through the one renderer ([engine-and-scene.md](engine-and-scene.md#one-renderer-per-page)).

## Shape templates and views

- **Template**, built once per shape and cached by the engine ([asset-loading.md](asset-loading.md#gpu-content-caches)):
  geometry, the detail-level table (`render-kit/shapes/shape-detail.ts`), the node and bone layout, and the
  [animation data](animation.md#shared-per-shape-data) (`shape-source.ts`, the cached **source**), with materials
  prepared for the lighting model **per scene**: `loadBotModel`, `loadWeaponModel` and `loadItemModel` take the
  engine's cache, lease the source, clone it and convert the clone's materials with the scene's lighting. The template's
  `dispose` frees those materials and gives the lease back (once).
- **View**, instantiated from a template (the Prototype pattern): its own node tree and bone matrices, sharing the
  template's geometry and materials. Instantiation allocates, so it happens on the action path: at `create`, or when a
  scene spawns something.
- A view exposes **write methods only**: `setTransform`, `setVisible`, `setDetail`, `mount(child, node)` (a weapon on
  `Mount0`), and the pose writes of [animation.md](animation.md). It holds no timers, subscribes to nothing, reads no
  state. `setTint` waits for the first scene that tints a view (the customisation scene's team colour): the match has
  none today, and a method nobody calls has no test to keep it right.
- Terrain views and interior views follow the same split: data from the sim release or the bundle, a view with write
  methods, owned by the scene. The real-time terrain material stores its bilinearly filtered blend weights as
  layers of one single-channel texture array, reserving fragment texture bindings for the lighting passes.
- Repeated static geometry uses instancing (ADR 0026) inside the view factory; a scene asks for "the statics of this
  map", not for instanced meshes.

The GPU cache shares a source by its file's content hash (T-401). When building a source's sequence lookup table
(`shape-source.ts` `selectNamedClips`), sequences declared by the shape's `TSShapeConstructor`
(`extras.dts.declared: true`, emitted first in constructor order by `dts-to-gltf`) outrank undeclared disk DSQs
that share a name, with `player_<name>.dsq` acting as the tie-breaker for older GLBs before first-wins
(`TSShape::findSequence`). The scene template derives the detail header from its
own URL and selects its own visual detail nodes after cloning, so aliases cannot change one another's detail choice.
Terrain, statics and shape views read the scene's
[Geometry detail scale](../../../modern-rendering/quality-tiers.md#geometry-detail) when selecting levels. Statics
and shape views always [fade a level change](../../../modern-rendering/quality-tiers.md#detail-fade) over a fixed time
(`render-kit/shapes/detail-fade.ts`) instead of swapping at once; only the stack's own camera starts a fade, and every
shape material carries the fade's mask.

## Views and drivers

Behaviour is in **drivers**, and drivers are scene code (the Strategy pattern: the same views, different behaviour).

| Scene         | Driver reads                                                                        | Driver writes                                          |
| ------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Match         | The sim frame (`scenes/match/sim/frame-reader.ts`), interpolated (INV-PLATFORM-007) | Bot, projectile, item and effect views; the camera rig |
| Customisation | Its reducer state: chosen parts, the turntable angle                                | One bot view, its weapon view, a fixed rig             |
| Menu          | Its reducer state and the frame clock                                               | A backdrop: a map view, an idle bot                    |

A driver is one function the scene's `frame` calls, looping over flat arrays of views. There is no update callback per
view and no event between a driver and its views.

### Columns, not objects per element

A kind of element (bots, projectiles, items, menu tiles) keeps its per-instance numbers in typed-array columns indexed by
a dense slot: transform, flags (hidden, culled, not pickable), pose thread times, a version counter per slot. The owner
declares the columns, grouped by what they describe, and sizes them at `create`; a driver loops over them with plain
indexed loops. The three.js objects a view needs live beside the columns, created once per slot. Not every value is a
separate attachable piece: an element's makeup is decided in code when it is created ([koota.md](koota.md)).

### Appeared and disappeared

Each tick, the match driver compares the sim frame's entity ids with the previous tick's and fills two preallocated
lists: entities that appeared and entities that disappeared. The scene drains them on the action path: it takes a slot
and builds or mounts a view for each appeared entity (waiting for its bundle if needed,
[asset-loading.md](asset-loading.md#readying-a-scene-and-a-behaviour)), and releases the slot of each disappeared one.
The frame path never creates or destroys a view; it only writes into mounted ones. Other scenes do the same from their
own state when their elements come and go. The lists are `lists` of `scenes/match/driver.ts` (two `Int32Array`s with counts, emptied when `snapshot.tick`
changes). The driver builds the view of each appeared projectile or item by taking one from its pool and gives it back
for each disappeared one, in the same pass that fills the lists ([pools.md](pools.md#rules)); the rest of the scene's own
draining on the action path follows with the scene's views (T-370).

## Parent and child elements

A scene may have elements inside elements: a weapon mounted on a bot, a nameplate over it, a tile inside a menu panel,
a part on the customisation bot. The scene owns that hierarchy; there is no generic relation system.

- **Transforms follow the three.js graph.** A child view is added under its parent's node (a weapon under `Mount0`), so
  three.js composes the world transform. The kit's `mount(child, node)` does it.
- **Logic follows a parent column.** When the scene needs the relationship itself (remove the children of a removed
  parent, skip the children of a hidden parent), the child's slot has a parent column holding the parent's
  generation-checked handle ([pools.md](pools.md#handles)). A stale handle means the parent is gone.
- **Parents first.** Where a loop needs a parent's result before its children (a child placed relative to its parent's
  computed pose outside the three.js graph), the slots are ordered parents first. The order is rebuilt only when the
  hierarchy changes, on the action path.
- **Teardown cascades through the disposer.** A child is created after its parent and registered with the same disposer,
  which runs in reverse order, so children are released before their parents. Removing one parent at run time releases
  its children first, then the parent, on the action path.
- A scene with no hierarchy carries no parent column.

## Materials

- Materials are TSL node materials (the three.js references in AGENTS.md).
- **A cached material is never edited.** A scene that needs different uniforms clones each distinct material it changes
  **once per scene**, keeps one clone for every mesh that used the original, and disposes each clone once. Cloning per
  placement multiplies GPU work; editing the cached one corrupts it for the next scene.
- Per-instance differences (tint, fade, team colour) are instance attributes or uniforms the view writes, not per-view
  material clones.
- **An actor fade draws through kept twins** (`createActorFade`, T-552). A fading actor (a teleport, a death, a spawn,
  a drone, a debris part) gets, per mesh, a twin of the same geometry, skeleton and place under it, wearing a transparent
  copy of the mesh's material (`opacity = fade x source opacity`), made at the actor's first fade. While it fades the twin
  draws and the mesh wears a never-drawn stand-in (`visible = false`, its source's blending); `end` gives the mesh its own
  material back and hides the twin. The twins live as long as the actor (`dispose`), so neither the mesh's opaque render
  objects nor the twin's transparent ones change state, and three.js keeps both pipelines in every pass. Swapping the
  mesh's own material flipped the shadow passes' shared override between opaque and transparent, which released the
  other variant's pipeline, so every teleport built three to five pipelines again. A twin shares its mesh's detail-fade
  cell (`shareDetailFadeCell`) and takes the mesh's layers when it is made and each time it is shown: a projected-shadow
  slot draws its caster's meshes by a layer, so a twin made after its bot took a slot left the fading bot out of its own
  shadow bitmap, and its blended bitmap pipeline first compiled in play.
- The shape templates follow this: the cached source keeps the loader's materials and is never edited, and each
  scene's template owns its converted copy (T-390).
- Mission statics with two to four compatible opaque glTF primitives in a visual detail share one draw under
  real-time lighting. Asset preparation assigns every vertex a material slot. The shader reads that slot's tint
  and samples its original base map. Each placement retains its own culling, fog and detail fade. Baked lighting
  uses the original primitives, and incompatible draw states and reflection classes keep their separate draws.
- A DTS image file list (IFL) keeps its original slot's render flags. The converted GLB exposes the first frame as
  the drawable material and places the remaining frame materials immediately after it. The slot's `extras.dts`
  records its IFL index and cumulative frame ends. The shape cache owns all the frame textures, and the scene
  template owns their node materials. An instance's `ambient` thread selects the shared material for the current
  texture frame independently of the other instances.
- Shape material conversion (`render-kit/shapes/node-materials.ts`) honours the DTS material flags exported in
  `extras.dts.dtsFlagNames` and any fractional default object visibility (`objectStates[i].vis` in `(0.01, 0.99]`,
  exported on the glTF material's `baseColorFactor` alpha / `BLEND` mode and on the mesh node's `extras.dtsVisibility`)
  per stock `TSMesh::setMaterial`, `TSMesh::setFade` and `TSShapeInstance::MeshObjectInstance::render`
  (`vendor/Torque-Marble-Blast-Gold/engine/ts/tsAnimate.cc:619`, `tsShapeInstance.cc:1842-1905`,
  `tsMesh.cc:776-852,1038-1048`): `additive` blends `SRC_ALPHA, ONE`, `subtractive` blends
  `ZERO, ONE_MINUS_SRC_COLOR`, `translucent` (except alpha-masked cutouts with `alphaTest > 0`) and faded objects
  blend `SRC_ALPHA, ONE_MINUS_SRC_ALPHA`, and every blended material disables depth writes.
- The placed EnergyWall uses `wall.dts` (`script:base/server/weapons/wallpistol.cs:85-88,209`). Its original
  `StaticShapeData::onAdd` starts `ambient` (`script:base/server/fxdata.cs:2432-2437`), which references IFL slot 0.
  `wall.ifl:1-11` lists eleven frames, one 30 Hz IFL unit each. DTS v24 material slot 0 at file offset `0x1db2`
  has flags `0x08000063` (IFL, self illumination, never environment-map, horizontal and vertical wrap), and object 0
  (`SORT:wall`) has default `objectStates[0].vis = 0.2f`, so stock TGE calls `TSMesh::setFade(0.2f)` and forces
  `Translucent` (`GL_BLEND` with `GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA`, `glDepthMask(GL_FALSE)`). It draws unlit,
  IFL-animated and translucent at 20% opacity without writing depth in both Classic and Modern.

## Where it lives

The pieces were cut out of the match (T-368); the match itself becomes a scene in T-370.

| Code                                                                                                                                                                                                                                                           | Is                                                                                                                                                                                                            |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `render-kit/stack/render-stack.ts`                                                                                                                                                                                                                             | the render stack                                                                                                                                                                                              |
| `render-kit/stack/pipeline*.ts`, `features/`, `scene-lighting.ts`, `world-fog*.ts`                                                                                                                                                                             | its pipeline, features, light, fog                                                                                                                                                                            |
| `render-kit/stack/sky*.ts`                                                                                                                                                                                                                                     | the sky, built with the stack's fog                                                                                                                                                                           |
| `render-kit/shapes/shape-template.ts`, `shape-view.ts`, `shape-detail.ts`, `shape-rest.ts`                                                                                                                                                                     | shape templates and views, a parked instance's rest (T-552)                                                                                                                                                   |
| `render-kit/world/map-world.ts`                                                                                                                                                                                                                                | a map's world, built and updated                                                                                                                                                                              |
| `render-kit/world/static-view.ts`, `interior-view.ts`, `mission-area-wall.ts`; `@botzin/terrain-view`                                                                                                                                                          | static, interior and terrain views                                                                                                                                                                            |
| `render-kit/stack/shape-light.ts`, `dts-diffuse.ts`, `interior-ambient.ts`, `terrain-detail.ts`                                                                                                                                                                | the light terms `scene-lighting.ts` builds with                                                                                                                                                               |
| `render-kit/stack/scalar-uniform.ts`, `features/additive-pass.ts`                                                                                                                                                                                              | a float uniform written without allocating; the additive particle pass                                                                                                                                        |
| `render-kit/shapes/node-materials.ts`, `static-detail.ts`                                                                                                                                                                                                      | node-material conversion, a static's detail choice (the KTX2 loader is the engine's, `engine/ktx-textures.ts`)                                                                                                |
| `render-kit/world/world-environment.ts`, `map-environment.ts`, `world-foliage.ts`, `environment.ts`                                                                                                                                                            | a map's environment data and the sky and water built from it                                                                                                                                                  |
| `render-kit/world/interior-materials.ts`, `interior-fog.ts`                                                                                                                                                                                                    | an interior's lightmap materials and haze pass                                                                                                                                                                |
| `render-kit/world/water*.ts`, `underwater-filter.ts`                                                                                                                                                                                                           | the water (surface, depth maps, accept mask, liquid table, reflection, eye filter and clock) and the camera filter under a liquid (moved from `renderer/` by T-389)                                           |
| `render-kit/world/foliage*.ts`                                                                                                                                                                                                                                 | the foliage replicator's placement and billboards (moved from `renderer/` by T-389)                                                                                                                           |
| `render-kit/world/world-view-cells.ts`                                                                                                                                                                                                                         | the `WORLD_*` cells a frame hands the map world and the statics, so no double is passed boxed (T-389)                                                                                                         |
| `render-kit/effects/` (`smoke-trail.ts`, `translucent-order*.ts`; `particle-layer`, `debris`, `splash`, `camera-shake`, `blow-up`, `decal-queue`, `decals`, `footprints`, `water-volume`, `effect-shapes`, `effect-clips`, `effect-blocks`, `hypot`, `random`) | the effect kits: how an effect looks and moves once started (the smoke trail and the order of translucent drawables moved from `renderer/` by T-389; the rest from `effects/`, `renderer/decals.ts` by T-386) |
| `render-kit/interpolation.ts`                                                                                                                                                                                                                                  | `lerp`, `blendPose`, `toScene` (moved from `match/` by T-386, owner Q9)                                                                                                                                       |
| The placement code in `scenes/match/world.ts`, `scenes/match/world/` and `scenes/match/driver.ts` (placement, T-382)                                                                                                                                           | the match driver (T-370)                                                                                                                                                                                      |

The helpers in the five rows above the last came out of `renderer/` in T-377. Until the match's world and assets are cut
out, the kit still reaches into `renderer/` in these places, and nowhere else:

| Kit file                                                                | Imports from `renderer/`                                                             | Until                                                                                                                                                            |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `world/environment.ts`, `world/static-view.ts`, `world/foliage-wasm.ts` | `engine/assets/dev-assets.ts` (the `/__dev/` fetch, moved from `renderer/` in T-392) | done: the kit imports nothing from `renderer/` (`render-kit/world/kit-imports.test.ts`); the dev assets index is `/__dev/assets/dev/index.json`, checked at boot |
| tests only                                                              | `bot-animator.ts`                                                                    | T-383                                                                                                                                                            |

(The water modules and `foliage-wasm.ts` no longer come from `renderer/`; `mission-area-wall.test.ts`'s scene-object
case moved to `scenes/match/world/mission-wall-eye.test.ts`, and `map-environment.test.ts`'s flare pairing to
`scenes/match/world/world-effects.test.ts`, so no kit test imports `scenes/` or `match-scene-objects.ts`/`world-effects.ts`. `map-environment.test.ts`'s `WORLD_1_VISIBLE_DISTANCE` assertion moved to `scenes/match/hud/nameplate-rules.test.ts` (T-388), so no kit test imports `nameplate-rules.ts`.) `render-kit/effects/` imports nothing from `scenes/` or `renderer/` (T-386), and `render-kit/effects/` and `render-kit/audio/` import nothing from `@botzin/snapshot` (a lint zone, T-394). Its tests that need the match's datablocks
(`blow-up`, `camera-shake`, `debris`, `splash`, `player-water`, `particle-layer`) moved beside the data, to
`scenes/match/data/`, as `mission-wall-eye.test.ts` did; `footprints.test.ts` split into the kit's four tests and the steps'
tests in `scenes/match/effect-triggers.test.ts`.

## Rules

- No allocation in a view's write methods or a driver's loop.
- A kit factory registers everything it creates with the disposer it is given.
- The kit reads no URL, no bus and no settings store; the scene passes what it needs.

## World asset lookup

The world kit accepts a bundle lookup for the [private lobby](../scenes/lobby.md#private-release-assets).
The scene supplies the file URLs for terrain textures, sky and water, statics, interiors and baked lighting.
The match continues to use the dev routes for its world while its own bundle integration is pending.

## Covers

- `apps/game/src/render-kit/stack/` the render stack: `render-stack.ts`, the pipeline and its stages, the feature
  registry and features (the additive pass among them), lighting and its terms (shape light, DTS diffuse mask, interior
  ambient, terrain detail), the fog model, the sky and the scalar uniform
- `apps/game/src/render-kit/shapes/` shape templates, views and the detail-level table, node-material conversion, a
  static's detail choice
- `apps/game/src/render-kit/world/` the map world (`map-world.ts`: terrain, sky and water, statics, interiors; its view
  cells in `world-view-cells.ts`), a map's environment data (`world-environment.ts`, `map-environment.ts`,
  `world-foliage.ts`) and its assembly (`environment.ts`), the water (`water*.ts`, `underwater-filter.ts`), the foliage
  replicator (`foliage*.ts`), static, interior and mission-area-wall views, interior materials and haze
- `apps/game/src/render-kit/effects/` the effect mechanics (smoke trail, translucent order, particle layer, debris, splash, shake, blow-up, decals and their queue, footprints, water volume, shapes and clips) and `apps/game/src/render-kit/interpolation.ts`
- `apps/game/src/render-kit/pools/` the object pool (`object-pool.ts`, T-384; its rules are [pools.md](pools.md))
- `apps/game/src/debug/kit-frame.ts` the kit test scene, and `apps/game/e2e/kit-scene.ts` its check against the match
- `apps/game/src/scenes/match/frame.ts` the match's frame and draw over the stack (T-393)
