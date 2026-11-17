// Selective bloom's tunable values as one lever group (T-132, INV-LEVERS-001). Bloom is a Modern-only feature, so none
// of these is an original value: the defaults are the three.js r186 `BloomNode` constructor defaults and the values of
// its selective-bloom example, and they are mirrored by `packages/graphics-presets/presets/modern.json`. A switch to
// Modern writes the preset's values here; the lever group then changes them live (`apply: live`, ADR 0018 Decision 1.4).
// Pure data: `@botzin/levers/schema` is allowed in production.
import { defineLevers } from '@botzin/levers/schema';

/** The bloom group: how strongly emissive light spreads, how wide, and the luminance below which it is cut. */
export const bloomLevers = defineLevers(
  'bloom',
  {
    radius: {
      cite: 'three.js r186 examples/jsm/tsl/display/BloomNode.js: `radius` in [0,1], constructor default 0; Modern-only, not in the original',
      number: [0.5, 0, 1, 0.05]
    },
    strength: {
      cite: 'three.js r186 BloomNode.js: `strength` constructor default 1; Modern-only, not in the original',
      number: [1, 0, 4, 0.05]
    },
    threshold: {
      cite: 'three.js r186 BloomNode.js: luminance `threshold` constructor default 0; Modern-only, not in the original',
      number: [0, 0, 1, 0.01]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/stack/features/bloom-params.ts'
  }
);

/** The live values the bloom node reads each frame; the lever group writes into it (debug builds). */
export const bloomParams: {
  -readonly [
    K in keyof typeof bloomLevers.defaults
  ]: (typeof bloomLevers.defaults)[K];
} = { ...bloomLevers.defaults };
