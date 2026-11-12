// The lightning bolt's tunable values as one lever group (T-203, INV-LEVERS-001). Each default is the original's value or
// a labelled hypothesis; the group is bound in debug builds only (`debug/levers.ts`), a production build keeps the plain
// object. Pure data: `@botzin/levers/schema` is allowed in production.
import { defineLevers } from '@botzin/levers/schema';

/** The bolt's group: the minor-node re-roll rate, the colour's transfer and two presentation scales. */
export const lightningLevers = defineLevers(
  'lightning',
  {
    decodeColour: {
      cite: "the original adds the bolt's colour into an 8-bit framebuffer of sRGB-encoded bytes (`Lightning::renderObject`, `bin:0x5046c0`: glBlendFunc(SRC_ALPHA, ONE) at `bin:0x504722`); the port's scene target is linear, so the colour constants are decoded to linear light, which lands on the same byte over a dark sky; off adds them as linear numbers (brighter)",
      flag: true
    },
    intensity: {
      cite: 'presentation scale of the colour (1 = the original: `glColor4fv(color)` and `glColor4f(fadeColor, alpha)`, `bin:0x5048a0..0x5048c3`)',
      number: [1, 0, 4, 0.05]
    },
    jitterHz: {
      cite: 'HYPOTHESIS 60: `Bolt::render` re-rolls the minor nodes at every render call while the bolt is not fading (`bin:0x504010..0x504019` calls `generateMinorNodes`), so the rate is the original machine’s frame rate',
      number: [60, 1, 240, 1]
    },
    widthScale: {
      cite: 'presentation scale of the ribbon half width `strikeWidth * 0.5` (`renderSegment`, `bin:0x502c10`); 1 is the original',
      number: [1, 0.25, 8, 0.25]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/renderer/lightning-params.ts'
  }
);

/** The live values the bolt reads each frame; the lever group writes into it (debug builds). */
export const lightningParams: {
  -readonly [
    K in keyof typeof lightningLevers.defaults
  ]: (typeof lightningLevers.defaults)[K];
} = { ...lightningLevers.defaults };
