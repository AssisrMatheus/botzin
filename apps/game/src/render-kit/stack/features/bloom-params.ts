// Selective bloom's tunable values as one lever group (T-132, INV-LEVERS-001). Bloom is a Modern-only feature, so none
// of these is an original value: they are Modern look values (T-517, bloom as an accent, never a wash), mirrored by
// `packages/graphics-presets/presets/modern.json`. The Bloom intensity setting scales `strength` around its default. A switch to
// Modern writes the preset's values here; the lever group then changes them live (`apply: live`, ADR 0018 Decision 1.4).
// Pure data: `@botzin/levers/schema` is allowed in production.
import { defineLevers } from '@botzin/levers/schema';

/** The bloom group: how strongly emissive light spreads, how wide, and the luminance below which it is cut. */
export const bloomLevers = defineLevers(
  'bloom',
  {
    radius: {
      cite: 'T-517 look value, not in the original: the falloff of the energy-normalised mip weights (`bloomMipWeights`, mip i weighs radius^i); 0 the finest mip alone, 1 all five equally; 0.3 keeps the glow within a few pixels of its source',
      number: [0.3, 0, 1, 0.05]
    },
    strength: {
      cite: 'T-517 look value, not in the original: the share of the bright pass the normalised pyramid adds to the scene (r187 BloomNode summed five mips unnormalised at strength 1, about 3x); Bloom intensity 1 gives this default, 2 twice it',
      number: [0.5, 0, 4, 0.05]
    },
    threshold: {
      cite: 'T-517 look value, not in the original: the linear luminance of the emissive input where the soft knee is half way (knee half width `BLOOM_KNEE_SHARE` 0.5 of it); near display white under the Modern output (Khronos PBR Neutral at exposure 0.85 starts compressing near 0.9)',
      number: [0.9, 0, 4, 0.01]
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
