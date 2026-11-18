// world_1's two effects the renderer draws from datablocks (T-110): the `fxSunLight` lens flare of the mission and the
// dirigible's smoke trail (`DirigibleEmitter`, `DirigibleParticle`). Each value is cited to the mission or the datablock
// script; `effects.test.ts` re-reads `work/scripts/decompiled/base/` and fails when a constant differs. The rules that
// use them are Rust (`packages/movie`: `flare.rs`, `particles.rs`); these are only the inputs.
import type { FlareInput, ParticlesInput } from '@botzin/movie/movie-wasm';

/** `fxSunLight` (`script:base/data/missions/world_1.mis:808 "new fxSunLight"`); fields not set there are the stock defaults. */
export const WORLD_1_SUN_FLARE = {
  /** `LocalFlareBitmap` and `RemoteFlareBitmap`, both `~/data/lighting/corona` (`world_1.mis:813-814`); an RGB 128 x 128 image. */
  bitmap: 'lighting/corona',
  /** `BlendMode 0`: `glBlendFunc(GL_SRC_ALPHA, GL_ONE)` (`world_1.mis:823`, `fxSunLight.cc:1784`). */
  blendMode: 0,
  /** `Enable 1` (`world_1.mis:812`). */
  enabled: true,
  /** `FlareTP 0`: no local flare in third person (`world_1.mis:818`, `fxSunLight.cc:1942`). */
  flareThirdPerson: false,
  /** The rule's inputs (the mission's values; `world_1.mis:809-873`). */
  input: {
    azimuth: {
      animate: false,
      cycleSeconds: 5,
      interpolate: true,
      keys: 'AZ',
      max: 359,
      min: 0
    },
    blueKeys: 'AZA',
    brightness: {
      animate: true,
      cycleSeconds: 10,
      interpolate: true,
      keys: 'AZA',
      max: 0.8,
      min: 0.1
    },
    brightnessStatic: 0.7,
    colour: {
      animate: false,
      cycleSeconds: 5,
      interpolate: true,
      keys: 'AZA',
      max: 1,
      min: 0
    },
    colourStatic: [1, 1, 1],
    elevation: {
      animate: false,
      cycleSeconds: 5,
      interpolate: true,
      keys: 'AZ',
      max: 210,
      min: -30
    },
    fadeTime: 0.1,
    flareSize: 0.7,
    greenKeys: 'AZA',
    linkFlareSize: false,
    lockToRealSun: true,
    maxColour: [1, 1, 1],
    minColour: [0, 0, 0],
    rotation: {
      animate: false,
      cycleSeconds: 5,
      interpolate: true,
      keys: 'AZA',
      max: 359,
      min: 0
    },
    singleColourKeys: true,
    size: {
      animate: false,
      cycleSeconds: 5,
      interpolate: true,
      keys: 'AZA',
      max: 1,
      min: 0.5
    },
    sunAzimuth: 0,
    sunElevation: 35
  } satisfies FlareInput
} as const;

/** Milliseconds per movie tick: `Actor::advanceTime` adds `rate * 32` (`bin:0x473790`, `docs/research/scene-objects.md`). */
export const MOVIE_TICK_MS = 32;

/** The sun flare sits `visibleDistance * 0.999` from the eye (`fxSunLight.cc:1403`, `AnimateSun`). */
export const SUN_FLARE_DISTANCE_FACTOR = 0.999;

/** `pixelScale = viewport width / 640` (`dglMatrix.cc:120`), the divisor of the billboard radius (`fxSunLight.cc:1828`). */
export const SUN_FLARE_REFERENCE_WIDTH = 640;

/** Where `DirigibleActorData` hangs its three emitters: `emitter[i]` on `emitterNode[i]` (`script:base/server/fxdata.cs:68-73`). */
export const DIRIGIBLE_EMITTER_NODES = [
  'central_engine',
  'left_engine',
  'right_engine'
] as const;

/**
 * The movie tick whose script key runs `enableEmitter(slot, true)` for each emitter slot (`dirigible2.mv`, decoded to
 * `work/converted/data/movies/dirigible2.json`: slot 2 at tick 1, slot 1 at tick 2, slot 0 at tick 3). The flag is set once
 * and stays (the loop replays the same keys); `Actor::advanceTime` skips a disabled slot (`bin:0x472900`).
 */
export const DIRIGIBLE_EMITTER_ENABLE_TICKS = [3, 2, 1] as const;

/** The movie tick that runs `PlayAudio(0, SFX_Dirigible)` (`dirigible2.mv`, the fifth script key). */
export const DIRIGIBLE_SOUND_TICK = 4;

/** The smoke texture of `DirigibleParticle` (`script:base/server/fxdata.cs:35 "textureName"`), `smoke2` (32 x 32 RGBA). */
export const DIRIGIBLE_PARTICLE_TEXTURE = 'shapes/particles/smoke2';

/**
 * `DirigibleEmitter` and `DirigibleParticle` (`script:base/server/fxdata.cs:34-67`). A field the script leaves out takes
 * the stock constructor's value (`particleEngine.cc:137`, `:456`): `phiReferenceVel` 0, `phiVariance` 360, the emitter's
 * own `lifetimeMS` 0 (for ever), `spinSpeed` 0 and `constantAcceleration` 0. The script sets `windCoefficient` to 0.
 * `useInvAlpha 0` is the additive blend (`particleEngine.cc:972`).
 */
export const DIRIGIBLE_PARTICLES = {
  /**
   * The most live particles across the three emitters: the port's pool. Each emitter holds about 1000 at rest (a particle
   * every 3 ms for 3 s), so 4096 is never reached in play.
   */
  cap: 4096,
  emitter: {
    ejectionOffset: 1,
    ejectionPeriodMs: 3,
    ejectionVelocity: 0.1,
    lifetimeMs: 0,
    lifetimeVarianceMs: 0,
    overrideAdvance: false,
    particle: {
      colors: [
        [0, 0, 0, 1],
        [0.3, 0.3, 0.3, 0.5],
        [0.3, 0.3, 0.8, 0.1],
        [0.3, 0.3, 0.3, 0]
      ],
      constantAcceleration: 0,
      dragCoefficient: 0,
      gravityCoefficient: 0,
      inheritedVelFactor: 0,
      lifetimeMs: 3000,
      lifetimeVarianceMs: 10,
      sizes: [1, 1, 0.5, 0.1],
      spinRandomMax: 30,
      spinRandomMin: -30,
      spinSpeed: 0,
      times: [0, 0, 0.5, 1],
      windCoefficient: 0
    },
    periodVarianceMs: 0,
    phiReferenceVel: 0,
    phiVariance: 360,
    thetaMax: 90,
    thetaMin: 0,
    velocityVariance: 0.05
  },
  slots: DIRIGIBLE_EMITTER_NODES.length,
  /** `useInvAlpha`: false means `GL_SRC_ALPHA, GL_ONE`. */
  useInverseAlpha: false
} as const satisfies ParticlesInput & { readonly useInverseAlpha: boolean };
