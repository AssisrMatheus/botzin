// The mission area wall's tunable values as one lever group (T-207, INV-LEVERS-001). Each default is the original's value
// with its evidence; the group is bound in debug builds only (`debug/levers.ts`), a production build keeps the plain
// object. Pure data: `@botzin/levers/schema` is allowed in production.
import { defineLevers } from '@botzin/levers/schema';

/** The wall's group: the fade distance, the blend domain and the Modern emissive gain. */
export const missionWallLevers = defineLevers(
  'missionAreaWall',
  {
    emissiveGain: {
      cite: 'Modern only (owner 2026-11-21): HDR bloom scale of the wire wall lines in the MRT emissive attachment, times emissive.gain; look value, ignored in Classic (no emissive attachment)',
      number: [2, 0, 16, 0.1]
    },
    encodedBlend: {
      cite: "bin:0x497dbe..0x497dc8 glBlendFunc(SRC_ALPHA, ONE_MINUS_SRC_ALPHA) into the original's 8-bit framebuffer, whose bytes are sRGB-encoded (T-207 attempt 2: the pre-wall and post-wall frames of work/t-211/original/wall-* match bg * (1 - a) + texel * a on the encoded bytes); off composites in linear light, the port's default for blended layers",
      flag: true
    },
    fadeDistance: {
      cite: 'bin:0x725694 (float 40.0, fcom at 0x497e13) and 0x725688 (double 40.0, fdiv at 0x497e29): alpha = 1 - |eye - edge| / 40 (work/t-211/original/wall-*/calls.txt glColor4f: 0.754451, 0.5046211, 0.1298975, 0.7518463, 0.5048944, 0.1312376)',
      number: [40, 1, 200, 1]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/world/mission-area-wall-params.ts'
  }
);

/** The live values the wall reads each frame; the lever group writes into it (debug builds). */
export const missionWallParams: {
  -readonly [
    K in keyof typeof missionWallLevers.defaults
  ]: (typeof missionWallLevers.defaults)[K];
} = { ...missionWallLevers.defaults };
