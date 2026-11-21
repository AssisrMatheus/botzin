# Anti-aliasing, temporal accumulation and upscaling

> **Status:** Built (T-456): the Anti-aliasing levels, RCAS, FSR 1 and TAAU; see "As built (T-456)". Velocity
> coverage per moving kind and the convergence oracle are not run yet (T-456, unverified list)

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

Written against the r186 API before T-456 and not run; the code as built differs ("As built (T-456)" below).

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

## As built (T-456)

Checked against the installed three.js r187 (`apps/game/node_modules/three`). Code: `render-kit/stack/resolve-setup.ts`
(pure), `features/resolve.ts` (the nodes), `pipeline.ts` `setResolve`, `graphics-settings.ts` (applies it in the same
transaction as the features and the frame backbone).

- **What each level builds** (the level files in `packages/graphics-presets/presets/settings/antiAliasing.json`):

  | Level     | Scene pass | `resolve` slot                           | Notes                                                                                                              |
  | --------- | ---------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
  | `classic` | MSAA 4     | nothing                                  | today's graph, description and frame                                                                               |
  | `low`     | MSAA 4     | FSR 1 (EASU from the scaled image, RCAS) | at Target resolution 0.77                                                                                          |
  | `medium`  | MSAA 4     | FSR 1, then SMAA at output size          | SMAA after the upscale: r187 `SMAANode` sizes itself from the drawing buffer, so it cannot run on the scaled image |
  | `high`    | 0 samples  | TAAU (history at output size), then RCAS | MRT velocity from the frame backbone                                                                               |
  | `ultra`   | 0 samples  | TRAA, then RCAS                          | becomes TAAU below output size (below)                                                                             |

  `fxaa` is accepted by `aa.kind` and built the same way as `smaa` (no level uses it).

- **The slot, not `display`.** The post filters and RCAS run in the `resolve` slot, before bloom and the `output` stage,
  because the `output` stage composites the HUD overlay layers (radar, wind compass): in `display` they would be
  filtered, upscaled and sharpened, which the reference frame never does to its UI
  ([`research/capture-water-post-aa.md`](research/capture-water-post-aa.md), "UI is never up-scaled or sharpened"). The
  display-referred filters get a display-like image through a reversible tone map, `c / (1 + max(c))` then the sRGB
  curve, inverted after them (`t / (1 - max(t))`), so bloom and the tone curve still receive linear HDR and no value is
  clamped.
- **Samples change in place.** The scene pass keeps its MRT nodes and its render objects; `setSamples` writes
  `options.samples` and the target's `samples` and disposes the target, and the additive particle pass that shares its
  depth texture follows (r187 `PassNode.js:841` reads `options.samples` in `setup`; `Textures.js` `updateRenderTarget`
  reallocates on a sample-count change).
- **Jitter** is owned by the TRAA or TAAU node through the pipeline (`RenderPipeline.js:184` `viewOffsetOwner`,
  `OnBeforeRenderPipeline` / `OnAfterRenderPipeline`): only the pipeline's render sees the jittered camera. The
  simulation never reads the camera, the HUD overlay layers are drawn into their own textures before the pipeline
  renders (`hud.render`, then `pipeline.render()` in `scenes/match/frame.ts`), and nothing in `src/` sets a view offset.
- **TRAA below output size** becomes TAAU in the resolver: `traa-with-dynamic-resolution` for Auto and
  `traa-with-render-scale` for a Fixed Target resolution below 1 (`packages/graphics-presets/src/rules.ts`, each with
  a report entry). `pipeline.setResolve` still refuses TRAA below output size and a temporal kind with MSAA with an
  error value (oracle addition 4).
- **Resample sharpness** (`aa.sharpness`, 0 to 1) is RCAS's linear constant (`con` in r187 `SharpenNode.js:199` and
  `FSR1Node.js:386`, `con = exp2(-stops)`): 0 is no sharpening, 1 the strongest. The conversion is
  `stops = -log2(aa.sharpness)` (`rcasStops`; 0 means no pass). It is a uniform, so the slider is live. The reference
  runs RCAS at 0.2 stops after its FSR 1 upscale, a constant of 0.8706
  ([`research/capture-water-post-aa.md`](research/capture-water-post-aa.md), p96), so `low` and `medium`, which
  upscale with FSR 1 like the reference, take 0.87; `high` and `ultra` keep 0.87 so the levels stay monotonic
  (owner answer through the orchestrator, 2026-11-20).
- **The temporal tunables** are levers in the group `resolve` (`resolve.maxVelocityPixels`, `resolve.currentWeight`);
  a change rebuilds the stage (they are baked in r187).
- **One scene draw per frame.** The scene pass updates once per render call (`RENDER`, for a same-frame readback;
  `specs/game/shell.md`). A temporal node builds the scene pass's textures into every material that reads its result
  (r187 `TRAANode.js:420-424`), so the first smoke drew the scene twice per frame (Inspector: `scene` 1.95 to 2.00
  calls per frame) and the second draw saw `VelocityNode`'s previous matrices equal to the current ones. With the
  temporal family the additive pass updates once per frame (`FRAME`); Classic keeps `RENDER`. The scene pass draws
  once per pipeline render for every reader (`scene-pass.ts` `markFresh`, T-457 at the merge; it replaced the switch of
  the scene pass to `FRAME` here, and keeps the same-frame readback).
- **Every texture the stage reads is its own** (T-456 attempt 2): r187's display nodes free their own targets on
  `dispose` but not the `RTTNode` that `convertToTexture` made of a non-texture input (`SharpenNode.js:260-268`), which
  left one render target with a depth attachment (44.2 MB at 2560x1440) per TRAA round trip. The stage makes those
  textures itself, colour only, and frees them with the stage (`features/resolve.test.ts`).
- **History survives a graph rebuild** that keeps the stage's input (the nodes are cached on it), so toggling bloom
  does not restart TAA; a new input (another stage before the slot) builds new nodes.
- **Velocity** is the frame backbone's MRT `velocity` (T-453), derived by the resolver for the temporal family. Per
  moving kind, by r187 code reading: rigid objects and the camera through `VelocityNode`'s previous matrices;
  three.js skinned meshes through `positionPrevious` (`Skinning.js`); the additive particles are in their own pass with
  no velocity and rely on the variance clip, as "Things without velocity" says. None of it is measured yet.

r187 corrections to the table above: the TRAA minimum current weight is at `TRAANode.js:544` (not `:576`); the history
restart at `TRAANode.js:366-375` (not `:389-399`); TAAU keeps its output-size history across input-size changes (read
in `TAAUNode.js:400-421`: it restarts only when the drawing buffer changes), so the `HYPOTHESIS` in its row is settled
by code reading; `Renderer.resolveTimestampsAsync` is at `Renderer.js:3369`.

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

Measured (T-456, `?feature=resolve` front pose, 2560x1440, RTX 3070, p50 GPU frame on minus all-classic; the light
scene keeps the GPU at low clocks, so these are indicative until the all-max run of T-466): `low` +1.34 ms (FSR 1 EASU
0.73, RCAS 0.22), `medium` +1.21 ms (SMAA 0.55, EASU 0.37), `high` +0.32 ms (TAAU 0.28, RCAS 0.07, and the scene pass
without MSAA 0.06 against 0.17), `ultra` +0.82 ms (TRAA 0.46, RCAS 0.15). Run: `work/t-456/smoke2` of the phase worktree.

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

Beyond the shared oracles in [`frame.md`](frame.md) (T-456 ran 2 as the edge measure without the supersampled
reference, and 4 as unit tests; 1 and 3 are open):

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

## Covers

- `apps/game/src/render-kit/stack/resolve-setup.ts` the resolve setup of a settings mix, the RCAS amount, the render-scale modes
- `apps/game/src/render-kit/stack/features/resolve.ts` the `resolve` stage
- `apps/game/src/render-kit/stack/features/scene-pass.ts` `setSamples`
