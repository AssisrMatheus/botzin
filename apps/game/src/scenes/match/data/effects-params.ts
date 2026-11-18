// The effects' tunable values as one lever group (T-150, INV-LEVERS-001). The datablock values themselves (counts,
// lifetimes, sizes, colours, timing) are not levers: they are the original's and stay in `datablocks.ts`. These are the
// port's presentation choices, each default being the original's behaviour (switches on, gains 1) except where the
// original gives no value (the light's gain), which is stated. The group is bound in debug builds only
// (`debug/levers.ts`); a production build keeps the plain object. Pure data: `@botzin/levers/schema` is allowed there.
import { defineLevers } from '@botzin/levers/schema';

/** The effects group: what is drawn, and the two gains the original does not fix. */
export const effectsLevers = defineLevers(
  'effects',
  {
    debris: {
      cite: 'script:base/server/weapons/singlecannon.cs:38 "Debris = WeaponExplosionDebris2"',
      flag: true
    },
    encodedAdditive: {
      cite: 'docs/research/sky-water.md "Framebuffer space": the original adds particle colours in an 8-bit sRGB-encoded framebuffer (`particleEngine.cc:972` GL_SRC_ALPHA, GL_ONE); flag off sums linear light as three.js does (ADR 0021, T-154)',
      flag: true
    },
    exactAdditive: {
      cite: 'ADR 0022: the additive particles accumulate their encoded colours in their own target and are composited as min(1, E(scene) + S), the original framebuffer add (`bin:0x509bad` GL_SRC_ALPHA, GL_ONE); flag off draws them in the scene with the `encodedAdditive` approximation (T-154)',
      flag: true
    },
    lightGain: {
      cite: 'HYPOTHESIS: the original gives the light a colour and a radius (`lightColor`, `lightRadius`) and installs it as a GL light; its intensity scale is not recovered',
      number: [3, 0, 20, 0.5]
    },
    particles: {
      cite: 'script:base/server/weapons/singlecannon.cs:25-32 (the explosion emitters and sub-explosions)',
      flag: true
    },
    shakeScale: {
      cite: 'script:base/server/weapons/singlecannon.cs:35 "camShakeAmp"; 1 is the datablock',
      number: [1, 0, 4, 0.1]
    },
    shapes: {
      cite: 'script:base/server/weapons/singlecannon.cs:17,85 (shockwave.dts, projectile.dts)',
      flag: true
    },
    trail: {
      cite: 'script:base/server/weapons/singlecannon.cs:93 "particleEmitter = WeaponBoltEmitter5"',
      flag: true
    },
    worldEmitters: {
      cite: 'script:base/server/chimneyfire.cs:1-199 (the `ParticleEmitterNode` datablocks the missions place: volcano, magma, swamp and acid smoke, bubbles); T-225',
      flag: true
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/scenes/match/data/effects-params.ts'
  }
);

/** The live values the effects read each frame; the lever group writes into it (debug builds). */
export const effectsParams: {
  -readonly [
    K in keyof typeof effectsLevers.defaults
  ]: (typeof effectsLevers.defaults)[K];
} = { ...effectsLevers.defaults };
