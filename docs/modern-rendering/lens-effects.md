# Output and lens effects

> **Status:** Built (T-457), pending validation

The last part of the Modern frame: the output transform that turns the HDR scene into the displayed picture (exposure,
tone curve, grade; [ADR 0051](../adr/0051-modern-output-transform.md)), and the lens and camera settings players
choose by taste: Bloom intensity, Chromatic aberration, Lens distortion, Motion blur amount, Depth effects (depth of
field), Camera FOV and Camera shake ([`quality-tiers.md`](quality-tiers.md), "The settings"). Every one of them is
presentation: nothing here is read by the simulation, the aim maths or the HUD.

## Reasoning

- **The original has none of this.** Torque draws its frame with an identity output and no post effects (ADR 0015
  Decisions 3 and 4), so every setting's `classic` level is "off" (or the original's value for FOV and shake), and
  all-classic leaves today's graph untouched: no stage, no target, no uniform.
- **Taste, not quality.** Except Depth effects, these are taste settings: every Modern level holds the same default
  and the player moves the slider or check ([`quality-tiers.md`](quality-tiers.md), "Reasoning"). Depth effects is a
  quality dropdown because its levels differ in cost (a cheap blur, then bokeh with its blurs at a quarter and at half
  size).
- **Where each effect sits** follows the reference and the usual engine order: depth of field and motion blur work on
  the linear HDR image after the resolve (anti-aliased, at output size) and before bloom, so a blurred highlight still
  blooms; the tone curve is in `output`; the grade and the lens (distortion, chromatic aberration) are in `display`,
  on display-referred values, last of all. The HUD overlay layers of the canvas (radar, wind compass) are composited
  after the `display` slot, so no lens effect, grade or spatial AA bends the HUD, as the reference composites its UI
  after its post chain (`research/capture-water-post-aa.md`, section 6, "UI").

```text
 scene → volumetrics → godrays → resolve: [T-456 resolve: TRAA/TAAU or FSR 1 + FXAA/SMAA, RCAS] · depth of field
       · motion blur → bloom → output: exposure · saturation · tone curve · sRGB encode → display: [grade] · lens
       → canvas overlay layers (HUD) → canvas
```

Inside a slot, stages run by their `order` (`pipeline-stages.ts`), then by insertion: T-456's resolve (order 0) before
depth of field (1) and motion blur (2); the debug grade (0) before the lens (10); the debug frame view (20) last.

## The output transform

Decided by [ADR 0051](../adr/0051-modern-output-transform.md), which holds the comparison. In short:

| Step       | Modern (lighting model `realtime`)                                                   | Classic (lighting model `baked`) |
| ---------- | ------------------------------------------------------------------------------------ | -------------------------------- |
| Exposure   | a constant set on the CPU, `tone.exposure` (no automatic exposure, as the reference) | none                             |
| Saturation | mix against Rec. 709 luminance, `tone.saturation`                                    | none                             |
| Curve      | the Lottes curve shaped like the reference's (`tone.contrast`, `shoulder`, `midOut`) | `NoToneMapping`                  |
| Encode     | sRGB (`renderOutput`)                                                                | sRGB                             |
| Grade      | a 32x32x32 LUT in `display` when a map ships one; none ships yet, so no stage        | none                             |

The transform follows the lighting model, not a setting: a `realtime` frame is lit in physical units by the sun at
intensity pi and needs a curve; a `baked` frame carries the original's lightmaps, which were authored for an identity
output. So Shadow quality at `classic` keeps `NoToneMapping` whatever else is chosen, and all-classic is Classic.

## Depth of field (Depth effects)

Depth of field is disabled at every quality level. The player menu and debug levers omit it. Saved mixes still load. The following describes the retained implementation.

**The focus rule.** An artillery player reads their own bot and a target hundreds of metres away in the same look, so
one focal plane on either would blur the other. The rule keeps the **whole playfield sharp** and blurs only what never
matters for a shot: the **near foreground** between the camera and the active bot, and the **far horizon** past the
playfield, which the map's fog already fades.

- In focus: from `lens.dofNearLimit` metres in front of the camera (default 2.5, half the chase camera's 5 m
  `cameraMaxDist`, `script:base/server/player.cs:586`) to `lens.dofFarShare` of the camera's far plane (the map's
  `visibleDistance`; default 0.6), `lens.dofFarShare`.
- The blur ramps to full over `lens.dofNearRamp` metres before the near limit (1.5) and over `lens.dofFarRamp` of the
  far plane beyond the far limit (0.25).
- Focusing on the active bot (a focal plane at its distance) and on the aim point were rejected: both blur the other
  end of the shot. An autofocus on the screen centre was rejected because the centre is the sky or the far terrain half
  the time, and the focus would pump as the camera turns.

The rule is one signed distance per pixel, `s = (d - near) / nearRamp` before the band, `(d - far) / (farRamp x far)`
after it, 0 inside (`d` the view depth). The cheap level blurs by `smoothstep(0, 1, |s|)`; the bokeh levels hand
`-s` to r187's `dof()` as its view Z with focus 0 and focal length 1, so its own near and far fields follow the same
rule (`DepthOfFieldNode.js:377-381`: `CoC = smoothstep(0, focalLength, |-viewZ - focus|)`).

| Level     | `dof.kind`, `dof.scale` | Technique                                                                                                                                                                                                    |
| --------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `classic` | off                     | no stage                                                                                                                                                                                                     |
| `low`     | off                     | no stage                                                                                                                                                                                                     |
| `medium`  | `gaussian`, 0.5         | r187 `gaussianBlur()` at half resolution (`GaussianBlurNode.js:393`), mixed in by the blur factor                                                                                                            |
| `high`    | `bokeh`, 0.5            | r187 `dof()` with its four blur targets resized to a quarter of the output after each `setSize`; CoC and composite at full size; the kernel is in full-size texels (`_invSize`), so the bokeh keeps its size |
| `ultra`   | `bokeh`, 1              | r187 `dof()` as built (`DepthOfFieldNode.js:572`): CoC and composite at full size, the 64- and 16-tap blurs at half size (`setSize`, `:262-270`)                                                             |

`dof.scale` is the blur targets' size as twice their share of the output (`scale / 2`). Attempt 1 ran ultra's blurs at
full size: 2.3 ms on the sinks and 3.1 ms in the lens scene at 2560x1440, about half the wave-A all-max GPU frame, for
a bokeh of the same size; attempt 2 dropped it (before and after per pass: "Measured").

Depth comes from the scene pass's view Z (`getViewZNode()`), which r187 reads from a multisampled depth texture with
`textureLoad` when the pass has MSAA (`WGSLNodeBuilder.js:573-640`). Levers (group `lens`): the four band values
above, `lens.dofBokehScale` (the bokeh radius in output texels at full blur, 8; r187's kernel is a unit disc,
`_generateKernels`, and its example uses 10) and `lens.dofRadius` (the Gaussian's tap spacing, 1.5; sigma 4). The far
plane is read from the camera through a uniform, never `cameraFar`, which inside an effect's own quad render would be
the quad's camera.

## Motion blur (Motion blur amount)

The scene pass's MRT `velocity` (r187 `VelocityNode`, built by T-453 when Motion blur amount is above 0) holds each
pixel's NDC motion since the last frame, camera and object motion together (`VelocityNode.js:171-183`). The stage
turns it into UV motion (half, y flipped), scales it by the amount (1 = the whole frame interval, a 360 degree
shutter; 0.5 = 180 degrees), clamps its length to `lens.motionMaxLength` of the screen (0.05) and averages
`lens.motionSamples` taps (8) centred on the pixel. The blur is per frame, so it shortens as the frame rate rises. Amount 0 is no stage and no velocity attachment.

r187's `motionBlur()` (`MotionBlur.js`) was not used: it adds `numSamples` taps to the centre tap and divides by
`numSamples`, so every pixel is brightened by `(n + 1) / n` (6 % at its default 16), and it neither clamps the length
nor scales by the shutter.

**Screen-anchored draws (T-457 attempt 2).** The world-space HUD drawn inside the scene pass (the bots' name tags,
sprites; the health bars, a mesh placed at the camera by its own vertex node) is positioned by vertex nodes that
`VelocityNode` does not follow (it projects `positionLocal` through the model matrices), so those draws wrote wrong
velocity even on a still frame, and motion blur smeared a name tag into an opaque box and lost its health bar (the
wave-A validator). While the scene pass writes MRT `velocity`, every such material carries a material MRT override
`velocity = vec4(0, 0, 0, alpha)` (`features/hud-velocity.ts`, registered by `hud/nameplate.ts` and
`hud/world-labels.ts`; `NodeMaterial.mrtNode` merged over the pass's MRT, r187 `NodeMaterial.js:559-580`): under the
draw's alpha blending the covered pixels end at zero motion and stay sharp, and transparent parts keep what was drawn
behind them. With no velocity attachment (Classic) no material carries it. A new screen-anchored draw in the scene pass
registers with `markScreenAnchored`.

## Chromatic aberration and lens distortion

One `display` stage, `lens`, does both in one full-screen pass over the encoded image (one render target):

- **Distortion**: a radial (Brown) barrel, `uv = c + d (1 + k r^2) / (1 + k / 2)` with `d` the offset from the centre
  and `r^2 = |d|^2`; the division keeps the corners on the corners, so no border shows. `k` is `lens.distortion`
  (0.06).
- **Aberration**: red samples at the distorted offset, green at `1 - a r^2` of it and blue at `1 - 2 a r^2`, so the
  centre is clean, the fringe grows toward the corners and no channel samples outside the frame. `a` is
  `lens.aberration` (0.002: about 6 px of red-blue split at the corners of a 2560x1440 frame).

r187's `chromaticAberration()` (`ChromaticAberrationNode.js`) was not used: it scales every channel away from the
centre by a fixed step (`scale` 1.1) besides the strength, so the green channel moves too and the frame zooms, and a
second stage for distortion would cost a second render target.

## Camera FOV and Camera shake

- **Camera FOV** (`camera.horizontalFov`, 70 to 110, classic 90) replaces the original's 90 degree horizontal field of
  view (`MATCH_HORIZONTAL_FOV`, `bin:0x56d73a`) wherever the match and the validation scenes apply it
  (`renderer/camera-taste.ts`). The first-person zoom keeps the original's own FOV (the zoom is a game rule). The
  projection is the camera's only: the simulation's camera, aim and trajectory never read it.
- **Camera shake** (`camera.shakeScale`, 0 to 1, classic 1) multiplies the port of the original's explosion shake
  (T-150, `render-kit/effects/camera-shake.ts`, applied in `scenes/match/singlecannon-effects.ts`), which shakes only
  the first-person camera as the original does; 0 leaves the camera still (the shake still starts, so the effects'
  random draws are the same at every value). The developer lever `effects.shakeScale` stays a separate multiplier.

## Bloom intensity

Built by T-132: the slider is selective bloom's `strength`, and 0 is no stage and no MRT `emissive`. T-457 measured it
and found that it drew the whole scene twice per frame: the scene pass updates per `renderer.render` (`RENDER`, for
same-frame readbacks; `specs/game/shell.md`), and bloom's own quad renders read the pass's `emissive` texture. The
pass now draws once after each pipeline render (`scene-pass.ts` `markFresh`), for every reader; it replaced T-456's
switch of the pass to `FRAME` for the temporal resolves at the merge, which a same-frame readback could not use: bloom on went from 2 scene draws and 33
draw calls per frame to 1 and 23, and the bokeh depth of field from 4 to 1 (lens scene, 1280x720).

### Bloom as an accent (T-517)

The owner (2026-11-29) called the bloom exaggerated. Bloom is now an accent on hot cores, never a wash; every value is
a Modern look value, nothing here is a fact about the original. `bloom.ts` keeps three.js r187 `BloomNode` (its
targets, `BLOOM_TARGETS` and its `dispose`) and changes what it adds through the node's public hooks:

- **Bright pass** (`highPassFn`): it runs once per half-resolution texel, so it reads the four full-resolution texels
  under it (the input re-sampled through `isolate` and a `getUV` context, r187 `BumpMapNode`'s pattern) and averages
  them with Karis weights `1 / (1 + luminance)`, so a lone spark cannot flicker into a blob. A soft knee (Jimenez 2014,
  quadratic) then passes `max(soft, luminance - threshold) / luminance` of the colour, with the knee's half width
  `BLOOM_KNEE_SHARE` 0.5 of `bloom.threshold`.
- **Mip weights** (`bloomMipWeights`, written into `bloomTintColors` with the node's own radius at 0 so its fixed
  factors divide out): mip `i` weighs `bloom.radius^i`, normalised to sum 1. r187 sums its five mips unnormalised, three
  times the bright pass's energy at its radius 0.5, the widest mip (1/32 resolution) as strong as the finest.
- **Defaults** (`bloom-params.ts`, mirrored by `presets/modern.json`): `threshold` 0.9 (linear; the Modern output,
  Khronos PBR Neutral at exposure 0.85, starts compressing near there), `radius` 0.3 (about 70 % of the glow in the
  finest mip), `strength` 0.5. The stage adds the glow's colour only; the scene's alpha is kept.
- **Bloom intensity** scales `strength` around that default (`resolve-settings.ts`: intensity times the preset's
  strength), so 1 is the default at every level, `low` to `ultra`, and 2 is twice it.

## Parameters per level

| Setting              | `classic` | `low` to `ultra`                      | Built (T-457) |
| -------------------- | --------- | ------------------------------------- | ------------- |
| Bloom intensity      | 0         | 1 (taste)                             | every value   |
| Chromatic aberration | off       | off (taste)                           | every value   |
| Lens distortion      | off       | off (taste)                           | every value   |
| Motion blur amount   | 0         | 0 (taste)                             | every value   |
| Depth effects        | off       | off; gaussian 0.5; bokeh 0.5; bokeh 1 | every level   |
| Camera FOV           | 90        | 90 (taste)                            | every value   |
| Camera shake         | 1         | 1 (taste)                             | every value   |

The look values (focus band, ramps, aberration and distortion strength, motion-blur samples and clamp, tone shape and
exposure) are levers of the `lens` and `tone` groups, never levels.

## Cost

Measured by T-457 on the host (RTX 3070, 2560x1440, the `lens` feature scene), on minus off, from the perf snapshot's
per-pass GPU times; the values are written back into the level files' `cite`. See "Measured" below.

## Oracle

1. Bun tests: `lens-setup.test.ts` (what each resolved mix builds, all-classic builds nothing),
   `pipeline-lens.test.ts` (stages, order, describe and resources; all-classic leaves the description and the graph
   unchanged; a level change disposes what it replaces; on and off three times returns to baseline),
   `pipeline-stages.test.ts` (in-slot order), `camera-taste.test.ts`, `e2e/modern-lens-frames.test.ts` (the frame
   measures).
2. One narrow real-GPU smoke: `e2e/modern.ts --scenes feature:lens` with the `lens` variants, frames viewed, one
   numeric property per effect from `e2e/modern-lens-frames.ts`, on-minus-off GPU ms per level; the exact thresholds
   are in T-457's oracle.

## Measured

T-457, `work/t-457/final/feature-lens/` (frames viewed; `lens-report.json`, `variants.json`), against the `off` variant.
Sharpness is the mean of the steepest 2 % of luma gradients in a region (`e2e/modern-lens-frames.ts`).

| Effect               | Frame property                                     | Value                                  |
| -------------------- | -------------------------------------------------- | -------------------------------------- |
| Depth of field       | sharpness near / focus / far, medium               | 0.04 / 1.00 / 0.10                     |
|                      | high (bokeh, half)                                 | 0.10 / 1.00 / 0.16                     |
|                      | ultra (bokeh, full)                                | 0.12 / 1.00 / 0.19                     |
| Motion blur (1)      | smeared share of the block (off 0.02); focus board | 0.29; 1.00                             |
| Chromatic aberration | red-blue split at the bottom-right corner (off 0)  | 4 px                                   |
| Lens distortion      | best scale at the centre / the right edge          | 0.946 (1/1.06 = 0.943) / 0.982 (0.986) |
| Camera FOV 70        | best scale at the centre                           | 0.700 (tan 35 / tan 45 = 0.700)        |
| Bloom (1)            | halo luma above the spheres                        | +48                                    |

GPU, own passes on minus off at 2560x1440 (one 120-frame Inspector window each, on a shared desktop: about
+-0.3 ms): bloom 0.37 ms; depth of field 0.70 (medium), 1.57 (high), 2.46 ms (ultra: the two 64-tap blurs at full
size are 2 ms of it); motion blur about 1.1 ms in the final quad; the lens stage 0.5 to 1.0 ms (its copy and its quad);
the tone curve below the noise. The scene pass runs once per frame in every variant (it ran twice with bloom and four
times with the bokeh depth of field before `markFresh`).

**Attempt 2 (after the wave-A validator).** Depth of field, own passes (`DoF [...]` plus its CoC Gaussian) at
2560x1440 in the lens scene, before and after (`work/t-457/final/`, `work/t-457/a2-lens2/`): medium 0.70 to 0.37 ms
(unchanged technique; the difference is noise); high 1.57 + about 0.6 ms (CoC blur, not counted in attempt 1) to
0.52 ms; ultra 2.46 + about 0.6 ms to 0.67 ms. The blur targets went to `scale / 2` of the output (half at ultra, a
quarter at high) and the CoC blur to the size of the target it fills. The world_4 sink with real-time lighting, bloom
and motion blur (`work/t-457/a2-world4/`): lava orange and yellow, the explosion and the glow spheres white-hot with a
warm halo (sRGB 255, 255, 255 at their centres), the name tag and health bar intact.

Known limits, left to the closing phase (T-466) or a later look pass: the cheap depth of field bleeds a bright in-focus object's blur into a blurred background
(a halo around the glowing spheres; it mixes one whole-frame blur); motion blur's 8 even taps show as ghost copies at
long blurs (no per-pixel jitter yet); every number here is from the feature scene, none from a match.

### The sky in the bokeh (T-450 fix wave, 2026-11-21)

r187's bokeh gathered the sky's bright cloud patches into its kernel's shape at full CoC: world_4's clouds drew as pills
at Depth effects `ultra` (`work/t-450/validator-final/w4-sky.png`). The sky and clouds are at infinity, the cleared
depth: from 98 % to 99.5 % of the far plane a pixel leaves the bokeh (its band, the CoC, goes to 0) and takes a
quarter-size Gaussian instead, mixed in by the band's blur factor (`lens.ts` `SKY_DEPTH_SHARE`). The clouds stay soft and
shapeless (`work/t-450/fix-a/w3-w4-dof2-sky.png`); about 0.3 GPU ms at 2560x1440.

## Covers

- `apps/game/src/render-kit/stack/lens-setup.ts`
- `apps/game/src/render-kit/stack/features/lens.ts`
- `apps/game/src/render-kit/stack/features/lens-params.ts`
- `apps/game/src/render-kit/stack/features/output-transform.ts`
- `apps/game/src/render-kit/stack/features/hud-velocity.ts`
- `apps/game/src/renderer/camera-taste.ts`
- `apps/game/src/scenes/match/validation/features/lens.ts`
- `apps/game/e2e/modern-lens-frames.ts`
- `apps/game/src/render-kit/stack/features/scene-pass.ts` one scene draw per pipeline render (`markFresh`)
- `apps/game/src/render-kit/stack/features/bloom.ts` the bright pass, the normalised mip weights (T-517)
- `apps/game/src/render-kit/stack/features/bloom-params.ts` the `bloom` lever group
