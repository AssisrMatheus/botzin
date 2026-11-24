// The lens group (T-457, INV-LEVERS-001): the look values of the Modern lens effects that the graphics settings switch on
// (Depth effects, Motion blur amount, Chromatic aberration, Lens distortion). None is an original value (the original
// has no post effects, ADR 0015 Decisions 3 and 4) and none is a quality level: the settings choose whether and how well
// an effect runs, these how it looks. Every value is read live by a uniform, so a change never rebuilds the graph.
// Pure data: `@botzin/levers/schema` is allowed in production.
// spec: docs/modern-rendering/lens-effects.md
import { defineLevers } from '@botzin/levers/schema';

/** The lens group: the depth-of-field focus band and blur, the motion blur's taps and clamp, the lens's strengths. */
export const lensLevers = defineLevers(
  'lens',
  {
    aberration: {
      cite: 'lens-effects.md "Chromatic aberration and lens distortion": green and blue pulled toward the centre by a r^2 and 2a r^2; 0.002 is about 6 px of red-blue split at the corners of 2560x1440; Modern-only look value',
      number: [0.002, 0, 0.02, 0.0005]
    },
    distortion: {
      cite: 'lens-effects.md: Brown radial barrel k, corners kept on the corners; 0.06 magnifies the centre by 6 %; Modern-only look value',
      number: [0.06, 0, 0.3, 0.01]
    },
    dofBokehScale: {
      cite: 'three.js r187 DepthOfFieldNode.js `bokehScale`: the bokeh radius in output texels at full blur (its kernel is a unit disc, `_generateKernels`); 8 is near the r187 example webgpu_postprocessing_dof.html (10)',
      number: [8, 0, 20, 0.5]
    },
    dofFarRamp: {
      cite: 'lens-effects.md "Depth of field": the far blur ramps to full over this share of the far plane past the far limit',
      number: [0.25, 0.01, 1, 0.01]
    },
    dofFarShare: {
      cite: 'lens-effects.md: the playfield stays sharp out to this share of the camera far plane (the map visibleDistance)',
      number: [0.6, 0.05, 1, 0.01]
    },
    dofNearLimit: {
      cite: 'lens-effects.md: metres in front of the camera that stay sharp; half the chase camera distance (script:base/server/player.cs:586 "cameraMaxDist" 5)',
      number: [2.5, 0, 20, 0.1]
    },
    dofNearRamp: {
      cite: 'lens-effects.md: metres before the near limit over which the near blur ramps to full',
      number: [1.5, 0.1, 10, 0.1]
    },
    dofRadius: {
      cite: 'three.js r187 GaussianBlurNode.js `directionNode` (tap spacing, texels of the blur target) of the cheap depth of field',
      number: [1.5, 0, 4, 0.05]
    },
    motionMaxLength: {
      cite: 'lens-effects.md "Motion blur": the longest blur, as a share of the screen width, so a camera cut never smears the frame',
      number: [0.05, 0, 0.2, 0.005]
    },
    motionSamples: {
      cite: 'lens-effects.md: taps along the motion, centred on the pixel (a uniform loop bound: live)',
      number: [8, 2, 32, 1]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/stack/features/lens-params.ts'
  }
);

/** The live lens values the lens nodes read each frame; the lever group writes into it (debug builds). */
export const lensParams: {
  -readonly [
    K in keyof typeof lensLevers.defaults
  ]: (typeof lensLevers.defaults)[K];
} = { ...lensLevers.defaults };
