# Global illumination

> **Status:** Built for GI quality `low` and `medium` (T-458, "Ambient as built": sky ambient, static BVH, terrain
> sky visibility); probe GI and the screen-space bounce are T-464's

Everything that lights a surface other than the direct sun and local lights: the sky's ambient light, how much of
the sky each point can see, and light bounced from nearby surfaces. Screen-space ambient occlusion, which adds
contact detail to the same term, is on [`ambient-occlusion.md`](ambient-occlusion.md). Tier values are in
[`quality-tiers.md`](quality-tiers.md). When the bakes on this page run is decided on
[`lighting-rebakes.md`](lighting-rebakes.md) (ADR 0028); what they trace is the static BVH of
[ADR 0027](../adr/0027-three-mesh-bvh-bake-time-tracing.md).

**Revised 2026-11-14** for two owner facts: the map never changes (T-143,
[`../research/terrain-damage.md`](../research/terrain-damage.md)), and lighting changes only through discrete events,
each followed by a debounced rebake. The previous plan traced probes every frame against the height grid and proxy
boxes and recomputed terrain maps where a crater landed; it is kept below only as the fallback ("Fallback: the
height-grid tracer").

## Reasoning

**What the reference does** (`cap-*`; [`research/capture-lighting-shadows-ao.md`](research/capture-lighting-shadows-ao.md),
sections 6 and 7). Its indirect light is **dynamic, probe-based diffuse GI, ray traced in compute every frame**: a
DDGI-like design (`majercik-2019-ddgi`) with a software ray tracer.

- Before the frame, one compute pass traces a few rays from each probe (6 per probe in the park, 12 in the town; 7,800
  to 21,800 active probes) against a software bounding-volume hierarchy of the scene's instances; misses take the
  sky cube and the sun. A second pass blends the new rays into octahedral probe textures with long hysteresis (an
  exponent of 0.78 to 0.96), so each frame refines a running average; a third convolves them.
- In the frame, a half-resolution compute pass gathers the probes per pixel, a full-resolution pass resolves the
  result, and a small 64x64x128 volume carries the same light for transparents.
- The forward shaders add `albedo x GI` as their whole ambient term. The material's hemisphere ambient is present in
  the shader but its colours are about 1e-14: switched off. AO multiplies the GI.
- It is the largest single cost of every frame: 2.9 ms in the park, 4.0 ms at the harbour, 5.6 ms in the lamp-lit
  town (update plus gather), out of 10.5 to 14 ms.

The reference pays every frame because its world moves (a day cycle, moving objects). **Botzin's does not.**

**What this game's scene allows.**

- **The geometry is static for the whole match.** No explosion deforms the terrain or touches a static (T-143), so
  terrain, interiors and static shapes can be put in one bounding-volume hierarchy at load and never rebuilt or
  refitted (ADR 0027).
- **The lighting changes only on events** (owner, 2026-11-14): a sun teleported to darken a map, a moon added, any
  number per match, never on a clock. Indirect light is a function of static geometry and those inputs, so it is
  **baked**: at load, then once per change, spread over frames and blended in ([`lighting-rebakes.md`](lighting-rebakes.md)).
- **What moves is small.** Bots, projectiles and particles are small and fast and barely change diffuse light; they
  receive GI and never contribute to it. Short-lived lights (explosions, lightning) are added per frame through the
  light buffer, outside every bake.

**What matters most in an outdoor map.** The sky is the dominant indirect light, so occluding it correctly is worth
more than adding a bounce. The authors of the screen-space bounce technique three.js ships say so themselves:
directional ambient occlusion is "much cheaper to compute than a GI bounce, yet it accounts for most of the 'Wow'
effect" (`therrien-2023-slides`).

**So the plan:**

- **On every tier:** sky ambient, and a terrain sky-visibility texture baked against the static BVH. Its per-frame
  cost is a texture read.
- **From `medium`:** screen-space contact AO.
- **On `high` and `ultra`:** probe GI baked against the static BVH with many rays per probe. Its per-frame cost is
  only the gather.
- **On `ultra`, optional:** the screen-space bounce, for the dynamic near field (bots, effects) the static probes
  cannot hold.

This is the owner's rule applied (2026-11-17, [`index.md`](index.md), "Rules these pages follow"): what runs every
frame is screen-space or a texture read; rays against the world are used for GI, and only in bakes spread over
frames. With every setting at its highest level the per-frame GI cost is the gather plus the screen-space bounce,
which is what lets the whole frame hold the 70 to 80 fps target ([`frame.md`](frame.md), "The all-max rule").

**A public worked example of the dynamic options.** `heckel-gi-2026` builds, in three.js TSL and compute, the two
per-frame techniques this page weighs, and its author's own list of their limits matches the reasons above
([`research/heckel-articles.md`](research/heckel-articles.md)):

- **Screen-space bounce:** 8 cosine-weighted rays per pixel marched against the depth buffer, averaged over up to 128
  frames. Its stated limits: the cost grows with the pixel count, the average resets when the camera moves, and
  nothing off screen can light or occlude. That is why section 4 is optional, `ultra` only, and sits on top of
  probes.
- **World-space probes:** a grid of probes traced in compute every frame against spheres and boxes, six directional
  lobes each, blended with a hysteresis of 0.95. Its stated limits: ghosting when light changes abruptly, cost that
  grows with grid density, and a tracer that needs a bounding-volume hierarchy to take real triangles. This page
  starts where that article stops: the BVH exists (ADR 0027), and because lighting changes only by event, the probes
  are baked with many rays and no history instead of averaged every frame.

## Options considered

| Option                                                                                            | Verdict                          | Why                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sky ambient: the mission's level, the Modern sky's shape (hemisphere or spherical harmonics)      | **Chosen, every tier**           | Free, stable, and what the reference's ambient amounts to                                                                                                                                                                                                                        |
| Terrain sky visibility traced against the static BVH                                              | **Chosen, every tier**           | Geometry-only, so baked once at load; sees interiors and shapes (bridges, arches), which a height grid cannot. A texture read per fragment                                                                                                                                       |
| Probe GI baked against the static BVH (`three-mesh-bvh/webgpu`, ADR 0027)                         | **Chosen, `high` and `ultra`**   | The reference's structure (probes, sky misses, sun at hits, more than one bounce) with the tracing moved from every frame to each lighting change. Exact static geometry, 64 to 128 rays per probe instead of 6 to 12 per frame, no history to settle                            |
| Screen-space bounce (`ssgi()`, visibility bitmask)                                                | **Optional, `ultra`**            | The only term that sees moving things (`three-pr-34402`). Published cost 1.2 to 4.3 ms at full 1080p on an RTX 2080 (`therrien-2023-bitmask`); r186's node has no resolution scale (`three-ssgi`)                                                                                |
| Probe GI traced in compute every frame, height grid plus proxy boxes (the plan before 2026-11-14) | **Fallback** (ADR 0027 triggers) | No dependency; but it pays every frame for a change that happens a few times per match, proxies miss interiors, and a sun change needed a special settle. Kept below as the fallback tracer                                                                                      |
| Probe grid baked by cube renders (`LightProbeGrid`)                                               | Not chosen as the bake           | Six scene renders per probe (`three-probe-grid` `LightProbeGrid.js:660-690`): about 74,000 renders for the `high` grid per rebake. Its 3D-texture shading node remains a candidate for the shading side                                                                          |
| Probes with six directional lobes, traced every frame with hysteresis (`heckel-gi-2026`)          | Not chosen                       | The dynamic form of the chosen design: it pays every frame, and its history ghosts on an abrupt light change, which is the only kind of change this game has. Its six-lobe storage is coarser than second-order spherical harmonics for the same texel count (six against seven) |
| Radiance cascades (`sannikov-rc`)                                                                 | Not chosen, watch                | An unpublished draft with no reference 3D implementation for WebGPU; still named as unexplored by the web's own GI write-ups (`heckel-gi-2026`, `bennett-rc-post`)                                                                                                               |
| Voxel cone tracing (`crassin-2011-vct`, `VXGINode`)                                               | Not chosen                       | A dense grid is "no good candidate for large scenes with a lot of open space" (`three-vxgi-r186`, `three-pr-34402`); a 2 km map with a thin band of geometry is that case                                                                                                        |
| Reflective shadow map + light propagation volume (`dachsbacher-2005-rsm`, `kaplanyan-2010-clpv`)  | Not chosen                       | A second custom compute system for a low-frequency result that its own authors describe as bleeding through thin geometry and flickering with shadow-map resolution (`kaplanyan-2009-lpv`)                                                                                       |
| Baked lightmaps for indirect light (UV2 atlases)                                                  | Not chosen                       | The static world would allow them, but they need a second UV set on every mesh and an atlas per tier, and the Modern preset replaces the original's baked term on purpose (ADR 0015 Decision 5). Probes light bots and shapes with the same data                                 |
| An offline bake in the content pipeline                                                           | Not chosen now                   | Fits only the geometry-only part (sky visibility); lighting changes at run time with events, so the GPU bake is needed anyway. A cache of the geometry-only bakes keyed by map and setting is a later load-time optimisation                                                     |

## Specification

### 0. The static BVH

One `BVHComputeData` per match (ADR 0027 Decisions 2 to 5), wrapped by `static-bvh.ts`:

- **Contents:** the terrain at full resolution (LOD 0, whatever the drawn chunk LOD is; any repeat the renderer
  draws as an instance of the same geometry), interiors (DIF render geometry), and static shapes that never move.
  Never bots, projectiles, items, particles, water or path-animated shapes. Cut-out materials are left out by default
  (`bake.cutouts`). Only what the frame can draw enters, once (`bake-geometry.ts` `bakesNode`, T-464 wave-B fix): a
  hidden node stays out with its subtree, and of a shape's detail levels (the nodes tagged `dtsDetailSize`, which the
  camera shows one at a time) only the most detailed enters, whichever is shown when the bake runs. The first build
  took every level of every shape: world_1's skull entered four times over, its coarse hulls poking through the drawn
  mesh, so the probes around it traced, relocated and gathered against surfaces never drawn near the camera and the
  skull's lower face drew a dark blotch at GI quality `ultra` (`work/t-450/fix-a/item3-skull-crop.png`, before left).
- **Attributes:** `position`, `albedo` (linear mean albedo: the terrain's blended material at its lowest mip per
  vertex, one mean colour per shape material), `emissive` (static emitters, [`emissives.md`](emissives.md)), all
  `vec4f`.
- **Build:** each geometry's tree in `GenerateMeshBVHWorker` with `indirect: true` on a bake-only copy, then one
  `update()`. At load, behind the loading screen. Never refitted, never rebuilt in the match.
- **Queries used:** `bvh_RaycastFirstHit` (probe rays, sky-visibility rays with a range), `bvh_RaycastAnyHit` (sun
  visibility at hits and for the static sun shadow), `bvh_sampleTrianglePoint` (albedo and emissive at a hit).

### 1. Sky ambient

The ambient light is a function of the surface normal, built at load and again on each lighting change that touches
the sun, the coverage or the sky look (entry 8 of [`lighting-rebakes.md`](lighting-rebakes.md)): its level is the
mission's, its shape the Modern sky's.

- **Source.** The ambient is **anchored to the mission**: its level is the mission's `Sun.ambient`, as Classic, and
  its directional shape comes from the Modern sky cube (the `@pmndrs/sky` sky of
  [ADR 0025](../adr/0025-modern-sky.md), accepted with conditions R1 to R9, plus the clouds) for the simulation's sky
  state, the mission's `Sun` by default. A 2D compute reduction over the cube's six faces (`sky: sh`) gives
  second-order spherical harmonics (nine coefficients) in a storage buffer, with no readback; they are scaled per
  channel so that at the mission's sun their mean irradiance is the mission's `Sun.ambient`, and the scale is kept
  when a lighting change moves the sun ([`time-of-day-weather.md`](time-of-day-weather.md), "1.4 The sky (ADR 0025,
  with its review's conditions)" and "2.3 Ambient by height in the cloud"). A wind-driven update of cube faces does
  not re-run it (wind is not a lighting change, [`lighting-rebakes.md`](lighting-rebakes.md), "Pitfalls"). No light
  of the sky library enters the scene (ADR 0025 R5): the ambient is the port's own. The lower hemisphere, which a sky
  does not light meaningfully, is replaced by a **ground colour**: the terrain's mean albedo times the sun's colour
  times its elevation sine, a one-number stand-in for the ground bounce.
- **Model.** `ambient.model`: `hemisphere` (two colours blended by the normal's up component) or `sh` (the nine
  coefficients). Both are evaluated per fragment in the lighting model as irradiance, so the existing AO and GI
  contexts scale them. Every Modern level ships `sh` since T-517 Part F: `hemisphere` at `low` lost a storm sky's bright-horizon
  fill on slopes and bots (swamp terrain luma 24 at `low` against 38 at `medium`, bot 39 against 62,
  `work/look-pass/f/attrib1/`), and the nine-term sum costs nine multiply-adds a fragment; `hemisphere` stays a
  lever value.
- **Why not just the mission's constant.** A constant lights the underside of a ledge as brightly as its top; a
  direction is what makes unshadowed sides of props read as round. On `high` and `ultra` the probe GI replaces this
  term entirely, as in the reference, where the material's own hemisphere ambient is switched off and the probes
  are the whole ambient (`cap-*`, `research/capture-lighting-shadows-ao.md`, section 6). The sky ambient is then
  what the probes' rays see when they miss.
- **Intensity.** `ambient.intensity` is a tier-independent look value, set once against the reference frames.

**Interim ambient (built, T-453).** Until GI quality builds this, the real-time lighting model's ambient is a plain
`HemisphereLight` in `createSceneLighting`: sky colour the mission's `Sun.ambient`, ground colour `sky.groundShare` of it
(0.5, a `HYPOTHESIS` look value), at intensity pi (three.js's Lambert divides by pi). It is irradiance, so AO and GI
contexts will scale it ([`frame.md`](frame.md#the-frame-backbone-as-built)). It has no sky shape and no ground albedo.

three.js pieces: `HemisphereLight`, or `LightProbe` with coefficients filled by the port. The scene's one ambient
object is still owned by `createSceneLighting` (ADR 0015 Decision 5); the Modern lighting feature swaps its model.

### 2. Terrain sky visibility

One texture over the terrain grid that answers, for a point on the ground, **what fraction of the sky it sees and
from which direction**. It depends on geometry only, so it is baked once at load and again only when its resolution
or ray count changes. No lighting change touches it.

**Contents** (`rgba8unorm`, write-only storage, one texel per terrain square or finer):

| Channel | Holds                                                                                                         |
| ------- | ------------------------------------------------------------------------------------------------------------- |
| `rg`    | Horizontal components of the bent normal (mean unoccluded direction), packed to 0..1                          |
| `b`     | Sky visibility at the ground: cosine-weighted fraction of the upper hemisphere not blocked by static geometry |
| `a`     | The same at `skyVisibility.liftRange` above the ground (a bot's head under a bridge deck)                     |

**Algorithm.** For each texel, from the terrain surface (and from `liftRange` above it for `a`), trace
`skyVisibility.rays` rays over the upper hemisphere with `bvh_RaycastFirstHit`, cosine-weighted (`pema-cosine`; the
disc-to-hemisphere form `t r cos(a) + b r sin(a) + n sqrt(1 - u1)` with `r = sqrt(u1)`, `a = 2 pi u2`, and a second
tangent axis where the normal is within 0.001 of the first, as `heckel-gi-2026` writes it), from a fixed
low-discrepancy set (the same set for every texel, rotated by a hash of the texel coordinate, never by the frame).
`ray.maxDist` is `skyVisibility.range`: beyond it a hill does not darken the valley, and in fog the distant horizon
carries little light anyway. A ray that reaches `maxDist` is open; its direction adds to the bent normal. This is
the same quantity as horizon-based ambient occlusion on the height grid (`bavoil-2008-hbao`), but it sees interiors
and shapes, so the old prop stamp is gone: a bridge, an arch or a rock shades the ground under it from the real
geometry.

- **Cost** (proposal, measured by T-320): 256x256 texels x 2 heights x 32 rays is 4.2 million ray queries, once
  at load. At the `HYPOTHESIS` throughput of ADR 0027 that is tens of milliseconds on the host, behind the loading
  screen.
- **Two-sided triangles.** A ray starting exactly on the terrain hits it at distance zero; origins are offset by
  `skyVisibility.bias` along the terrain normal.

**Use in shading.**

```text
vis    = sample( skyVisibility, worldPosition.xz )
h      = worldPosition.y - terrainHeight
sky    = mix( vis.b, vis.a, saturate( h / liftRange ) )            ground to head height, bridges included
sky    = mix( sky, 1, saturate( ( h - liftRange ) / liftRange ) )   high above the ground, a flying shell sees the sky
ambient irradiance at this fragment  =  skyAmbient( mix( normal, bentNormal, bend ) )  x  sky
```

The scalar `sky` enters the lighting model as the ambient-occlusion factor, multiplied with screen-space AO when
that is on. Bending the lookup normal toward the bent normal (`bend`, 0 to 1) is what makes a slope facing an open
valley brighter than one facing a cliff; it is optional and off on `low`.

**Fallback and CPU reference.** The CPU reference is the same rays through `three-mesh-bvh`'s CPU `raycastFirst`
on the same trees (kept in debug builds, ADR 0027 Consequences): the oracle compares texel by texel. A device
without usable compute keeps the previous plan's height-grid march in a worker (below), terrain only.

#### Code sketch

Written against `three-mesh-bvh` 0.9.18 and three r186; not run. The kernel is a `wgslFn`, as the library's own
WebGPU example writes it (`example/webgpu_gpuPathTracingSimple.js` at `v0.9.18`), so the BVH functions are called by
their WGSL names. One invocation per texel and height; a chunk is one 64x64 tile through an offset uniform.

```ts
import { globalId, textureStore, uniform, wgslFn } from 'three/tsl';
import { StorageTexture } from 'three/webgpu';
import type { StaticBvh } from './static-bvh';

/** Bakes the sky-visibility map over a `size` x `size` grid; `heights` is the port's height texture copy. */
export const createSkyVisibilityBake = (
  bvh: StaticBvh,
  heights: HeightTexture,
  size: number
) => {
  const map = new StorageTexture(size, size); // rgba8unorm, write-only
  const params = {
    out: textureStore(map),
    heights: heights.node,
    tileOrigin: uniform(new Vector2()), //   chunk offset, written before each dispatch
    rays: uniform(32, 'uint'),
    range: uniform(64),
    liftRange: uniform(2),
    bias: uniform(0.05),
    gid: globalId
  };

  const kernel = wgslFn(
    /* wgsl */ `
    fn bake( out: texture_storage_2d<rgba8unorm, write>, heights: texture_2d<f32>, tileOrigin: vec2u,
             rays: u32, range: f32, liftRange: f32, bias: f32, gid: vec3u ) -> void {
      let cell = tileOrigin + gid.xy;
      let ground = terrainPoint( heights, cell );          // world position of the texel on the terrain
      let up = terrainNormal( heights, cell );
      var open = vec2f( 0.0 );                              // ground, head
      var bent = vec2f( 0.0 );
      for ( var i = 0u; i < rays; i++ ) {
        let d = cosineHemisphere( up, i, rays, hashCell( cell ) );   // fixed set, never the frame index
        for ( var k = 0u; k < 2u; k++ ) {
          var ray: Ray;
          ray.origin = ground + up * bias + vec3f( 0.0, f32( k ) * liftRange, 0.0 );
          ray.direction = d;
          ray.maxDist = range;
          var hit: IntersectionResult;
          if ( !bvh_RaycastFirstHit( ray, &hit ) ) {
            open[ k ] += 1.0;
            if ( k == 0u ) { bent += d.xz; }
          }
        }
      }
      let n = f32( rays );
      textureStore( out, cell, vec4f( bent / n * 0.5 + 0.5, open.x / n, open.y / n ) );
    }
  `,
    [
      bvh.fns.raycastFirstHit,
      terrainPoint,
      terrainNormal,
      cosineHemisphere,
      hashCell
    ]
  );

  const compute = kernel(params)
    .computeKernel([8, 8, 1])
    .setName('gi: sky visibility');
  return { compute, map, dispose: () => (compute.dispose(), map.dispose()) };
};
```

`cosineHemisphere` is shared by every bake that samples a hemisphere (this one, the probe relocation pass). It is
the disc-to-hemisphere form cited above with a fixed, stratified set: no frame index, so a bake is a function of
its inputs. The WGSL helper and its CPU reference are one formula written twice; the oracle compares them.

```ts
import { wgslFn } from 'three/tsl';

/** Ray `i` of `count` over the hemisphere around `n`, cosine-weighted; `rotation` in [0, 1) turns the set per texel. */
export const cosineHemisphere = wgslFn(/* wgsl */ `
  fn cosineHemisphere( n: vec3f, i: u32, count: u32, rotation: f32 ) -> vec3f {
    let u1 = ( f32( i ) + 0.5 ) / f32( count );                  // stratified radius: one ray per ring
    let u2 = fract( f32( i ) * 0.61803398875 + rotation );       // golden-ratio turn around the normal
    let r = sqrt( u1 );
    let a = 6.28318530718 * u2;
    let axis = select( vec3f( 0.0, 0.0, 1.0 ), vec3f( 1.0, 0.0, 0.0 ), abs( n.z ) > 0.999 );
    let t = normalize( cross( axis, n ) );
    let b = cross( n, t );
    return normalize( t * ( r * cos( a ) ) + b * ( r * sin( a ) ) + n * sqrt( 1.0 - u1 ) );
  }
`);
```

```ts
const GOLDEN = 0.618_033_988_75;

/** CPU reference of `cosineHemisphere`: writes the direction into `out` (length 3), allocates nothing. */
export const cosineHemisphereInto = (
  out: Float32Array,
  n: readonly [number, number, number],
  index: number,
  count: number,
  rotation: number
): void => {
  const u1 = (index + 0.5) / count;
  const u2 = (index * GOLDEN + rotation) % 1;
  const r = Math.sqrt(u1);
  const a = 2 * Math.PI * u2;
  const [ax, ay, az] = Math.abs(n[2]) > 0.999 ? [1, 0, 0] : [0, 0, 1];
  // t = normalize( axis x n ), b = n x t
  let tx = ay * n[2] - az * n[1];
  let ty = az * n[0] - ax * n[2];
  let tz = ax * n[1] - ay * n[0];
  const tl = Math.hypot(tx, ty, tz);
  tx /= tl;
  ty /= tl;
  tz /= tl;
  const bx = n[1] * tz - n[2] * ty;
  const by = n[2] * tx - n[0] * tz;
  const bz = n[0] * ty - n[1] * tx;
  const c = r * Math.cos(a);
  const s = r * Math.sin(a);
  const h = Math.sqrt(1 - u1);
  out[0] = tx * c + bx * s + n[0] * h;
  out[1] = ty * c + by * s + n[1] * h;
  out[2] = tz * c + bz * s + n[2] * h;
};
```

Because the rays are drawn with a cosine weight, the estimate is the plain mean of the ray results: the cosine of
the integral and the sampling probability cancel (`wiki-path-tracing`), which is why the kernel above divides by the
ray count and nothing else.

`terrainPoint`, `terrainNormal` and `hashCell` are the feature's other WGSL helpers; `StaticBvh`,
`HeightTexture` and `Vector2` are the port's types and three's. The scheduler dispatches it per tile with a
preallocated dispatch size ([`lighting-rebakes.md`](lighting-rebakes.md), "The scheduler"); at load it runs every
tile.

### 3. Probe GI baked against the static BVH (`high`, `ultra`)

Diffuse light arriving at points in the air above the terrain, stored in a grid of probes, **baked at load and on
each lighting change** (entry 13 of [`lighting-rebakes.md`](lighting-rebakes.md)), and read by every lit material as
its ambient term. It replaces the sky ambient and the screen-space AO's role as the large-scale indirect light; AO
still darkens it at contact scale.

**The reference's structure, kept:** probes, the sky cube for misses, the sun at hits, more than one bounce, a
visibility term against leaks, and a separate path for transparents (`cap-*`,
`research/capture-lighting-shadows-ao.md`, section 6). **What differs:** the tracing runs per lighting change with
many rays per probe and no history, against the exact static geometry.

#### Probe layout: a 2.5D grid that follows the terrain

Probes sit on a horizontal grid over the play area, in a few **layers at fixed heights above the terrain** (for
example 1, 4 and 12 m), not in a world-aligned box. A probe is therefore never inside the terrain, which is the main
source of light leaks in probe GI (`majercik-2019-ddgi`), and no probes are spent on empty sky or solid ground.

| Tier    | Horizontal spacing | Layers | Probes over a 512 m square                  | Rays per probe per bake | Bounces |
| ------- | ------------------ | ------ | ------------------------------------------- | ----------------------- | ------- |
| `high`  | 8 m                | 3      | 12,288                                      | 64                      | 2       |
| `ultra` | 4 m                | 3      | 49,152 (or 4 m near the camera, 8 m beyond) | 128                     | 3       |

The counts are proposals of the same order as the reference's 7,800 to 21,800 active probes; the reference's
running average over 6 to 12 rays per frame with a hysteresis of 0.78 to 0.96 amounts to a few tens of effective
rays, which 64 to 128 match in one bake.

**Relocation and visibility (geometry-only, at load).** A probe inside an interior or shape is found by its rays:
more than `gi.backfaceRatio` (proposal 25%) of its first hits on back faces (`hit.side`) means it is inside. It is
moved toward the mean direction of its front-face misses by up to half the spacing, as DDGI's relocation does, or
switched off if it stays inside. On `ultra` the same load pass writes each probe's 16x16 octahedral hit-distance
tile (mean and mean square, for DDGI's Chebyshev test). Both depend on geometry only: one copy each, never rebaked
by a lighting change.

#### Bake

One bounce pass per bounce, each a 1D dispatch over `probes x rays` (workgroup 64) in probe blocks of 256 per chunk:

1. **Ray directions** come from a fixed spherical low-discrepancy set, rotated by a hash of the probe index, never by
   the frame: the bake is a function of its inputs only ([`lighting-rebakes.md`](lighting-rebakes.md), oracle 4).
2. **Hit** with `bvh_RaycastFirstHit`. At a hit, `bvh_sampleTrianglePoint` gives the albedo and emissive there.
3. **Shade a hit:** `albedo x ( sun x sunVisibility x N.L + previousBounce( hit ) ) + emissive + staticLights( hit )`.
   - `sunVisibility` is one `bvh_RaycastAnyHit` toward the sun (or the moon), times the cloud layer's **mean** sun
     transmittance for the coverage (not the drifting cloud-shadow map).
   - The sun colour is the anchored one ([`time-of-day-weather.md`](time-of-day-weather.md), "1.3 Sun colour per
     altitude, anchored to the mission's sun").
   - `previousBounce` is the irradiance of the previous bounce pass, interpolated at the hit from the probes; it is
     zero in the first pass.
   - `staticLights` are the static and event lights of entry 16, a short list evaluated with one any-hit ray each.
4. **Miss:** the sky in the ray's direction from the new sky SH (entry 8), which includes the clouds.
5. **Project:** the pass reduces each probe's rays to its storage (below) in the **target** copy; the next bounce
   reads it.

No lightning flash, explosion or moving object enters a bake ([`lighting-rebakes.md`](lighting-rebakes.md),
"Pitfalls"); storm maps add a strike's flash per frame through the light buffer or an ambient lift
([`time-of-day-weather.md`](time-of-day-weather.md), "9. Pitfalls").

**Storage**, per probe: **second-order spherical harmonics** of irradiance (nine RGB coefficients in seven RGBA16F
texels) on `high`; an 8x8 octahedral irradiance tile (RGBA16F) plus the load-time 16x16 hit-distance tile on
`ultra`. Display, target and previous copies of the irradiance ([`lighting-rebakes.md`](lighting-rebakes.md),
"Memory"); the shaders read only the display copy, so the blend needs no material change.

**Cost of a bake** (proposal): `high` is 12,288 x 64 x 2 bounces, about 1.6 million first-hit queries plus as many
any-hit sun rays; `ultra` 49,152 x 128 x 3, about 19 million of each. At `rebake.frameBudgetMs` 1 ms and the
`HYPOTHESIS` throughput of ADR 0027, `high` finishes in tens of frames; `ultra` may need the latency rule's raised
budget. T-321 measures both and sets the defaults.

#### Shading

In every lit, opaque material's lighting, as irradiance through the GI context (`builtinGIContext`, `three-context`
`ContextNode.js:280-312`):

1. Find the eight probes around the fragment in (x, z, height above terrain).
2. Weight each by trilinear position, by a back-face term (probes behind the surface get little weight), and on
   `ultra` by DDGI's Chebyshev visibility from the distance tile (a probe that cannot see the fragment gets none).
3. Sum their irradiance in the direction of the fragment's normal; multiply by albedo in the lighting model.

That is 8 probes x 3 texture reads on `high` (spherical harmonics), 8 x 2 on `ultra` (octahedral), the whole
per-frame cost of probe GI. The reference instead gathers at half resolution in a screen pass and resolves at full
resolution (0.7 to 0.8 ms); per-fragment evaluation is simpler in three.js, and the screen gather is the measured
fallback if it proves slower.

**Transparents** (water, particles) read the same probes once per vertex, or from a small volume as the reference
does; the context skips them, so their materials sample it directly.

**Bots and dynamic objects** read the probes like any lit material and never write them.

#### Why not reuse r186's `LightProbeGrid`

Its shading node reads a world-aligned 3D grid of second-order spherical harmonics in seven trilinear lookups
(`three-probe-grid`), which is close to the `high` storage above, and it could be fed by this bake instead of by its
cube renders. Two things argue against: its grid is a box, so a terrain-following layout wastes most of its probes
on empty space or solid ground, and it has no visibility term. The first implementation task tries it anyway,
writing the coefficients from compute, because reusing a shipped shading node removes the most error-prone code; it
switches to the port's own node if the box grid costs more than a stated share of the budget.

### 4. Screen-space bounce (`ultra`, optional)

`ssgi( beauty, depth, normal, camera )` from r186 (`three-ssgi` `SSGINode.js:691`), which implements the visibility
bitmask method (`therrien-2023-bitmask`): per pixel, a few slices through the hemisphere; along each, march the depth
buffer, mark which of 32 angular sectors each sample blocks, and add the sample's lit colour for the sectors it
newly covers. One pass gives both an ambient-occlusion value and one bounce of nearby light. It is the only GI term
that sees what moves: light between a bot and the wall it stands against, an explosion's glow on the ground.

- **Inputs.** Pre-pass depth and normals, and the **previous frame's lit scene colour**
  (`scenePass.getPreviousTextureNode( 'output' )`), because this frame's is not shaded yet. One frame of lag on
  bounce light is not visible on a term this smooth.
- **Output.** AO (R8) and GI (RG11B10), fed to lighting with `builtinGIContext( ao, gi )`, which divides the bounce
  by the AO so it is not occluded twice (`three-context` `ContextNode.js:280-312`). It **replaces** the AO feature's
  node on this tier; the two are never both run.
- **Needs** the temporal anti-aliasing family, or a separate denoise pass (`three-ssgi` `SSGINode.js:181-190`), and
  the `rg11b10ufloat-renderable` device feature (`SSGINode.js:414-418`). The tier resolver falls back to the `high`
  AO when either is missing.
- **Settings.** `sliceCount` and `stepCount` are runtime uniforms (`live`). Documented presets with temporal
  filtering: 1x12, 2x8, 3x16 (`SSGINode.js:25-38`). Samples per pixel are `slices x steps x 2`.
- **Cost risk.** r186's node runs at full render size. A resolution scale landed on three.js `dev` after r186
  (`three-pr-35229`), with a fix for dark silhouettes at reduced size (`three-pr-35361`). Until three is upgraded
  the feature is `ultra` only, with its measured cost against the budget deciding its default.
- **Known limits** (`therrien-2023-bitmask`): light disappears when its source leaves the screen, hidden surfaces leak,
  and thickness is a guess. With probe GI underneath, the screen-space pass only adds the near field; the far field
  and off-screen light come from the probes.

#### Code sketch

Written against the installed r186 API (`three-ssgi`, `three-context`); not run. The node is built once; every
value that costs time is a uniform the setting and the levers write, so a change never compiles a pipeline. The one
exception is the temporal flag, which is read when the node is built and so follows a rebuild of the anti-aliasing
setting.

```ts
import { builtinGIContext } from 'three/tsl';
import { ssgi } from 'three/addons/tsl/display/SSGINode.js';
import type { PassNode, PerspectiveCamera } from 'three/webgpu';

/** The live values of the screen-space bounce: the `gi.*` parameters of this page, resolved from the GI setting. */
export interface BounceParams {
  /** `gi.slices`: hemisphere slices per pixel. */
  readonly slices: number;
  /** `gi.steps`: depth-buffer steps per slice direction. Samples per pixel are `slices x steps x 2`. */
  readonly steps: number;
  /** `gi.radius`: world radius of the search, metres. */
  readonly radius: number;
  /** `gi.intensity`: look value, the same at every level. */
  readonly intensity: number;
}

/**
 * The near-field bounce and its ambient occlusion in one screen-space pass (`ultra`, optional).
 * `prePass` holds depth and view normals; `scenePass` is the forward pass whose lighting receives the result.
 */
export const createScreenSpaceBounce = (
  prePass: PassNode,
  scenePass: PassNode,
  camera: PerspectiveCamera,
  temporal: boolean,
  params: BounceParams
) => {
  // Last frame's lit colour: this frame's is not shaded yet, and one frame of lag is invisible on a smooth term.
  const node = ssgi(
    scenePass.getPreviousTextureNode('output'),
    prePass.getTextureNode('depth'),
    prePass.getTextureNode('output'),
    camera
  );
  node.useTemporalFiltering = temporal; // read at build; true only when the resolve is temporal

  /** Writes the setting's values into the node's uniforms. Called at creation and on every lever or setting change. */
  const sync = (next: BounceParams): void => {
    node.sliceCount.value = next.slices;
    node.stepCount.value = next.steps;
    node.radius.value = next.radius;
    node.giIntensity.value = next.intensity;
  };
  sync(params);

  // AO scales the ambient term and the bounce is added to it once; three skips transparent materials.
  scenePass.contextNode = builtinGIContext(
    node.getAONode().r,
    node.getGINode().rgb
  );

  return { dispose: () => node.dispose(), node, sync };
};
```

Its cost follows the pixel count, so it is the first thing the all-max budget watches
([`frame.md`](frame.md), "The all-max rule"): `2 x 8` is the level's default, `1 x 12` the step down before the
setting drops to `probes`, and Automatic render scale lowers its cost with everything else's.

### Fallback: the height-grid tracer

The plan before 2026-11-14, kept for ADR 0027's fallback triggers and for a device without usable compute
(sky visibility only, in a worker). Its full text and code sketches are in this page's history (commit `ddd121d`).

- **Sky visibility:** per texel and per azimuth, walk the height grid outward up to `R` texels and keep the highest
  elevation angle; the cosine-weighted open arc gives visibility, its centre the bent normal (`bavoil-2008-hbao` on the
  height grid; the line-sweep form is `timonen-2010-heightfield`). Static shapes are stamped as soft discs. Terrain
  only: a bridge or interior casts no sky occlusion under it.
- **Probe tracing:** a ray marches the height grid one square per step, with a max-height mip chain to skip, refined
  by one interpolation as Lumen traces its landscape (`wright-2022-lumen`); each static shape is one to four proxy
  boxes from its collision hull, hit with the slab test (`scratchapixel-raybox`). A sphere-and-box tracer of this
  kind is what `heckel-gi-2026` runs every frame (its sphere test is `halladay-raysphere`), and its author names a
  BVH over triangles as the missing next step. Under the event model it runs as a bake, like section 3, not per frame.
- **Also its oracle:** with a BVH that holds the terrain only, section 2's result and this march agree within a stated
  tolerance on three test grids (flat, pit, ridge), which cross-checks the BVH bake against an independent method.

## Ambient as built (T-458)

Built by T-458 (GI quality `low` and `medium`; probe GI, sections 3 and 4, is T-464). Nothing below exists unless the
lighting model is `realtime` (Shadow quality above `classic`) and GI quality has a sky ambient (`ambient.model`
`hemisphere` or `sh`): `ambientSetupOf` returns `undefined` otherwise, so all-classic and every baked mix build none of
it, and the Classic frame and graph are today's. The baked materials of Classic have no ambient, indirect or AO term to
feed; the resolver's rule `ambient-needs-realtime-lighting` turns GI and AO off on such a mix and reports it
([`quality-tiers.md`](quality-tiers.md#dependencies-and-fallbacks)).

**The sky source with the Modern sky (T-460).** While Clouds quality is above `classic`, the pipeline publishes the
`skySH` frame input (nine radiance coefficients of the sky cube, sky and clouds, on the basis `projectSkyInto` uses).
The ambient then takes its shape from it on the GPU: irradiance at the (bent) normal folded with the same constants
(`FOLD`), divided by the sky's own up irradiance and multiplied by the mission level (`hemiSky`, pi x the mission
ambient, blended by entry 8), so the level stays the mission's while the shape follows the sky, clouds included. The
`hemisphere` level reads the sky's up and down irradiance the same way. With Clouds quality `classic` the Classic source
draws, as before. `skySH` is re-projected by T-460 after each of its own bakes; that bake is not a scheduler entry
(it runs from `clouds.frame` on its own trigger, so registering it as entries 3 and 7 means moving T-460's trigger into
the scheduler): a sky change therefore reaches the ambient at once, not blended. Left for T-466.

One controller (`features/ambient.ts`), owned by the pipeline, applied by the graphics settings after the sun shadow
(`graphics-settings.ts` step `ambient`), and fed once a frame before the render (`pipeline.render`). It reaches the
materials only through the `lighting` seam:

| Hook (slot)            | What                                                                                                                                                                               |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `getGI` (`gi`)         | The sky ambient's irradiance at the normal, bent toward the sky-visibility bent normal by `skyVisibility.bend` near the ground                                                     |
| `getAO` (`ao`)         | Sky visibility times screen-space AO ([`ambient-occlusion.md`](ambient-occlusion.md#as-built-t-458)), with the multi-bounce correction                                             |
| `getShadow` (`shadow`) | The sun's shadow bounded by the static sun shadow, `min( cascade, static )` ([`lighting-shadows.md`](lighting-shadows.md#2-static-sun-shadow-formerly-the-terrain-horizon-shadow)) |

T-453's interim hemisphere light stays in the scene at intensity 0 while the sky ambient draws
(`setRealtimeHemisphere`), so no light-set change rebuilds a material; it returns when the ambient goes.

**The static BVH** ([ADR 0027](../adr/0027-three-mesh-bvh-bake-time-tracing.md) as reviewed, C1-C6). The bake copy is
the terrain block at full resolution from its heights (the drawn terrain is a camera-driven LOD mesh) plus every opaque
triangle under the static roots the scene registers (`pipeline.setStaticWorld`: world_1's statics and interiors; never
the scene objects, which move, nor the foliage cut-outs), in world space, merged into one geometry
(`bake-geometry.ts`; a one-material mesh's geometry groups are ignored, as r187 draws it,
`StandardDrawingPipeline.js:246`). The tree is built off the main thread (`static-bvh.worker.ts`, `MeshBVH` with
`indirect: true`), deserialized, packed by `BVHComputeData.update()` with `position` only, and disposed with the
match or when no level needs it. The BVH modules load with the first level that needs them (dynamic import).

**Sky ambient** (entry 8 of [`lighting-rebakes.md`](lighting-rebakes.md#ambient-as-built-t-458)). The source is a
`SkyRadianceSource`: until T-460 publishes its sky cube, `classicSkySource` (the mission ambient at the zenith, the fog
colour at the horizon, a square-root falloff between; below the horizon `ambient.groundAlbedo x sun colour x sun
elevation sine`); T-460 replaces it with `setSkySource`. It is projected on the CPU onto 9 SH coefficients over a fixed
32 x 64 equal-area grid, folded with the cosine lobe's constants, and anchored per channel so an up-facing surface gets
exactly pi x the mission ambient (the T-453 level, `REALTIME_LIGHT_INTENSITY`). The anchor is taken at each bake: the
Classic source's upper hemisphere does not depend on the sun, so a sun move changes only the ground bounce, and an
ambient lever moves the level. `hemisphere` reads the up and down irradiance of the same coefficients. The shader
evaluates the polynomial per fragment (9 uniforms) times `ambient.intensity`.

**Terrain sky visibility** (section 2). A `vec4` storage buffer per texel (`skyVisibility.resolution` texels per
terrain square), the ground point and normal per texel on the exact triangulated surface (`ambient-grid.ts`), rays
from the cosine set rotated by the texel's hash, `bvh_RaycastAnyHit` with `maxDist = ambient.skyRange` (a ray that
reaches it is open), called from a `wgslTagFn` kernel in 4,096-texel chunks, one chunk a frame after the BVH is ready;
the materials read it bilinearly by world position and fade it out above `ambient.skyLift`. Storage buffers, not a
storage texture: no format limit applies and the materials read them with `storage().element()`.

**Measured (T-458)** on `?feature=ambient` (`overview` pose), 2560x1440, RTX 3070 (`nvidia/ampere`), the perf
snapshot over 240 frames per mix (`work/t-458/perf/feature-ambient/perf.<mix>.json`); also in the level files' cites:

| Mix (on Shadow quality `medium`, TAAU) | Frame GPU p50 | On minus `base` | Its own passes (GPU ms p50)                                  |
| -------------------------------------- | ------------- | --------------- | ------------------------------------------------------------ |
| `base` (GI and AO `classic`)           | 0.794         | 0               | scene 0.285                                                  |
| GI `low` (hemisphere, sky vis 16 rays) | 0.834         | +0.04           | scene 0.379 (+0.094: the ambient and the static-sun lookups) |
| GI `medium` (SH, sky vis 32 rays)      | 0.950         | +0.16           | scene 0.440 (+0.155)                                         |
| + AO `medium` (SSAO 8)                 | 1.134         | +0.34           | SSAO 0.091, blur 0.073, pre-pass 0.033                       |
| + AO `high` (GTAO 16)                  | 1.317         | +0.52           | AO 0.336, pre-pass 0.032                                     |
| + AO `ultra` (GTAO 32)                 | 1.605         | +0.81           | AO 0.615, pre-pass 0.034                                     |

One-off costs: the static BVH of the feature scene's 132,092 triangles, collect 15 ms, build off-thread about 0.1 s,
packing 12 ms, about 0.21 s in all; the static sun shadow's load bake (262,144 texels x 8 rays, 64 chunks in one
frame) 16.8 GPU ms (about 125 million any-hit rays per second); a sky-visibility chunk (4,096 texels x 2 heights)
about 0.7 ms at 16 rays and 1.1 to 2 ms at 32. The feature scene is light, so the GPU stays at low clocks and the
frame numbers are indicative; the world_1 numbers are T-466's.

**r187 corrections to this page.** The page's code sketches name r186; on r187: the `getAO` result is a `float`
(`PropertyNode.js:435` `ambientOcclusion`), so the multi-bounce correction takes the albedo's luminance, not a colour
per channel ([`ambient-occlusion.md`](ambient-occlusion.md#as-built-t-458)); a TSL `a.mix( b, t )` is `mix( b, t, a )`
(the method form is `mixElement`), so the port writes `mix( a, b, t )`; `three-mesh-bvh` 0.9.18's `.d.ts` omits
`rayStruct` and `wgslTagFn`, which its `webgpu` entry exports.

### AO on the sun and the sky's lower half (T-450 fix wave, 2026-11-21)

- **AO micro-shadow.** Screen-space AO also bounds the sun term: `getShadow` takes `saturate( NoL / sqrt( 1 - ao ) )`
  (Filament's `computeMicroShadowing`, after Chan 2018), blended in by `ambient.aoDirect` (1). The AO's visibility is
  read as a cone of open directions around the normal; the sun lower over the surface than the cone is hidden. Since
  T-467 cut the ambient to 0.3 of the mission level, AO on the ambient alone moved the prop's base by about 1 %; with the
  micro-shadow the `ambient` scene's contact reads 8.1 % (GTAO) and 6.3 % (SSAO) against open ground
  (`work/t-450/fix-a/w3-t458-final-*`).
- **Why the two AO modes read the same.** `DEFAULT_AMBIENT_TUNING` (the record the controller starts from) kept
  `aoIntensity` 1 after T-467 raised the lever to 2, so a page that never reset its levers drew half the AO the levers
  reported, and at a sun-lit contact point the AO's share of the luma rounded to the same 8-bit step in both modes. The
  record is now the levers' own defaults.
- **The static sun shadow inside the cascades** fades in only across their end (95 % to 110 % of `shadows.distance`):
  under the `min` its texels drew a saw-tooth over the cascades' edges (`lighting-shadows.md`).
- **The sky SH's lower half.** The `ambient` scene's check reads the sky SH the ambient reads (with Clouds above
  `classic`) and holds a down-facing normal's irradiance to 0.15 to 0.6 of an up-facing one's (0.26 and 0.28 measured;
  the sky's own lower half there, the validator's mutation M10, reads 0.004 and fails).

## Probe GI as built (T-464)

Built by T-464 on GI quality `high` and `ultra` ([ADR 0054](../adr/0054-probe-gi-storage-and-gather.md): SH9 irradiance on
both, an 8x8 octahedral visibility tile on Ultra, the port's own gather). Like the rest of the ambient it exists only
under the real-time lighting model with a sky ambient: `probeSetupOf` returns `null` unless `gi.kind` is `probes` with
every size set, and `ambientSetupOf` builds nothing on a baked mix, so all-classic and every level below `high` draw
exactly what they drew before. The probes ride on the ambient controller (`features/ambient.ts`): with probes the static
BVH is built **shaded** (per-vertex `albedo` and `emissive`, `bake-geometry.ts`: the material colour times
`gi.texturedAlbedo` for a textured material, `userData.giAlbedo` and `userData.giEmissive` when set), and `getGI` mixes
the probe irradiance over the sky ambient.

| Piece            | Where                                    | What                                                                                                                                                                    |
| ---------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Layout and twins | `features/probe-grid.ts`                 | The grid, the ray set, SH projection, the probe sky's radiance coefficients, the octahedral map, the cell lookup, memory: CPU twins of every kernel formula, Bun-tested |
| Setup, levers    | `features/probe-gi-params.ts`            | `probeSetupOf` (what a level asks), the `gi` lever group, `GI_EFFECT` (what writing each lever does)                                                                    |
| Kernels          | `features/probe-gi-bakes.ts`             | Buffers, relocation, the Ultra visibility tile, trace and project per bounce, keep and blend, the `skySH` sky kernel, the gather WGSL                                   |
| Controller       | `features/probe-gi.ts`                   | Build over a shaded BVH, the load bake, entry 13, the load fade, the material gather node, read-back and description                                                    |
| Frame check      | `scenes/match/validation/features/gi.ts` | `?feature=gi` and its check (below)                                                                                                                                     |

**Layout.** A square of side `gi.extent` (512 m) centred on the static world (`StaticWorld.probeCentre`, else the static
roots' centre), one column per `gi.probeSpacing` (8 m on `high`, 4 m on `ultra`: 64 or 128 columns a side), each at the
terrain height of its centre (the exact triangulated surface), `gi.probeLayers` layers at heights spaced geometrically
from `gi.layerBottom` (1 m) to `gi.layerTop` (12 m): 1, 3.46 and 12 m with three layers. 12,288 probes on `high`,
49,152 on `ultra`. The gather finds a fragment's layer from its height above the interpolated column ground on the same
log scale, so a probe is never inside the terrain.

**Relocation** (geometry-only, at build, one dispatch over every probe). 32 rays from the probe's rotated sphere set,
first hit within `gi.rayRange`: if more than `gi.backfaceRatio` (0.25) of them hit a back face (`hit.side < 0`), the
probe moves by half a spacing toward the mean of its open directions (misses, and front hits weighted by their distance
over the move), then is tested once more from there; still inside, it is switched off (`w` 0 in the layout buffer).
Every kernel that calls the closest-hit query in a loop resets `hit.didHit` and `hit.dist` before each ray:
three-mesh-bvh 0.9.18's `bvh_RaycastFirstHit` prunes by the result it is given (`rayIntersectsBounds`,
`intersectRange`), so a result left from the previous ray turned every farther hit into a miss. That was T-464's open
bug: a probe at the centre of the closed test box counted one back face of 32 and stayed on with zero light, darkening
the ground around every object a probe column passes through (`work/t-464/frames/relocation-*-before-after.png`).

**Visibility tile** (Ultra, geometry-only, at build). Per probe 8x8 octahedral texels, four jittered rays each, the mean
and mean square of the first-hit distance (`gi.rayRange` on a miss), two texels per `vec4` in the display buffer's
tail.

**Bake** (entry 13 of [`lighting-rebakes.md`](lighting-rebakes.md#probe-gi-as-built-t-464)). `gi.bounces` passes (2 on
`high`, 3 on `ultra`), each in blocks of 256 probes: `trace` (one invocation per probe ray) takes the first hit; a back
face writes a negative distance and no light; a front face gets `albedo / pi x ( sun x N.L x any-hit visibility toward
the sun + the previous pass gathered at the hit, faded to the sky ambient outside the grid ) + emissive x
gi.emissiveScale`; a miss takes the sky from nine radiance coefficients in the ray buffer's tail. `project` (one
invocation per probe) sums the rays onto folded SH9, **leaving the back-face rays out and renormalising over the rest**,
so the few back faces an active probe sees do not darken it; the last pass writes the target copy. The sky
coefficients come from the ambient's own anchored target (the Classic source, uploaded from the CPU) or, while Clouds
quality draws the Modern sky, from `skySH` by a one-thread kernel anchored to the same up irradiance: a probe in the
open sees exactly the sky ambient. The sun is the scene sun's colour times its intensity times
`gi.cloudTransmittance` (1 until the clouds publish a mean transmittance). Ray directions depend on the probe index
only, so equal inputs give bitwise-equal bakes (checked below).

**Blend and load.** The load bake runs every chunk at once (`scheduler.runNow`) and shows the result with no blend; the
probe share then rises from 0 to 1 over `rebake.blendMs`, so the frame moves from the sky ambient to the probes without a
pop. A later lighting change (the sun's direction, colour or intensity, the mission ambient, a `gi` rebake lever) runs
entry 13 under `rebake.frameBudgetMs` and blends the display copy from the previous one. A whole bake costs about 87
GPU ms on `high` (96 chunks) and 223 ms on `ultra` (576 chunks); at the default 1 ms a frame that is longer than
`rebake.maxLatencyMs` (2 s) allows, so the scheduler raises the budget to meet it: about 1 ms a frame on `high` and
2.6 ms on `ultra` at 60 fps, for the frames of a rebake only. Whether Ultra may spend that is T-466's call with the
all-max budget.

**Gather** (per fragment, every lit opaque material). The eight probes around `p + n x gi.normalBias` in (x, z,
log-height above the ground), trilinear weights, times DDGI's smooth back-face term `( ( dir . n + 1 ) / 2 )^2 + 0.2`,
times on Ultra the Chebyshev visibility weight cubed from the probe's tile; switched-off probes take no weight and the
rest are renormalised. The result fades to the sky ambient over one spacing outside the grid and above the top layer,
and is scaled by `gi.intensity`; `gi.share` (debug A/B, 1 by default) times the load fade mixes it over the sky ambient.
AO and sky visibility still multiply the whole indirect term.

**Measured** (T-464, `?feature=gi` `overview`, 2560x1440, RTX 3070 `nvidia/ampere`, Shadow quality `medium`, AO `high`,
anti-aliasing `high`; `work/t-464/perf1/feature-gi/perf.<mix>.json`, 240 frames a mix; load numbers from
`describe().probes.timings`, GPU wall time to `onSubmittedWorkDone`):

| Level (GI quality)          | Frame GPU p50 | Scene pass p50 | Per-frame passes it adds (p50)      | Probes | Memory  | Load: relocation (+ tile) / bake, GPU wall | Bake chunks, GPU ms a chunk |
| --------------------------- | ------------- | -------------- | ----------------------------------- | ------ | ------- | ------------------------------------------ | --------------------------- |
| `classic`                   | 0.779         | 0.272          | none                                | 0      | 0       | none                                       | none                        |
| `low`                       | 1.227         | 0.399          | GTAO 0.301 (AO `high`), pre-pass    | 0      | 0       | none                                       | none                        |
| `medium`                    | 1.245         | 0.411          | as `low`                            | 0      | 0       | none                                       | none                        |
| `high`                      | 1.574         | 0.737          | gather +0.33 in the scene pass      | 12,288 | 6.0 MB  | 49 ms / 87 ms                              | 96, 0.91                    |
| `ultra`                     | 1.795         | 0.960          | gather +0.55 in the scene pass      | 49,152 | 54.3 MB | 95 ms (tile 31 ms) / 223 ms                | 576, 0.39                   |
| `ultra` + `gi.bounce` (0.5) | 2.129         | 0.961          | SSGI 0.630 in place of GTAO's 0.301 | 49,152 | 54.3 MB | as `ultra`                                 | as `ultra`                  |
| `ultra` + `gi.bounce` (1.0) | 4.243         | 1.001          | SSGI 2.670 in place of GTAO's 0.301 | 49,152 | 54.3 MB | as `ultra`                                 | as `ultra`                  |

Every mix on Shadow quality `medium`, AO quality `high` (GTAO 16), TAAU; the feature scene runs at the vsync cap (120
fps), so the GPU is not at full clocks and the numbers are indicative (T-466 measures the all-max frame). The probe
gather costs 0.33 ms on `high` and 0.55 ms on `ultra` against this page's 0.3 and 0.6 ms proposals. Memory on `ultra`:
three irradiance copies 16.5 MB, two bounce scratch copies 11.0 MB, the visibility tiles 25.2 MB, layout and rays
1.6 MB. The bounce at full resolution costs four times its 0.5 scale and is visibly noisier (edge measure 0.55 against
0.21), so 0.5 is the lever's default. Frames: `work/t-464/perf2/feature-gi/overview.<mix>.png`.

**The frame check** (`validation/features/gi.ts`, T-464 oracle 4; passes at `high` and `ultra`, `work/t-464/smoke6-*`):
relocation (every probe whose nominal position is inside the closed test box is off or outside it), determinism (the
target copy of the load bake, of a second one-frame bake and of a chunked rebake at `rebake.frameBudgetMs` 0.25 are
bitwise equal), the slab's sun-lit top stays even (T-464 wave-B fix: its darkest of a 5 x 5 grid over its median, with
probes, at least 0.9; the probes inside the slab are off and must take no weight in the gather: the validator's mutation
M1, the gather keeping switched-off probes, mottled the top and passed every other clause; measured 0.986 here and 0.835
under M1, `work/t-450/fix-a/gifeat-base2`, `gifeat-m1`), colour bleed (this page's oracle 6: a grey witness wall 4 m off the red block's sun-lit face; the
red-over-green ratio of its shaded face over the same ratio on the test box's like-facing face rises by at least 0.02
with probes against `gi.share` 0), no leak (the ground under the slab stays under 0.8 of open ground and the probes lift
it by less than 30 % over the sky ambient alone), no pop (after a `sky.sunIntensity` change no frame carries more than
40 % of the change under the slab). The first bleed design measured sunlit ground 1.5 m off the face: the direct sun
dominates there and the point lies inside one probe spacing, the near field the screen-space bounce covers; it moved
0.007 at `high`.

**The Modern sky at the load bake (T-450 wave-B fix; T-517 Part F SH anchor fix).** With Clouds quality above `classic`
the probe rays' sky comes from the clouds' `skySH`, which is empty until the sky cube is whole (six faces, one a frame,
after a bake). The load bake read it empty: `level = upTarget / max( up, 0.0001 )` times nothing put a black sky into
every probe, and nothing rebaked them afterwards, so at GI quality `ultra` with any Clouds level iceland's snow drew
black under TRAA (luma 19 without it); a manual rebake gave the right frame. The bake now always uploads the Classic
sky coefficients and the `skySH` kernel overwrites them only when the SH's up irradiance is above zero; the pipeline
reads the clouds' SH projection count every 16 frames (`clouds.describe().shRuns`) and the ambient turns a new one into
a `SkyLook` event, which rebakes the probes over the Modern sky (`work/t-450/fix-a/ice2.log` before, `allultra2-sheet.png`
after). T-517 Part F also fixed `bz_probeSkyFromSh` multiplying `$SH[k]` by `BASIS[k] * FOLD[k]` instead of `FOLD[k]`
(since `FOLD[k]` already equals `BAND_CONVOLUTION[k] * BASIS[k]`, matching `ambient.ts`'s `skySH` evaluation, the extra
`BASIS[k]` factor made `up` 3.545x too small and flooded probe GI sky light ~3.5x brighter than `low`/`medium`); with
the exact 1x sky anchor restored, `gi.intensity` returns to `1` and `iceland`/`metalworld_2`/`world_5` `probeGain`
return to `1`. The ambient's `retire` also called a three.js node's `dispose` detached from it, which threw from the
frame on an AO level change (`this.dispatchEvent is not a function`); it is now called on the node.

**Not built:** static and event lights at the hits (entry 16, the local-lights phase's light list), the clouds' mean
transmittance, the transparents' per-vertex read (section 3 "Transparents": water and particles take the sky ambient),
the moon, a "near the camera at 4 m, beyond at 8 m" Ultra layout, and a geometry-only rebake path: a `gi.backfaceRatio`
or layout lever rebuilds the probes and runs the load bake again.

## Screen-space bounce as built (T-464)

Section 4, built as the `gi.bounce` lever over the probes, not as a level ([`quality-tiers.md`](quality-tiers.md):
"`probes+ssgi` is a T-464 lever, not a level, until it is measured inside the all-max budget"). The ambient builds r187's
`SSGINode` (`ssgi( beauty, depth, normal, camera )`) when the lever is on and probe GI is built (GI quality `high` or
`ultra`), from the pre-pass depth and normal and the scene pass's previous-frame colour
(`PassNode.getPreviousTextureNode( 'output' )`, through the ambient context's `sceneHistory`). Without the probes, the
pre-pass, `rg11b10ufloat-renderable` or the scene history it builds nothing and `describe().bounce.refused` says which.

- **Into the lighting.** Its AO replaces the AO setting's node in `getAO` (the two never both run; sky visibility still
  multiplies); its light is added to the irradiance as `pi x gi / occlusion`: r187's example composites
  `diffuse x gi`, the lighting model gives `irradiance x diffuse / pi`, and the division keeps `getAO` from occluding
  the bounce a second time (`builtinGIContext`, `ContextNode.js:285`). Transparent materials take neither.
- **Levers** (`gi` group, live): `bounceSlices` 2 and `bounceSteps` 8 (r187's temporal preset 2x8),
  `bounceRadius` 8 m, `bounceIntensity` 10 (r187's default), `bounceScale` 0.5 (`resolutionScale`, r187
  `SSGINode.js:94`, present in r187 though section 4 says r186 lacked it).
- **Temporal.** `useTemporalFiltering` is on, as GTAO here: it relies on the temporal resolve to accumulate its slices.
  Under a non-temporal anti-aliasing level the bounce is noisy; no rule refuses it yet (a lever, not a level).
- **History memory.** Asking the scene pass for its previous texture keeps a second colour target and a swap per frame
  for the pass's life, even after the lever goes off (r187 `PassNode.toggleTexture`).
- **Cost** at 2560x1440 (the measured table above): 0.63 GPU ms at scale 0.5, replacing GTAO's 0.30 (frame +0.33 ms
  over `ultra`), inside section 4's "up to 1 ms"; 2.67 ms at scale 1. At the default intensity 10 the bounce adds a
  faint near-field tint (the red block's lit face on the ground beside it); at 40 it is plain and slightly noisy
  (`work/t-464/frames/bounce-redblock-off-on-i40.png`: off, 10, 40).

## Indirect boost (T-517 Part J)

Two controls scale the sky's and the sun's contribution to the indirect light without touching their direct or drawn
look, so shaded ground keeps its readability without a flat ambient and without a brighter sky (the method Blizzard
describes for World of Warcraft's GI; Digital Foundry, November 2026). Each is a `gi` lever times the map's look value
(`MAP_LOOKS` `giSkyBoost`, `giSunBoost`, beside `probeGain`; 1 by default), in `features/indirect-boost.ts`:

- **Sky boost.** Scales the sky ambient's level (`ambient.intensity` times `look.ambient`, the T-467 Classic balance)
  at every Modern level, and the sky coefficients the probe rays take on a miss (the bake's sky, through the same
  level).
- **Sun boost.** Scales the sun radiance the probe rays gather at their hits (the bake's `sunRadiance`, the bounced sun
  only). Where no probe gathers (GI quality low and medium, outside the probe grid, before the load bake shows) the
  ambient adds the flat-ground first bounce the probes would give on open ground, `a E (1 - n.y) / 2` with `E` the sun
  colour times its intensity times `max(toSun.y, 0)` and `a` the `ambient.groundAlbedo` (0.3), times the same boost.
  It is unshadowed and ignores the surroundings, so in a canyon it gives less than the probes (world_4: the shaded
  wall 31 luma at medium against 38 at ultra).

Neither reaches the sun light the materials take directly (`RealtimeLambertModel.direct` reads the light object, which
the boost only reads), the sky the screen shows, the clouds or bloom. The per-frame cost is one `vec3` multiply-add
in the ambient term (scene pass p50 at ultra within 0.02 ms on all seven sinks); a boost change rebakes the probes.

**How the map values were chosen** (`work/look-pass/j/`; region luma, Rec. 709 of the sRGB bytes, at 1280x720 against
the same boot's Classic variant; rule: the shaded and sun-lit terrain within 10 of Classic where its baked lighting
defines them, with a lit-to-shaded luma ratio no flatter than Classic's):

| Map     | Sky | Sun | Why                                                                                                                                                                                                                                  |
| ------- | --- | --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| world_4 | 3   | 3   | Lit:shaded 4.7 to 6.4 against Classic's 2.8. The lit sand is also 38 dark at boost 1, which is the frame's level, not GI: with exposure +0.75 the shaded rock is within 4 and the ratio 3.1. Without it the rock reads 22 to 29 dark |
| iceland | 3   | 2   | Snow 15 and the bot 18 dark at every level; both within 5 after                                                                                                                                                                      |
| swamp   | 2.5 | 1   | Mud 21 dark at every level; within 2 after (the moon gives no sun to bounce)                                                                                                                                                         |

The boost does not reach the iceland bed under its shallow water (still 24 to 31 dark, Part H's liquid box 29 to 37,
was 41 to 45) or the snow's blue cast (+15 in blue against Classic's neutral snow, the same with the boost divided out).

## Parameters

| Parameter                  | Meaning                                                                   | Range           | Apply                                      |
| -------------------------- | ------------------------------------------------------------------------- | --------------- | ------------------------------------------ |
| `ambient.model`            | `hemisphere` or `sh`                                                      | enum            | `rebuild`                                  |
| `ambient.intensity`        | Scale of the sky ambient                                                  | 0 to 4          | `live`                                     |
| `ambient.groundBounce`     | Scale of the lower-hemisphere ground colour                               | 0 to 2          | `rebake` (AmbientLook)                     |
| `skyVisibility.enabled`    | The terrain sky-visibility texture                                        | boolean         | `rebuild`                                  |
| `skyVisibility.resolution` | Texels per terrain square, per axis                                       | 1, 2            | `rebuild`, then the geometry-only bake     |
| `skyVisibility.rays`       | Rays per texel and height                                                 | 8 to 64         | geometry-only bake                         |
| `skyVisibility.range`      | Ray range, metres                                                         | 16 to 128       | geometry-only bake                         |
| `skyVisibility.liftRange`  | Height of channel `a` and of the lift to open sky, metres                 | 1 to 8          | geometry-only bake                         |
| `skyVisibility.bend`       | How far the ambient lookup follows the bent normal                        | 0 to 1          | `live`                                     |
| `bake.cutouts`             | Cut-out materials in the BVH: `exclude` or `solid`                        | enum            | `rebuild` (the BVH), then every bake       |
| `gi.kind`                  | `none`, `probes`, `probes+ssgi`                                           | enum            | `rebuild`                                  |
| `gi.probeSpacing`          | Horizontal probe spacing, metres                                          | 2 to 16         | `rebuild` (storage), then every probe bake |
| `gi.probeLayers`           | Heights of the probe layers above the terrain, metres                     | 1 to 4 layers   | `rebuild`, then every probe bake           |
| `gi.raysPerProbe`          | Rays per probe per bounce pass                                            | 16 to 256       | `rebake` (GiLook)                          |
| `gi.bounces`               | Bounce passes per bake                                                    | 1 to 4          | `rebake` (GiLook)                          |
| `gi.backfaceRatio`         | Share of back-face hits that marks a probe inside geometry                | 0.1 to 0.5      | geometry-only bake                         |
| `gi.storage`               | `sh` (second-order spherical harmonics) or `octahedral` (with visibility) | enum            | `rebuild`                                  |
| `gi.intensity`             | Scale of the probe irradiance (look value)                                | 0 to 2          | `live`                                     |
| `gi.skyBoost`              | The sky's share of the indirect light only, times the map's `giSkyBoost`  | 0 to 8          | `rebake` (GiLook); the sky ambient `live`  |
| `gi.sunBoost`              | The sun's share of the indirect light only, times the map's `giSunBoost`  | 0 to 8          | `rebake` (GiLook)                          |
| `gi.slices`, `gi.steps`    | SSGI sampling (`probes+ssgi`)                                             | 1 to 4, 4 to 32 | `live`                                     |
| `gi.radius`                | SSGI world radius, metres                                                 | 1 to 25         | `live`                                     |

`rebake` levers go through the scheduler with the input bit in brackets ([`lighting-rebakes.md`](lighting-rebakes.md),
"Levers"). "Geometry-only bake" re-runs the load-time bake of that resource through the same scheduler with the
`Size` bit.

## Cost

| Item                              | Per frame                                                                   | Per bake (load or lighting change)                                  | Source                                             |
| --------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------- | -------------------------------------------------- |
| Static BVH                        | Nothing                                                                     | Load only: CPU build in a worker, one upload                        | ADR 0027, to be measured (T-318)                   |
| Sky ambient                       | A few arithmetic operations                                                 | `sky: sh` reduction of the sky cube                                 | (arithmetic)                                       |
| Sky visibility                    | One texture read per fragment                                               | Load only: about 4 million ray queries at 256x256; 256 KB           | this spec, to be measured (T-320)                  |
| Screen-space bounce, 2 slices x 8 | 1.2 to 4.3 ms at full 1080p on an RTX 2080; about 1.1 ms at half resolution | None                                                                | `therrien-2023-bitmask`                            |
| Probe GI in the reference         | 2.9 to 5.6 ms (update 2.1 to 4.8, gather 0.7 to 0.8) at 2720x1288, RTX 3070 | (no bake: traced every frame)                                       | `cap-*`, `research/capture-lighting-shadows-ao.md` |
| Probe GI, port, `high`            | The gather only: proposal 0.3 ms                                            | About 3 million ray queries, amortised under `rebake.frameBudgetMs` | this spec, to be measured (T-321)                  |

Budget share (proposal, [`frame.md`](frame.md)): nothing on `low` and `medium` beyond the texture read; 0.3 ms on
`high` and 0.6 ms on `ultra` for the probe gather, plus up to 1 ms on `ultra` for the optional screen-space bounce,
plus `rebake.frameBudgetMs` on the frames of a rebake only. The per-frame saving against the old plan (0.8 ms on
`high`, 2.5 ms on `ultra`) is what may later bring probe GI to `medium`, measured by T-321 (open, not decided here).

## Pitfalls

- **Double darkening.** Painted textures already contain shading, and the original's baked terrain lightmap
  contains sun shadows. The Modern lighting model turns the baked term off (ADR 0015 Decision 5). Sky visibility
  and AO then act on the ambient term only, never on the lit colour.
- **Cut-outs.** A built-in BVH query treats an alpha-tested quad as solid (ADR 0027). Left out by default, foliage
  casts no sky occlusion or probe shadow; screen-space AO covers the contact. `bake.cutouts = solid` is the
  comparison frame for deciding whether a leaf test is worth writing.
- **Drawn geometry untouched.** The BVH is built on bake-only copies with `indirect: true`; building it on a drawn
  geometry would reorder its index buffer and so the draw order of translucent triangles, which Classic's fidelity
  check would catch.
- **Lift range.** Without the lift a flying projectile over a valley would be as dark as the valley floor.
- **No frame-indexed randomness.** Any use of the frame counter in a bake breaks "change and back"
  ([`lighting-rebakes.md`](lighting-rebakes.md), oracle 4).
- **Screen-space bounce and transparents.** The context skips transparent materials (`three-context`
  `ContextNode.js:252-268`), so water and particles get no bounce and no AO, which is correct for them.
- **Self-hits and back faces.** A ray that starts on a surface hits it at distance zero, and a hit on a surface
  facing away from the ray is light arriving through a wall. `heckel-gi-2026` offsets its origins along the normal
  (0.05 units for screen-space rays, 0.005 for world rays) and accepts a screen-space hit only when the hit's normal
  faces the ray; the bakes here use `skyVisibility.bias` and the BVH's `hit.side`.
- **History under event lighting.** A hysteresis blend keeps most of the old light for many frames
  (`heckel-gi-2026`: 95% history at 0.95, with ghosting on abrupt changes). The port's sun teleports, so it never
  averages old and new rays: a rebake replaces the target copy and the display copy is blended over
  `rebake.blendMs` ([`lighting-rebakes.md`](lighting-rebakes.md), "The blend").
- **One bad value in an average.** `heckel-gi-2026` guards its latitude-longitude sky lookup against `atan2( 0, 0 )`
  at the poles, because one invalid sample there would "contaminate every later temporal average". The port's sky
  enters as spherical harmonics, with no pole; the same care applies to any value written into a blended or
  accumulated texture, which is why bake kernels clamp and never divide by a ray count of zero.
- **Colour space.** Ambient colours from the mission are display-referred values; the lighting works in linear.
  Conversion happens once where the values enter (`createSceneLighting`), not in the shader.

## Further reading

Background the pages above assume, and the sources `heckel-gi-2026` builds on. None of them is a source of code
([`index.md`](index.md), "Rules these pages follow"); the digest and the full register are in
[`research/heckel-articles.md`](research/heckel-articles.md).

| Source                                            | Read it for                                                                                                                                                       |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `heckel-gi-2026`                                  | The whole ladder in TSL: screen-space bounce, temporal accumulation, a probe atlas in compute with hysteresis, one-bounce mirror reflections, sky light on misses |
| `majercik-2019-ddgi`                              | The probe design the article and the reference both descend from: irradiance and visibility per probe, hysteresis                                                 |
| `ciechanowski-lights`                             | An interactive explanation of how light reaches and leaves a surface: the cosine term, falloff, shadows                                                           |
| `pema-cosine`                                     | Why hemisphere rays are drawn with a cosine weight                                                                                                                |
| `halladay-raysphere`, `scratchapixel-raybox`      | The analytic ray tests behind a proxy tracer (the fallback of this page)                                                                                          |
| `wiki-bvh`                                        | What a bounding-volume hierarchy is, before reading ADR 0027                                                                                                      |
| `wiki-path-tracing`                               | The reference result every technique here approximates                                                                                                            |
| `three-webgl-lightprobes`                         | The three.js probe-grid example the article points to as the more usable route; its r186 class is weighed under "Why not reuse r186's `LightProbeGrid`"           |
| `bennett-rc-post`, `sannikov-rc`                  | Radiance cascades, the technique on the watch list                                                                                                                |
| `heckel-sky-2026`                                 | The atmosphere model the article's sky pass calls; the port's sky is ADR 0025's                                                                                   |
| `heckel-light-2025`                               | Depth-to-world reconstruction and volumetric light in a post pass, by the same author                                                                             |
| `heckel-refraction-2023`, `heckel-particles-2022` | The article's baseline diffuse and specular model, and the off-screen simulation-buffer pattern its accumulation grew from                                        |
| `heckel-pt-post`                                  | The author's path-traced frames, the look the article is approximating                                                                                            |

## Oracle additions

Beyond the shared oracles in [`frame.md`](frame.md) and [`lighting-rebakes.md`](lighting-rebakes.md):

1. **GPU against CPU, same BVH.** For 10,000 random rays over the world_1 static BVH, `bvh_RaycastFirstHit` and the
   CPU `raycastFirst` of the same trees agree on hit or miss for every ray and on distance within 1 mm, and
   `bvh_RaycastAnyHit` agrees with hit or miss.
2. **Sky visibility against its CPU reference.** The baked texture and the same rays traced on the CPU agree within
   2 of 255 on every texel of three test scenes: flat (visibility 1.0, bent normal straight up), a single pit, a
   ridge; and a bridge deck over flat ground, where `b` under the deck is lower than beside it by a stated ratio.
3. **Terrain-only cross-check.** With the BVH holding only terrain, the bake and the height-grid march (fallback)
   agree within a stated tolerance on the three test grids.
4. **No simulation coupling.** A replay's state hashes are identical with the feature on and off (the existing
   determinism check, run with the Modern preset).
5. **Frame check.** In a fixed frame with a known pit, mean luminance of ambient-only lighting (sun off by lever)
   inside the pit is lower than on the flat ground beside it by a stated ratio.
6. **Bounce present.** With a strongly coloured prop next to a white wall under the sun, the wall's mean chroma
   toward the prop's hue is higher with `gi.kind = probes` than with `none`, and zero difference is a FAIL.
7. **Bake determinism.** Two bakes at the same state give identical probe textures (bitwise, same GPU), and a bake
   split at `rebake.frameBudgetMs` 0.25 equals one run in a single frame.
8. **No leak through terrain or interiors.** A probe layer over a ridge: the irradiance of a fragment on the ridge's
   shadowed side is lower than on its sunlit side by a stated ratio; a probe placed inside a test box is relocated or
   switched off.

## Covers

- `apps/game/src/render-kit/stack/features/ambient.ts` the controller: sky ambient, sky visibility and their `lighting`
  contributions
- `apps/game/src/render-kit/stack/features/ambient-params.ts` what a GI quality level asks for and the `ambient` levers
- `apps/game/src/render-kit/stack/features/ambient-grid.ts` the terrain grid and the CPU references of the ray sets
- `apps/game/src/render-kit/stack/features/ambient-bakes.ts` the bake kernels
- `apps/game/src/render-kit/stack/features/grid-sample.ts` the materials' lookup
- `apps/game/src/render-kit/stack/features/sky-ambient-sh.ts` the sky source and its spherical harmonics
- `apps/game/src/render-kit/stack/features/bake-geometry.ts` the static BVH's bake copy
- `apps/game/src/render-kit/stack/features/static-bvh.ts` the static BVH
- `apps/game/src/render-kit/stack/features/static-bvh.worker.ts` its build thread
- `apps/game/src/render-kit/stack/pipeline.ts` `setAmbient`, `setStaticWorld`, `ambient`
- `apps/game/src/render-kit/stack/graphics-settings.ts` applying the ambient after the sun shadow
- `apps/game/src/render-kit/stack/scene-lighting.ts` `missionAmbient`, `setRealtimeHemisphere`
- `apps/game/src/scenes/match/validation/features/ambient.ts` the feature scene and its frame check
- `apps/game/src/render-kit/stack/features/probe-grid.ts` the probe layout and the CPU twins of the probe kernels
- `apps/game/src/render-kit/stack/features/probe-gi-params.ts` what a GI level asks of the probes and the `gi` levers
- `apps/game/src/render-kit/stack/features/probe-gi-bakes.ts` the probe buffers, bake kernels and gather
- `apps/game/src/render-kit/stack/features/probe-gi.ts` the probe GI controller
- `apps/game/src/render-kit/stack/features/indirect-boost.ts` the indirect boost: the sky and sun boosts and the flat-ground sun bounce
- `apps/game/src/scenes/match/validation/features/gi.ts` the probe GI feature scene and its frame check
