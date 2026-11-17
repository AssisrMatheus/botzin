// The sky bans' tunable values as one lever group (T-245, INV-LEVERS-001). The default is the original's behaviour with
// its evidence; the group is bound in debug builds only (`debug/levers.ts`), a production build keeps the plain object.
// Pure data: `@botzin/levers/schema` is allowed in production.
import { defineLevers } from '@botzin/levers/schema';

/** The bans' group: the blend domain. */
export const skyBansLevers = defineLevers(
  'skyBans',
  {
    encodedBlend: {
      cite: "Sky::render bin:0x611d90 glBlendFunc(0x302, 0x303) = GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA into the original's 8-bit framebuffer, whose bytes are sRGB-encoded (T-245 phase 1: Islands south-sea, the encoded blend of the box texel and the fog colour matches the original within 1.6 bytes at seven pixels, the linear one misses by 23 to 41); off blends in the linear scene target",
      flag: true
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/stack/sky-params.ts'
  }
);

/** The live values the sky reads each frame; the lever group writes into it (debug builds). */
export const skyBansParams: {
  -readonly [
    K in keyof typeof skyBansLevers.defaults
  ]: (typeof skyBansLevers.defaults)[K];
} = { ...skyBansLevers.defaults };
