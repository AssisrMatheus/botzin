// The datablocks SingleCannon's projectile, explosion, debris and water splash draw from (T-150). Every value is copied
// from the decompiled scripts (`script:base/server/weapons/singlecannon.cs`, `script:base/server/fxdata.cs`), with the
// stock constructor's default for a field the script leaves out (`vendor/tge14/$HWNDPARENT/engine/game/fx/
// particleEngine.cc:137` and `:456`, `explosion.cc:75`, `splash.cc:36`, `debris.cc:40`). `cite` is the script line of the
// datablock. The generated bodies below are re-read against the scripts by `singlecannon-data.test.ts`, which fails when a
// value differs. A field the script spells wrongly (`dragCoeffiecient`, `overrideAdvances`) is not a field of the
// engine's table (`work/unpacked/botzin.patch.exe` file offset 3337324 has `dragCoefficient`; the misspelling occurs only inside script text from offset 4373773), so it is ignored and the
// default stays: this file holds the field the engine reads.
import type {
  EmitterDataInput,
  ParticleDataInput
} from '@botzin/movie/movie-wasm';

/** A `DebrisData` datablock (`debris.cc:40`). */
export type DebrisBlock = {
  readonly cite: string;
  readonly data: {
    readonly baseRadius: number;
    readonly bounceVariance: number;
    readonly elasticity: number;
    readonly emitters: readonly string[];
    readonly explodeOnMaxBounce: boolean;
    readonly explosion: string;
    readonly fade: boolean;
    readonly friction: number;
    readonly gravModifier: number;
    readonly ignoreWater: boolean;
    readonly lifetime: number;
    readonly lifetimeVariance: number;
    readonly maxSpinSpeed: number;
    readonly minSpinSpeed: number;
    readonly numBounces: number;
    readonly shapeFile: string;
    readonly snapOnMaxBounce: boolean;
    readonly staticOnMaxBounce: boolean;
    readonly terminalVelocity: number;
    readonly useRadiusMass: boolean;
    readonly velocity: number;
    readonly velocityVariance: number;
  };
};

/** A `ParticleEmitterData` datablock and the one particle datablock its `particles` names. */
export type EmitterBlock = {
  readonly cite: string;
  readonly data: Omit<EmitterDataInput, 'particle'>;
  readonly orientParticles: boolean;
  readonly particles: string;
};

/** An `ExplosionData` datablock (`explosion.cc:75`), with its camera shake and light. */
export type ExplosionBlock = {
  readonly cite: string;
  readonly data: {
    readonly debris: null | string;
    readonly debrisNum: number;
    readonly debrisNumVariance: number;
    readonly debrisPhiMax: number;
    readonly debrisPhiMin: number;
    readonly debrisThetaMax: number;
    readonly debrisThetaMin: number;
    readonly debrisVelocity: number;
    readonly debrisVelocityVariance: number;
    readonly delayMs: number;
    readonly delayVarianceMs: number;
    readonly emitters: readonly string[];
    readonly explosionShape: null | string;
    readonly lifetimeMs: number;
    readonly lifetimeVarianceMs: number;
    readonly light: {
      readonly endColor: readonly number[];
      readonly endRadius: number;
      readonly startColor: readonly number[];
      readonly startRadius: number;
    };
    readonly offset: number;
    readonly particleDensity: number;
    readonly particleEmitter: null | string;
    readonly particleRadius: number;
    readonly playSpeed: number;
    readonly shake: {
      readonly amp: readonly number[];
      readonly duration: number;
      readonly enabled: boolean;
      readonly falloff: number;
      readonly freq: readonly number[];
      readonly radius: number;
    };
    readonly sizes: readonly (readonly number[])[];
    readonly soundProfile: null | string;
    readonly subExplosions: readonly string[];
    readonly times: readonly number[];
  };
};

/** A `ParticleData` datablock and the texture it names (`null`: none, drawn as a white quad, HYPOTHESIS). */
export type ParticleBlock = {
  readonly cite: string;
  readonly data: ParticleDataInput;
  readonly texture: null | string;
  readonly useInverseAlpha: boolean;
};

/** The visual and sound fields of a `ProjectileData` datablock (`projectile.cc:60`). */
export type ProjectileBlock = {
  readonly cite: string;
  readonly data: {
    readonly explosion: string;
    readonly fadeDelayMs: number;
    readonly hasLight: boolean;
    readonly hasWaterLight: boolean;
    readonly lifetimeMs: number;
    readonly lightColor: readonly number[];
    readonly lightRadius: number;
    readonly particleEmitter: string;
    readonly particleWaterEmitter: string;
    readonly shape: string;
    readonly splash: string;
    readonly underwaterExplosion: string;
    readonly waterLightColor: readonly number[];
  };
};

/** A `SplashData` datablock (`splash.cc:36`). */
export type SplashBlock = {
  readonly cite: string;
  readonly data: {
    readonly acceleration: number;
    readonly colors: readonly (readonly number[])[];
    readonly delayMs: number;
    readonly ejectionAngle: number;
    readonly ejectionFreq: number;
    readonly emitters: readonly string[];
    readonly height: number;
    readonly lifetimeMs: number;
    readonly numSegments: number;
    readonly ringLifetime: number;
    readonly startRadius: number;
    readonly texFactor: number;
    readonly texture: string;
    readonly texWrap: number;
    readonly times: readonly number[];
    readonly velocity: number;
    readonly width: number;
  };
};

export const PARTICLES = {
  PlayerBubbleParticle: {
    cite: 'script:base/server/player.cs:330',
    data: {
      colors: [
        [0.7, 0.8, 1, 0.4],
        [0.7, 0.8, 1, 0.4],
        [0.7, 0.8, 1, 0],
        [1, 1, 1, 1]
      ],
      constantAcceleration: 0,
      dragCoefficient: 0,
      gravityCoefficient: -0.5,
      inheritedVelFactor: 0,
      lifetimeMs: 400,
      lifetimeVarianceMs: 100,
      sizes: [0.1, 0.3, 0.3, 1],
      spinRandomMax: 0,
      spinRandomMin: 0,
      spinSpeed: 0,
      times: [0, 0.5, 1, 2],
      windCoefficient: 1
    },
    texture: 'splash',
    useInverseAlpha: false
  },
  PlayerFoamDropletsParticle: {
    cite: 'script:base/server/player.cs:396',
    data: {
      colors: [
        [0.7, 0.8, 1, 1],
        [0.7, 0.8, 1, 0.5],
        [0.7, 0.8, 1, 0],
        [1, 1, 1, 1]
      ],
      constantAcceleration: 0,
      dragCoefficient: 1,
      gravityCoefficient: 0.2,
      inheritedVelFactor: 0.2,
      lifetimeMs: 600,
      lifetimeVarianceMs: 0,
      sizes: [0.8, 0.3, 0, 1],
      spinRandomMax: 0,
      spinRandomMin: 0,
      spinSpeed: 0,
      times: [0, 0.5, 1, 2],
      windCoefficient: 1
    },
    texture: 'splash',
    useInverseAlpha: false
  },
  PlayerFoamParticle: {
    cite: 'script:base/server/player.cs:362',
    data: {
      colors: [
        [0.7, 0.8, 1, 0.2],
        [0.7, 0.8, 1, 0.2],
        [0.7, 0.8, 1, 0],
        [1, 1, 1, 1]
      ],
      constantAcceleration: 0,
      dragCoefficient: 2,
      gravityCoefficient: -0.05,
      inheritedVelFactor: 0,
      lifetimeMs: 400,
      lifetimeVarianceMs: 100,
      sizes: [0.2, 0.4, 1.6, 1],
      spinRandomMax: 500,
      spinRandomMin: -90,
      spinSpeed: 0,
      times: [0, 0.5, 1, 2],
      windCoefficient: 1
    },
    texture: 'splash',
    useInverseAlpha: false
  },
  PlayerSplashMist: {
    cite: 'script:base/server/player.cs:295',
    data: {
      colors: [
        [0.7, 0.8, 1, 1],
        [0.7, 0.8, 1, 0.5],
        [0.7, 0.8, 1, 0],
        [1, 1, 1, 1]
      ],
      constantAcceleration: 0,
      dragCoefficient: 2,
      gravityCoefficient: -0.05,
      inheritedVelFactor: 0,
      lifetimeMs: 400,
      lifetimeVarianceMs: 100,
      sizes: [0.5, 0.5, 0.8, 1],
      spinRandomMax: 500,
      spinRandomMin: -90,
      spinSpeed: 0,
      times: [0, 0.5, 1, 2],
      windCoefficient: 1
    },
    texture: 'splash',
    useInverseAlpha: false
  },
  PlayerSplashParticle: {
    cite: 'script:base/server/player.cs:428',
    data: {
      colors: [
        [0.7, 0.8, 1, 1],
        [0.7, 0.8, 1, 0.5],
        [0.7, 0.8, 1, 0],
        [1, 1, 1, 1]
      ],
      constantAcceleration: 0,
      dragCoefficient: 1,
      gravityCoefficient: 0.2,
      inheritedVelFactor: 0.2,
      lifetimeMs: 600,
      lifetimeVarianceMs: 0,
      sizes: [0.5, 0.5, 0.5, 1],
      spinRandomMax: 0,
      spinRandomMin: 0,
      spinSpeed: 0,
      times: [0, 0.5, 1, 2],
      windCoefficient: 1
    },
    texture: null,
    useInverseAlpha: false
  },
  WeaponBoltParticle5: {
    cite: 'script:base/server/fxdata.cs:366',
    data: {
      colors: [
        [0, 0, 0, 0],
        [0.2, 0.2, 0.2, 1],
        [0.2, 0.2, 0.6, 1],
        [0.2, 0.2, 0.2, 0]
      ],
      constantAcceleration: 0,
      dragCoefficient: 0,
      gravityCoefficient: -0.1,
      inheritedVelFactor: 0,
      lifetimeMs: 5000,
      lifetimeVarianceMs: 300,
      sizes: [0.5, 1, 3, 6],
      spinRandomMax: 30,
      spinRandomMin: -30,
      spinSpeed: 0,
      times: [0, 0, 0.5, 1],
      windCoefficient: 1
    },
    texture: 'smoke4',
    useInverseAlpha: false
  },
  WeaponBubbleParticle1: {
    cite: 'script:base/server/fxdata.cs:573',
    data: {
      colors: [
        [0.7, 0.8, 1, 0.4],
        [0.7, 0.8, 1, 1],
        [0.7, 0.8, 1, 0],
        [1, 1, 1, 1]
      ],
      constantAcceleration: 0,
      dragCoefficient: 0,
      gravityCoefficient: -0.25,
      inheritedVelFactor: 0,
      lifetimeMs: 1000,
      lifetimeVarianceMs: 300,
      sizes: [0.2, 0.2, 0.2, 0.2],
      spinRandomMax: 100,
      spinRandomMin: -100,
      spinSpeed: 0,
      times: [0, 0.2, 0.5, 1],
      windCoefficient: 1
    },
    texture: 'bubble',
    useInverseAlpha: false
  },
  WeaponDebrisSpark1: {
    cite: 'script:base/server/fxdata.cs:609',
    data: {
      colors: [
        [0.8, 0.2, 0, 1],
        [0.8, 0.2, 0, 1],
        [0, 0, 0, 0],
        [1, 1, 1, 1]
      ],
      constantAcceleration: 0,
      dragCoefficient: 0,
      gravityCoefficient: 0,
      inheritedVelFactor: 0.5,
      lifetimeMs: 500,
      lifetimeVarianceMs: 50,
      sizes: [0.2, 0.3, 0.1, 1],
      spinRandomMax: 90,
      spinRandomMin: -90,
      spinSpeed: 0,
      times: [0, 0.5, 1, 2],
      windCoefficient: 0
    },
    texture: 'fire',
    useInverseAlpha: false
  },
  WeaponDebrisTrail1: {
    cite: 'script:base/server/fxdata.cs:727',
    data: {
      colors: [
        [0.8, 0.3, 0, 1],
        [0.1, 0.1, 0.1, 0.7],
        [0.1, 0.1, 0.1, 0],
        [1, 1, 1, 1]
      ],
      constantAcceleration: 0,
      dragCoefficient: 1,
      gravityCoefficient: 0,
      inheritedVelFactor: 0,
      lifetimeMs: 800,
      lifetimeVarianceMs: 100,
      sizes: [0.2, 0.3, 0.4, 1],
      spinRandomMax: 90,
      spinRandomMin: -90,
      spinSpeed: 0,
      times: [0.1, 0.2, 1, 2],
      windCoefficient: 0
    },
    texture: 'fire',
    useInverseAlpha: true
  },
  WeaponDebrisTrail2: {
    cite: 'script:base/server/fxdata.cs:750',
    data: {
      colors: [
        [0.8, 0.3, 0, 1],
        [0.1, 0.1, 0.1, 0.7],
        [0.1, 0.1, 0.1, 0],
        [1, 1, 1, 1]
      ],
      constantAcceleration: 0,
      dragCoefficient: 1,
      gravityCoefficient: 0,
      inheritedVelFactor: 0,
      lifetimeMs: 800,
      lifetimeVarianceMs: 100,
      sizes: [0.2, 0.3, 0.4, 1],
      spinRandomMax: 90,
      spinRandomMin: -90,
      spinSpeed: 0,
      times: [0.1, 0.2, 1, 2],
      windCoefficient: 0
    },
    texture: 'fire1',
    useInverseAlpha: true
  },
  WeaponExplosionBubble1: {
    cite: 'script:base/server/fxdata.cs:1739',
    data: {
      colors: [
        [0.7, 0.8, 1, 0.4],
        [0.7, 0.8, 1, 0.4],
        [0.7, 0.8, 1, 0],
        [1, 1, 1, 1]
      ],
      constantAcceleration: 0,
      dragCoefficient: 0,
      gravityCoefficient: -0.25,
      inheritedVelFactor: 0,
      lifetimeMs: 1000,
      lifetimeVarianceMs: 300,
      sizes: [0.2, 0.2, 0.2, 1],
      spinRandomMax: 100,
      spinRandomMin: -100,
      spinSpeed: 0,
      times: [0, 0.5, 1, 2],
      windCoefficient: 1
    },
    texture: 'bubble',
    useInverseAlpha: false
  },
  WeaponExplosionFire2: {
    cite: 'script:base/server/fxdata.cs:996',
    data: {
      colors: [
        [0.8, 0.4, 0, 0.8],
        [0.2, 0, 0, 0.8],
        [0, 0, 0, 0],
        [0, 0, 0, 0]
      ],
      constantAcceleration: 0.2,
      dragCoefficient: 0,
      gravityCoefficient: 0,
      inheritedVelFactor: 0.5,
      lifetimeMs: 2000,
      lifetimeVarianceMs: 300,
      sizes: [1, 2, 5, 4],
      spinRandomMax: 80,
      spinRandomMin: -80,
      spinSpeed: 0,
      times: [0, 0.25, 0.5, 1],
      windCoefficient: 1
    },
    texture: 'fire1',
    useInverseAlpha: false
  },
  WeaponExplosionFire4: {
    cite: 'script:base/server/fxdata.cs:1061',
    data: {
      colors: [
        [0.8, 0.4, 0, 1],
        [0.2, 0, 0, 0.7],
        [0, 0, 0, 0.5],
        [0, 0, 0, 0]
      ],
      constantAcceleration: 0.1,
      dragCoefficient: 0,
      gravityCoefficient: 0,
      inheritedVelFactor: 0.25,
      lifetimeMs: 5000,
      lifetimeVarianceMs: 300,
      sizes: [1, 2, 3, 4],
      spinRandomMax: 80,
      spinRandomMin: -80,
      spinSpeed: 0,
      times: [0, 0.2, 0.3, 1],
      windCoefficient: 1
    },
    texture: 'fire',
    useInverseAlpha: false
  },
  WeaponExplosionSmoke1: {
    cite: 'script:base/server/fxdata.cs:1201',
    data: {
      colors: [
        [0.56, 0.36, 0.26, 1],
        [0.2, 0.2, 0.2, 0.7],
        [0, 0, 0, 0.5],
        [0, 0, 0, 0]
      ],
      constantAcceleration: -0.3,
      dragCoefficient: 0,
      gravityCoefficient: 0,
      inheritedVelFactor: 0.25,
      lifetimeMs: 2000,
      lifetimeVarianceMs: 300,
      sizes: [0.5, 1, 2, 4],
      spinRandomMax: 80,
      spinRandomMin: -80,
      spinSpeed: 0,
      times: [0.1, 0.5, 1, 1.5],
      windCoefficient: 1
    },
    texture: 'smoke',
    useInverseAlpha: false
  },
  WeaponExplosionSmoke3: {
    cite: 'script:base/server/fxdata.cs:1275',
    data: {
      colors: [
        [0.56, 0.36, 0.26, 1],
        [0.2, 0.2, 0.2, 0.7],
        [0, 0, 0, 0.5],
        [0, 0, 0, 0]
      ],
      constantAcceleration: -0.3,
      dragCoefficient: 0,
      gravityCoefficient: 0,
      inheritedVelFactor: 0.25,
      lifetimeMs: 2200,
      lifetimeVarianceMs: 300,
      sizes: [0.5, 1, 2, 2],
      spinRandomMax: 80,
      spinRandomMin: -80,
      spinSpeed: 0,
      times: [0.1, 0.4, 0.7, 1],
      windCoefficient: 1
    },
    texture: 'smoke4',
    useInverseAlpha: false
  },
  WeaponExplosionSmoke5: {
    cite: 'script:base/server/fxdata.cs:1349',
    data: {
      colors: [
        [0.56, 0.36, 0.26, 1],
        [0.2, 0.2, 0.2, 0.7],
        [0, 0, 0, 0.5],
        [0, 0, 0, 0]
      ],
      constantAcceleration: -0.1,
      dragCoefficient: 0,
      gravityCoefficient: 0,
      inheritedVelFactor: 0.25,
      lifetimeMs: 5000,
      lifetimeVarianceMs: 300,
      sizes: [1, 2, 3, 4],
      spinRandomMax: 80,
      spinRandomMin: -80,
      spinSpeed: 0,
      times: [0, 0.2, 0.3, 1],
      windCoefficient: 0
    },
    texture: 'smoke4',
    useInverseAlpha: true
  },
  WeaponExplosionSmoke8: {
    cite: 'script:base/server/fxdata.cs:1455',
    data: {
      colors: [
        [0.36, 0.36, 0.56, 1],
        [0.2, 0.2, 0.8, 0.7],
        [0, 0, 0, 0.5],
        [0, 0, 0, 0]
      ],
      constantAcceleration: -0.3,
      dragCoefficient: 0,
      gravityCoefficient: 0,
      inheritedVelFactor: 0.25,
      lifetimeMs: 2200,
      lifetimeVarianceMs: 300,
      sizes: [0.5, 1, 2, 2],
      spinRandomMax: 80,
      spinRandomMin: -80,
      spinSpeed: 0,
      times: [0.1, 0.4, 0.7, 1],
      windCoefficient: 1
    },
    texture: 'smoke4',
    useInverseAlpha: false
  },
  WeaponExplosionSparks1: {
    cite: 'script:base/server/fxdata.cs:1640',
    data: {
      colors: [
        [0.6, 0.4, 0.3, 1],
        [0.6, 0.4, 0.3, 1],
        [1, 0.4, 0.3, 0],
        [1, 1, 1, 1]
      ],
      constantAcceleration: 0,
      dragCoefficient: 1,
      gravityCoefficient: 0,
      inheritedVelFactor: 0.2,
      lifetimeMs: 500,
      lifetimeVarianceMs: 350,
      sizes: [0.25, 0.15, 0.15, 1],
      spinRandomMax: 0,
      spinRandomMin: 0,
      spinSpeed: 0,
      times: [0, 0.5, 1, 2],
      windCoefficient: 1
    },
    texture: 'spark',
    useInverseAlpha: false
  },
  WeaponExplosionWaterSparks1: {
    cite: 'script:base/server/fxdata.cs:1721',
    data: {
      colors: [
        [0.4, 0.4, 1, 1],
        [0.4, 0.4, 1, 1],
        [0.4, 0.4, 1, 0],
        [1, 1, 1, 1]
      ],
      constantAcceleration: 0,
      dragCoefficient: 0,
      gravityCoefficient: 0,
      inheritedVelFactor: 0.2,
      lifetimeMs: 500,
      lifetimeVarianceMs: 350,
      sizes: [0.2, 0.2, 0.2, 1],
      spinRandomMax: 0,
      spinRandomMin: 0,
      spinSpeed: 0,
      times: [0, 0.5, 1, 2],
      windCoefficient: 1
    },
    texture: 'bubble',
    useInverseAlpha: false
  },
  WeaponSplashMist1: {
    cite: 'script:base/server/fxdata.cs:93',
    data: {
      colors: [
        [0.7, 0.8, 1, 1],
        [0.7, 0.8, 1, 0.5],
        [0.7, 0.8, 1, 0],
        [1, 1, 1, 1]
      ],
      constantAcceleration: 0,
      dragCoefficient: 2,
      gravityCoefficient: -0.05,
      inheritedVelFactor: 0,
      lifetimeMs: 400,
      lifetimeVarianceMs: 100,
      sizes: [0.5, 0.5, 0.8, 1],
      spinRandomMax: 500,
      spinRandomMin: -90,
      spinSpeed: 0,
      times: [0, 0.5, 1, 2],
      windCoefficient: 1
    },
    texture: 'splash',
    useInverseAlpha: false
  },
  WeaponSplashParticle1: {
    cite: 'script:base/server/fxdata.cs:128',
    data: {
      colors: [
        [0.7, 0.8, 1, 1],
        [0.7, 0.8, 1, 0.5],
        [0.7, 0.8, 1, 0],
        [1, 1, 1, 1]
      ],
      constantAcceleration: 0,
      dragCoefficient: 1,
      gravityCoefficient: 0.2,
      inheritedVelFactor: 0.2,
      lifetimeMs: 600,
      lifetimeVarianceMs: 0,
      sizes: [0.5, 0.5, 0.5, 1],
      spinRandomMax: 0,
      spinRandomMin: 0,
      spinSpeed: 0,
      times: [0, 0.5, 1, 2],
      windCoefficient: 1
    },
    texture: null,
    useInverseAlpha: false
  }
} as const satisfies Record<string, ParticleBlock>;

export const EMITTERS = {
  PlayerBubbleEmitter: {
    cite: 'script:base/server/player.cs:349',
    data: {
      ejectionOffset: 0.5,
      ejectionPeriodMs: 1,
      ejectionVelocity: 2,
      lifetimeMs: 0,
      lifetimeVarianceMs: 0,
      overrideAdvance: false,
      periodVarianceMs: 0,
      phiReferenceVel: 0,
      phiVariance: 360,
      thetaMax: 80,
      thetaMin: 0,
      velocityVariance: 0.5
    },
    orientParticles: false,
    particles: 'PlayerBubbleParticle'
  },
  PlayerFoamDropletsEmitter: {
    cite: 'script:base/server/player.cs:414',
    data: {
      ejectionOffset: 0,
      ejectionPeriodMs: 7,
      ejectionVelocity: 2,
      lifetimeMs: 0,
      lifetimeVarianceMs: 0,
      overrideAdvance: false,
      periodVarianceMs: 0,
      phiReferenceVel: 0,
      phiVariance: 360,
      thetaMax: 80,
      thetaMin: 60,
      velocityVariance: 1
    },
    orientParticles: true,
    particles: 'PlayerFoamDropletsParticle'
  },
  PlayerFoamEmitter: {
    cite: 'script:base/server/player.cs:383',
    data: {
      ejectionOffset: 0,
      ejectionPeriodMs: 10,
      ejectionVelocity: 3,
      lifetimeMs: 0,
      lifetimeVarianceMs: 0,
      overrideAdvance: false,
      periodVarianceMs: 0,
      phiReferenceVel: 0,
      phiVariance: 360,
      thetaMax: 85,
      thetaMin: 85,
      velocityVariance: 1
    },
    orientParticles: false,
    particles: 'PlayerFoamParticle'
  },
  PlayerSplashEmitter: {
    cite: 'script:base/server/player.cs:445',
    data: {
      ejectionOffset: 0,
      ejectionPeriodMs: 1,
      ejectionVelocity: 3,
      lifetimeMs: 100,
      lifetimeVarianceMs: 0,
      overrideAdvance: false,
      periodVarianceMs: 0,
      phiReferenceVel: 0,
      phiVariance: 360,
      thetaMax: 80,
      thetaMin: 60,
      velocityVariance: 1
    },
    orientParticles: true,
    particles: 'PlayerSplashParticle'
  },
  PlayerSplashMistEmitter: {
    cite: 'script:base/server/player.cs:316',
    data: {
      ejectionOffset: 0,
      ejectionPeriodMs: 5,
      ejectionVelocity: 3,
      lifetimeMs: 250,
      lifetimeVarianceMs: 0,
      overrideAdvance: false,
      periodVarianceMs: 0,
      phiReferenceVel: 0,
      phiVariance: 360,
      thetaMax: 85,
      thetaMin: 85,
      velocityVariance: 2
    },
    orientParticles: false,
    particles: 'PlayerSplashMist'
  },
  WeaponBoltBubbleEmitter1: {
    cite: 'script:base/server/fxdata.cs:596',
    data: {
      ejectionOffset: 0.1,
      ejectionPeriodMs: 3,
      ejectionVelocity: 2,
      lifetimeMs: 0,
      lifetimeVarianceMs: 0,
      overrideAdvance: false,
      periodVarianceMs: 0,
      phiReferenceVel: 0,
      phiVariance: 360,
      thetaMax: 80,
      thetaMin: 0,
      velocityVariance: 0.5
    },
    orientParticles: false,
    particles: 'WeaponBubbleParticle1'
  },
  WeaponBoltEmitter5: {
    cite: 'script:base/server/fxdata.cs:389',
    data: {
      ejectionOffset: 0.25,
      ejectionPeriodMs: 4,
      ejectionVelocity: 0.1,
      lifetimeMs: 0,
      lifetimeVarianceMs: 0,
      overrideAdvance: false,
      periodVarianceMs: 0,
      phiReferenceVel: 0,
      phiVariance: 360,
      thetaMax: 90,
      thetaMin: 0,
      velocityVariance: 0.05
    },
    orientParticles: false,
    particles: 'WeaponBoltParticle5'
  },
  WeaponDebrisSparkEmitter1: {
    cite: 'script:base/server/fxdata.cs:631',
    data: {
      ejectionOffset: 0,
      ejectionPeriodMs: 20,
      ejectionVelocity: 0.5,
      lifetimeMs: 300,
      lifetimeVarianceMs: 0,
      overrideAdvance: false,
      periodVarianceMs: 0,
      phiReferenceVel: 0,
      phiVariance: 360,
      thetaMax: 90,
      thetaMin: 0,
      velocityVariance: 0.25
    },
    orientParticles: false,
    particles: 'WeaponDebrisSpark1'
  },
  WeaponDebrisTrailEmitter1: {
    cite: 'script:base/server/fxdata.cs:796',
    data: {
      ejectionOffset: 0,
      ejectionPeriodMs: 15,
      ejectionVelocity: 0,
      lifetimeMs: 5000,
      lifetimeVarianceMs: 0,
      overrideAdvance: false,
      periodVarianceMs: 0,
      phiReferenceVel: 0,
      phiVariance: 360,
      thetaMax: 180,
      thetaMin: 170,
      velocityVariance: 0
    },
    orientParticles: false,
    particles: 'WeaponDebrisTrail1'
  },
  WeaponDebrisTrailEmitter2: {
    cite: 'script:base/server/fxdata.cs:809',
    data: {
      ejectionOffset: 0,
      ejectionPeriodMs: 30,
      ejectionVelocity: 0,
      lifetimeMs: 5000,
      lifetimeVarianceMs: 0,
      overrideAdvance: false,
      periodVarianceMs: 0,
      phiReferenceVel: 0,
      phiVariance: 360,
      thetaMax: 180,
      thetaMin: 170,
      velocityVariance: 0
    },
    orientParticles: false,
    particles: 'WeaponDebrisTrail2'
  },
  WeaponExplosionBubbleEmitter1: {
    cite: 'script:base/server/fxdata.cs:1760',
    data: {
      ejectionOffset: 0.1,
      ejectionPeriodMs: 3,
      ejectionVelocity: 1,
      lifetimeMs: 0,
      lifetimeVarianceMs: 0,
      overrideAdvance: false,
      periodVarianceMs: 0,
      phiReferenceVel: 0,
      phiVariance: 360,
      thetaMax: 80,
      thetaMin: 0,
      velocityVariance: 0.5
    },
    orientParticles: false,
    particles: 'WeaponExplosionBubble1'
  },
  WeaponExplosionFireEmitter2: {
    cite: 'script:base/server/fxdata.cs:1020',
    data: {
      ejectionOffset: 0,
      ejectionPeriodMs: 10,
      ejectionVelocity: 0.8,
      lifetimeMs: 250,
      lifetimeVarianceMs: 0,
      overrideAdvance: false,
      periodVarianceMs: 0,
      phiReferenceVel: 0,
      phiVariance: 360,
      thetaMax: 15,
      thetaMin: 10,
      velocityVariance: 0.5
    },
    orientParticles: false,
    particles: 'WeaponExplosionFire2'
  },
  WeaponExplosionFireEmitter4: {
    cite: 'script:base/server/fxdata.cs:1085',
    data: {
      ejectionOffset: 0,
      ejectionPeriodMs: 5,
      ejectionVelocity: 0.8,
      lifetimeMs: 250,
      lifetimeVarianceMs: 0,
      overrideAdvance: false,
      periodVarianceMs: 0,
      phiReferenceVel: 0,
      phiVariance: 360,
      thetaMax: 180,
      thetaMin: 0,
      velocityVariance: 0.5
    },
    orientParticles: false,
    particles: 'WeaponExplosionFire4'
  },
  WeaponExplosionSmokeEmitter1: {
    cite: 'script:base/server/fxdata.cs:1225',
    data: {
      ejectionOffset: 2,
      ejectionPeriodMs: 1,
      ejectionVelocity: 4,
      lifetimeMs: 250,
      lifetimeVarianceMs: 0,
      overrideAdvance: false,
      periodVarianceMs: 0,
      phiReferenceVel: 0,
      phiVariance: 360,
      thetaMax: 95,
      thetaMin: 90,
      velocityVariance: 0.5
    },
    orientParticles: false,
    particles: 'WeaponExplosionSmoke1'
  },
  WeaponExplosionSmokeEmitter3: {
    cite: 'script:base/server/fxdata.cs:1299',
    data: {
      ejectionOffset: 2,
      ejectionPeriodMs: 1,
      ejectionVelocity: 4,
      lifetimeMs: 250,
      lifetimeVarianceMs: 0,
      overrideAdvance: false,
      periodVarianceMs: 0,
      phiReferenceVel: 0,
      phiVariance: 360,
      thetaMax: 50,
      thetaMin: 25,
      velocityVariance: 0.5
    },
    orientParticles: false,
    particles: 'WeaponExplosionSmoke3'
  },
  WeaponExplosionSmokeEmitter5: {
    cite: 'script:base/server/fxdata.cs:1374',
    data: {
      ejectionOffset: 0,
      ejectionPeriodMs: 5,
      ejectionVelocity: 4,
      lifetimeMs: 250,
      lifetimeVarianceMs: 0,
      overrideAdvance: false,
      periodVarianceMs: 0,
      phiReferenceVel: 0,
      phiVariance: 360,
      thetaMax: 95,
      thetaMin: 90,
      velocityVariance: 0.5
    },
    orientParticles: false,
    particles: 'WeaponExplosionSmoke5'
  },
  WeaponExplosionSmokeEmitter8: {
    cite: 'script:base/server/fxdata.cs:1479',
    data: {
      ejectionOffset: 2,
      ejectionPeriodMs: 1,
      ejectionVelocity: 4,
      lifetimeMs: 250,
      lifetimeVarianceMs: 0,
      overrideAdvance: false,
      periodVarianceMs: 0,
      phiReferenceVel: 0,
      phiVariance: 360,
      thetaMax: 50,
      thetaMin: 25,
      velocityVariance: 0.5
    },
    orientParticles: false,
    particles: 'WeaponExplosionSmoke8'
  },
  WeaponExplosionSparkEmitter1: {
    cite: 'script:base/server/fxdata.cs:1658',
    data: {
      ejectionOffset: 0,
      ejectionPeriodMs: 3,
      ejectionVelocity: 5,
      lifetimeMs: 100,
      lifetimeVarianceMs: 0,
      overrideAdvance: false,
      periodVarianceMs: 0,
      phiReferenceVel: 0,
      phiVariance: 360,
      thetaMax: 180,
      thetaMin: 0,
      velocityVariance: 1
    },
    orientParticles: true,
    particles: 'WeaponExplosionSparks1'
  },
  WeaponExplosionSparkEmitter2: {
    cite: 'script:base/server/fxdata.cs:1691',
    data: {
      ejectionOffset: 0,
      ejectionPeriodMs: 3,
      ejectionVelocity: 5,
      lifetimeMs: 100,
      lifetimeVarianceMs: 0,
      overrideAdvance: false,
      periodVarianceMs: 0,
      phiReferenceVel: 0,
      phiVariance: 360,
      thetaMax: 180,
      thetaMin: 0,
      velocityVariance: 1
    },
    orientParticles: true,
    particles: 'WeaponExplosionSparks1'
  },
  WeaponExplosionWaterSparkEmitter1: {
    cite: 'script:base/server/fxdata.cs:1807',
    data: {
      ejectionOffset: 0,
      ejectionPeriodMs: 3,
      ejectionVelocity: 4,
      lifetimeMs: 200,
      lifetimeVarianceMs: 0,
      overrideAdvance: false,
      periodVarianceMs: 0,
      phiReferenceVel: 0,
      phiVariance: 360,
      thetaMax: 60,
      thetaMin: 0,
      velocityVariance: 4
    },
    orientParticles: true,
    particles: 'WeaponExplosionWaterSparks1'
  },
  WeaponSplashEmitter1: {
    cite: 'script:base/server/fxdata.cs:145',
    data: {
      ejectionOffset: 0,
      ejectionPeriodMs: 1,
      ejectionVelocity: 3,
      lifetimeMs: 100,
      lifetimeVarianceMs: 0,
      overrideAdvance: false,
      periodVarianceMs: 0,
      phiReferenceVel: 0,
      phiVariance: 360,
      thetaMax: 80,
      thetaMin: 60,
      velocityVariance: 1
    },
    orientParticles: true,
    particles: 'WeaponSplashParticle1'
  },
  WeaponSplashMistEmitter1: {
    cite: 'script:base/server/fxdata.cs:114',
    data: {
      ejectionOffset: 0,
      ejectionPeriodMs: 5,
      ejectionVelocity: 3,
      lifetimeMs: 250,
      lifetimeVarianceMs: 0,
      overrideAdvance: false,
      periodVarianceMs: 0,
      phiReferenceVel: 0,
      phiVariance: 360,
      thetaMax: 85,
      thetaMin: 85,
      velocityVariance: 2
    },
    orientParticles: false,
    particles: 'WeaponSplashMist1'
  }
} as const satisfies Record<string, EmitterBlock>;

export const EXPLOSIONS = {
  BoobyTrapExplosion: {
    cite: 'script:base/server/item.cs:138',
    data: {
      debris: 'WeaponExplosionDebris4',
      debrisNum: 20,
      debrisNumVariance: 2,
      debrisPhiMax: 360,
      debrisPhiMin: 0,
      debrisThetaMax: 60,
      debrisThetaMin: 0,
      debrisVelocity: 1,
      debrisVelocityVariance: 0.5,
      delayMs: 0,
      delayVarianceMs: 0,
      emitters: [
        'WeaponExplosionSmokeEmitter5',
        'WeaponExplosionSparkEmitter1'
      ],
      explosionShape: 'sphere.dts',
      lifetimeMs: 1200,
      lifetimeVarianceMs: 0,
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0.5, 0.5, 0],
        startRadius: 6
      },
      offset: 0,
      particleDensity: 75,
      particleEmitter: 'WeaponExplosionFireEmitter4',
      particleRadius: 2,
      playSpeed: 1.5,
      shake: {
        amp: [1, 1, 1],
        duration: 0.5,
        enabled: true,
        falloff: 10,
        freq: [10, 11, 10],
        radius: 10
      },
      sizes: [
        [10, 10, 10],
        [10, 10, 10],
        [1, 1, 1]
      ],
      soundProfile: 'BoobyTrapExplosionSound',
      subExplosions: ['WeaponSubExplosion1', 'WeaponSubExplosion2'],
      times: [0, 1, 1]
    }
  },
  BotG1Explosion: {
    cite: 'script:base/server/player.cs:556',
    data: {
      debris: 'WeaponExplosionDebris4',
      debrisNum: 20,
      debrisNumVariance: 2,
      debrisPhiMax: 360,
      debrisPhiMin: 0,
      debrisThetaMax: 60,
      debrisThetaMin: 0,
      debrisVelocity: 1,
      debrisVelocityVariance: 0.5,
      delayMs: 0,
      delayVarianceMs: 0,
      emitters: [],
      explosionShape: null,
      lifetimeMs: 1200,
      lifetimeVarianceMs: 0,
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0.5, 0.5, 0],
        startRadius: 6
      },
      offset: 0,
      particleDensity: 10,
      particleEmitter: null,
      particleRadius: 1,
      playSpeed: 1,
      shake: {
        amp: [1, 1, 1],
        duration: 0.5,
        enabled: true,
        falloff: 10,
        freq: [10, 11, 10],
        radius: 10
      },
      sizes: [
        [1, 1, 1],
        [1, 1, 1],
        [1, 1, 1]
      ],
      soundProfile: null,
      subExplosions: ['WeaponSubExplosion1', 'WeaponSubExplosion2'],
      times: [1, 1, 1]
    }
  },
  SingleCannonExplosion: {
    cite: 'script:base/server/weapons/singlecannon.cs:16',
    data: {
      debris: 'WeaponExplosionDebris2',
      debrisNum: 6,
      debrisNumVariance: 2,
      debrisPhiMax: 360,
      debrisPhiMin: 0,
      debrisThetaMax: 60,
      debrisThetaMin: 0,
      debrisVelocity: 1,
      debrisVelocityVariance: 0.5,
      delayMs: 0,
      delayVarianceMs: 0,
      emitters: [
        'WeaponExplosionSmokeEmitter8',
        'WeaponExplosionSmokeEmitter3',
        'WeaponExplosionSparkEmitter2'
      ],
      explosionShape: 'shockwave.dts',
      lifetimeMs: 1200,
      lifetimeVarianceMs: 0,
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0.5, 0.5, 0],
        startRadius: 6
      },
      offset: 0,
      particleDensity: 75,
      particleEmitter: 'WeaponExplosionFireEmitter2',
      particleRadius: 2,
      playSpeed: 2,
      shake: {
        amp: [1, 1, 1],
        duration: 0.5,
        enabled: true,
        falloff: 10,
        freq: [10, 11, 10],
        radius: 10
      },
      sizes: [
        [6, 1, 6],
        [6, 1, 6],
        [1, 1, 1]
      ],
      soundProfile: 'SingleCannonExplosionSound',
      subExplosions: ['WeaponSubExplosion3', 'WeaponSubExplosion4'],
      times: [0, 1, 1]
    }
  },
  SingleCannonWaterExplosion: {
    cite: 'script:base/server/weapons/singlecannon.cs:54',
    data: {
      debris: 'WeaponExplosionDebris2',
      debrisNum: 6,
      debrisNumVariance: 2,
      debrisPhiMax: 360,
      debrisPhiMin: 0,
      debrisThetaMax: 60,
      debrisThetaMin: 0,
      debrisVelocity: 0.5,
      debrisVelocityVariance: 0.2,
      delayMs: 0,
      delayVarianceMs: 0,
      emitters: [
        'WeaponExplosionBubbleEmitter1',
        'WeaponExplosionWaterSparkEmitter1'
      ],
      explosionShape: null,
      lifetimeMs: 1000,
      lifetimeVarianceMs: 0,
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0, 0.5, 0.5],
        startRadius: 6
      },
      offset: 0,
      particleDensity: 375,
      particleEmitter: 'WeaponExplosionBubbleEmitter1',
      particleRadius: 2,
      playSpeed: 1,
      shake: {
        amp: [3, 3, 3],
        duration: 1.3,
        enabled: true,
        falloff: 10,
        freq: [8, 9, 7],
        radius: 20
      },
      sizes: [
        [1, 1, 1],
        [1, 1, 1],
        [1, 1, 1]
      ],
      soundProfile: 'SingleCannonExplosionSound',
      subExplosions: ['WeaponSubWaterExplosion1', 'WeaponSubWaterExplosion2'],
      times: [1, 1, 1]
    }
  },
  WeaponDebrisExplosion1: {
    cite: 'script:base/server/fxdata.cs:720',
    data: {
      debris: null,
      debrisNum: 1,
      debrisNumVariance: 0,
      debrisPhiMax: 360,
      debrisPhiMin: 0,
      debrisThetaMax: 90,
      debrisThetaMin: 0,
      debrisVelocity: 2,
      debrisVelocityVariance: 0,
      delayMs: 0,
      delayVarianceMs: 0,
      emitters: ['WeaponDebrisSparkEmitter1'],
      explosionShape: null,
      lifetimeMs: 1000,
      lifetimeVarianceMs: 0,
      light: {
        endColor: [0, 0, 0],
        endRadius: 0,
        startColor: [0, 0, 0],
        startRadius: 0
      },
      offset: 0,
      particleDensity: 10,
      particleEmitter: null,
      particleRadius: 1,
      playSpeed: 1,
      shake: {
        amp: [1, 1, 1],
        duration: 1.5,
        enabled: false,
        falloff: 10,
        freq: [10, 10, 10],
        radius: 10
      },
      sizes: [
        [1, 1, 1],
        [1, 1, 1],
        [1, 1, 1]
      ],
      soundProfile: null,
      subExplosions: [],
      times: [1, 1, 1]
    }
  },
  WeaponSubExplosion1: {
    cite: 'script:base/server/fxdata.cs:1773',
    data: {
      debris: null,
      debrisNum: 1,
      debrisNumVariance: 0,
      debrisPhiMax: 360,
      debrisPhiMin: 0,
      debrisThetaMax: 90,
      debrisThetaMin: 0,
      debrisVelocity: 2,
      debrisVelocityVariance: 0,
      delayMs: 0,
      delayVarianceMs: 0,
      emitters: [
        'WeaponExplosionSmokeEmitter1',
        'WeaponExplosionSparkEmitter1'
      ],
      explosionShape: null,
      lifetimeMs: 1000,
      lifetimeVarianceMs: 0,
      light: {
        endColor: [0, 0, 0],
        endRadius: 0,
        startColor: [0, 0, 0],
        startRadius: 0
      },
      offset: 0,
      particleDensity: 10,
      particleEmitter: null,
      particleRadius: 1,
      playSpeed: 1,
      shake: {
        amp: [1, 1, 1],
        duration: 1.5,
        enabled: false,
        falloff: 10,
        freq: [10, 10, 10],
        radius: 10
      },
      sizes: [
        [1, 1, 1],
        [1, 1, 1],
        [1, 1, 1]
      ],
      soundProfile: null,
      subExplosions: [],
      times: [1, 1, 1]
    }
  },
  WeaponSubExplosion2: {
    cite: 'script:base/server/fxdata.cs:1778',
    data: {
      debris: null,
      debrisNum: 1,
      debrisNumVariance: 0,
      debrisPhiMax: 360,
      debrisPhiMin: 0,
      debrisThetaMax: 90,
      debrisThetaMin: 0,
      debrisVelocity: 2,
      debrisVelocityVariance: 0,
      delayMs: 0,
      delayVarianceMs: 0,
      emitters: [
        'WeaponExplosionSmokeEmitter1',
        'WeaponExplosionSparkEmitter1'
      ],
      explosionShape: null,
      lifetimeMs: 1000,
      lifetimeVarianceMs: 0,
      light: {
        endColor: [0, 0, 0],
        endRadius: 0,
        startColor: [0, 0, 0],
        startRadius: 0
      },
      offset: 1,
      particleDensity: 10,
      particleEmitter: null,
      particleRadius: 1,
      playSpeed: 1,
      shake: {
        amp: [1, 1, 1],
        duration: 1.5,
        enabled: false,
        falloff: 10,
        freq: [10, 10, 10],
        radius: 10
      },
      sizes: [
        [1, 1, 1],
        [1, 1, 1],
        [1, 1, 1]
      ],
      soundProfile: null,
      subExplosions: [],
      times: [1, 1, 1]
    }
  },
  WeaponSubExplosion3: {
    cite: 'script:base/server/fxdata.cs:1783',
    data: {
      debris: null,
      debrisNum: 1,
      debrisNumVariance: 0,
      debrisPhiMax: 360,
      debrisPhiMin: 0,
      debrisThetaMax: 90,
      debrisThetaMin: 0,
      debrisVelocity: 2,
      debrisVelocityVariance: 0,
      delayMs: 0,
      delayVarianceMs: 0,
      emitters: [
        'WeaponExplosionSmokeEmitter8',
        'WeaponExplosionSmokeEmitter3',
        'WeaponExplosionSparkEmitter2'
      ],
      explosionShape: null,
      lifetimeMs: 1000,
      lifetimeVarianceMs: 0,
      light: {
        endColor: [0, 0, 0],
        endRadius: 0,
        startColor: [0, 0, 0],
        startRadius: 0
      },
      offset: 0,
      particleDensity: 10,
      particleEmitter: null,
      particleRadius: 1,
      playSpeed: 1,
      shake: {
        amp: [1, 1, 1],
        duration: 1.5,
        enabled: false,
        falloff: 10,
        freq: [10, 10, 10],
        radius: 10
      },
      sizes: [
        [1, 1, 1],
        [1, 1, 1],
        [1, 1, 1]
      ],
      soundProfile: null,
      subExplosions: [],
      times: [1, 1, 1]
    }
  },
  WeaponSubExplosion4: {
    cite: 'script:base/server/fxdata.cs:1789',
    data: {
      debris: null,
      debrisNum: 1,
      debrisNumVariance: 0,
      debrisPhiMax: 360,
      debrisPhiMin: 0,
      debrisThetaMax: 90,
      debrisThetaMin: 0,
      debrisVelocity: 2,
      debrisVelocityVariance: 0,
      delayMs: 0,
      delayVarianceMs: 0,
      emitters: [
        'WeaponExplosionSmokeEmitter8',
        'WeaponExplosionSmokeEmitter3',
        'WeaponExplosionSparkEmitter2'
      ],
      explosionShape: null,
      lifetimeMs: 1000,
      lifetimeVarianceMs: 0,
      light: {
        endColor: [0, 0, 0],
        endRadius: 0,
        startColor: [0, 0, 0],
        startRadius: 0
      },
      offset: 1,
      particleDensity: 10,
      particleEmitter: null,
      particleRadius: 1,
      playSpeed: 1,
      shake: {
        amp: [1, 1, 1],
        duration: 1.5,
        enabled: false,
        falloff: 10,
        freq: [10, 10, 10],
        radius: 10
      },
      sizes: [
        [1, 1, 1],
        [1, 1, 1],
        [1, 1, 1]
      ],
      soundProfile: null,
      subExplosions: [],
      times: [1, 1, 1]
    }
  },
  WeaponSubWaterExplosion1: {
    cite: 'script:base/server/fxdata.cs:1822',
    data: {
      debris: null,
      debrisNum: 1,
      debrisNumVariance: 0,
      debrisPhiMax: 360,
      debrisPhiMin: 0,
      debrisThetaMax: 90,
      debrisThetaMin: 0,
      debrisVelocity: 2,
      debrisVelocityVariance: 0,
      delayMs: 100,
      delayVarianceMs: 0,
      emitters: [
        'WeaponExplosionBubbleEmitter1',
        'WeaponExplosionWaterSparkEmitter1'
      ],
      explosionShape: null,
      lifetimeMs: 1000,
      lifetimeVarianceMs: 0,
      light: {
        endColor: [0, 0, 0],
        endRadius: 0,
        startColor: [0, 0, 0],
        startRadius: 0
      },
      offset: 1.2,
      particleDensity: 10,
      particleEmitter: null,
      particleRadius: 1,
      playSpeed: 1.5,
      shake: {
        amp: [1, 1, 1],
        duration: 1.5,
        enabled: false,
        falloff: 10,
        freq: [10, 10, 10],
        radius: 10
      },
      sizes: [
        [0.75, 0.75, 0.75],
        [1, 1, 1],
        [0.5, 0.5, 0.5]
      ],
      soundProfile: null,
      subExplosions: [],
      times: [0, 0.5, 1]
    }
  },
  WeaponSubWaterExplosion2: {
    cite: 'script:base/server/fxdata.cs:1835',
    data: {
      debris: null,
      debrisNum: 1,
      debrisNumVariance: 0,
      debrisPhiMax: 360,
      debrisPhiMin: 0,
      debrisThetaMax: 90,
      debrisThetaMin: 0,
      debrisVelocity: 2,
      debrisVelocityVariance: 0,
      delayMs: 50,
      delayVarianceMs: 0,
      emitters: [
        'WeaponExplosionBubbleEmitter1',
        'WeaponExplosionWaterSparkEmitter1'
      ],
      explosionShape: null,
      lifetimeMs: 1000,
      lifetimeVarianceMs: 0,
      light: {
        endColor: [0, 0, 0],
        endRadius: 0,
        startColor: [0, 0, 0],
        startRadius: 0
      },
      offset: 1.2,
      particleDensity: 10,
      particleEmitter: null,
      particleRadius: 1,
      playSpeed: 0.75,
      shake: {
        amp: [1, 1, 1],
        duration: 1.5,
        enabled: false,
        falloff: 10,
        freq: [10, 10, 10],
        radius: 10
      },
      sizes: [
        [1.5, 1.5, 1.5],
        [1.5, 1.5, 1.5],
        [1, 1, 1]
      ],
      soundProfile: null,
      subExplosions: [],
      times: [0, 0.5, 1]
    }
  }
} as const satisfies Record<string, ExplosionBlock>;

export const DEBRIS = {
  WeaponExplosionDebris2: {
    cite: 'script:base/server/fxdata.cs:860',
    data: {
      baseRadius: 0.3,
      bounceVariance: 1,
      elasticity: 0.6,
      emitters: ['WeaponDebrisTrailEmitter2'],
      explodeOnMaxBounce: true,
      explosion: 'WeaponDebrisExplosion1',
      fade: false,
      friction: 0.5,
      gravModifier: 0.5,
      ignoreWater: true,
      lifetime: 4,
      lifetimeVariance: 0.4,
      maxSpinSpeed: 700,
      minSpinSpeed: 0,
      numBounces: 1,
      shapeFile: 'debris.dts',
      snapOnMaxBounce: false,
      staticOnMaxBounce: false,
      terminalVelocity: 6,
      useRadiusMass: true,
      velocity: 5,
      velocityVariance: 0.5
    }
  },
  WeaponExplosionDebris4: {
    cite: 'script:base/server/fxdata.cs:910',
    data: {
      baseRadius: 0.3,
      bounceVariance: 1,
      elasticity: 0.6,
      emitters: ['WeaponDebrisTrailEmitter1'],
      explodeOnMaxBounce: true,
      explosion: 'WeaponDebrisExplosion1',
      fade: false,
      friction: 0.5,
      gravModifier: 0.5,
      ignoreWater: true,
      lifetime: 4,
      lifetimeVariance: 0.4,
      maxSpinSpeed: 700,
      minSpinSpeed: 0,
      numBounces: 1,
      shapeFile: 'debris.dts',
      snapOnMaxBounce: false,
      staticOnMaxBounce: false,
      terminalVelocity: 6,
      useRadiusMass: true,
      velocity: 5,
      velocityVariance: 0.5
    }
  }
} as const satisfies Record<string, DebrisBlock>;

/**
 * The folder under `data/shapes/weapons` of each debris datablock's `shapeFile` (`DebrisBlock.data.shapeFile` keeps the file
 * name only; both are `debris.dts`). `singlecannon-data.test.ts` compares them with the scripts.
 */
export const DEBRIS_SHAPE_DIRS = {
  WeaponExplosionDebris2: 'singlecannon',
  WeaponExplosionDebris4: 'dualcannon'
} as const satisfies Record<keyof typeof DEBRIS, string>;

export const SPLASHES = {
  PlayerSplash: {
    cite: 'script:base/server/player.cs:460',
    data: {
      acceleration: -3,
      colors: [
        [0.7, 0.8, 1, 0],
        [0.7, 0.8, 1, 0.3],
        [0.7, 0.8, 1, 0.7],
        [0.7, 0.8, 1, 0]
      ],
      delayMs: 0,
      ejectionAngle: 40,
      ejectionFreq: 15,
      emitters: ['PlayerSplashEmitter', 'PlayerSplashMistEmitter'],
      height: 0,
      lifetimeMs: 300,
      numSegments: 15,
      ringLifetime: 0.5,
      startRadius: 0,
      texFactor: 3,
      texture: 'splash',
      texWrap: 5,
      times: [0, 0.4, 0.8, 1],
      velocity: 4,
      width: 4
    }
  },
  WeaponSplash1: {
    cite: 'script:base/server/fxdata.cs:160',
    data: {
      acceleration: -3,
      colors: [
        [0.7, 0.8, 1, 0],
        [0.7, 0.8, 1, 0.3],
        [0.7, 0.8, 1, 0.7],
        [0.7, 0.8, 1, 0]
      ],
      delayMs: 0,
      ejectionAngle: 40,
      ejectionFreq: 15,
      emitters: ['WeaponSplashEmitter1', 'WeaponSplashMistEmitter1'],
      height: 0,
      lifetimeMs: 300,
      numSegments: 15,
      ringLifetime: 0.5,
      startRadius: 0,
      texFactor: 3,
      texture: 'splash',
      texWrap: 5,
      times: [0, 0.4, 0.8, 1],
      velocity: 4,
      width: 4
    }
  }
} as const satisfies Record<string, SplashBlock>;

export const PROJECTILES = {
  SingleCannonProjectile: {
    cite: 'script:base/server/weapons/singlecannon.cs:84',
    data: {
      explosion: 'SingleCannonExplosion',
      fadeDelayMs: 14000,
      hasLight: true,
      hasWaterLight: true,
      lifetimeMs: 15000,
      lightColor: [0.5, 0.5, 0.25],
      lightRadius: 4,
      particleEmitter: 'WeaponBoltEmitter5',
      particleWaterEmitter: 'WeaponBoltBubbleEmitter1',
      shape: 'projectile.dts',
      splash: 'WeaponSplash1',
      underwaterExplosion: 'SingleCannonWaterExplosion',
      waterLightColor: [0, 0.5, 0.5]
    }
  }
} as const satisfies Record<string, ProjectileBlock>;
