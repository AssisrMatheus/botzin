// The lens group (T-457, INV-LEVERS-001): the look values of the Modern lens effects that the graphics settings switch on
// (Depth effects, Motion blur amount, Chromatic aberration, Lens distortion). None is an original value (the original
// has no post effects, ADR 0015 Decisions 3 and 4) and none is a quality level: the settings choose whether and how well
// an effect runs, these how it looks. Every value is read live by a uniform, so a change never rebuilds the graph.
// Pure data: `@botzin/levers/schema` is allowed in production.
// spec: docs/modern-rendering/lens-effects.md
import { defineLevers } from '@botzin/levers/schema';

/** The active lens controls for motion blur, aberration and distortion. */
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

/** Live lens controls and the retained depth-of-field defaults for the dormant stage. */
export const lensParams = {
  ...lensLevers.defaults,
  dofBokehScale: 8,
  dofFarRamp: 0.25,
  dofFarShare: 0.6,
  dofNearLimit: 2.5,
  dofNearRamp: 1.5,
  dofRadius: 1.5
};
