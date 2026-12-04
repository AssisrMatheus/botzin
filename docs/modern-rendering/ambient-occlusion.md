# Screen-space ambient occlusion

> **Status:** Built for AO quality `medium`, `high` and `ultra` (T-458, "As built"); the bitmask bounce (`ssgi`) is
> T-464's

The contact-scale darkening of ambient light where surfaces meet: under foliage, at the base of walls and rocks,
between a bot's legs. Large-scale sky occlusion by the terrain is a separate, world-space term on
[`global-illumination.md`](global-illumination.md). Tier values are in [`quality-tiers.md`](quality-tiers.md).

## Reasoning

**What it adds to this look.** In the reference's sunlit-park frame the dark pockets under bushes and tree canopies,
and the grounding of props on the grass, are ambient occlusion acting on the ambient term; the direct sun and its
shadows are untouched by it ([`reference-frame.md`](reference-frame.md), "The frame, in order" (step 6)). Without it, shaded
areas lit only by ambient light are flat, and props look pasted on.

**What the reference runs** (`cap-*`; [`research/capture-lighting-shadows-ao.md`](research/capture-lighting-shadows-ao.md),
section 3): **Intel's adaptive SSAO** (ASSAO; Intel and the publisher describe it as what the game ships,
`intel-assao-bfa`), run as pixel-shader passes, not the compute-based FidelityFX CACAO. Normals are rebuilt from
depth and blended with the pre-pass normals; depth is deinterleaved into four half-resolution layers with mips; a
base pass of 5 tap pairs estimates importance; an atomic load counter drives an adaptive pass of 5 to 32 tap pairs
per pixel; each layer gets two edge-aware blurs; one pass interleaves the result back to full resolution. It costs
0.64 to 1.02 ms at 2720x1288. It darkens the ambient and GI terms only, never the sun, and it uses **no temporal
accumulation**: its blurs remove the noise. Its radius and strength differ between zones (1.0 m and strength 10 in
the park; 0.15 m and about 2 at the harbour), so they are art values.

**What three.js r186 ships** is a different, newer family, and it is the better one:

| Node     | Technique                                                                                                                                         | Denoised by                                      | Published cost                                                                          |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------- |
| `ssao()` | A rotated Vogel disc of depth taps with a built-in separable depth-aware blur; half resolution by default (`three-ssao`)                          | Itself                                           | "About 2x cheaper than GTAO" at matched resolution and samples (`three-pr-33921`)       |
| `ao()`   | Ground-truth ambient occlusion (GTAO): a horizon search per slice with a closed-form cosine-weighted integral (`three-gtao`, `jimenez-2016-gtao`) | The temporal resolve, or a separate denoise node | 2.6 ms at half resolution, 10.2 ms at full, 1800x1200, Apple Silicon (`three-pr-33928`) |
| `ssgi()` | Visibility bitmask: AO and one bounce from the same samples (`three-ssgi`, `therrien-2023-bitmask`)                                               | The temporal resolve                             | [`global-illumination.md`](global-illumination.md)                                      |

The horizon family matches ray-traced AO where the sample-disc family only resembles it, and on the same hardware
it is no slower: Intel's own GTAO at its High preset is 0.56 ms at 1080p on an RTX 2060 where their adaptive SSAO
at Medium is about 0.72 ms (`intel-xegtao`). A port of the reference's exact technique would mean writing an HLSL
library's worth of passes for a result three.js already exceeds. So the port **uses the shipped nodes** and takes
from the reference the three structural decisions that make its AO cheap and clean:

1. **Half resolution.** The reference computes AO on half-resolution depth. Full-resolution `ao()` is not
   affordable (the 10.2 ms figure above); 0.5 is the ceiling until measured otherwise.
2. **Applied to ambient light only**, inside the lighting, never as a multiply over the finished image.
3. **A spatial path that needs no temporal accumulation** exists on the tiers that use MSAA. In three.js that is
   `ssao()`, whose own example pairs it with MSAA instead of temporal AA (`three-examples-r186`).

## How GTAO works

In prose, from `jimenez-2016-gtao` and `intel-xegtao`, so a reader of the node knows what its parameters mean:

1. Rebuild the pixel's view-space position `P` from depth, and take its normal `N`. The view vector is `V`.
2. Pick a slice: a plane through `V` at some screen angle. The angle is rotated per pixel by a small noise tile,
   and per frame when temporal filtering is on.
3. Walk the depth buffer outward along the slice in both directions, with steps that grow quadratically. For each
   sample, the elevation of its position above `P` relative to `V` is a horizon candidate; keep the highest on
   each side, fading samples near the radius.
4. Clamp the two horizons to the hemisphere around `N` projected into the slice. The slice's visible arc,
   cosine-weighted, has a closed form in the two horizon angles and the angle between the projected normal and `V`.
5. Average the slices. The result is the fraction of cosine-weighted sky the surface sees at this scale.

Sample budget in r186: `samples` under 30 gives 3 slices, otherwise 5; steps per slice are `samples / slices`; each
step reads depth twice (`three-gtao` `GTAONode.js:454-534`). The default 16 samples are 36 depth reads per pixel.

Two refinements from the papers that r186 does **not** have, noted so nobody looks for them: a depth mip chain so
far samples read small textures (`mcguire-2012-sao`, `intel-xegtao`), and bent normals (an open pull request,
`three-pr-35052`).

## Specification

### Modes

| `ao.kind` | Node     | Reads                             | Denoise                                                              | Requires                                           |
| --------- | -------- | --------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------- |
| `off`     | none     |                                   |                                                                      |                                                    |
| `ssao`    | `ssao()` | Pre-pass depth, normal            | Built-in blur (`blurEnabled`)                                        | Nothing                                            |
| `gtao`    | `ao()`   | Pre-pass depth, normal            | Temporal family: `useTemporalFiltering`. Spatial family: `denoise()` | The pre-pass                                       |
| `ssgi`    | `ssgi()` | As GTAO, plus last frame's colour | Temporal family                                                      | [`global-illumination.md`](global-illumination.md) |

The resolver maps `gtao` on a spatial-family tier to `ssao`: GTAO's raw output with a few slices is too noisy
without accumulation, and the separate denoise node is described by its own documentation as "quite some overhead"
(`three-denoise` `DenoiseNode.js:6-9`).

### Where it is applied

```text
AO value at a lit, opaque fragment  =  skyVisibility( worldPosition )  x  screenSpaceAO( screenUV )
```

fed to `builtinAOContext` on the scene pass, which multiplies the **indirect** term in the lighting model and
leaves direct light alone. three.js skips materials with `transparent: true` (`three-context`
`ContextNode.js:252-268`), so water, particles and the sky are never occluded.

It is never composited in post. A post multiply would darken the sun-lit side of an occluded corner, would darken
fog in front of the surface, and on textures that already contain painted shading reads as grime.

### Multi-bounce tint

Plain AO turns coloured surfaces grey-black in creases, where real interreflection keeps them coloured. The
correction is a cubic of the AO value whose coefficients depend on the surface albedo (`jimenez-2016-gtao`):

```text
G( A, rho ) = a A^3 - b A^2 + c A
a = 2.0404 rho - 0.3324      b = 4.7951 rho - 0.6417      c = 2.7552 rho + 0.6903
```

`A` is the AO value and `rho` the albedo. It is applied per channel where the AO enters the lighting, as a wrapper
around the AO node that reads the material's diffuse colour. On hand-painted textures this is what stops AO from
desaturating the painting, so it is on wherever AO is on.

### Parameters

| Parameter        | Meaning                                             | Range      | Apply                             | Node property                                                          |
| ---------------- | --------------------------------------------------- | ---------- | --------------------------------- | ---------------------------------------------------------------------- |
| `ao.kind`        | The mode                                            | enum above | `rebuild`                         |                                                                        |
| `ao.scale`       | Resolution of the AO target relative to render size | 0.25 to 1  | `rebuild`                         | `resolutionScale`                                                      |
| `ao.samples`     | Sample budget                                       | 4 to 32    | `ssao`: `live`. `gtao`: `rebuild` | `samples` (baked into the shader in `GTAONode`, `GTAONode.js:151-159`) |
| `ao.radius`      | World radius of the search, metres                  | 0.1 to 4   | `live`                            | `radius`                                                               |
| `ao.intensity`   | Strength: `pow( ao, intensity )`                    | 0 to 2     | `live`                            | `scale` (`gtao`), `intensity` (`ssao`)                                 |
| `ao.thickness`   | Depth range a sample may occlude over (`gtao`)      | 0.1 to 4   | `live`                            | `thickness`                                                            |
| `ao.multiBounce` | The tint above                                      | boolean    | `rebuild`                         |                                                                        |

`ao.radius` and `ao.intensity` are **look values**, the same on every tier that has AO, tuned once against the
reference frames with levers. The node defaults (0.25 and 0.5 world units) assume a scene measured in metres at
human scale; Botzin's bots and props are checked before those are trusted.

The pre-pass scale is at least the AO scale. When AO is the pre-pass's only consumer the pre-pass runs at the AO
scale, and the AO node reads its depth texel for texel.

### Code sketch

Written against the installed r186 API; not run.

```ts
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { ssao } from 'three/addons/tsl/display/SSAONode.js';
import {
  diffuseColor,
  Fn,
  screenUV,
  vec3,
  type ShaderNodeObject
} from 'three/tsl';
import { type Camera, type Node } from 'three/webgpu';

import type { FeatureInstance, GraphicsFeature } from './feature.ts';

/** The values a tier gives ambient occlusion. */
export type AoParams = {
  readonly intensity: number;
  readonly kind: 'gtao' | 'ssao';
  readonly radius: number;
  readonly samples: number;
  readonly scale: number;
};

/** What the feature reads: the pre-pass and whether the resolve is temporal. */
export type AoContext = {
  readonly camera: Camera;
  readonly prePassDepth: Node;
  readonly prePassNormal: Node;
  readonly temporal: boolean;
};

/** Multi-bounce approximation (Jimenez et al. 2016): keeps coloured surfaces coloured inside creases. */
const multiBounce = Fn(
  ([visibility, albedo]: [ShaderNodeObject<Node>, ShaderNodeObject<Node>]) => {
    const a = albedo.mul(2.0404).sub(0.3324);
    const b = albedo.mul(4.7951).sub(0.6417);
    const c = albedo.mul(2.7552).add(0.6903);
    const x = vec3(visibility);
    return x.max(x.mul(a).sub(b).mul(x).add(c).mul(x));
  }
);

/** Screen-space AO as a lighting input: it returns a node for the scene pass's AO context, not a stage. */
export const aoFeature = {
  apply: 'rebuild',
  create: (context: AoContext, params: AoParams) => {
    const { camera, prePassDepth, prePassNormal, temporal } = context;
    // GTAO needs accumulation to hide its slice noise; without a temporal resolve use the self-blurred sampler.
    const useGtao = params.kind === 'gtao' && temporal;
    const node = useGtao
      ? ao(prePassDepth, prePassNormal, camera)
      : ssao(prePassDepth, prePassNormal, camera);

    node.resolutionScale = params.scale;
    node.samples.value = params.samples; // GTAONode bakes this at build; the feature is created with it
    node.radius.value = params.radius;
    if (useGtao) {
      const gtao = node as ReturnType<typeof ao>;
      gtao.useTemporalFiltering = true;
      gtao.scale.value = params.intensity;
    } else {
      (node as ReturnType<typeof ssao>).intensity.value = params.intensity;
    }
    node.name = 'ao'; // the Performance tab row

    const visibility = node.getTextureNode().sample(screenUV).r;

    let disposed = false;
    return {
      /** The node the scene-pass feature multiplies with sky visibility and gives to `builtinAOContext`. */
      contribution: multiBounce(visibility, diffuseColor.rgb),
      describe: () => ({
        kind: useGtao ? 'gtao' : 'ssao',
        scale: params.scale
      }),
      dispose: () => {
        if (!disposed) node.dispose();
        disposed = true;
      },
      ownedResources: () => (disposed ? 0 : useGtao ? 1 : 2),
      update: (next: AoParams): Error | undefined => {
        node.radius.value = next.radius;
        return undefined;
      }
    } satisfies FeatureInstance<AoParams> & { readonly contribution: Node };
  },
  id: 'ao',
  seam: 'lighting'
} satisfies GraphicsFeature<AoContext, AoParams, FeatureInstance<AoParams>>;
```

Two details the sketch depends on and the first task must confirm: `diffuseColor` is readable where the AO context
is evaluated (it is a material property node, set before lighting), and `getTextureNode()` exists on `SSAONode` as
it does on `GTAONode`. If the first does not hold, the tint takes a constant mid albedo.

## As built (T-458)

Built by T-458 for AO quality `medium` (`ssao`, 8 samples), `high` (`gtao`, 16) and `ultra` (`gtao`, 32), all at half
resolution, multi-bounce on. It exists only with the Modern sky ambient (`ambientSetupOf`, real-time lighting and GI
quality above `classic`, [`global-illumination.md`](global-illumination.md#ambient-as-built-t-458)): the baked
materials have no indirect term to scale. The resolver's `gtao-needs-temporal` rule keeps `gtao` only with a temporal
resolve (TAAU, TRAA) and sets `ssao` otherwise.

- **Nodes.** r187 `ssao()` (`SSAONode.js`, `intensity`, built-in depth-aware blur) and `ao()` (`GTAONode.js`, `scale`
  as `pow( ao, scale )` at `:582`, `useTemporalFiltering` on), over the pre-pass depth and view normal (frame inputs
  `prePassDepth`, `prePassNormal`; the resolver puts the pre-pass at the AO scale), `resolutionScale` the level's.
  The controller sets up the AO node once. Its first texture reader per renderer frame draws the AO and blur after the pre-pass. Lit materials sample the target texture at screen UV, so compiling a material leaves the AO and blur pipelines intact.
- **Applied** through the `lighting` seam's `getAO` (slot `ao`), multiplied with sky visibility; three.js r187 multiplies
  the indirect diffuse only (`PhongLightingModel.indirect`, `PhysicalLightingModel.ambientOcclusion`), and the hook
  leaves transparent materials alone, as `builtinAOContext` does.
- **Multi-bounce, r187 correction.** The AO property three.js multiplies is a `float` (`PropertyNode.js:435`
  `ambientOcclusion`), so a per-channel tint cannot pass through `getAO`; the correction uses the albedo's luminance
  (Rec. 709 weights) as `rho`, which keeps a bright surface's crease from going grey-black but does not shift hue.
  Oracle addition 4 (hue) therefore does not apply as written; a hue-preserving tint needs a `getGI`-side term (T-464).
- **Levers** (`ambient` group): `aoRadius` 1 m, `aoIntensity` 1, `aoThickness` 1 m (`gtao`), all live. The node
  defaults (0.5 and 0.25 world units) were raised to 1 m: at this game's camera distances a 0.25 m radius covers about a
  pixel (the pitfall above), and the contact measure of the frame check needed the close `props` pose to show it.
- **Measured** in [`T-458`](../tasks/open/T-458-modern-ambient-and-ao.md) and the level file's cites.

## Cost

| Item                                          | Value                                                          | Source                                     |
| --------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------ |
| The reference's whole AO chain                | 0.64 to 1.02 ms at 2720x1288, RTX 3070                         | `cap-*`, frame79782, frame3532, frame11769 |
| `ao()` 16 samples, half resolution            | 2.6 ms at 1800x1200, Apple Silicon (chip not stated)           | `three-pr-33928`                           |
| `ao()` 16 samples, full resolution            | 10.2 ms, same setup                                            | `three-pr-33928`                           |
| `ssao()` against `ao()`                       | About half, at matched resolution and samples                  | `three-pr-33921`                           |
| GTAO as engineered by Intel, High, full 1080p | 0.56 ms on an RTX 2060; 2.4 ms on an Iris Xe                   | `intel-xegtao`                             |
| Memory                                        | One or two R8 targets at AO scale: under 1 MB at half of 1080p | (arithmetic)                               |

The gap between Intel's 0.56 ms and the three.js node's 2.6 ms at a quarter of the pixels is partly hardware, and
partly that the node has no depth mip chain. If AO is over budget when measured, the first remedy is fewer samples
at a smaller scale, the second is a depth mip chain as a port-side change, proposed upstream.

Budget share (proposal, [`frame.md`](frame.md)): 0.3 ms on `medium`, 0.6 ms on `high`, 0.9 ms on `ultra` (32
samples). When the optional screen-space bounce is on, it outputs AO and this feature's node is not built.

## Pitfalls

- **Dark dotted outlines at reduced resolution.** r186 takes the centre depth from the nearest of four texels but
  the normal between texels, which mismatches at silhouettes; fixed on three.js `dev` after r186
  (`three-pr-35361`). Because the pre-pass here runs at the AO's own scale, depth and normal are read at the same
  texel and the mismatch should not arise; the first task checks a silhouette against the sky by eye and by
  number. Otherwise: upgrade three, or patch.
- **Faceted terrain.** Normals reconstructed from depth are per triangle. The pre-pass provides interpolated
  vertex normals, which is why it writes them. Large terrain triangles can still self-occlude at grazing angles;
  `radius` and `thickness` are the controls.
- **Thin things.** Grass blades, weapon barrels and antennae over-darken the ground behind them, since a depth
  buffer cannot tell a thin object from a thick one. GTAO's `thickness` trades this against missed occlusion; the
  bitmask method on `ultra` handles it properly (`therrien-2023-bitmask`).
- **Alpha-tested foliage** must be cut out in the pre-pass (it is, since the pre-pass uses each material), or
  leaves occlude as solid cards.
- **First-person-scale radius on a third-person game.** The radius is in world units; at the camera distances of
  this game a 0.25 m radius is under a pixel on distant props. That is correct, not a bug: distant shade comes from
  sky visibility.
- **Sky.** Pixels at the far plane are discarded by the nodes; the sky must write far depth in the pre-pass or be
  left out of it.
- **Changing `samples` on GTAO recompiles.** It is a `rebuild` value and is not animated or swept per frame.

## Oracle additions

Beyond the shared oracles in [`frame.md`](frame.md):

1. **Ambient only.** A fixed frame with a prop on flat ground in full sun: with AO on, mean luminance of a sunlit
   patch next to the prop changes by less than a stated small amount, while a patch in the prop's shadow (ambient
   only) next to its base darkens by at least a stated ratio.
2. **No transparent occlusion.** Mean luminance of the water surface in a fixed frame is identical with AO on and
   off, within 1 LSB.
3. **Silhouette clean.** Along a bot's outline against the sky, the count of AO pixels darker than a threshold
   outside the bot's mask is zero.
4. **Tint.** On a saturated test surface in a crease, hue with the multi-bounce tint is within a stated angle of
   the unoccluded hue; without it the test fails, which shows the check bites.

## Covers

- `apps/game/src/render-kit/stack/features/ambient.ts` the screen-space AO nodes and the `getAO` contribution
- `apps/game/src/render-kit/stack/features/ambient-params.ts` what an AO quality level asks for and the AO levers
