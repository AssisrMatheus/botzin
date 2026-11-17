// The sky's cloud layers' tunable values as one lever group (T-231, INV-LEVERS-001). Each default is the original's value
// with its evidence; the group is bound in debug builds only (`debug/levers.ts`), a production build keeps the plain
// object. Pure data: `@botzin/levers/schema` is allowed in production.
import { defineLevers } from '@botzin/levers/schema';

/** The cloud layers' group: the console switches of `Sky::render`, the encoded blend and a dev preview. */
export const skyCloudLevers = defineLevers(
  'skyClouds',
  {
    enabled: {
      cite: 'Sky::render bin:0x611d90 draws the layers only when smCloudsOn (bin:0x904e2c, `pref::CloudsOn`, initial 1) && mStormCloudsOn (Sky+0xee8) && smSkyOn (bin:0x904e2d, initial 1); turning it off hides every layer',
      flag: true
    },
    encodedBlend: {
      cite: "Cloud::render bin:0x611790 glBlendFunc(0x302, 0x303) = GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA (call 0x901d90) into the original's 8-bit framebuffer, whose bytes are sRGB-encoded (T-245, Sky::render order box, clouds, bans); off blends in the linear scene target",
      flag: true
    },
    maxLayers: {
      cite: 'Sky::render bin:0x611d90 numRender = min(smNumCloudsOn, mNumCloudLayers); smNumCloudsOn (`pref::NumCloudLayers`) starts at 3 (bin:0x904e30)',
      number: [3, 0, 3, 1]
    },
    preview: {
      apply: 'restart',
      cite: "dev only, no original counterpart: on a map whose .dml has no cloud layer, draws this many layers from the sky's own `cloud1` entry with deadcolony's values (deadcolony.mis:24-29: cloudHeightPer .5 .2 .1, cloudSpeed .011 .015 .004) so the layer draw can be seen before an interior map loads; 0 draws only what the .dml holds. Read when the environment loads, from this value or the URL's `?levers=` (the registry installs after the match builds)",
      number: [0, 0, 3, 1]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/stack/sky-cloud-params.ts'
  }
);

/** The live values the sky reads each frame; the lever group writes into it (debug builds). */
export const skyCloudParams: {
  -readonly [
    K in keyof typeof skyCloudLevers.defaults
  ]: (typeof skyCloudLevers.defaults)[K];
} = { ...skyCloudLevers.defaults };
