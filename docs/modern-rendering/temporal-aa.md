# Anti-aliasing, temporal accumulation and upscaling

> **Status:** Planned

How the Modern frame removes aliasing, where it accumulates over time, and how a frame rendered below output size is
brought up to it. Dynamic resolution, which decides the render size, is on
[`dynamic-resolution.md`](dynamic-resolution.md). Tier values are in [`quality-tiers.md`](quality-tiers.md).

## Reasoning

**Temporal anti-aliasing is not only an anti-aliasing choice here.** It is the denoiser that several other features
assume. In three.js r186, GTAO's temporal mode, SSGI, contact shadows and the jittered volumetric march all rotate
their sampling pattern each frame and state that they need `TRAANode` to average the result (`three-gtao`
`GTAONode.js:161-169`, `three-ssgi` `SSGINode.js:181-190`, `three-sss` `SSSNode.js:8`, `three-volume-traa`). With
it, each of those effects can take a quarter of the samples. Without it, each needs its own spatial blur.

**It is also a cost and a look.** It blurs fine painted texture detail unless sharpened, it ghosts behind fast
objects, and in three.js it cannot be combined with MSAA (`three-traa` `TRAANode.js:18`). The reference frames use no
temporal accumulation at all ([`reference-frame.md`](reference-frame.md), "The frame, in order" (steps 22 and 23)): their
effects carry their own spatial filters, and the image is crisp.

So the spec keeps both families and lets the tier choose:

| Family       | Scene pass | Screen-space effects are denoised by | Tiers           | Closest to                              |
| ------------ | ---------- | ------------------------------------ | --------------- | --------------------------------------- |
| **Spatial**  | 4x MSAA    | Their own blur passes                | `low`, `medium` | The reference frames, and Classic       |
| **Temporal** | No MSAA    | The temporal resolve                 | `high`, `ultra` | The engines the effect papers come from |

A feature that has a temporal mode reads which family is active and configures itself; it never owns a history
buffer of its own for anti-aliasing purposes. The one exception is the fog volume, whose history is a 3D texture the
screen-space resolve cannot filter ([`volumetrics.md`](volumetrics.md)).

## What temporal anti-aliasing does

The algorithm, from `karis-2014-taa`, `salvi-2016-vc`, `playdead-temporal` and the survey `yang-2020-taa-survey`, in the order the shader
runs it:

1. **Jitter.** Each frame the projection is offset by a sub-pixel amount from a low-discrepancy sequence, so over
   several frames each pixel is sampled at many positions. Halton(2,3) is the usual sequence; 8 to 16 samples is
   typical for native-resolution TAA (`yang-2020-taa-survey`).
2. **Reproject.** For each pixel, find where its surface was last frame from the velocity buffer, and read the
   history there. Take the velocity of the nearest depth in a 3x3 neighbourhood so a moving silhouette keeps its
   anti-aliased edge (`karis-2014-taa`).
3. **Rectify.** History may be stale: something moved in front, or lighting changed. Build the colour range of the
   current 3x3 neighbourhood and pull the history sample into it. Clipping toward the neighbourhood mean ghosts
   less than clamping (`karis-2014-taa`); a box of the mean plus or minus `gamma` standard deviations, with `gamma`
   about 1, is tighter than the min and max (`salvi-2016-vc`).
4. **Reject.** Drop the history where the reprojected point was off screen or its depth disagrees (disocclusion).
5. **Blend.** `out = mix( history, current, alpha )`, with `alpha` about 0.05 to 0.1, weighted by inverse
   luminance so one very bright sample does not flicker (`karis-2014-taa`).

It runs in linear HDR **before** bloom and the tone curve, so they receive a stable image (`karis-2014-taa`).

**Temporal upscaling** is the same loop with the scene rendered smaller than the history. Each low-resolution
sample lands at a different sub-pixel position of the output grid each frame, so the accumulated history has more
detail than any one frame. It needs a longer jitter sequence as the ratio grows (FSR 2 asks for `8 x ratio^2`
phases: 18 at 1.5x, 32 at 2x, `fsr2-readme`) and a negative texture mip bias of about `log2( scale ) - 1` so
textures are sampled at output sharpness (`yang-2020-taa-survey`, `fsr2-readme`).

**Spatial upscaling** (FSR 1) works on one frame: an edge-adaptive 12-tap resample followed by a 5-tap contrast
sharpen. It adds no detail and needs an input that is already anti-aliased (`three-fsr1`, `fsr1`). The reference
frames use this family ([`reference-frame.md`](reference-frame.md), "The frame, in order" (steps 22 and 23)).

## What three.js r186 gives

| Node                                      | What it is in r186                                                                                                                                                                                          | Limits to design around                                                                                                                                                                                                                              |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `traa( beauty, depth, velocity, camera )` | 32-entry Halton(2,3) jitter through `camera.setViewOffset`; 3x3 closest depth; variance clip; current weight from 0.05; 21 texture fetches per pixel; half-float history and resolve targets (`three-traa`) | "MSAA must be disabled" (`TRAANode.js:18`). Its four tunables are baked at build, so changing one is a `rebuild`. History is re-seeded on any size change. It clears any view offset the app set on the camera                                       |
| `taau( beauty, depth, velocity, camera )` | The same loop with inputs at the scaled pass size and history at output size; 9-tap reconstruction; current weight 0.025; 22 fetches per **output** pixel (`three-taau`)                                    | MSAA off. The caller lowers the scene pass with `setResolutionScale`. Always 32 jitter phases. Its maintainers report more flicker than TRAA (`three-issue-33359`). History survives input-size changes by code reading only (`HYPOTHESIS`, not run) |
| `fsr1( node, sharpness, denoise )`        | EASU + RCAS, two passes (`three-fsr1`)                                                                                                                                                                      | Needs an anti-aliased input                                                                                                                                                                                                                          |
| `sharpen( node, sharpness )`              | RCAS alone (`three-sharpen`)                                                                                                                                                                                | Meant to follow a temporal resolve                                                                                                                                                                                                                   |
| `fxaa( node )`, `smaa( node )`            | Post anti-aliasing on a display-referred image                                                                                                                                                              | Run after the output transform (`three-pipeline` `RenderPipeline.js:57-75`)                                                                                                                                                                          |
| `velocity`                                | MRT output, an **NDC-space** delta, range -2 to 2, not a UV delta (`three-velocity` `VelocityNode.js:164-180`)                                                                                              | Reports near r186 of wrong velocity for `BatchedMesh` and for skinned meshes that share a material (`three-issue-34095`, `three-issue-34974`, titles only)                                                                                           |
| Per-pass MSAA                             | `pass( scene, camera, { samples } )` (`three-pass` `PassNode.js:800`)                                                                                                                                       | `renderer.samples` itself is fixed at construction                                                                                                                                                                                                   |

Not in r186: FSR 2 or 3, any vendor upscaler, a mip-bias helper, a blue-noise texture
([`research/threejs-r186-inventory.md`](research/threejs-r186-inventory.md), 4.9 and 15). A vendor upscaler (DLSS,
XeSS) is a native library and is not reachable from a web page at all. That was checked again on 2026-11-17 for
DLSS, FSR 3 and FSR 4 ([`research/upscalers-dlss-fsr.md`](research/upscalers-dlss-fsr.md)): DLSS and FSR 4 stay out
of reach of a page (`amd-fsr-sdk`, `heise-fsr41`), the "DLSS 5 in a browser" demo is not an upscaler
(`opendlss-nr`), and the analytic FSR 3.1 upscaler is portable in principle (`amd-fsr3-upscaler`, `wgpu-ffx`). A
better upscaler for the dynamic-resolution image is the last item of the roadmap, after the whole Modern preset
([`roadmap.md`](roadmap.md), "After the Modern preset").

## Specification

### Modes

`features.aa.kind` (extends the enum in `packages/graphics-presets/schema/preset.schema.json`):

| `kind` | Scene pass samples | Resolve stage | Display stage        | Upscale when render scale is below 1 |
| ------ | ------------------ | ------------- | -------------------- | ------------------------------------ |
| `msaa` | 4                  | none          | none                 | `fsr1` (the input is anti-aliased)   |
| `fxaa` | 0                  | none          | `fxaa`               | bilinear, then `fxaa` at output size |
| `traa` | 0                  | `traa`        | `sharpen` (optional) | not allowed: switch to `taau`        |
| `taau` | 0                  | `taau`        | `sharpen`            | built in                             |

Rules:

- `traa` with a render scale below 1 is refused by the preset validator, and so is `taau` with MSAA. The resolver
  turns `traa` into `taau` when dynamic resolution is switched on, because TRAA restarts its history on every size
  change and would flash un-anti-aliased frames (`three-traa` `TRAANode.js:389-399`).
- The **temporal family** is `traa` or `taau`. Other features read one derived flag, `temporal`, never the kind.

### Parameters

| Parameter              | Meaning                                                    | Range                          | Apply     | Notes                                                                                                |
| ---------------------- | ---------------------------------------------------------- | ------------------------------ | --------- | ---------------------------------------------------------------------------------------------------- |
| `aa.kind`              | The mode above                                             | `msaa`, `fxaa`, `traa`, `taau` | `rebuild` | Changes the scene pass's sample count, so a new `pass()` (ADR 0018 Decision 1.4)                     |
| `aa.sharpness`         | RCAS strength; 0 is strongest, 2 is none (`three-sharpen`) | 0 to 2                         | `live`    | Off when absent                                                                                      |
| `aa.currentWeight`     | Minimum share of the current frame in the blend            | 0.025 to 0.2                   | `rebuild` | `taau` only (`currentFrameWeight`); `traa` fixes it at 0.05 in r186 (`three-traa` `TRAANode.js:576`) |
| `aa.maxVelocityPixels` | Screen speed at which history weight reaches zero          | 32 to 256                      | `rebuild` | Baked in the node. Projectiles are the fast case                                                     |
| `aa.mipBias`           | Texture LOD bias for scene materials                       | -2 to 0                        | `live`    | The app applies it; three.js does not (`three-taau`)                                                 |

### What must change elsewhere when the family is temporal

1. **Velocity for everything that moves.** The scene pass's MRT gains `velocity`. Skinned bots, instanced or batched
   props, the animated water surface and vertex-animated foliage each need a velocity test of their own, because of
   the reports above. Anything with wrong velocity ghosts. (`heckel-motion-2026` shows the hand-built form of such a
   buffer, screen-space motion in two channels of an off-screen target, and what consumes it besides anti-aliasing:
   motion blur, which breaks into a wagon-wheel pattern once an object moves too far between samples.)
2. **Things without velocity.** Particles, the sun flare and other alpha-blended sprites have no meaningful single
   velocity ("translucency is a poor fit for temporal", `karis-2014-taa`). They stay in the scene pass and rely on the
   variance clip, which is what Unreal does for most of them. If a specific effect smears (thin projectile trails
   are the likely one), it moves to a pass drawn after the resolve, compositing against the resolved depth. That is a
   per-effect decision made from a frame, not a blanket rule.
3. **World-space HUD elements** (nameplates, damage numbers, the aim marker) are drawn **after** the resolve.
   High-contrast small sprites shimmer under the variance clip; the three.js maintainers give the same advice
   (`three-issue-34825`). The DOM HUD is unaffected.
4. **Jitter ownership.** Only one node may own the camera jitter in a pipeline (`renderPipelineState.viewOffsetOwner`,
   `three-pipeline` `RenderPipeline.js:181-188`). The resolve feature is built first and owns it; any feature that
   uses `TemporalReprojectNode` is built after it.
5. **The dev camera.** `traa` clears `camera.setViewOffset` state each frame. Nothing in the port may rely on a view
   offset of its own while the temporal family is active.
6. **Mip bias.** Applied through one shared uniform on the scene materials' texture nodes, not per texture object,
   so that a scale change is a `live` update.

### Code sketch

Written against the installed r186 API; not run.

```ts
import { fsr1 } from 'three/addons/tsl/display/FSR1Node.js';
import { sharpen } from 'three/addons/tsl/display/SharpenNode.js';
import { taau } from 'three/addons/tsl/display/TAAUNode.js';
import { traa } from 'three/addons/tsl/display/TRAANode.js';
import { type Node } from 'three/webgpu';

import type { FeatureInstance, GraphicsFeature } from './feature.ts';

/** The values a tier gives the resolve. */
export type ResolveParams = {
  readonly currentWeight: number;
  readonly kind: 'fxaa' | 'msaa' | 'taau' | 'traa';
  readonly maxVelocityPixels: number;
  readonly sharpness: number | undefined;
};

/** The resolve stage: temporal AA or temporal upscale in linear HDR, between light shafts and bloom. */
export const resolveFeature = {
  apply: 'rebuild',
  create: (context: ResolveContext, params: ResolveParams) => {
    const { camera, scenePass } = context;
    const color = scenePass.getTextureNode('output');
    const depth = scenePass.getTextureNode('depth');
    const motion = scenePass.getTextureNode('velocity');

    // Both nodes own a history target and a resolve target at output size.
    const node =
      params.kind === 'taau'
        ? taau(color, depth, motion, camera)
        : traa(color, depth, motion, camera);
    // Baked at build time in r186, so these are set before the node is first used.
    node.maxVelocityLength = params.maxVelocityPixels;
    if (params.kind === 'taau') node.currentFrameWeight = params.currentWeight;
    node.name = 'resolve';

    let disposed = false;
    return {
      describe: () => ({ history: 'output size', kind: params.kind }),
      dispose: () => {
        if (!disposed) node.dispose();
        disposed = true;
      },
      ownedResources: () => (disposed ? 0 : params.kind === 'taau' ? 3 : 2),
      stage: {
        // `previous` is the scene colour with light shafts added; the node reads the pass textures itself,
        // so the shafts are added after the resolve when they are on (see volumetrics.md).
        build: (): Node => node,
        enabled: true,
        id: 'resolve',
        slot: 'resolve' as const
      },
      update: (): Error | undefined =>
        new Error('resolve values are baked: a change is a rebuild')
    } satisfies FeatureInstance<ResolveParams>;
  },
  id: 'resolve',
  seam: 'stage'
} satisfies GraphicsFeature<
  ResolveContext,
  ResolveParams,
  FeatureInstance<ResolveParams>
>;

/** The spatial path: FSR 1 after an MSAA scene pass rendered below output size; RCAS after a temporal resolve. */
export const upscaleStage = (
  input: Node,
  sharpness: number,
  temporal: boolean
) => (temporal ? sharpen(input, sharpness) : fsr1(input, sharpness, false));
```

One wiring detail the sketch makes visible: `traa` and `taau` take the scene pass's own textures, not the previous
stage's colour. A stage that modifies the scene colour before the resolve (light shafts) would therefore be
bypassed. Light shafts are low-frequency and blurred, so they are added **after** the resolve when the family is
temporal; [`volumetrics.md`](volumetrics.md) says the same from its side.

## Cost

| Item                               | Source                                                                                                      |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| TRAA, 21 fetches per pixel         | Read from the node (`three-traa`); no published milliseconds for the three.js node                          |
| TAA on a console                   | 0.8 to 1.0 ms at 1080p on PS4 (`jimenez-2017-dyn-taa`)                                                      |
| FSR 2 (for scale, not available)   | 1.1 to 2.0 ms on mid-range desktop GPUs at 1080p to 4K (`fsr2-readme`)                                      |
| Upscale + sharpen in the reference | [`reference-frame.md`](reference-frame.md), "Cost by feature"                                               |
| Memory                             | TRAA: two half-float RGBA targets and a depth at output size. At 1920x1080 that is about 37 MB (arithmetic) |

Budget share (proposal, [`frame.md`](frame.md), "GPU budget"): 0.5 ms on `high`, 0.7 ms on `ultra` including the
sharpen pass. The implementing task measures on minus off and replaces these.

## Pitfalls

- **MSAA left on.** With MSAA on, TRAA's depth copy fails, every pixel counts as disoccluded, and the output is the
  raw jittered frame, with no error unless WebGPU validation is on (`three-issue-33314`). The validator rule above
  exists for this.
- **Ghosting.** "If the camera or an object moves, there is a ghosting/smearing artifact"; "I've implemented just a
  basic feature set" (`three-issue-31892`, open). Expect to tune `maxVelocityPixels` for projectiles, and to keep
  the option of the spatial family on every tier.
- **Explosions and flashes.** A light that appears for a few frames is history the clip cannot predict. The variance
  clip handles the lit surfaces; any effect with its own long history (the fog volume) must not take short-lived
  lights ([`volumetrics.md`](volumetrics.md)).
- **Upscale flicker.** Above 2x per axis the 32-phase jitter is too short (`fsr2-readme`, `three-forum-tu`). The
  render-scale floor for `taau` is therefore 0.5.
- **Static camera.** An artillery game holds the camera still while aiming. A still image under TAA converges to a
  supersampled one, which is the best case; sharpening artefacts are most visible here, so judge `sharpness` on a
  still frame.

## Oracle additions

Beyond the shared oracles in [`frame.md`](frame.md):

1. **Convergence.** Camera and scene static, manual clock, 32 frames: the difference between frame 32 and frame 64
   is at most 1 LSB on every pixel. A resolve that never settles fails.
2. **Edge quality.** On a fixed frame with a high-contrast silhouette (a bot against the sky), the count of pixels
   whose luminance step to a 4-neighbour exceeds a threshold is lower with the resolve on than off, and within a
   stated margin of a 16x supersampled reference rendered with `ssaaPass`.
3. **Velocity coverage.** For each moving kind (skinned bot, projectile, water), a test frame with the camera still
   and the object moving: mean velocity magnitude inside the object's mask is non-zero and its direction matches
   the object's screen motion.
4. **Validator.** `traa` with MSAA, `taau` with MSAA, and `traa` with a render scale below 1 are each rejected with
   an error value.
