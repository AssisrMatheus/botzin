# Global illumination

> **Status:** Planned

Everything that lights a surface other than the direct sun and local lights: the sky's ambient light, how much of
the sky each point can see, and light bounced from nearby surfaces. Screen-space ambient occlusion, which adds
contact detail to the same term, is on [`ambient-occlusion.md`](ambient-occlusion.md). Tier values are in
[`quality-tiers.md`](quality-tiers.md).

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

So the reference look **includes a dynamic bounce**, and it gets it without hardware ray tracing, by tracing few
rays per frame and accumulating over time. That is exactly the shape that fits WebGPU compute.

**What matters most in an outdoor map.** The sky is the dominant indirect light, so occluding it correctly is worth
more than adding a bounce. The authors of the screen-space bounce technique three.js ships say so themselves:
directional ambient occlusion is "much cheaper to compute than a GI bounce, yet it accounts for most of the 'Wow'
effect" (`therrien-2023-slides`).

**What this game's scene allows.** The terrain is a heightfield, and it changes at run time when a shot leaves a
crater. That rules out anything that needs a scene-wide structure rebuilt per change, and it makes one thing
unusually cheap: how much sky a point on a heightfield sees can be computed from the height grid alone, in time
linear in its size, and recomputed for just the tiles a crater touched (`timonen-2010-heightfield`,
`reusser-2026-linesweep`).

**Why this game can afford the reference's method more cheaply than the reference.** The reference traces
against arbitrary instanced meshes through a BVH. Botzin's scene is a heightfield plus a few dozen static shapes and a
handful of bots. A ray against a heightfield is a 2D march with a height compare; a static shape can stand in as one
or a few boxes; bots are too small and fast to matter for diffuse light. The tracer is therefore a small,
special-purpose compute kernel, and craters need no rebuild: the next rays simply see the new heights.

So the plan spends in this order: **sky ambient and terrain sky visibility on every tier (free per frame),
screen-space contact AO from `medium`, probe GI traced in compute from `high`**, with the screen-space bounce as an
optional near-field addition on `ultra`.

## Options considered

| Option                                                                                           | Verdict                        | Why                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------ | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sky ambient: the mission's level, the Modern sky's shape (hemisphere or spherical harmonics)     | **Chosen, every tier**         | Free, stable, and what the reference's ambient amounts to                                                                                                                                                                                                                                         |
| Terrain sky visibility from the heightfield                                                      | **Chosen, every tier**         | A texture read per fragment; recomputed only when the terrain changes. The one piece three.js does not ship                                                                                                                                                                                       |
| Screen-space bounce (`ssgi()`, visibility bitmask)                                               | **Optional, `ultra`**          | The cheapest bounce that survives destruction: it has no persistent scene data (`three-pr-34402`). Published cost 1.2 to 4.3 ms at full 1080p on an RTX 2080 (`therrien-2023-bitmask`); r186's node has no resolution scale (`three-ssgi`)                                                        |
| Probe grid baked by cube renders (`LightProbeGrid`)                                              | Not chosen as the update path  | Exists in r186 and can rebake a few probes per frame (`three-pr-34486`), but each probe is six scene renders (`three-probe-grid` `LightProbeGrid.js:660-690`): a dynamic update would cost far more than tracing a few rays. Its 3D-texture shading node remains a candidate for the shading side |
| Probe GI traced in compute (DDGI-like, `majercik-2019-ddgi`)                                     | **Chosen, `high` and `ultra`** | The reference's method (`cap-*`). Software tracing against the heightfield and prop proxies; few rays per frame with hysteresis; survives craters with no rebuild. The paper's 2.6 ms is with hardware rays on an RTX 2080 Ti and 64 rays per probe; the reference uses 6 to 12                   |
| Radiance cascades (`sannikov-rc`)                                                                | Not chosen, watch              | An unpublished draft with no reference 3D implementation for WebGPU. Its screen-space production variant is reported at 3 ms on a GTX 1050, which makes it the first thing to revisit if the screen-space bounce disappoints                                                                      |
| Voxel cone tracing (`crassin-2011-vct`, `VXGINode`)                                              | Not chosen                     | Every crater means re-voxelising; three.js's own note is that objects "should stay static" and that a dense grid is "no good candidate for large scenes with a lot of open space" (`three-vxgi-r186`, `three-pr-34402`)                                                                           |
| Reflective shadow map + light propagation volume (`dachsbacher-2005-rsm`, `kaplanyan-2010-clpv`) | Not chosen                     | A second custom compute system for a low-frequency result that its own authors describe as bleeding through thin geometry and flickering with shadow-map resolution (`kaplanyan-2009-lpv`)                                                                                                        |
| Lumen-style software tracing (`wright-2022-lumen`)                                               | Not chosen                     | Mesh distance fields, a global distance field, a 4096x4096 surface cache, and still 2.8 to 11.3 ms on a PS5 at 1080p. One idea is kept for later: it traces terrain as a heightfield, which is the tracer a probe update here would use                                                           |
| Baked lightmaps for indirect light                                                               | Not chosen                     | The terrain changes during play, and the Modern preset replaces the original's baked term on purpose (ADR 0015 Decision 5)                                                                                                                                                                        |

## Specification

### 1. Sky ambient

The ambient light is a function of the surface normal, built once per match: its level is the mission's, its shape the Modern sky's.

- **Source.** The ambient is **anchored to the mission**: its level is the mission's `Sun.ambient`, as Classic, and
  its directional shape comes from the Modern sky cube (the `@pmndrs/sky` sky of
  [ADR 0025](../adr/0025-modern-sky.md), accepted with conditions R1 to R9, plus the clouds) for the simulation's sky
  state, the mission's `Sun` by default. At load, a 2D compute reduction over the cube's six faces (`sky: sh`) gives
  second-order spherical harmonics (nine coefficients) in a storage buffer, with no readback; they are scaled per
  channel so that at the mission's sun their mean irradiance is the mission's `Sun.ambient`, and the scale is kept
  when a sky-state change moves the sun ([`time-of-day-weather.md`](time-of-day-weather.md), "1.4 The sky (ADR 0025, with its review's
  conditions)" and "2.3 Ambient by height in the cloud"). It re-runs once, into the same buffer, after each cube
  update and on a sky-state change (a `SKY_DEPENDENTS` entry). No light of the sky library enters the scene (ADR 0025
  R5): the ambient is the port's own. The lower hemisphere, which a sky does not light meaningfully, is replaced by a
  **ground colour**: the terrain's mean albedo times the sun's colour times its elevation sine, a one-number
  stand-in for the ground bounce.
- **Model.** `ambient.model`: `hemisphere` (two colours blended by the normal's up component) or `sh` (the nine
  coefficients). Both are evaluated per fragment in the lighting model as irradiance, so the existing AO and GI
  contexts scale them.
- **Why not just the mission's constant.** A constant lights the underside of a ledge as brightly as its top; a
  direction is what makes unshadowed sides of props read as round. On `high` and `ultra` the probe GI replaces this
  term entirely, as in the reference, where the material's own hemisphere ambient is switched off and the probes
  are the whole ambient (`cap-*`, `research/capture-lighting-shadows-ao.md`, section 6). The sky ambient is then
  what the probes' rays see when they miss.
- **Intensity.** `ambient.intensity` is a tier-independent look value, set once against the reference frames.

three.js pieces: `HemisphereLight`, or `LightProbe` with coefficients filled by the port. The scene's one ambient
object is still owned by `createSceneLighting` (ADR 0015 Decision 5); the Modern lighting feature swaps its model.

### 2. Terrain sky visibility

One texture over the terrain grid that answers, for a point on the ground, **what fraction of the sky it sees and
from which direction**.

**Contents** (`rgba8unorm`, one texel per terrain square or finer):

| Channel | Holds                                                                                   |
| ------- | --------------------------------------------------------------------------------------- |
| `rg`    | Horizontal components of the bent normal (mean unoccluded direction), packed to 0..1    |
| `b`     | Sky visibility: cosine-weighted fraction of the upper hemisphere not blocked by terrain |
| `a`     | Prop occlusion: extra darkening stamped from static props (1 where there is none)       |

**Algorithm.** For each texel and each of `N` azimuth directions, walk the height grid outwards up to `R` texels
and keep the largest elevation angle to any height sample: that is the horizon in that direction. The unoccluded
arc above the horizon, weighted by cosine, is that direction's share of visibility; its centre is that direction's
contribution to the bent normal. This is horizon-based ambient occlusion (`bavoil-2008-hbao`) run on the height grid
instead of the depth buffer, in world space. It is trivially parallel: one invocation per texel.

- A line-sweep formulation does the same in time linear in the grid per direction, with a small stack of horizon
  candidates (`timonen-2010-heightfield`). It is cheaper for long ranges and awkward to express in compute; one
  author who tried it in WebGPU compute fell back to CPU workers (`reusser-2026-linesweep`). The brute-force form is
  specified because the range here is short and bounded. At 256x256 texels, 16 directions and 24 steps it is 25
  million height reads for the **whole** map, done once at load.
- **Range `R` is clamped.** Beyond it a hill does not darken the valley. This bounds the dirty region of an update,
  and in fog the distant horizon carries little light anyway.

**Updates.** A crater changes heights inside a disc. Only texels within `R` of the disc can change. The compute
step runs over the padded rectangle, a few 8x8 tiles per frame if it is large
([`compute-and-threads.md`](compute-and-threads.md), "Pitfalls"), so one explosion never costs a visible hitch. The
heights the pass reads are a **copy** the shell uploads from the simulation's terrain record; the pass never writes
them (INV-LEVERS-001).

**Props.** At load, each static shape's footprint is stamped into channel `a` as a soft disc sized from its bounds.
It gives trees and rocks a patch of shade on the ground on tiers with no screen-space AO, and it is static: props
do not move, and a destroyed prop clears its disc.

**Use in shading.**

```text
vis    = sample( skyVisibility, worldPosition.xz )
lift   = saturate( ( worldPosition.y - terrainHeight ) / liftRange )     a bot's head sees more sky than its feet
sky    = mix( vis.b x vis.a, 1, lift )
ambient irradiance at this fragment  =  skyAmbient( mix( normal, bentNormal, bend ) )  x  sky
```

The scalar `sky` enters the lighting model as the ambient-occlusion factor, multiplied with screen-space AO when
that is on. Bending the lookup normal toward the bent normal (`bend`, 0 to 1) is what makes a slope facing an open
valley brighter than one facing a cliff; it is optional and off on `low`.

**Fallback without compute.** The same function in TypeScript in a worker, over the same grid. It is the CPU
reference the oracle needs anyway, and it is what a device without usable compute gets.

#### Code sketch

Written against the installed r186 API; not run. The loops are plain TSL `Loop`s with runtime bounds, so a tier
change is a `live` update of two uniforms followed by a recompute.

```ts
import {
  atan,
  cos,
  float,
  Fn,
  globalId,
  If,
  int,
  ivec2,
  Loop,
  max,
  Return,
  sin,
  textureLoad,
  textureStore,
  uniform,
  vec2,
  vec4
} from 'three/tsl';
import {
  StorageTexture,
  type DataTexture,
  type WebGPURenderer
} from 'three/webgpu';

const GROUP = 8;

/** Builds the sky-visibility map of a `size` x `size` height grid whose squares are `squareSize` metres. */
export const createSkyVisibility = (
  heights: DataTexture,
  size: number,
  squareSize: number
) => {
  const map = new StorageTexture(size, size); // rgba8unorm: write-only storage is core WebGPU
  const directions = uniform(16, 'int');
  const steps = uniform(24, 'int');

  const kernel = Fn(() => {
    const cell = ivec2(globalId.xy);
    If(cell.x.greaterThanEqual(size).or(cell.y.greaterThanEqual(size)), () => {
      Return();
    });
    const here = textureLoad(heights, cell).r;
    const visibility = float(0).toVar();
    const bent = vec2(0).toVar();

    Loop({ end: directions, start: int(0), type: 'int' }, ({ i }) => {
      const angle = float(i)
        .add(0.5)
        .div(float(directions))
        .mul(Math.PI * 2);
      const direction = vec2(cos(angle), sin(angle));
      const horizon = float(0).toVar(); // tangent of the highest elevation seen

      Loop({ end: steps, start: int(1), type: 'int' }, ({ i: step }) => {
        const offset = direction.mul(float(step));
        const sample = cell.add(ivec2(offset)).clamp(ivec2(0), ivec2(size - 1));
        const rise = textureLoad(heights, sample).r.sub(here);
        horizon.assign(max(horizon, rise.div(float(step).mul(squareSize))));
      });

      // Cosine-weighted visible arc above the horizon angle h: 1 - sin^2(h) = cos^2(h).
      const h = atan(horizon);
      const open = cos(h).mul(cos(h));
      visibility.addAssign(open);
      // An open direction pulls the bent normal toward itself.
      bent.addAssign(direction.mul(open));
    });

    const count = float(directions);
    const packed = bent.div(count).mul(0.5).add(0.5);
    // Channel a (prop occlusion) is written by the stamp step; this step leaves it at 1.
    textureStore(
      map,
      cell,
      vec4(packed, visibility.div(count), 1)
    ).toWriteOnly();
  });

  const compute = kernel()
    .compute([Math.ceil(size / GROUP), Math.ceil(size / GROUP)], [GROUP, GROUP])
    .setName('terrain sky visibility');

  return {
    dispose: () => {
      compute.dispose();
      map.dispose();
    },
    map,
    /** Whole-map recompute; the dirty-rectangle variant passes an offset uniform and a smaller dispatch. */
    run: (renderer: WebGPURenderer) => renderer.compute(compute),
    setQuality: (nextDirections: number, nextSteps: number) => {
      directions.value = nextDirections;
      steps.value = nextSteps;
    }
  };
};
```

Wiring into lighting, in the scene-pass feature:

```ts
import { builtinAOContext, positionWorld, texture } from 'three/tsl';

// World XZ to the map's UV; evaluated in every lit material's fragment stage.
const uv = positionWorld.xz.sub(terrainOrigin).div(terrainExtent);
const vis = texture(skyVisibility.map, uv);
const lift = positionWorld.y.sub(terrainHeightAt(uv)).div(liftRange).saturate();
const sky = vis.b.mul(vis.a).mix(1, lift);

// Screen-space AO, when on, multiplies in; the context scales only the indirect term of lit, opaque materials.
scenePass.contextNode = builtinAOContext(
  screenSpaceAo === undefined ? sky : sky.mul(screenSpaceAo)
);
```

`terrainOrigin`, `terrainExtent`, `liftRange` and `terrainHeightAt` are the port's; `terrainHeightAt` reads the same
height texture the compute step reads.

### 3. Probe GI traced in compute (`high`, `ultra`)

Diffuse light arriving at points in the air above the terrain, stored in a grid of probes, updated a little every
frame by tracing rays in compute, and read by every lit material as its ambient term. It replaces the sky ambient
and the screen-space AO's role as the large-scale indirect light; AO still darkens it at contact scale.

**The reference's structure, kept:** few rays per probe per frame, a long running average, the sky cube for misses,
the sun for hits, and a separate low-resolution volume for transparents (`cap-*`,
`research/capture-lighting-shadows-ao.md`, section 6). **What differs:** the tracer and the probe layout, both
specialised to a heightfield scene.

#### Probe layout: a 2.5D grid that follows the terrain

Probes sit on a horizontal grid over the play area, in a few **layers at fixed heights above the terrain** (for
example 1, 4 and 12 m), not in a world-aligned box. A probe is therefore never inside the terrain, which is the main
source of light leaks in probe GI (`majercik-2019-ddgi`), and no probes are spent on empty sky or solid ground. A
crater lowers the probes above it by the same amount, so they stay in the air.

| Tier    | Horizontal spacing | Layers | Probes over a 512 m square                  | Rays per probe per frame |
| ------- | ------------------ | ------ | ------------------------------------------- | ------------------------ |
| `high`  | 8 m                | 3      | 12,288                                      | 6                        |
| `ultra` | 4 m                | 3      | 49,152 (or 4 m near the camera, 8 m beyond) | 12                       |

The counts are proposals of the same order as the reference's 7,800 to 21,800 active probes. Probes inside a
prop's proxy box are moved out of it to the nearest face, as DDGI's probe relocation does.

#### Tracing

One compute pass, one invocation per ray (1D dispatch, workgroup 64), directions from a low-discrepancy set rotated
per probe and per frame so that successive frames cover the sphere:

1. **Terrain.** March the ray over the height grid in steps of one terrain square; a hit is the first sample where
   the ray's height falls below the terrain height, refined by one interpolation between the last sample above and
   the first below, as Lumen traces its landscape (`wright-2022-lumen`). A max-height mip chain of the height grid
   lets the march skip several squares while the ray is above the local maximum, the same idea as the depth pyramid
   walk of [`reflections.md`](reflections.md).
2. **Props.** Each static shape has one to four oriented proxy boxes, built from its collision hull at load (the
   simulation's derived collision meshes, `sim-derive`, give the shapes; the renderer reads a copy and never writes
   them). A ray is tested against the boxes of the cells it crosses in a coarse 2D grid of the play area; with 34 to
   100 shapes this is a handful of box tests per ray.
3. **Bots, projectiles and particles** are not traced: small and fast, they barely change diffuse light.
4. **Shading a hit:** the hit surface's albedo (terrain: the low mip of its blended material texture at the hit;
   props: one average colour per shape, computed at load) times the light there: the sun, in the anchored sun colour
   ([`time-of-day-weather.md`](time-of-day-weather.md), "1.3 Sun colour per altitude, anchored to the mission's sun"), times its visibility (the
   terrain horizon shadow at the hit, or the volumetric shadow map), plus **last frame's probe irradiance** at the
   hit (this is what gives more than one bounce over time, as in DDGI), plus local light from the light pool when
   it is close.
5. **Misses** take the Modern sky cube in the ray's direction.

**No lightning flash in probe GI.** A flash lasts tens of milliseconds and the probes keep a running average, so a
flash injected into the rays would leave a trail. Storm maps add a strike's flash per frame through the light buffer or an
ambient lift, outside the probes; the in-cloud flashes between strikes light the clouds and
the fog near them only ([`time-of-day-weather.md`](time-of-day-weather.md), "9. Pitfalls"). A sky-state change resets the probe history and runs a settle, as that
page's section 3.3 says.

Each ray writes radiance and hit distance to a ray buffer sized once for the largest tier.

#### Update

A second pass, one invocation per probe texel, blends the frame's rays into the probe's stored irradiance:

```text
stored = mix( new, stored, hysteresis )        hysteresis 0.85 to 0.97 (reference: 0.78 to 0.96)
```

Storage, per probe: **second-order spherical harmonics** of irradiance (nine RGB coefficients, packed in three
half-float RGBA textures) for `high`; an 8x8 octahedral irradiance tile plus a 16x16 octahedral distance tile
(mean and mean square of hit distance, for DDGI's visibility test) for `ultra`. Two copies, read last frame's and
write this frame's (ping-pong, write-only storage). When a crater lands, the hysteresis of the probes within its
radius drops to about 0.5 for a few frames, so the new light settles quickly where it changed and stays stable
everywhere else.

#### Shading

In every lit, opaque material's lighting, as irradiance through the GI context (`builtinGIContext`, `three-context`
`ContextNode.js:280-312`):

1. Find the eight probes around the fragment in (x, z, height above terrain).
2. Weight each by trilinear position, by a back-face term (probes behind the surface get little weight), and on
   `ultra` by DDGI's Chebyshev visibility from the distance tile (a probe that cannot see the fragment gets none).
3. Sum their irradiance in the direction of the fragment's normal; multiply by albedo in the lighting model.

That is 8 probes x 3 texture reads on `high` (spherical harmonics), 8 x 2 on `ultra` (octahedral). The reference
instead gathers at half resolution in a screen pass and resolves at full resolution (0.7 to 0.8 ms); per-fragment
evaluation is simpler in three.js, and the screen gather is the measured fallback if it proves slower.

**Transparents** (water, particles) read the same probes once per vertex, or from a small volume as the reference
does; the context skips them, so their materials sample it directly.

#### Why not reuse r186's `LightProbeGrid`

Its shading node reads a world-aligned 3D grid of second-order spherical harmonics in seven trilinear lookups
(`three-probe-grid`), which is close to the `high` storage above, and it could be fed by this compute pass instead
of by its cube-render bake. Two things argue against: its grid is a box, so a terrain-following layout wastes most
of its probes on empty space or solid ground, and it has no visibility term. The first implementation task tries
it anyway, writing the coefficients from compute, because reusing a shipped shading node removes the most error-prone
code; it switches to the port's own node if the box grid costs more than a stated share of the budget.

#### Code sketch: the terrain part of the tracer

Written against the installed r186 API; not run. Props, the max-mip skip and the probe-texel update are left out.

```ts
import {
  Break,
  float,
  Fn,
  If,
  instanceIndex,
  int,
  Loop,
  mix,
  storage,
  texture,
  uniform,
  vec4
} from 'three/tsl';
import { StorageBufferAttribute } from 'three/webgpu';

/** One ray per invocation: probe = index / raysPerProbe; writes ( radiance, hitDistance ) to the ray buffer. */
export const createTerrainTracer = (
  maxRays: number,
  heights: Texture,
  extent: number,
  squareSize: number
) => {
  const rays = storage(new StorageBufferAttribute(maxRays, 4), 'vec4', maxRays);
  const raysPerProbe = uniform(6, 'uint');
  const maxSteps = uniform(96, 'int');

  const trace = Fn(() => {
    const ray = instanceIndex;
    const probe = ray.div(raysPerProbe);
    const origin = probePosition(probe); // the 2.5D grid: (x, terrain height + layer height, z)
    const direction = rayDirection(probe, ray.mod(raysPerProbe), frameIndex); // rotated low-discrepancy set
    const radiance = skyCube(direction).toVar(); // a miss sees the sky
    const hit = float(-1).toVar();

    Loop({ end: maxSteps, start: int(1), type: 'int' }, ({ i }) => {
      const t = float(i).mul(squareSize);
      const p = origin.add(direction.mul(t));
      const ground = texture(heights, p.xz.div(extent).add(0.5)).r;
      If(p.y.lessThan(ground), () => {
        // Refine between the last sample above and this one below (Lumen's landscape trace).
        const previous = origin.add(direction.mul(t.sub(squareSize)));
        const above = previous.y.sub(
          texture(heights, previous.xz.div(extent).add(0.5)).r
        );
        const below = ground.sub(p.y);
        const at = mix(t.sub(squareSize), t, above.div(above.add(below)));
        const point = origin.add(direction.mul(at));
        radiance.assign(shadeTerrainHit(point)); // albedo x ( sun x horizonShadow + last frame's probes )
        hit.assign(at);
        Break();
      });
    });

    rays.element(ray).assign(vec4(radiance, hit));
  });

  return trace().compute(maxRays).setName('probe GI trace');
};
```

`probePosition`, `rayDirection`, `skyCube` and `shadeTerrainHit` are the feature's helpers; `Texture` is three's
type, and `frameIndex` the shared frame counter.

### 4. Screen-space bounce (`ultra`, optional)

`ssgi( beauty, depth, normal, camera )` from r186 (`three-ssgi` `SSGINode.js:691`), which implements the visibility
bitmask method (`therrien-2023-bitmask`): per pixel, a few slices through the hemisphere; along each, march the depth
buffer, mark which of 32 angular sectors each sample blocks, and add the sample's lit colour for the sectors it
newly covers. One pass gives both an ambient-occlusion value and one bounce of nearby light.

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
  and thickness is a guess. With probe GI underneath, the screen-space pass only adds the near-field bounce the probes
  are too coarse for (light between a bot and the wall it stands against); the far field and off-screen light come
  from the probes.

## Parameters

| Parameter                  | Meaning                                                                   | Range           | Apply                    |
| -------------------------- | ------------------------------------------------------------------------- | --------------- | ------------------------ |
| `ambient.model`            | `hemisphere` or `sh`                                                      | enum            | `rebuild`                |
| `ambient.intensity`        | Scale of the sky ambient                                                  | 0 to 4          | `live`                   |
| `ambient.groundBounce`     | Scale of the lower-hemisphere ground colour                               | 0 to 2          | `live`                   |
| `skyVisibility.enabled`    | The terrain sky-visibility texture                                        | boolean         | `rebuild`                |
| `skyVisibility.resolution` | Texels per terrain square, per axis                                       | 1, 2            | `rebuild` (new texture)  |
| `skyVisibility.directions` | Azimuth directions per texel                                              | 8 to 32         | `live`, then a recompute |
| `skyVisibility.range`      | Horizon search distance, metres                                           | 16 to 128       | `live`, then a recompute |
| `skyVisibility.bend`       | How far the ambient lookup follows the bent normal                        | 0 to 1          | `live`                   |
| `skyVisibility.props`      | Stamp static props                                                        | boolean         | `live`, then a recompute |
| `gi.kind`                  | `none`, `probes`, `probes+ssgi`                                           | enum            | `rebuild`                |
| `gi.probeSpacing`          | Horizontal probe spacing, metres                                          | 2 to 16         | `rebuild` (storage)      |
| `gi.probeLayers`           | Heights of the probe layers above the terrain, metres                     | 1 to 4 layers   | `rebuild`                |
| `gi.raysPerProbe`          | Rays traced per probe per frame                                           | 4 to 16         | `live`                   |
| `gi.hysteresis`            | Weight of the running average                                             | 0.7 to 0.98     | `live`                   |
| `gi.storage`               | `sh` (second-order spherical harmonics) or `octahedral` (with visibility) | enum            | `rebuild`                |
| `gi.intensity`             | Scale of the bounce (look value)                                          | 0 to 2          | `live`                   |
| `gi.slices`, `gi.steps`    | SSGI sampling (`probes+ssgi`)                                             | 1 to 4, 4 to 32 | `live`                   |
| `gi.radius`                | SSGI world radius, metres                                                 | 1 to 25         | `live`                   |

## Cost

| Item                              | Per frame                                                                                         | Other                                                                 | Source                                             |
| --------------------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | -------------------------------------------------- |
| Sky ambient                       | A few arithmetic operations                                                                       | `sky: sh` reduction of the sky cube at load and on a sky-state change | (arithmetic)                                       |
| Sky visibility                    | One texture read per fragment                                                                     | Whole-map compute at load; dirty tiles on a crater; 256 KB at 256x256 | this spec, to be measured                          |
| Screen-space bounce, 2 slices x 8 | 1.2 to 4.3 ms at full 1080p on an RTX 2080; about 1.1 ms at half resolution                       | Two targets at render size                                            | `therrien-2023-bitmask`                            |
| Probe GI in the reference         | 2.9 to 5.6 ms (update 2.1 to 4.8, gather 0.7 to 0.8) at 2720x1288, RTX 3070                       | Two 4096x2048 half-float atlases                                      | `cap-*`, `research/capture-lighting-shadows-ao.md` |
| Probe GI, port, `high`            | Proposal: 0.6 ms (74,000 rays of up to 96 height reads, plus the update and per-fragment shading) | About 12,000 probes x 9 coefficients x 8 bytes x 2 copies: 1.7 MB     | this spec, to be measured                          |

Budget share (proposal, [`frame.md`](frame.md)): nothing on `low` and `medium` beyond the texture read; 0.8 ms on
`high` and 2.5 ms on `ultra` for probe GI, plus up to 1 ms on `ultra` for the optional screen-space bounce.

## Pitfalls

- **Double darkening.** Painted textures already contain shading, and the original's baked terrain lightmap
  contains sun shadows. The Modern lighting model turns the baked term off (ADR 0015 Decision 5). Sky visibility
  and AO then act on the ambient term only, never on the lit colour.
- **Indoors.** A heightfield cannot see a roof. A bridge or an interior casts no sky occlusion on the ground under
  it; the prop stamp covers the common case and screen-space AO the rest.
- **Lift range.** Without the height lift a flying projectile over a valley would be as dark as the valley floor.
- **Update latency.** A crater's visibility is recomputed over several frames. The delay is hidden by the
  explosion's own light and smoke; the recompute must still finish within a stated number of frames.
- **Screen-space bounce and transparents.** The context skips transparent materials (`three-context`
  `ContextNode.js:252-268`), so water and particles get no bounce and no AO, which is correct for them.
- **Colour space.** Ambient colours from the mission are display-referred values; the lighting works in linear.
  Conversion happens once where the values enter (`createSceneLighting`), not in the shader.

## Oracle additions

Beyond the shared oracles in [`frame.md`](frame.md):

1. **CPU reference.** The TypeScript sky-visibility function and the compute result agree within 2 of 255 on every
   texel of three test grids: flat (all texels 1.0 visibility, bent normal straight up), a single pit (centre
   darker than rim, by the analytic value for a cone of that slope), a ridge (the two sides' bent normals point
   away from the ridge).
2. **Incremental equals full.** After a crater, the dirty-rectangle update and a whole-map recompute give identical
   textures.
3. **No simulation coupling.** A replay's state hashes are identical with the feature on and off (the existing
   determinism check, run with the Modern preset).
4. **Frame check.** In a fixed frame with a known pit, mean luminance of ambient-only lighting (sun off by lever)
   inside the pit is lower than on the flat ground beside it by a stated ratio.
5. **Bounce present.** With a strongly coloured prop next to a white wall under the sun, the wall's mean chroma
   toward the prop's hue is higher with `gi.kind = probes` than with `none`, and zero difference is a FAIL.
6. **Tracer against a CPU reference.** For 1,000 random rays over three test height grids and two proxy boxes, the
   compute tracer's hit distances equal a TypeScript tracer's within half a terrain square, and hit or miss agree on
   every ray.
7. **Convergence and craters.** With a static scene, probe irradiance changes by less than 1% between frames 300 and
   600; after a crater, the probes above it reach within 5% of their new converged value within a stated number of
   frames, and probes beyond the crater's radius change by less than 1%.
8. **No leak through terrain.** A probe layer over a ridge: the irradiance of a fragment on the ridge's shadowed side
   is lower than on its sunlit side by a stated ratio.
