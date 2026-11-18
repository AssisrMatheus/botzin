# Raymarching

> **Status:** Planned

The shared rules and helpers for every effect that steps along a ray: light shafts, screen-space reflection on
water, screen-space contact shadows, the screen-space bounce, and bounded volume effects. Each of those has its own
page; this one holds what they have in common, so that a step budget, a jitter pattern or an upsample is decided
once.

## Reasoning

A raymarch costs `pixels x steps x taps per step`. Every production technique for making one affordable attacks one
of those three factors, and the sources agree on which levers matter:

| Lever                             | What it does                                                                                                    | Evidence                                                                                                                                                                                                                                                                                                         |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Fewer pixels**                  | March at half or quarter resolution, then upsample with depth awareness                                         | Killzone marched at half resolution (`valient-2014`); three.js examples use 0.25 to 0.5 (`three-volume-lighting`, `three-godraysnode`); Horizon's clouds went from 20 ms to 2 ms with a quarter-resolution buffer (`schneider-2015`)                                                                             |
| **Fewer steps, with jitter**      | Offset each pixel's ray start by a different fraction of a step, so banding becomes noise that a filter removes | A web implementation cut 250 steps to 50 once the start was dithered (`heckel-light-2025`)                                                                                                                                                                                                                       |
| **Accumulate over time**          | Change the jitter each frame and average frames                                                                 | Frostbite blends 5% new into its fog volume (`hillaire-2015`); Unreal's history weight is 0.9 (`ue-cvar-history`); a web screen-space bounce at 8 rays per pixel is "very noisy" until a running average capped near 128 frames smooths it, and that average resets whenever the camera moves (`heckel-gi-2026`) |
| **Cheaper taps**                  | One shadow compare per step; a pre-filtered or downsampled shadow map                                           | Assassin's Creed 4 gave up wide PCF in its fog for one downsampled exponential shadow map (`wronski-2014`)                                                                                                                                                                                                       |
| **Stop early**                    | End at scene depth, at full opacity, at the volume's bounds                                                     | Nubis: 8.1 ms to 3.3 ms by lighting only non-empty samples (`schneider-2017`)                                                                                                                                                                                                                                    |
| **Do not march per pixel at all** | Put the result in a small view-aligned volume and look it up                                                    | The froxel fog volume (`wronski-2014`, `hillaire-2015`); it is what the reference frames do ([`reference-frame.md`](reference-frame.md), "The frame, in order" (steps 14 and 18))                                                                                                                                |

The last row is the reason the fog volume, not a per-pixel march, carries the fog on the higher tiers
([`volumetrics.md`](volumetrics.md)). Per-pixel marches are kept for the things a small volume cannot give: crisp
sun shafts, reflections, contact shadows.

**Two kinds of march.** A march against a distance field steps by the distance the field returns and stops at a
surface (sphere tracing; a web tutorial runs 100 steps to a 0.01 surface distance, `heckel-raymarch-2023`). A march
through a volume or against a depth buffer has no such distance, so it takes fixed steps, and every lever in the
table above exists because of that (the same author's cloud march: 100 steps of 0.08, then 50 steps of 0.16 once
the start is offset by blue noise, with 6 steps toward the light, `heckel-clouds-2023`). Every march on these pages
is of the second kind; nothing in the port's scene is a distance field.

**What is not raymarched.** Clouds and the sky. The maps have a painted skybox; a cloud march needs temporal
upscaling to be affordable at all, and its own authors say that below their lowest preset "a skybox ... might offer
better visual quality" (`takram-clouds`). A raymarched sky is out of scope for the Modern preset.

## The shared rules

### 1. Step budgets

A march's step count is a tier value, never a constant in a shader, and it is a runtime uniform wherever the node
allows, so that changing it is a `live` update.

| Use                               | Published range                                                       | Port range (proposal)  |
| --------------------------------- | --------------------------------------------------------------------- | ---------------------- |
| Sun shafts against the shadow map | 12 to 25 (`three-volume-lighting`), 60 default in `GodraysNode`       | 16 to 48               |
| Water reflection in screen space  | 25 iterations for 1.2 ms at 1080p on a 2013 GPU (`mcguire-2014-ssrt`) | 12 to 32               |
| Contact shadows                   | Steps follow the ray's length in pixels times `quality` (`three-sss`) | `quality` 0.25 to 0.75 |
| Screen-space bounce               | 12 to 48 samples per pixel (`three-ssgi`)                             | 12 to 32               |

### 2. Jitter

One function for the whole port, so every march dithers the same way and the resolve sees one noise pattern:

- **Spatial pattern:** interleaved gradient noise of the pixel coordinate (`jimenez-2014`), which three.js ships
  as `interleavedGradientNoise` (`three-pp-utils` `PostProcessingUtils.js:134-144`). It is one arithmetic expression
  with no texture, and its error spreads evenly over a 3x3 neighbourhood, which is what a small blur or a temporal
  resolve wants.
- **Temporal offset:** when the anti-aliasing family is temporal ([`temporal-aa.md`](temporal-aa.md)), add a
  per-frame offset from a short low-discrepancy sequence, so successive frames sample different depths. When the
  family is spatial, the offset is zero: an animated pattern with nothing to average it shows as crawling noise.
- **Blue noise** converges faster than interleaved gradient noise under temporal averaging (`wolfe-2022`), but r186
  ships no blue-noise texture ([`research/threejs-r186-inventory.md`](research/threejs-r186-inventory.md), 15), and
  a baked 64x64x64 mask is an asset to generate and license. It is a later refinement with a measured before and
  after, not part of the first version. `heckel-gi-2026` is a worked case: one blue-noise texture, read at an offset
  that advances with the frame index and on different channels per ray, both draws its ray directions and dithers
  its march.

```ts
import {
  float,
  fract,
  interleavedGradientNoise,
  screenCoordinate,
  uniform
} from 'three/tsl';

/** Golden-ratio steps: each frame's offset is far from the last few frames'. */
const GOLDEN = 0.618_033_988_75;

/**
 * The one ray-start jitter of the port, in [0, 1). `frameIndex` advances only when the resolve is temporal;
 * with a spatial resolve it stays 0 and the pattern is fixed.
 */
export const createRayJitter = () => {
  const frameIndex = uniform(0);
  const node = fract(
    interleavedGradientNoise(screenCoordinate).add(
      float(frameIndex).mul(GOLDEN)
    )
  );
  return {
    /** Called once per frame by the resolve feature when the family is temporal. */
    advance: () => {
      frameIndex.value = (frameIndex.value + 1) % 64;
    },
    node
  };
};
```

A march uses it as `start = near + jitter x stepSize`. Features that take a node for this (`VolumeNodeMaterial`
`offsetNode`) are given the node; features that own their jitter (`GodraysNode`, `SSGINode`, `GTAONode`) keep
theirs, and only their temporal flag follows the family.

### 3. Reduced resolution and the way back up

A reduced-resolution result must not be bilinearly stretched over the full-resolution image: a foreground edge would
take the background's value and show a halo. Three tools, in order of cost:

| Tool                                                                                                                           | Use it for                                     | r186 piece                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------- | ------------------------------------------------------------------------------- |
| **Depth-aware blend**: push the lookup away from detected depth edges                                                          | Additive, low-frequency results (light shafts) | `depthAwareBlend()` (8 depth taps, red channel only, `three-depth-aware-blend`) |
| **Separable depth-aware blur**, then sample                                                                                    | Scalar results that feed lighting (AO)         | `depthAwareBlur()` (5 taps per axis, `three-depth-aware-blur`)                  |
| **Nearest-depth upsample**: of the 2x2 low-resolution texels, take the one whose depth is closest to the full-resolution depth | Anything, when the two above leave halos       | Not shipped; a 4-tap `Fn` (`nvidia-nearest-depth`)                              |

The depth these read is the **pre-pass depth** ([`frame.md`](frame.md), "Buffers"). When an effect and the pre-pass
run at the same reduced scale, the effect reads depth texel for texel and only the final composite needs the
upsample.

### 4. Bounds and early exit

Before the loop: clip the ray to the volume that can contribute (the shadow frustum for shafts, the water's
reflection distance, the fog volume's range). Inside the loop: stop at scene depth, and stop when accumulated
transmittance or the remaining weight falls under a threshold. A `Break` in a TSL `Loop` is a real branch; on a
march of 16 steps it is worth having, on 4 it is not.

### 5. Integration

Where a march accumulates light through a medium, each step uses the energy-conserving form, not the naive sum
(`hillaire-2015`):

```text
per step of length D, with extinction s (1/m) and in-scattered radiance S (already times scattering):
   Sint  = S x ( 1 - exp( -s x D ) ) / s          light added over the step, exact for constant S and s
   L    += T x Sint
   T    *= exp( -s x D )
```

The naive form `L += S x T x D` over-brightens dense media and depends on the step size, which shows as a change of
look when a tier changes the step count. `VolumeNodeMaterial` uses the naive form (`three-volume-model`
`VolumetricLightingModel.js:119-141`); effects built on it accept that, effects written for the port do not.

### 6. Shadow taps inside a march

A march through the sun's shadow takes **one hardware-compare tap per step from one map**, with no cascade selection
and no filter kernel in the loop. `GodraysNode` reads only `light.shadow.map.depthTexture`
(`three-godrays` `GodraysNode.js:406-425`), which a cascaded sun does not provide. The port therefore keeps a
dedicated **volumetric shadow map**: one low-resolution orthographic depth map of the whole play area from the
sun, rendered on the cascades' slowest cadence. It serves the shaft march and the fog volume alike
([`volumetrics.md`](volumetrics.md), "The volumetric shadow map"). This is the downsampled-shadow idea of
`wronski-2014` in the form three.js can express today.

## Bounded volume effects

For an effect confined to a box (an explosion's smoke, a local fog bank, underwater caustic shafts near the
surface), three.js gives two tools:

- `VolumeNodeMaterial` on a box mesh: a per-fragment march over the box with a `scatteringNode` for density
  (`three-volume-mat`, `three-volume-model`). Limits to design around: it only **adds** light and never darkens what
  is behind it (`three-pr-30530`), and only lights with a finite `distance` contribute, so the sun does not
  (`three-volume-model` `VolumetricLightingModel.js:173-177`). It suits glow and local light scattering around
  point lights.
- `RaymarchingBox( steps, callback )`: a plain object-space march helper (`three-raymarch` `Raymarching.js:43-70`)
  for a custom integrand, with the rules of this page applied by hand.

Both are drawn in a reduced-resolution pass on their own layer and composited with the tools of rule 3, as the
official example does (12 steps, 0.25 scale, `three-volume-lighting`). They are `ultra`-tier effects and each is its
own task with its own budget; none is needed for the reference look.

## Tier values

In [`quality-tiers.md`](quality-tiers.md): `raymarch.jitter` (always interleaved gradient noise in the first
version), and each consumer's own `steps` and `scale`.

## Pitfalls

- **Animated jitter without a temporal resolve** is visible crawl. The jitter's frame offset is tied to the family.
- **Step count as a compile-time constant** forces a shader rebuild on every tier change and a hitch.
  `GTAONode.samples` is one such case in r186 and is treated as `rebuild`.
- **Thin occluders** are stepped over by coarse marches ("linear steps skip thin occluders", `wright-2022-lumen`).
  Screen-space marches use a thickness tolerance that grows with distance; shadow-map marches do not have the
  problem.
- **Marching against the wrong depth.** On MSAA tiers the scene pass depth is multisampled; marches read the
  pre-pass depth.
- **Unbounded full-resolution marches** are fragile across GPUs: one community cloud demo ran at 60 fps on a GTX
  1060 for its author and 11 fps on an RTX 2080 for a Linux user (`leoawen-forum-2025`). Every march here is bounded
  in steps, in resolution and in distance by a tier value.

## Oracle additions

Each consumer page carries its own. The helpers here carry two:

1. **Jitter distribution.** Over a 64x64 pixel block, the jitter's values are uniform in `[0, 1)` within a stated
   tolerance, and with the frame index advancing, each pixel's values over 16 frames are also uniform (a pure test
   of the arithmetic, run in TypeScript against the same constants).
2. **Step-count invariance.** For the energy-conserving integrator, a constant-density medium marched with 8 and
   with 64 steps gives the same transmittance and in-scatter within 1%. The naive form fails this test, which is
   the point of having it.
