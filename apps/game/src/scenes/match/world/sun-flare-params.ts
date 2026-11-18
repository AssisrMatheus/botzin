// The sun flare's tunable values as one lever group (T-217, INV-LEVERS-001). The default is the original's behaviour with
// its evidence; the group is bound in debug builds only (`debug/levers.ts`), a production build keeps the plain object.
// Pure data: `@botzin/levers/schema` is allowed in production.
import { defineLevers } from '@botzin/levers/schema';

/** The flare's group: the blend domain. */
export const sunFlareLevers = defineLevers(
  'sunFlare',
  {
    encodedBlend: {
      cite: "fxSunLight::renderObject bin:0x5004e0 glBlendFunc(GL_SRC_ALPHA, GL_ONE) (blend mode 0, fxSunLight.cc:1785) into the original's 8-bit framebuffer, whose bytes are sRGB-encoded: the flare adds texel * colour in encoded bytes and clamps at 255 (T-217: the iceland sun's halo reaches white where a sum in linear light stays pink); off adds in the linear scene target",
      flag: true
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/renderer/sun-flare-params.ts'
  }
);

/** The live values the flare reads each frame; the lever group writes into it (debug builds). */
export const sunFlareParams: {
  -readonly [
    K in keyof typeof sunFlareLevers.defaults
  ]: (typeof sunFlareLevers.defaults)[K];
} = { ...sunFlareLevers.defaults };
