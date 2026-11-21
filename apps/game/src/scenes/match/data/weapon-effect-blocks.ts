// Weapon presentation datablocks, including inherited fields of the original base/server/fx scripts.
// Constructor defaults are the ones used in datablocks.ts (particleEngine.cc:137,456 and explosion.cc:75).
// spec: docs/specs/game/engine/effects.md#kits-and-triggers
import type {
  DebrisBlock,
  EmitterBlock,
  ExplosionBlock,
  ParticleBlock
} from './datablocks.ts';
const PARTICLE_DEFAULTS = {
  colors: [
    [1, 1, 1, 1],
    [1, 1, 1, 1],
    [1, 1, 1, 1],
    [1, 1, 1, 1]
  ],
  constantAcceleration: 0,
  dragCoefficient: 0,
  gravityCoefficient: 0,
  inheritedVelFactor: 0,
  lifetimeMs: 1000,
  lifetimeVarianceMs: 0,
  sizes: [1, 1, 1, 1],
  spinRandomMax: 0,
  spinRandomMin: 0,
  spinSpeed: 0,
  times: [0, 1, 2, 2],
  windCoefficient: 1
} as const satisfies ParticleBlock['data'];
const EMITTER_DEFAULTS = {
  ejectionOffset: 0,
  ejectionPeriodMs: 100,
  ejectionVelocity: 2,
  lifetimeMs: 0,
  lifetimeVarianceMs: 0,
  overrideAdvance: false,
  periodVarianceMs: 0,
  phiReferenceVel: 0,
  phiVariance: 360,
  thetaMax: 90,
  thetaMin: 0,
  velocityVariance: 1
} as const satisfies EmitterBlock['data'];
const EXPLOSION_DEFAULTS = {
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
  emitters: [],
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
} as const satisfies ExplosionBlock['data'];

export const WEAPON_EMITTERS = {
  BulletMetalFlareEmitter: {
    cite: 'script:base/server/fx/bulletImpact_metal.cs:72',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionPeriodMs: 10,
      ejectionVelocity: 1,
      periodVarianceMs: 5,
      velocityVariance: 0.5
    },
    orientParticles: false,
    particles: 'BulletMetalFlare'
  },
  BulletMetalSmokeEmitter: {
    cite: 'script:base/server/fx/bulletImpact_metal.cs:101',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionPeriodMs: 20,
      periodVarianceMs: 10,
      thetaMax: 180,
      velocityVariance: 0.5
    },
    orientParticles: false,
    particles: 'BulletMetalSmoke'
  },
  BulletMetalSparks2Emitter: {
    cite: 'script:base/server/fx/bulletImpact_metal.cs:44',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionPeriodMs: 20,
      ejectionVelocity: 20,
      periodVarianceMs: 5,
      thetaMax: 80,
      velocityVariance: 2
    },
    orientParticles: true,
    particles: 'BulletMetalSparks2'
  },
  BulletMetalSparksEmitter: {
    cite: 'script:base/server/fx/bulletImpact_metal.cs:16',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionPeriodMs: 20,
      ejectionVelocity: 20,
      periodVarianceMs: 5,
      thetaMax: 80,
      velocityVariance: 2
    },
    orientParticles: true,
    particles: 'BulletMetalSparks'
  },
  FenceSparkEmitter: {
    cite: 'script:base/server/fxdata.cs:22',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionOffset: 2,
      ejectionPeriodMs: 3,
      ejectionVelocity: 0.1,
      phiReferenceVel: 360,
      phiVariance: 0,
      velocityVariance: 0
    },
    orientParticles: false,
    particles: 'FenceSparkParticle'
  },
  FlakSmoke2Emitter: {
    cite: 'script:base/server/fx/explosion_flak.cs:53',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionOffset: 1.5,
      ejectionPeriodMs: 10,
      ejectionVelocity: 1,
      thetaMax: 180,
      velocityVariance: 0.5
    },
    orientParticles: false,
    particles: 'FlakSmoke2'
  },
  FlakSmokeEmitter: {
    cite: 'script:base/server/fx/explosion_flak.cs:22',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionOffset: 1,
      ejectionPeriodMs: 10,
      ejectionVelocity: 1,
      thetaMax: 180,
      velocityVariance: 0.5
    },
    orientParticles: false,
    particles: 'FlakSmoke'
  },
  FlakSparksEmitter: {
    cite: 'script:base/server/fx/explosion_flak.cs:84',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionPeriodMs: 3,
      ejectionVelocity: 60,
      periodVarianceMs: 1,
      thetaMax: 180,
      velocityVariance: 4
    },
    orientParticles: true,
    particles: 'FlakSparks'
  },
  GenericLargeFireballEmitter: {
    cite: 'script:base/server/fx/explosion_genericLarge.cs:150',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionPeriodMs: 10,
      ejectionVelocity: 3,
      lifetimeMs: 250,
      periodVarianceMs: 5,
      velocityVariance: 2
    },
    orientParticles: false,
    particles: 'GenericLargeFireball'
  },
  GenericLargeSmokeEmitter: {
    cite: 'script:base/server/fx/explosion_genericLarge.cs:119',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionOffset: 3,
      ejectionPeriodMs: 15,
      ejectionVelocity: 4.8,
      periodVarianceMs: 5,
      thetaMax: 180,
      velocityVariance: 2
    },
    orientParticles: false,
    particles: 'GenericLargeSmoke'
  },
  GenericLargeSparksEmitter: {
    cite: 'script:base/server/fx/explosion_genericLarge.cs:85',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionPeriodMs: 4,
      ejectionVelocity: 90,
      periodVarianceMs: 2,
      thetaMax: 180,
      velocityVariance: 4
    },
    orientParticles: true,
    particles: 'GenericLargeSparks'
  },
  GenericLargeSubFireballEmitter: {
    cite: 'script:base/server/fx/explosion_genericLarge.cs:19',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionOffset: 8,
      ejectionPeriodMs: 10,
      ejectionVelocity: 5,
      periodVarianceMs: 5,
      thetaMax: 120,
      velocityVariance: 3
    },
    orientParticles: false,
    particles: 'GenericLargeSubFireball'
  },
  GenericLargeSubSmokeEmitter: {
    cite: 'script:base/server/fx/explosion_genericLarge.cs:52',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionOffset: 7,
      ejectionPeriodMs: 20,
      ejectionVelocity: 6,
      periodVarianceMs: 10,
      thetaMax: 120,
      velocityVariance: 3
    },
    orientParticles: false,
    particles: 'GenericLargeSubSmoke'
  },
  GenericMediumFireballEmitter: {
    cite: 'script:base/server/fx/explosion_genericMedium.cs:151',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionPeriodMs: 10,
      ejectionVelocity: 3,
      periodVarianceMs: 5,
      velocityVariance: 2
    },
    orientParticles: false,
    particles: 'GenericMediumFireball'
  },
  GenericMediumSmokeEmitter: {
    cite: 'script:base/server/fx/explosion_genericMedium.cs:120',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionOffset: 2,
      ejectionPeriodMs: 15,
      ejectionVelocity: 4.8,
      periodVarianceMs: 5,
      thetaMax: 180,
      velocityVariance: 2
    },
    orientParticles: false,
    particles: 'GenericMediumSmoke'
  },
  GenericMediumSparksEmitter: {
    cite: 'script:base/server/fx/explosion_genericMedium.cs:86',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionPeriodMs: 5,
      ejectionVelocity: 60,
      periodVarianceMs: 2,
      thetaMax: 180,
      velocityVariance: 4
    },
    orientParticles: true,
    particles: 'GenericMediumSparks'
  },
  GenericMediumSubFireballEmitter: {
    cite: 'script:base/server/fx/explosion_genericMedium.cs:22',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionOffset: 4,
      ejectionPeriodMs: 10,
      ejectionVelocity: 3.5,
      periodVarianceMs: 5,
      thetaMax: 120,
      velocityVariance: 2
    },
    orientParticles: false,
    particles: 'GenericMediumSubFireball'
  },
  GenericMediumSubSmokeEmitter: {
    cite: 'script:base/server/fx/explosion_genericMedium.cs:55',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionOffset: 3,
      ejectionPeriodMs: 20,
      ejectionVelocity: 4,
      periodVarianceMs: 10,
      velocityVariance: 2
    },
    orientParticles: false,
    particles: 'GenericMediumSubSmoke'
  },
  HeavyDamageSmoke: {
    cite: 'script:base/server/player.cs:33',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionOffset: 0.8,
      ejectionPeriodMs: 20,
      ejectionVelocity: 1.8,
      periodVarianceMs: 6,
      thetaMax: 20,
      velocityVariance: 0.5
    },
    orientParticles: false,
    particles: 'HeavyDamageSmokeParticle'
  },
  TargetDebrisFireEmitter: {
    cite: 'script:base/server/fx/debris_target.cs:22',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionOffset: 0.3,
      ejectionPeriodMs: 8,
      ejectionVelocity: 5,
      periodVarianceMs: 4,
      thetaMax: 180,
      velocityVariance: 3
    },
    orientParticles: false,
    particles: 'TargetDebrisFire'
  },
  TargetDebrisSmokeEmitter: {
    cite: 'script:base/server/fx/debris_target.cs:55',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionOffset: 0.3,
      ejectionPeriodMs: 30,
      ejectionVelocity: 5,
      periodVarianceMs: 10,
      thetaMax: 180,
      velocityVariance: 3
    },
    orientParticles: false,
    particles: 'TargetDebrisSmoke'
  },
  TargetMajorBlastEmitter: {
    cite: 'script:base/server/fx/explosion_targetmajor.cs:23',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionOffset: 0.4,
      ejectionPeriodMs: 10,
      ejectionVelocity: 105,
      periodVarianceMs: 5,
      thetaMax: 55,
      velocityVariance: 10
    },
    orientParticles: true,
    particles: 'TargetMajorBlast'
  },
  TargetMajorPointEmitter: {
    cite: 'script:base/server/fx/explosion_targetmajor.cs:209',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionOffset: 3,
      ejectionPeriodMs: 10,
      ejectionVelocity: 6,
      periodVarianceMs: 5,
      thetaMax: 120,
      velocityVariance: 2
    },
    orientParticles: false,
    particles: 'TargetMajorPoint'
  },
  TargetMajorSparksEmitter: {
    cite: 'script:base/server/fx/explosion_targetmajor.cs:147',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionPeriodMs: 5,
      ejectionVelocity: 80,
      periodVarianceMs: 2,
      thetaMax: 180,
      velocityVariance: 4
    },
    orientParticles: true,
    particles: 'TargetMajorSparks'
  },
  TargetMajorSubDirtEmitter: {
    cite: 'script:base/server/fx/explosion_targetmajor.cs:115',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionPeriodMs: 20,
      ejectionVelocity: 35,
      periodVarianceMs: 10,
      thetaMax: 15,
      velocityVariance: 10
    },
    orientParticles: false,
    particles: 'TargetMajorSubDirt'
  },
  TargetMajorSubFireballEmitter: {
    cite: 'script:base/server/fx/explosion_targetmajor.cs:55',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionOffset: 5,
      ejectionPeriodMs: 25,
      ejectionVelocity: 15,
      periodVarianceMs: 15,
      thetaMax: 150,
      velocityVariance: 3
    },
    orientParticles: false,
    particles: 'TargetMajorSubFireball'
  },
  TargetMajorSubSmokeEmitter: {
    cite: 'script:base/server/fx/explosion_targetmajor.cs:85',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionOffset: 7,
      ejectionPeriodMs: 15,
      ejectionVelocity: 8,
      periodVarianceMs: 10,
      velocityVariance: 2
    },
    orientParticles: false,
    particles: 'TargetMajorSubSmoke'
  },
  TargetMajorVolumeEmitter: {
    cite: 'script:base/server/fx/explosion_targetmajor.cs:181',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionOffset: 7,
      ejectionPeriodMs: 25,
      ejectionVelocity: 4,
      periodVarianceMs: 15,
      thetaMax: 180,
      thetaMin: 120,
      velocityVariance: 2
    },
    orientParticles: false,
    particles: 'TargetMajorVolume'
  },
  TargetMinorBlastEmitter: {
    cite: 'script:base/server/fx/explosion_targetminor.cs:23',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionOffset: 0.4,
      ejectionPeriodMs: 8,
      ejectionVelocity: 80,
      periodVarianceMs: 5,
      thetaMax: 55,
      thetaMin: 10,
      velocityVariance: 10
    },
    orientParticles: true,
    particles: 'TargetMinorBlast'
  },
  TargetMinorFireballEmitter: {
    cite: 'script:base/server/fx/explosion_targetminor.cs:189',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionPeriodMs: 10,
      ejectionVelocity: 3,
      lifetimeMs: 250,
      periodVarianceMs: 5,
      velocityVariance: 2
    },
    orientParticles: false,
    particles: 'TargetMinorFireball'
  },
  TargetMinorSmokeEmitter: {
    cite: 'script:base/server/fx/explosion_targetminor.cs:158',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionOffset: 5,
      ejectionPeriodMs: 20,
      ejectionVelocity: 4.8,
      periodVarianceMs: 10,
      thetaMax: 180,
      velocityVariance: 2
    },
    orientParticles: false,
    particles: 'TargetMinorSmoke'
  },
  TargetMinorSparksEmitter: {
    cite: 'script:base/server/fx/explosion_targetminor.cs:124',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionPeriodMs: 5,
      ejectionVelocity: 60,
      periodVarianceMs: 2,
      thetaMax: 80,
      velocityVariance: 4
    },
    orientParticles: true,
    particles: 'TargetMinorSparks'
  },
  TargetMinorSubFireballEmitter: {
    cite: 'script:base/server/fx/explosion_targetminor.cs:58',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionOffset: 4,
      ejectionPeriodMs: 20,
      ejectionVelocity: 5,
      periodVarianceMs: 10,
      velocityVariance: 3
    },
    orientParticles: false,
    particles: 'TargetMinorSubFireball'
  },
  TargetMinorSubSmokeEmitter: {
    cite: 'script:base/server/fx/explosion_targetminor.cs:91',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionOffset: 7,
      ejectionPeriodMs: 20,
      ejectionVelocity: 10,
      periodVarianceMs: 10,
      velocityVariance: 3
    },
    orientParticles: false,
    particles: 'TargetMinorSubSmoke'
  },
  WeaponBoltEmitter1: {
    cite: 'script:base/server/fxdata.cs:203',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionPeriodMs: 2,
      ejectionVelocity: 0.1,
      velocityVariance: 0.05
    },
    orientParticles: false,
    particles: 'WeaponBoltParticle1'
  },
  WeaponBoltEmitter2: {
    cite: 'script:base/server/fxdata.cs:291',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionPeriodMs: 2,
      ejectionVelocity: 0.1,
      velocityVariance: 0.05
    },
    orientParticles: false,
    particles: 'WeaponBoltParticle2'
  },
  WeaponBoltEmitter2Fast: {
    cite: 'script:base/server/fxdata.cs:236',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionPeriodMs: 2,
      ejectionVelocity: 0.1,
      velocityVariance: 0.05
    },
    orientParticles: false,
    particles: 'WeaponBoltParticle2Fast'
  },
  WeaponBoltEmitter3: {
    cite: 'script:base/server/fxdata.cs:324',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionOffset: 0.1,
      ejectionPeriodMs: 2,
      ejectionVelocity: 0.1,
      velocityVariance: 0.05
    },
    orientParticles: false,
    particles: 'WeaponBoltParticle3'
  },
  WeaponBoltEmitter4: {
    cite: 'script:base/server/fxdata.cs:357',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionPeriodMs: 12,
      ejectionVelocity: 0.1,
      velocityVariance: 0.05
    },
    orientParticles: false,
    particles: 'WeaponBoltParticle4'
  },
  WeaponBoltEmitter6: {
    cite: 'script:base/server/fxdata.cs:422',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionOffset: 0.5,
      ejectionPeriodMs: 2,
      ejectionVelocity: 0.1,
      velocityVariance: 0.05
    },
    orientParticles: false,
    particles: 'WeaponBoltParticle6'
  },
  WeaponBoltEmitter7: {
    cite: 'script:base/server/fxdata.cs:455',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionOffset: 0.5,
      ejectionPeriodMs: 4,
      ejectionVelocity: 0.1,
      velocityVariance: 0.05
    },
    orientParticles: false,
    particles: 'WeaponBoltParticle7'
  },
  WeaponBoltEmitter8: {
    cite: 'script:base/server/fxdata.cs:488',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionOffset: 0.5,
      ejectionPeriodMs: 2,
      ejectionVelocity: 0.1,
      velocityVariance: 0.05
    },
    orientParticles: false,
    particles: 'WeaponBoltParticle8'
  },
  WeaponBoltEmitterFastBlack: {
    cite: 'script:base/server/fxdata.cs:265',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionPeriodMs: 2,
      ejectionVelocity: 0.1,
      velocityVariance: 0.05
    },
    orientParticles: false,
    particles: 'WeaponBoltParticleFastBlack'
  },
  WeaponBoltEmitterFastBlue: {
    cite: 'script:base/server/fxdata.cs:252',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionPeriodMs: 2,
      ejectionVelocity: 0.1,
      velocityVariance: 0.05
    },
    orientParticles: false,
    particles: 'WeaponBoltParticleFastBlue'
  },
  WeaponExplosionFireEmitter1: {
    cite: 'script:base/server/fxdata.cs:984',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionPeriodMs: 10,
      ejectionVelocity: 0.8,
      lifetimeMs: 250,
      thetaMax: 180,
      velocityVariance: 0.5
    },
    orientParticles: false,
    particles: 'WeaponExplosionFire1'
  },
  WeaponExplosionFireEmitter3: {
    cite: 'script:base/server/fxdata.cs:1051',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionPeriodMs: 10,
      ejectionVelocity: 0.8,
      lifetimeMs: 250,
      thetaMax: 180,
      velocityVariance: 0.5
    },
    orientParticles: false,
    particles: 'WeaponExplosionFire3'
  },
  WeaponExplosionFireEmitter5: {
    cite: 'script:base/server/fxdata.cs:1121',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionPeriodMs: 10,
      ejectionVelocity: 0.8,
      lifetimeMs: 250,
      thetaMax: 15,
      thetaMin: 10,
      velocityVariance: 0.5
    },
    orientParticles: false,
    particles: 'WeaponExplosionFire5'
  },
  WeaponExplosionSmokeEmitter2: {
    cite: 'script:base/server/fxdata.cs:1262',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionOffset: 2,
      ejectionPeriodMs: 1,
      ejectionVelocity: 4,
      lifetimeMs: 250,
      thetaMax: 95,
      thetaMin: 90,
      velocityVariance: 0.5
    },
    orientParticles: false,
    particles: 'WeaponExplosionSmoke2'
  },
  WeaponExplosionSmokeEmitter4: {
    cite: 'script:base/server/fxdata.cs:1337',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionPeriodMs: 5,
      ejectionVelocity: 4,
      lifetimeMs: 250,
      thetaMax: 95,
      thetaMin: 90,
      velocityVariance: 0.5
    },
    orientParticles: false,
    particles: 'WeaponExplosionSmoke4'
  },
  WeaponExplosionSmokeEmitter6: {
    cite: 'script:base/server/fxdata.cs:1407',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionOffset: 5,
      ejectionPeriodMs: 10,
      ejectionVelocity: 4,
      lifetimeMs: 250,
      thetaMax: 180,
      velocityVariance: 0.5
    },
    orientParticles: false,
    particles: 'WeaponExplosionSmoke6'
  },
  WeaponExplosionSmokeEmitter7: {
    cite: 'script:base/server/fxdata.cs:1442',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionOffset: 1,
      ejectionPeriodMs: 5,
      ejectionVelocity: 4,
      lifetimeMs: 1000,
      thetaMax: 95,
      thetaMin: 90,
      velocityVariance: 0.5
    },
    orientParticles: false,
    particles: 'WeaponExplosionSmoke7'
  },
  WeaponExplosionSmokeEmitter9: {
    cite: 'script:base/server/fxdata.cs:1516',
    data: {
      ...EMITTER_DEFAULTS,
      ejectionOffset: 2,
      ejectionPeriodMs: 1,
      ejectionVelocity: 4,
      lifetimeMs: 200,
      thetaMax: 95,
      thetaMin: 90,
      velocityVariance: 0.5
    },
    orientParticles: false,
    particles: 'WeaponExplosionSmoke9'
  }
} as const satisfies Record<string, EmitterBlock>;

export const WEAPON_PARTICLES = {
  BulletMetalFlare: {
    cite: 'script:base/server/fx/bulletImpact_metal.cs:55',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [1, 0.9, 0.8, 0.5],
        [0.8, 0.4, 0, 0.25],
        [0, 0, 0, 0],
        [1, 1, 1, 1]
      ],
      lifetimeMs: 100,
      lifetimeVarianceMs: 50,
      sizes: [1, 2, 3, 1],
      spinRandomMax: 180,
      spinRandomMin: -180,
      times: [0, 0.5, 1, 2]
    },
    texture: 'fx/exp_particles/explosion',
    useInverseAlpha: false
  },
  BulletMetalSmoke: {
    cite: 'script:base/server/fx/bulletImpact_metal.cs:83',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [0.9, 0.85, 0.8, 0.25],
        [1, 1, 1, 0.1],
        [1, 1, 1, 0],
        [1, 1, 1, 1]
      ],
      gravityCoefficient: -0.1,
      lifetimeMs: 800,
      lifetimeVarianceMs: 300,
      sizes: [2, 8, 14, 1],
      spinRandomMax: 180,
      spinRandomMin: -180,
      times: [0, 0.5, 1, 2]
    },
    texture: 'fx/exp_particles/flame01',
    useInverseAlpha: true
  },
  BulletMetalSparks: {
    cite: 'script:base/server/fx/bulletImpact_metal.cs:1',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [1, 0.9, 0.8, 1],
        [1, 0.5, 0, 0.7],
        [0.8, 0.4, 0, 0],
        [1, 1, 1, 1]
      ],
      lifetimeMs: 100,
      lifetimeVarianceMs: 20,
      sizes: [0.25, 0.75, 1.5, 1],
      times: [0, 0.5, 1, 2]
    },
    texture: 'fx/exp_particles/spark',
    useInverseAlpha: false
  },
  BulletMetalSparks2: {
    cite: 'script:base/server/fx/bulletImpact_metal.cs:27',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [1, 1, 1, 1],
        [1, 0.9, 0.8, 0.5],
        [0.8, 0.4, 0, 0],
        [1, 1, 1, 1]
      ],
      lifetimeMs: 80,
      lifetimeVarianceMs: 20,
      sizes: [0.2, 0.7, 1, 1],
      times: [0, 0.5, 1, 2]
    },
    texture: 'fx/exp_particles/spark',
    useInverseAlpha: false
  },
  FenceSparkParticle: {
    cite: 'script:base/server/fxdata.cs:1',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [0, 0, 1, 1],
        [0.9, 0.95, 1, 0.5],
        [0, 0, 1, 0],
        [1, 1, 1, 1]
      ],
      gravityCoefficient: -1,
      lifetimeMs: 15000,
      spinRandomMax: 90,
      spinRandomMin: -90,
      times: [0, 0.08, 0.5, 2],
      windCoefficient: 0
    },
    texture: 'shapes/particles/burst',
    useInverseAlpha: false
  },
  FlakSmoke: {
    cite: 'script:base/server/fx/explosion_flak.cs:1',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [0.9, 0.7, 0.4, 0.9],
        [0.2, 0.2, 0.2, 0.9],
        [0.1, 0.1, 0.1, 0],
        [1, 1, 1, 1]
      ],
      constantAcceleration: -0.3,
      inheritedVelFactor: 0.25,
      lifetimeMs: 2400,
      lifetimeVarianceMs: 800,
      sizes: [2.5, 5, 7.5, 1],
      spinRandomMax: 80,
      spinRandomMin: -80,
      times: [0, 0.1, 1, 2]
    },
    texture: 'fx/exp_particles/flame01',
    useInverseAlpha: true
  },
  FlakSmoke2: {
    cite: 'script:base/server/fx/explosion_flak.cs:32',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [0.9, 0.6, 0.2, 1],
        [0.2, 0.2, 0.2, 0.9],
        [0.1, 0.1, 0.1, 0],
        [1, 1, 1, 1]
      ],
      constantAcceleration: -0.3,
      inheritedVelFactor: 0.25,
      lifetimeMs: 2400,
      lifetimeVarianceMs: 800,
      sizes: [2, 4, 6, 1],
      spinRandomMax: 80,
      spinRandomMin: -80,
      times: [0, 0.1, 1, 2]
    },
    texture: 'fx/exp_particles/flame01',
    useInverseAlpha: true
  },
  FlakSparks: {
    cite: 'script:base/server/fx/explosion_flak.cs:63',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [1, 0.9, 0.8, 0.2],
        [1, 0.9, 0.8, 0.55],
        [0.8, 0.4, 0, 0],
        [1, 1, 1, 1]
      ],
      gravityCoefficient: 1,
      inheritedVelFactor: 0.4,
      lifetimeMs: 100,
      lifetimeVarianceMs: 50,
      sizes: [2, 5, 2, 1],
      times: [0, 0.35, 1, 2]
    },
    texture: 'fx/exp_particles/spark',
    useInverseAlpha: false
  },
  GenericLargeFireball: {
    cite: 'script:base/server/fx/explosion_genericLarge.cs:129',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [1, 0.9, 0.8, 0.9],
        [0.8, 0.4, 0, 0.3],
        [0, 0, 0, 0],
        [1, 1, 1, 1]
      ],
      gravityCoefficient: -0.5,
      lifetimeMs: 500,
      lifetimeVarianceMs: 200,
      sizes: [15, 30, 10, 1],
      spinRandomMax: 180,
      spinRandomMin: -180,
      times: [0, 0.35, 1, 2]
    },
    texture: 'fx/exp_particles/explosion',
    useInverseAlpha: false
  },
  GenericLargeSmoke: {
    cite: 'script:base/server/fx/explosion_genericLarge.cs:98',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [0.4, 0.3, 0.2, 0.3],
        [0.2, 0.2, 0.2, 1],
        [0.4, 0.4, 0.4, 0],
        [1, 1, 1, 1]
      ],
      gravityCoefficient: -0.4,
      lifetimeMs: 1200,
      lifetimeVarianceMs: 400,
      sizes: [12, 24, 36, 1],
      spinRandomMax: 80,
      spinRandomMin: -80,
      times: [0, 0.5, 1, 2]
    },
    texture: 'fx/exp_particles/smoke01',
    useInverseAlpha: true
  },
  GenericLargeSparks: {
    cite: 'script:base/server/fx/explosion_genericLarge.cs:64',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [1, 0.9, 0.8, 0],
        [1, 0.9, 0.8, 0.8],
        [0.8, 0.4, 0, 0],
        [1, 1, 1, 1]
      ],
      gravityCoefficient: 1,
      inheritedVelFactor: 0.4,
      lifetimeMs: 200,
      lifetimeVarianceMs: 100,
      sizes: [2, 7, 2, 1],
      times: [0, 0.35, 1, 2]
    },
    texture: 'fx/exp_particles/spark',
    useInverseAlpha: false
  },
  GenericLargeSubFireball: {
    cite: 'script:base/server/fx/explosion_genericLarge.cs:1',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [1, 0.9, 0.8, 0.1],
        [1, 0.5, 0, 0.3],
        [0.1, 0.1, 0.1, 0],
        [1, 1, 1, 1]
      ],
      gravityCoefficient: -4,
      lifetimeMs: 500,
      lifetimeVarianceMs: 200,
      sizes: [8, 16, 12, 1],
      spinRandomMax: 280,
      spinRandomMin: -280,
      times: [0, 0.35, 1, 2]
    },
    texture: 'fx/exp_particles/explosion',
    useInverseAlpha: false
  },
  GenericLargeSubSmoke: {
    cite: 'script:base/server/fx/explosion_genericLarge.cs:31',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [0.4, 0.3, 0.2, 0.2],
        [0.5, 0.5, 0.5, 0.8],
        [0.1, 0.1, 0.1, 0],
        [1, 1, 1, 1]
      ],
      gravityCoefficient: -1.5,
      lifetimeMs: 1200,
      lifetimeVarianceMs: 400,
      sizes: [4, 16, 24, 1],
      spinRandomMax: 60,
      spinRandomMin: -60,
      times: [0, 0.25, 1, 2]
    },
    texture: 'fx/exp_particles/smoke01',
    useInverseAlpha: true
  },
  GenericMediumFireball: {
    cite: 'script:base/server/fx/explosion_genericMedium.cs:130',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [1, 0.9, 0.8, 0.9],
        [0.8, 0.4, 0, 0.3],
        [0, 0, 0, 0],
        [1, 1, 1, 1]
      ],
      gravityCoefficient: -0.5,
      lifetimeMs: 400,
      lifetimeVarianceMs: 200,
      sizes: [4.5, 18, 9.5, 1],
      spinRandomMax: 180,
      spinRandomMin: -180,
      times: [0, 0.35, 1, 2]
    },
    texture: 'fx/exp_particles/explosion',
    useInverseAlpha: false
  },
  GenericMediumSmoke: {
    cite: 'script:base/server/fx/explosion_genericMedium.cs:99',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [0.9, 0.8, 0.7, 0],
        [0.2, 0.2, 0.2, 0.8],
        [0.4, 0.4, 0.4, 0],
        [1, 1, 1, 1]
      ],
      gravityCoefficient: -0.4,
      lifetimeVarianceMs: 600,
      sizes: [6, 10, 20, 1],
      spinRandomMax: 80,
      spinRandomMin: -80,
      times: [0, 0.5, 1, 2]
    },
    texture: 'fx/exp_particles/smoke01',
    useInverseAlpha: true
  },
  GenericMediumSparks: {
    cite: 'script:base/server/fx/explosion_genericMedium.cs:67',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [1, 0.9, 0.8, 0.2],
        [1, 0.9, 0.8, 0.8],
        [0.8, 0.4, 0, 0],
        [1, 1, 1, 1]
      ],
      gravityCoefficient: 1,
      inheritedVelFactor: 0.4,
      lifetimeMs: 200,
      lifetimeVarianceMs: 50,
      sizes: [1, 4, 1, 1],
      times: [0, 0.35, 1, 2]
    },
    texture: 'fx/exp_particles/spark',
    useInverseAlpha: false
  },
  GenericMediumSubFireball: {
    cite: 'script:base/server/fx/explosion_genericMedium.cs:1',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [1, 0.9, 0.8, 0.1],
        [1, 0.5, 0, 0.3],
        [0.1, 0.1, 0.1, 0],
        [1, 1, 1, 1]
      ],
      gravityCoefficient: -5,
      lifetimeMs: 350,
      lifetimeVarianceMs: 100,
      sizes: [1, 6, 8, 1],
      spinRandomMax: 280,
      spinRandomMin: -280,
      times: [0, 0.2, 1, 2]
    },
    texture: 'fx/exp_particles/explosion',
    useInverseAlpha: false
  },
  GenericMediumSubSmoke: {
    cite: 'script:base/server/fx/explosion_genericMedium.cs:34',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [0.8, 0.7, 0.6, 0.2],
        [0.5, 0.5, 0.5, 0.8],
        [0.1, 0.1, 0.1, 0],
        [1, 1, 1, 1]
      ],
      gravityCoefficient: -1.5,
      lifetimeMs: 800,
      lifetimeVarianceMs: 200,
      sizes: [3, 12, 20, 1],
      spinRandomMax: 60,
      spinRandomMin: -60,
      times: [0, 0.25, 1, 2]
    },
    texture: 'fx/exp_particles/smoke01',
    useInverseAlpha: true
  },
  HeavyDamageSmokeParticle: {
    cite: 'script:base/server/player.cs:12',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [0.7, 0.7, 0.7, 0],
        [0.3, 0.3, 0.3, 0.7],
        [0, 0, 0, 0],
        [1, 1, 1, 1]
      ],
      gravityCoefficient: -0.01,
      inheritedVelFactor: 0.5,
      lifetimeMs: 2000,
      lifetimeVarianceMs: 200,
      sizes: [0.1, 0.6, 1, 1],
      spinRandomMax: 90,
      spinRandomMin: -90,
      times: [0, 0.5, 1, 2]
    },
    texture: 'smoke',
    useInverseAlpha: true
  },
  TargetDebrisFire: {
    cite: 'script:base/server/fx/debris_target.cs:1',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [1, 0.9, 0.8, 0.2],
        [1, 0.5, 0, 0.6],
        [0.1, 0.1, 0.1, 0],
        [1, 1, 1, 1]
      ],
      gravityCoefficient: -1,
      lifetimeMs: 300,
      lifetimeVarianceMs: 100,
      sizes: [1, 2, 1, 1],
      spinRandomMax: 280,
      spinRandomMin: -280,
      times: [0, 0.5, 1, 2]
    },
    texture: 'fx/exp_particles/flame02',
    useInverseAlpha: false
  },
  TargetDebrisSmoke: {
    cite: 'script:base/server/fx/debris_target.cs:34',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [1, 0.9, 0.8, 0.1],
        [0.5, 0.5, 0.5, 0.4],
        [0.3, 0.3, 0.3, 0],
        [1, 1, 1, 1]
      ],
      gravityCoefficient: -1.5,
      lifetimeMs: 800,
      lifetimeVarianceMs: 400,
      sizes: [2, 7, 12, 1],
      spinRandomMax: 60,
      spinRandomMin: -60,
      times: [0, 0.5, 1, 2]
    },
    texture: 'fx/exp_particles/smoke02',
    useInverseAlpha: true
  },
  TargetMajorBlast: {
    cite: 'script:base/server/fx/explosion_targetmajor.cs:1',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [1, 0.9, 0.8, 0.2],
        [0.9, 0.8, 0.7, 1],
        [1, 1, 1, 0],
        [1, 1, 1, 1]
      ],
      dragCoefficient: 5,
      inheritedVelFactor: 0.2,
      lifetimeMs: 800,
      lifetimeVarianceMs: 300,
      sizes: [16, 30, 60, 1],
      spinRandomMax: 20,
      spinRandomMin: -20,
      times: [0, 0.5, 1, 2],
      windCoefficient: 0
    },
    texture: 'fx/exp_particles/dirtblast01',
    useInverseAlpha: true
  },
  TargetMajorPoint: {
    cite: 'script:base/server/fx/explosion_targetmajor.cs:191',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [1, 0.9, 0.8, 0.9],
        [0.8, 0.4, 0, 0.2],
        [0, 0, 0, 0],
        [1, 1, 1, 1]
      ],
      gravityCoefficient: -3,
      lifetimeMs: 500,
      lifetimeVarianceMs: 200,
      sizes: [2, 25, 12, 1],
      spinRandomMax: 180,
      spinRandomMin: -180,
      times: [0, 0.35, 1, 2]
    },
    texture: 'fx/exp_particles/explosion',
    useInverseAlpha: false
  },
  TargetMajorSparks: {
    cite: 'script:base/server/fx/explosion_targetmajor.cs:126',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [1, 0.9, 0.8, 0.2],
        [1, 0.9, 0.8, 0.6],
        [0.8, 0.4, 0, 0],
        [1, 1, 1, 1]
      ],
      gravityCoefficient: 1,
      inheritedVelFactor: 0.4,
      lifetimeMs: 200,
      lifetimeVarianceMs: 100,
      sizes: [2, 6, 2, 1],
      times: [0, 0.35, 1, 2]
    },
    texture: 'fx/exp_particles/spark',
    useInverseAlpha: false
  },
  TargetMajorSubDirt: {
    cite: 'script:base/server/fx/explosion_targetmajor.cs:97',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [0.8, 0.7, 0.6, 0],
        [0.3, 0.3, 0.3, 0.5],
        [0.2, 0.2, 0.2, 0],
        [1, 1, 1, 1]
      ],
      gravityCoefficient: 4,
      lifetimeMs: 800,
      lifetimeVarianceMs: 200,
      sizes: [10, 20, 30, 1],
      spinRandomMax: 60,
      spinRandomMin: -60,
      times: [0, 0.5, 1, 2]
    },
    texture: 'fx/exp_particles/dirt',
    useInverseAlpha: true
  },
  TargetMajorSubFireball: {
    cite: 'script:base/server/fx/explosion_targetmajor.cs:37',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [1, 0.9, 0.8, 0.7],
        [1, 0.5, 0, 0.4],
        [0.3, 0.2, 0.1, 0],
        [1, 1, 1, 1]
      ],
      gravityCoefficient: -2,
      lifetimeMs: 600,
      lifetimeVarianceMs: 200,
      sizes: [2, 16, 6, 1],
      spinRandomMax: 280,
      spinRandomMin: -280,
      times: [0, 0.35, 1, 2]
    },
    texture: 'fx/exp_particles/explosion',
    useInverseAlpha: false
  },
  TargetMajorSubSmoke: {
    cite: 'script:base/server/fx/explosion_targetmajor.cs:67',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [1, 0.9, 0.8, 0.3],
        [0.45, 0.43, 0.4, 0.9],
        [0.1, 0.1, 0.1, 0],
        [1, 1, 1, 1]
      ],
      gravityCoefficient: -0.5,
      lifetimeMs: 1600,
      lifetimeVarianceMs: 400,
      sizes: [4, 20, 30, 1],
      spinRandomMax: 60,
      spinRandomMin: -60,
      times: [0, 0.35, 1, 2]
    },
    texture: 'fx/exp_particles/smoke02',
    useInverseAlpha: true
  },
  TargetMajorVolume: {
    cite: 'script:base/server/fx/explosion_targetmajor.cs:160',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [1, 0.9, 0.8, 0.9],
        [0.35, 0.3, 0.25, 0.7],
        [0.5, 0.45, 0.4, 0],
        [1, 1, 1, 1]
      ],
      gravityCoefficient: -0.2,
      lifetimeMs: 1300,
      lifetimeVarianceMs: 400,
      sizes: [4, 16, 24, 1],
      spinRandomMax: 180,
      spinRandomMin: -180,
      times: [0, 0.4, 1, 2]
    },
    texture: 'fx/exp_particles/smoke01',
    useInverseAlpha: true
  },
  TargetMinorBlast: {
    cite: 'script:base/server/fx/explosion_targetminor.cs:1',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [1, 0.9, 0.8, 0.5],
        [0.9, 0.8, 0.7, 1],
        [1, 1, 1, 0],
        [1, 1, 1, 1]
      ],
      dragCoefficient: 5,
      inheritedVelFactor: 0.2,
      lifetimeMs: 800,
      lifetimeVarianceMs: 300,
      sizes: [8, 15, 30, 1],
      spinRandomMax: 20,
      spinRandomMin: -20,
      times: [0, 0.5, 1, 2],
      windCoefficient: 0
    },
    texture: 'fx/exp_particles/dirtblast01',
    useInverseAlpha: true
  },
  TargetMinorFireball: {
    cite: 'script:base/server/fx/explosion_targetminor.cs:168',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [1, 0.9, 0.8, 0.9],
        [0.8, 0.4, 0, 0.3],
        [0, 0, 0, 0],
        [1, 1, 1, 1]
      ],
      gravityCoefficient: -0.5,
      lifetimeMs: 500,
      lifetimeVarianceMs: 200,
      sizes: [12, 20, 8, 1],
      spinRandomMax: 180,
      spinRandomMin: -180,
      times: [0, 0.35, 1, 2]
    },
    texture: 'fx/exp_particles/explosion',
    useInverseAlpha: false
  },
  TargetMinorSmoke: {
    cite: 'script:base/server/fx/explosion_targetminor.cs:137',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [1, 0.8, 0.6, 0],
        [0.3, 0.3, 0.3, 0.9],
        [1, 1, 1, 0],
        [1, 1, 1, 1]
      ],
      gravityCoefficient: -0.4,
      lifetimeMs: 1200,
      lifetimeVarianceMs: 800,
      sizes: [12, 18, 24, 1],
      spinRandomMax: 80,
      spinRandomMin: -80,
      times: [0, 0.5, 1, 2]
    },
    texture: 'fx/exp_particles/smoke01',
    useInverseAlpha: true
  },
  TargetMinorSparks: {
    cite: 'script:base/server/fx/explosion_targetminor.cs:103',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [1, 0.9, 0.8, 0.2],
        [1, 0.9, 0.8, 0.55],
        [0.8, 0.4, 0, 0],
        [1, 1, 1, 1]
      ],
      gravityCoefficient: 1,
      inheritedVelFactor: 0.4,
      lifetimeMs: 250,
      lifetimeVarianceMs: 100,
      sizes: [2, 6, 2, 1],
      times: [0, 0.35, 1, 2]
    },
    texture: 'fx/exp_particles/spark',
    useInverseAlpha: false
  },
  TargetMinorSubFireball: {
    cite: 'script:base/server/fx/explosion_targetminor.cs:37',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [1, 0.9, 0.8, 0.1],
        [1, 0.5, 0, 0.3],
        [0.1, 0.1, 0.1, 0],
        [1, 1, 1, 1]
      ],
      gravityCoefficient: -3,
      lifetimeMs: 400,
      lifetimeVarianceMs: 200,
      sizes: [4, 12, 7, 1],
      spinRandomMax: 280,
      spinRandomMin: -280,
      times: [0, 0.5, 1, 2]
    },
    texture: 'fx/exp_particles/explosion',
    useInverseAlpha: false
  },
  TargetMinorSubSmoke: {
    cite: 'script:base/server/fx/explosion_targetminor.cs:70',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [1, 0.9, 0.8, 0.2],
        [0.5, 0.5, 0.5, 0.7],
        [0.1, 0.1, 0.1, 0],
        [1, 1, 1, 1]
      ],
      gravityCoefficient: -0.5,
      lifetimeMs: 1200,
      lifetimeVarianceMs: 400,
      sizes: [4, 18, 32, 1],
      spinRandomMax: 60,
      spinRandomMin: -60,
      times: [0, 0.5, 1, 2]
    },
    texture: 'fx/exp_particles/smoke02',
    useInverseAlpha: true
  },
  WeaponBoltParticle1: {
    cite: 'script:base/server/fxdata.cs:182',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [0.1, 0.1, 0.1, 1],
        [0.1, 0.1, 0.1, 1],
        [0.1, 0.1, 0.1, 0],
        [1, 1, 1, 1]
      ],
      gravityCoefficient: -0.1,
      lifetimeMs: 150,
      lifetimeVarianceMs: 10,
      sizes: [0.15, 0.2, 0.25, 1],
      spinRandomMax: 30,
      spinRandomMin: -30,
      times: [0, 0, 0.5, 1]
    },
    texture: 'smoke',
    useInverseAlpha: false
  },
  WeaponBoltParticle2: {
    cite: 'script:base/server/fxdata.cs:268',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [0.1, 0.1, 0.1, 1],
        [0.1, 0.1, 0.1, 1],
        [0.1, 0.1, 0.1, 0],
        [1, 1, 1, 1]
      ],
      gravityCoefficient: -0.1,
      lifetimeMs: 3000,
      lifetimeVarianceMs: 200,
      sizes: [0.2, 0.4, 1, 3],
      spinRandomMax: 30,
      spinRandomMin: -30,
      times: [0, 0, 0.5, 1],
      windCoefficient: 0.1
    },
    texture: 'shapes/particles/lenz1',
    useInverseAlpha: false
  },
  WeaponBoltParticle2Fast: {
    cite: 'script:base/server/fxdata.cs:212',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [0, 0, 0, 0],
        [0.1, 0.1, 0.1, 0.8],
        [0.1, 0.1, 0.1, 0.6],
        [0.1, 0.1, 0.1, 0.1]
      ],
      gravityCoefficient: -0.1,
      lifetimeMs: 500,
      lifetimeVarianceMs: 200,
      sizes: [0, 0.2, 0.4, 0.1],
      spinRandomMax: 30,
      spinRandomMin: -30,
      times: [0.1, 0.2, 0.5, 1],
      windCoefficient: 0.1
    },
    texture: 'shapes/particles/lenz1',
    useInverseAlpha: false
  },
  WeaponBoltParticle3: {
    cite: 'script:base/server/fxdata.cs:301',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [0, 0, 0, 0],
        [0.1, 0.1, 0.1, 1],
        [0.3, 0.2, 0.1, 1],
        [0.1, 0.1, 0.1, 0]
      ],
      gravityCoefficient: -0.1,
      lifetimeMs: 5000,
      lifetimeVarianceMs: 300,
      sizes: [1, 1, 1.5, 4],
      spinRandomMax: 30,
      spinRandomMin: -30,
      times: [0, 0, 0.5, 1]
    },
    texture: 'shapes/particles/smoke3',
    useInverseAlpha: false
  },
  WeaponBoltParticle4: {
    cite: 'script:base/server/fxdata.cs:334',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [0, 0, 0, 0],
        [0.3, 0.3, 0.3, 1],
        [0.3, 0.3, 0.8, 1],
        [0.3, 0.3, 0.3, 0]
      ],
      gravityCoefficient: -0.1,
      lifetimeMs: 5000,
      lifetimeVarianceMs: 10,
      sizes: [0.5, 1, 1, 1],
      spinRandomMax: 30,
      spinRandomMin: -30,
      times: [0, 0, 0.5, 1]
    },
    texture: 'smoke2',
    useInverseAlpha: false
  },
  WeaponBoltParticle6: {
    cite: 'script:base/server/fxdata.cs:399',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [0, 0, 0, 0],
        [0.1, 0.1, 0.1, 1],
        [0.2, 0.05, 0.2, 1],
        [0.1, 0.1, 0.1, 0]
      ],
      gravityCoefficient: -0.1,
      lifetimeVarianceMs: 200,
      sizes: [1, 1, 1.5, 4],
      spinRandomMax: 30,
      spinRandomMin: -30,
      times: [0, 0, 0.5, 1]
    },
    texture: 'shapes/particles/smoke5',
    useInverseAlpha: false
  },
  WeaponBoltParticle7: {
    cite: 'script:base/server/fxdata.cs:432',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [0, 0, 0, 0],
        [0.2, 0.2, 0.2, 1],
        [0.2, 0.2, 0.6, 1],
        [0.2, 0.2, 0.2, 0]
      ],
      gravityCoefficient: -0.1,
      lifetimeVarianceMs: 180,
      sizes: [1, 1, 1.5, 3],
      spinRandomMax: 30,
      spinRandomMin: -30,
      times: [0, 0, 0.5, 1]
    },
    texture: 'smoke4',
    useInverseAlpha: false
  },
  WeaponBoltParticle8: {
    cite: 'script:base/server/fxdata.cs:465',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [0, 0, 0, 0],
        [0.1, 0.1, 0.1, 1],
        [0.7, 0.3, 0, 1],
        [0.1, 0.1, 0.1, 0]
      ],
      gravityCoefficient: -0.1,
      lifetimeMs: 250,
      lifetimeVarianceMs: 90,
      sizes: [0, 0.1, 0.5, 2],
      spinRandomMax: 30,
      spinRandomMin: -30,
      times: [0, 0, 0.5, 1]
    },
    texture: 'shapes/particles/smoke6',
    useInverseAlpha: false
  },
  WeaponBoltParticleFastBlack: {
    cite: 'script:base/server/fxdata.cs:255',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [0.4, 0.4, 0.4, 0.8],
        [0.3, 0.3, 0.3, 0.8],
        [0.1, 0.1, 0.1, 0.5],
        [0, 0, 0, 0.1]
      ],
      gravityCoefficient: -0.1,
      lifetimeMs: 500,
      lifetimeVarianceMs: 200,
      sizes: [0.1, 0.3, 0.2, 0.05],
      spinRandomMax: 30,
      spinRandomMin: -30,
      times: [0.1, 0.2, 0.5, 1],
      windCoefficient: 0.1
    },
    texture: 'shapes/particles/lenz1',
    useInverseAlpha: false
  },
  WeaponBoltParticleFastBlue: {
    cite: 'script:base/server/fxdata.cs:246',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [0, 0, 0.9, 0.8],
        [0.1, 0.1, 0.3, 0.6],
        [0.1, 0.1, 0.6, 0.4],
        [0, 0, 0.1, 0.1]
      ],
      gravityCoefficient: -0.1,
      lifetimeMs: 500,
      lifetimeVarianceMs: 200,
      sizes: [0, 0.2, 0.4, 0.1],
      spinRandomMax: 30,
      spinRandomMin: -30,
      times: [0.1, 0.2, 0.5, 1],
      windCoefficient: 0.1
    },
    texture: 'shapes/particles/lenz1',
    useInverseAlpha: false
  },
  WeaponExplosionFire1: {
    cite: 'script:base/server/fxdata.cs:960',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [0.8, 0.4, 0, 1],
        [0.2, 0, 0, 1],
        [0, 0, 0, 0.5],
        [0, 0, 0, 0]
      ],
      constantAcceleration: 0.2,
      gravityCoefficient: -0.5,
      inheritedVelFactor: 0.5,
      lifetimeMs: 4000,
      lifetimeVarianceMs: 300,
      sizes: [0.5, 0.5, 1, 0.5],
      spinRandomMax: 80,
      spinRandomMin: -80,
      times: [0.1, 0.5, 1, 1.5]
    },
    texture: 'shapes/particles/lenz',
    useInverseAlpha: false
  },
  WeaponExplosionFire3: {
    cite: 'script:base/server/fxdata.cs:1030',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [0.8, 0.4, 0, 0.8],
        [0.2, 0, 0, 0.8],
        [0, 0, 0, 0],
        [1, 1, 1, 1]
      ],
      constantAcceleration: 0.1,
      inheritedVelFactor: 0.25,
      lifetimeMs: 1200,
      lifetimeVarianceMs: 300,
      sizes: [1.5, 0.9, 0.5, 1],
      spinRandomMax: 80,
      spinRandomMin: -80,
      times: [0, 0.5, 1, 2]
    },
    texture: 'fire',
    useInverseAlpha: false
  },
  WeaponExplosionFire5: {
    cite: 'script:base/server/fxdata.cs:1097',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [0.4, 1, 0.2, 1],
        [0.2, 0.8, 0.1, 0.7],
        [0.1, 0.7, 0, 0.5],
        [0, 0.6, 0, 0]
      ],
      constantAcceleration: 0.2,
      inheritedVelFactor: 0.5,
      lifetimeMs: 2500,
      lifetimeVarianceMs: 300,
      sizes: [1, 2, 3, 4],
      spinRandomMax: 80,
      spinRandomMin: -80,
      times: [0, 0.25, 0.5, 1]
    },
    texture: 'fire',
    useInverseAlpha: false
  },
  WeaponExplosionSmoke2: {
    cite: 'script:base/server/fxdata.cs:1238',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [0, 0, 0, 1],
        [0, 0, 0, 0.5],
        [0, 0, 0, 0.2],
        [0, 0, 0, 0]
      ],
      constantAcceleration: -0.3,
      inheritedVelFactor: 0.25,
      lifetimeMs: 2000,
      lifetimeVarianceMs: 300,
      sizes: [0.5, 1, 1.5, 2],
      spinRandomMax: 80,
      spinRandomMin: -80,
      times: [0, 0.2, 0.3, 1]
    },
    texture: 'smoke',
    useInverseAlpha: true
  },
  WeaponExplosionSmoke4: {
    cite: 'script:base/server/fxdata.cs:1312',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [0.56, 0.36, 0.26, 1],
        [0.2, 0.2, 0.2, 0.7],
        [0, 0, 0, 0.5],
        [0, 0, 0, 0]
      ],
      constantAcceleration: -0.2,
      inheritedVelFactor: 0.25,
      lifetimeMs: 5000,
      lifetimeVarianceMs: 300,
      sizes: [1, 2, 3, 4],
      spinRandomMax: 80,
      spinRandomMin: -80,
      times: [0, 0.2, 0.3, 1],
      windCoefficient: 0
    },
    texture: 'smoke',
    useInverseAlpha: true
  },
  WeaponExplosionSmoke6: {
    cite: 'script:base/server/fxdata.cs:1386',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [0.56, 0.36, 0.26, 1],
        [0.2, 0.2, 0.2, 0.5],
        [0, 0, 0, 0],
        [1, 1, 1, 1]
      ],
      constantAcceleration: -0.3,
      inheritedVelFactor: 0.25,
      lifetimeMs: 2000,
      lifetimeVarianceMs: 300,
      sizes: [5, 10, 15, 1],
      spinRandomMax: 80,
      spinRandomMin: -80,
      times: [0, 0.5, 1, 2]
    },
    texture: 'smoke',
    useInverseAlpha: true
  },
  WeaponExplosionSmoke7: {
    cite: 'script:base/server/fxdata.cs:1418',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [0.8, 1, 0, 1],
        [0.6, 0.8, 0, 0.7],
        [0.5, 0.8, 0, 0.5],
        [0.2, 0.8, 0, 0]
      ],
      constantAcceleration: -0.3,
      inheritedVelFactor: 0.25,
      lifetimeMs: 2000,
      lifetimeVarianceMs: 300,
      sizes: [1, 2, 3, 4],
      spinRandomMax: 80,
      spinRandomMin: -80,
      times: [0, 0.2, 0.5, 1]
    },
    texture: 'smoke4',
    useInverseAlpha: true
  },
  WeaponExplosionSmoke9: {
    cite: 'script:base/server/fxdata.cs:1492',
    data: {
      ...PARTICLE_DEFAULTS,
      colors: [
        [0.56, 0.36, 0.26, 1],
        [0.2, 0.2, 0.2, 0.7],
        [0, 0, 0, 0.5],
        [0, 0, 0, 0]
      ],
      constantAcceleration: -0.5,
      inheritedVelFactor: 0.25,
      lifetimeMs: 500,
      lifetimeVarianceMs: 100,
      sizes: [0.5, 0.5, 1, 2],
      spinRandomMax: 80,
      spinRandomMin: -80,
      times: [0.1, 0.5, 1, 1.5]
    },
    texture: 'smoke',
    useInverseAlpha: false
  }
} as const satisfies Record<string, ParticleBlock>;

export const WEAPON_EXPLOSIONS = {
  AssaultPistolExplosion: {
    cite: 'script:base/server/weapons/assaultpistol.cs:16',
    data: {
      ...EXPLOSION_DEFAULTS,
      emitters: [
        'GenericMediumFireballEmitter',
        'GenericMediumSubFireballEmitter',
        'GenericMediumSparksEmitter',
        'GenericMediumSparksEmitter'
      ],
      lifetimeMs: 100,
      particleEmitter: 'GenericMediumSmokeEmitter',
      soundProfile: 'AssaultPistolExplosionSound',
      subExplosions: [
        'GenericMediumSubExplosion1',
        'GenericMediumSubExplosion2'
      ]
    }
  },
  AssaultRifleExplosion: {
    cite: 'script:base/server/weapons/assaultrifle.cs:16',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'WeaponExplosionDebris1',
      debrisNum: 6,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 1,
      debrisVelocityVariance: 0.5,
      emitters: [
        'WeaponExplosionSmokeEmitter1',
        'WeaponExplosionSparkEmitter1'
      ],
      explosionShape: 'shockwave.dts',
      lifetimeMs: 1200,
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0.5, 0.5, 0],
        startRadius: 6
      },
      particleDensity: 75,
      particleEmitter: 'WeaponExplosionFireEmitter1',
      particleRadius: 2,
      playSpeed: 1.6,
      shake: {
        amp: [1, 1, 1],
        duration: 0.5,
        enabled: true,
        falloff: 10,
        freq: [10, 11, 10],
        radius: 10
      },
      sizes: [
        [10, 1, 10],
        [10, 1, 10],
        [1, 1, 1]
      ],
      soundProfile: 'AssaultRifleExplosionSound',
      subExplosions: ['WeaponSubExplosion1', 'WeaponSubExplosion2'],
      times: [0, 1, 1]
    }
  },
  AssaultRifleWaterExplosion: {
    cite: 'script:base/server/weapons/assaultrifle.cs:53',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'WeaponExplosionDebris1',
      debrisNum: 10,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 0.5,
      debrisVelocityVariance: 0.2,
      emitters: [
        'WeaponExplosionBubbleEmitter1',
        'WeaponExplosionWaterSparkEmitter1'
      ],
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0, 0.5, 0.5],
        startRadius: 6
      },
      particleDensity: 175,
      particleEmitter: 'WeaponExplosionBubbleEmitter1',
      particleRadius: 2,
      shake: {
        amp: [3, 3, 3],
        duration: 1.3,
        enabled: true,
        falloff: 10,
        freq: [8, 9, 7],
        radius: 15
      },
      soundProfile: 'AssaultRifleExplosionSound',
      subExplosions: ['WeaponSubWaterExplosion1', 'WeaponSubWaterExplosion2']
    }
  },
  CyclonePistolExplosion: {
    cite: 'script:base/server/weapons/cyclonepistol.cs:16',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'WeaponExplosionDebris2',
      debrisNum: 6,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 1,
      debrisVelocityVariance: 0.5,
      emitters: [
        'WeaponExplosionSmokeEmitter2',
        'WeaponExplosionSmokeEmitter3',
        'WeaponExplosionSparkEmitter1'
      ],
      lifetimeMs: 1200,
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0.5, 0.5, 0],
        startRadius: 6
      },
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
      soundProfile: 'CyclonePistolExplosionSound',
      subExplosions: ['WeaponSubExplosion3', 'WeaponSubExplosion4'],
      times: [0, 1, 1]
    }
  },
  CyclonePistolWaterExplosion: {
    cite: 'script:base/server/weapons/cyclonepistol.cs:53',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'WeaponExplosionDebris2',
      debrisNum: 6,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 0.5,
      debrisVelocityVariance: 0.2,
      emitters: [
        'WeaponExplosionBubbleEmitter1',
        'WeaponExplosionWaterSparkEmitter1'
      ],
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0, 0.5, 0.5],
        startRadius: 6
      },
      particleDensity: 375,
      particleEmitter: 'WeaponExplosionBubbleEmitter1',
      particleRadius: 2,
      shake: {
        amp: [3, 3, 3],
        duration: 1.3,
        enabled: true,
        falloff: 10,
        freq: [8, 9, 7],
        radius: 20
      },
      soundProfile: 'CyclonePistolExplosionSound',
      subExplosions: ['WeaponSubWaterExplosion1', 'WeaponSubWaterExplosion2']
    }
  },
  DualCannonExplosion: {
    cite: 'script:base/server/weapons/dualcannon.cs:16',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'WeaponExplosionDebris4',
      debrisNum: 20,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 1,
      debrisVelocityVariance: 0.5,
      emitters: ['WeaponExplosionSmokeEmitter4'],
      explosionShape: 'sphere.dts',
      lifetimeMs: 1200,
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0.5, 0.5, 0],
        startRadius: 6
      },
      particleDensity: 75,
      particleEmitter: 'WeaponExplosionSmokeEmitter3',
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
      soundProfile: 'DualCannonExplosionSound',
      subExplosions: ['WeaponSubExplosion1', 'WeaponSubExplosion2'],
      times: [0, 1, 1]
    }
  },
  DualCannonG2Explosion: {
    cite: 'script:base/server/weapons/dualcannong2.cs:16',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'TargetMajorDebris',
      debrisNum: 9,
      debrisNumVariance: 3,
      debrisThetaMax: 60,
      debrisVelocity: 1,
      debrisVelocityVariance: 0.5,
      emitters: [
        'TargetMajorPointEmitter',
        'TargetMajorSubFireballEmitter',
        'TargetMajorSparksEmitter',
        'TargetMajorSparksEmitter'
      ],
      lifetimeMs: 100,
      particleDensity: 15,
      particleEmitter: 'TargetMajorVolumeEmitter',
      particleRadius: 2,
      soundProfile: 'DualCannonG2ExplosionSound',
      subExplosions: [
        'TargetMajorSubExplosion1',
        'TargetMajorSubExplosion2',
        'TargetMajorSubExplosion3',
        'TargetMajorSubExplosion4'
      ]
    }
  },
  DualCannonWaterExplosion: {
    cite: 'script:base/server/weapons/dualcannon.cs:52',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'WeaponExplosionDebris4',
      debrisNum: 20,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 0.5,
      debrisVelocityVariance: 0.2,
      emitters: [
        'WeaponExplosionBubbleEmitter1',
        'WeaponExplosionWaterSparkEmitter1'
      ],
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0, 0.5, 0.5],
        startRadius: 6
      },
      particleDensity: 375,
      particleEmitter: 'WeaponExplosionBubbleEmitter1',
      particleRadius: 2,
      shake: {
        amp: [3, 3, 3],
        duration: 1.3,
        enabled: true,
        falloff: 10,
        freq: [8, 9, 7],
        radius: 20
      },
      soundProfile: 'DualCannonExplosionSound',
      subExplosions: ['WeaponSubWaterExplosion1', 'WeaponSubWaterExplosion2']
    }
  },
  FlakCannonExplosion: {
    cite: 'script:base/server/weapons/flakcannon.cs:16',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'WeaponExplosionDebris3',
      debrisNum: 6,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 1,
      debrisVelocityVariance: 0.5,
      emitters: ['WeaponBoltEmitter8'],
      explosionShape: 'shockwave.dts',
      lifetimeMs: 1200,
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0.5, 0.5, 0],
        startRadius: 6
      },
      particleDensity: 50,
      particleEmitter: 'WeaponExplosionSmokeEmitter4',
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
      soundProfile: 'FlakCannonExplosionSound',
      times: [0, 1, 1]
    }
  },
  FlakCannonWaterExplosion: {
    cite: 'script:base/server/weapons/flakcannon.cs:50',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'WeaponExplosionDebris2',
      debrisNum: 6,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 0.5,
      debrisVelocityVariance: 0.2,
      emitters: [
        'WeaponExplosionBubbleEmitter1',
        'WeaponExplosionWaterSparkEmitter1'
      ],
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0, 0.5, 0.5],
        startRadius: 6
      },
      particleDensity: 375,
      particleEmitter: 'WeaponExplosionBubbleEmitter1',
      particleRadius: 2,
      shake: {
        amp: [3, 3, 3],
        duration: 1.3,
        enabled: true,
        falloff: 10,
        freq: [8, 9, 7],
        radius: 20
      },
      soundProfile: 'FlakCannonExplosionSound',
      subExplosions: ['WeaponSubWaterExplosion1', 'WeaponSubWaterExplosion2']
    }
  },
  GenericLargeSubExplosion1: {
    cite: 'script:base/server/fx/explosion_genericLarge.cs:162',
    data: {
      ...EXPLOSION_DEFAULTS,
      emitters: [
        'GenericLargeSubFireballEmitter',
        'GenericLargeSubSmokeEmitter'
      ],
      lifetimeMs: 100,
      offset: 1
    }
  },
  GenericLargeSubExplosion2: {
    cite: 'script:base/server/fx/explosion_genericLarge.cs:168',
    data: {
      ...EXPLOSION_DEFAULTS,
      emitters: [
        'GenericLargeSubFireballEmitter',
        'GenericLargeSubSmokeEmitter'
      ],
      lifetimeMs: 100,
      offset: 3
    }
  },
  GenericMediumSubExplosion1: {
    cite: 'script:base/server/fx/explosion_genericMedium.cs:162',
    data: {
      ...EXPLOSION_DEFAULTS,
      emitters: ['GenericMediumSubFireballEmitter'],
      lifetimeMs: 100,
      offset: 0.5
    }
  },
  GenericMediumSubExplosion2: {
    cite: 'script:base/server/fx/explosion_genericMedium.cs:167',
    data: {
      ...EXPLOSION_DEFAULTS,
      emitters: [
        'GenericMediumSubFireballEmitter',
        'GenericMediumSubSmokeEmitter'
      ],
      lifetimeMs: 100,
      offset: 1.2
    }
  },
  GluePistolExplosion: {
    cite: 'script:base/server/weapons/gluepistol.cs:16',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'WeaponExplosionDebris2',
      debrisNum: 6,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 1,
      debrisVelocityVariance: 0.5,
      emitters: [
        'WeaponExplosionSmokeEmitter7',
        'WeaponExplosionSparkEmitter1'
      ],
      explosionShape: 'shockwave.dts',
      lifetimeMs: 1200,
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0.5, 0.5, 0],
        startRadius: 6
      },
      particleDensity: 75,
      particleEmitter: 'WeaponExplosionFireEmitter5',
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
        [4, 1, 4],
        [4, 1, 4],
        [1, 1, 1]
      ],
      soundProfile: 'GluePistolExplosionSound',
      subExplosions: ['WeaponSubExplosion1', 'WeaponSubExplosion2'],
      times: [0, 1, 1]
    }
  },
  GluePistolWaterExplosion: {
    cite: 'script:base/server/weapons/gluepistol.cs:53',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'WeaponExplosionDebris2',
      debrisNum: 6,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 0.5,
      debrisVelocityVariance: 0.2,
      emitters: [
        'WeaponExplosionBubbleEmitter1',
        'WeaponExplosionWaterSparkEmitter1'
      ],
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0, 0.5, 0.5],
        startRadius: 6
      },
      particleDensity: 375,
      particleEmitter: 'WeaponExplosionBubbleEmitter1',
      particleRadius: 2,
      shake: {
        amp: [3, 3, 3],
        duration: 1.3,
        enabled: true,
        falloff: 10,
        freq: [8, 9, 7],
        radius: 20
      },
      soundProfile: 'GluePistolExplosionSound',
      subExplosions: ['WeaponSubWaterExplosion1', 'WeaponSubWaterExplosion2']
    }
  },
  GrenadeLauncherExplosion: {
    cite: 'script:base/server/weapons/grenadelauncher.cs:16',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'WeaponExplosionDebris3',
      debrisNum: 6,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 1,
      debrisVelocityVariance: 0.5,
      emitters: [
        'WeaponExplosionSmokeEmitter4',
        'WeaponExplosionSparkEmitter1'
      ],
      explosionShape: 'shockwave_mix.dts',
      lifetimeMs: 1200,
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0.5, 0.5, 0],
        startRadius: 6
      },
      particleDensity: 75,
      particleEmitter: 'WeaponExplosionFireEmitter3',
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
      soundProfile: 'GrenadeLauncherExplosionSound',
      subExplosions: ['WeaponSubExplosion1', 'WeaponSubExplosion2'],
      times: [0, 1, 1]
    }
  },
  GrenadeLauncherWaterExplosion: {
    cite: 'script:base/server/weapons/grenadelauncher.cs:53',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'WeaponExplosionDebris3',
      debrisNum: 6,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 0.5,
      debrisVelocityVariance: 0.2,
      emitters: [
        'WeaponExplosionBubbleEmitter1',
        'WeaponExplosionWaterSparkEmitter1'
      ],
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0, 0.5, 0.5],
        startRadius: 6
      },
      particleDensity: 375,
      particleEmitter: 'WeaponExplosionBubbleEmitter1',
      particleRadius: 2,
      shake: {
        amp: [3, 3, 3],
        duration: 1.3,
        enabled: true,
        falloff: 10,
        freq: [8, 9, 7],
        radius: 20
      },
      soundProfile: 'GrenadeLauncherExplosionSound',
      subExplosions: ['WeaponSubWaterExplosion1', 'WeaponSubWaterExplosion2']
    }
  },
  GuidedMissileExplosion: {
    cite: 'script:base/server/weapons/guidedmissile.cs:21',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'WeaponExplosionDebris2',
      debrisNum: 6,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 1,
      debrisVelocityVariance: 0.5,
      emitters: [
        'WeaponExplosionSmokeEmitter6',
        'WeaponExplosionSparkEmitter1'
      ],
      lifetimeMs: 1200,
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0.5, 0.5, 0],
        startRadius: 6
      },
      particleDensity: 75,
      particleEmitter: 'WeaponExplosionFireEmitter3',
      particleRadius: 2,
      shake: {
        amp: [1, 1, 1],
        duration: 0.5,
        enabled: true,
        falloff: 10,
        freq: [10, 11, 10],
        radius: 10
      },
      soundProfile: 'GuidedMissileExplosionSound',
      subExplosions: ['WeaponSubExplosion1', 'WeaponSubExplosion2']
    }
  },
  GuidedMissileWaterExplosion: {
    cite: 'script:base/server/weapons/guidedmissile.cs:52',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'WeaponExplosionDebris2',
      debrisNum: 6,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 0.5,
      debrisVelocityVariance: 0.2,
      emitters: [
        'WeaponExplosionBubbleEmitter1',
        'WeaponExplosionWaterSparkEmitter1'
      ],
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0, 0.5, 0.5],
        startRadius: 6
      },
      particleDensity: 375,
      particleEmitter: 'WeaponExplosionBubbleEmitter1',
      particleRadius: 2,
      shake: {
        amp: [3, 3, 3],
        duration: 1.3,
        enabled: true,
        falloff: 10,
        freq: [8, 9, 7],
        radius: 20
      },
      soundProfile: 'GuidedMissileExplosionSound',
      subExplosions: ['WeaponSubWaterExplosion1', 'WeaponSubWaterExplosion2']
    }
  },
  LightDualCannonExplosion: {
    cite: 'script:base/server/weapons/lightdualcannon.cs:16',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'WeaponExplosionDebris4',
      debrisNum: 10,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 1,
      debrisVelocityVariance: 0.5,
      emitters: ['WeaponExplosionSmokeEmitter4'],
      explosionShape: 'sphere.dts',
      lifetimeMs: 800,
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0.5, 0.5, 0],
        startRadius: 6
      },
      particleDensity: 50,
      particleEmitter: 'WeaponExplosionSmokeEmitter3',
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
      soundProfile: 'LightDualCannonExplosionSound',
      subExplosions: ['WeaponSubExplosion1', 'WeaponSubExplosion2'],
      times: [0, 1, 1]
    }
  },
  LightDualCannonG2Explosion: {
    cite: 'script:base/server/weapons/lightdualcannong2.cs:16',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'TargetMinorDebris',
      debrisNum: 5,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 1,
      debrisVelocityVariance: 0.5,
      emitters: [
        'TargetMinorFireballEmitter',
        'TargetMinorSubFireballEmitter',
        'TargetMinorSparksEmitter',
        'TargetMinorSparksEmitter'
      ],
      lifetimeMs: 100,
      particleDensity: 20,
      particleEmitter: 'TargetMinorSmokeEmitter',
      soundProfile: 'LightDualCannonG2ExplosionSound',
      subExplosions: [
        'TargetMinorSubExplosion1',
        'TargetMinorSubExplosion2',
        'TargetMinorSubExplosion3'
      ]
    }
  },
  LightDualCannonWaterExplosion: {
    cite: 'script:base/server/weapons/lightdualcannon.cs:52',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'WeaponExplosionDebris4',
      debrisNum: 10,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 0.5,
      debrisVelocityVariance: 0.2,
      emitters: [
        'WeaponExplosionBubbleEmitter1',
        'WeaponExplosionWaterSparkEmitter1'
      ],
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0, 0.5, 0.5],
        startRadius: 6
      },
      particleDensity: 300,
      particleEmitter: 'WeaponExplosionBubbleEmitter1',
      particleRadius: 2,
      shake: {
        amp: [3, 3, 3],
        duration: 1.3,
        enabled: true,
        falloff: 10,
        freq: [8, 9, 7],
        radius: 20
      },
      soundProfile: 'LightDualCannonExplosionSound',
      subExplosions: ['WeaponSubWaterExplosion1', 'WeaponSubWaterExplosion2']
    }
  },
  LightFlakCannonExplosion: {
    cite: 'script:base/server/weapons/lightflakcannon.cs:16',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'WeaponExplosionDebris3',
      debrisNum: 3,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 1,
      debrisVelocityVariance: 0.5,
      emitters: ['WeaponBoltEmitter8'],
      explosionShape: 'shockwave.dts',
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0.5, 0.5, 0],
        startRadius: 6
      },
      particleDensity: 40,
      particleEmitter: 'WeaponExplosionSmokeEmitter4',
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
      soundProfile: 'LightFlakCannonExplosionSound',
      times: [0, 1, 1]
    }
  },
  LightFlakCannonWaterExplosion: {
    cite: 'script:base/server/weapons/lightflakcannon.cs:50',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'WeaponExplosionDebris2',
      debrisNum: 3,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 0.5,
      debrisVelocityVariance: 0.2,
      emitters: [
        'WeaponExplosionBubbleEmitter1',
        'WeaponExplosionWaterSparkEmitter1'
      ],
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0, 0.5, 0.5],
        startRadius: 6
      },
      particleDensity: 300,
      particleEmitter: 'WeaponExplosionBubbleEmitter1',
      particleRadius: 2,
      shake: {
        amp: [3, 3, 3],
        duration: 1.3,
        enabled: true,
        falloff: 10,
        freq: [8, 9, 7],
        radius: 20
      },
      soundProfile: 'LightFlakCannonExplosionSound',
      subExplosions: ['WeaponSubWaterExplosion1', 'WeaponSubWaterExplosion2']
    }
  },
  LightRocketLauncherExplosion: {
    cite: 'script:base/server/weapons/lightrocketlauncher.cs:16',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'WeaponExplosionDebris1',
      debrisNum: 6,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 1,
      debrisVelocityVariance: 0.5,
      explosionShape: 'shockwave.dts',
      lifetimeMs: 1200,
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0.5, 0.5, 0],
        startRadius: 6
      },
      playSpeed: 1.6,
      shake: {
        amp: [1, 1, 1],
        duration: 0.5,
        enabled: true,
        falloff: 10,
        freq: [10, 11, 10],
        radius: 10
      },
      sizes: [
        [10, 1, 10],
        [10, 1, 10],
        [1, 1, 1]
      ],
      soundProfile: 'LightRocketLauncherExplosionSound',
      times: [0, 1, 1]
    }
  },
  LightRocketLauncherWaterExplosion: {
    cite: 'script:base/server/weapons/lightrocketlauncher.cs:46',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'WeaponExplosionDebris1',
      debrisNum: 10,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 0.5,
      debrisVelocityVariance: 0.2,
      emitters: [
        'WeaponExplosionBubbleEmitter1',
        'WeaponExplosionWaterSparkEmitter1'
      ],
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0, 0.5, 0.5],
        startRadius: 6
      },
      particleDensity: 375,
      particleEmitter: 'WeaponExplosionBubbleEmitter1',
      particleRadius: 2,
      shake: {
        amp: [3, 3, 3],
        duration: 1.3,
        enabled: true,
        falloff: 10,
        freq: [8, 9, 7],
        radius: 20
      },
      soundProfile: 'LightRocketLauncherExplosionSound',
      subExplosions: ['WeaponSubWaterExplosion1', 'WeaponSubWaterExplosion2']
    }
  },
  LightRollingGrenadeExplosion: {
    cite: 'script:base/server/weapons/lightrollinggrenade.cs:16',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'WeaponExplosionDebris3',
      debrisNum: 3,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 1,
      debrisVelocityVariance: 0.5,
      emitters: [
        'WeaponExplosionSmokeEmitter4',
        'WeaponExplosionSparkEmitter1'
      ],
      explosionShape: 'shockwave_mix.dts',
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0.5, 0.5, 0],
        startRadius: 6
      },
      particleDensity: 60,
      particleEmitter: 'WeaponExplosionFireEmitter3',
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
      soundProfile: 'LightRollingGrenadeExplosionSound',
      subExplosions: ['WeaponSubExplosion1', 'WeaponSubExplosion2'],
      times: [0, 1, 1]
    }
  },
  LightRollingGrenadeWaterExplosion: {
    cite: 'script:base/server/weapons/lightrollinggrenade.cs:53',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'WeaponExplosionDebris3',
      debrisNum: 3,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 0.5,
      debrisVelocityVariance: 0.2,
      emitters: [
        'WeaponExplosionBubbleEmitter1',
        'WeaponExplosionWaterSparkEmitter1'
      ],
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0, 0.5, 0.5],
        startRadius: 6
      },
      particleDensity: 300,
      particleEmitter: 'WeaponExplosionBubbleEmitter1',
      particleRadius: 2,
      shake: {
        amp: [3, 3, 3],
        duration: 1.3,
        enabled: true,
        falloff: 10,
        freq: [8, 9, 7],
        radius: 20
      },
      soundProfile: 'LightRollingGrenadeExplosionSound',
      subExplosions: ['WeaponSubWaterExplosion1', 'WeaponSubWaterExplosion2']
    }
  },
  LightSniperRifleExplosion: {
    cite: 'script:base/server/weapons/lightsniperrifle.cs:16',
    data: {
      ...EXPLOSION_DEFAULTS,
      emitters: ['WeaponExplosionSmokeEmitter9'],
      explosionShape: 'shockwave.dts',
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0.5, 0.5, 0],
        startRadius: 6
      },
      playSpeed: 1.6,
      shake: {
        amp: [1, 1, 1],
        duration: 0.5,
        enabled: true,
        falloff: 10,
        freq: [10, 11, 10],
        radius: 10
      },
      sizes: [
        [2, 1, 2],
        [2, 1, 2],
        [1, 1, 1]
      ],
      soundProfile: 'LightSniperRifleExplosionSound',
      times: [0, 1, 1]
    }
  },
  LightSniperRifleWaterExplosion: {
    cite: 'script:base/server/weapons/lightsniperrifle.cs:38',
    data: {
      ...EXPLOSION_DEFAULTS,
      emitters: [
        'WeaponExplosionBubbleEmitter1',
        'WeaponExplosionWaterSparkEmitter1'
      ],
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0, 0.5, 0.5],
        startRadius: 6
      },
      particleDensity: 300,
      particleEmitter: 'WeaponExplosionBubbleEmitter1',
      particleRadius: 2,
      shake: {
        amp: [3, 3, 3],
        duration: 1.3,
        enabled: true,
        falloff: 10,
        freq: [8, 9, 7],
        radius: 20
      },
      soundProfile: 'LightSniperRifleExplosionSound'
    }
  },
  LightSubFlakCannonMainExplosion: {
    cite: 'script:base/server/weapons/lightsubflakcannon.cs:16',
    data: {
      ...EXPLOSION_DEFAULTS,
      emitters: ['FlakSparksEmitter', 'FlakSmoke2Emitter'],
      lifetimeMs: 50,
      particleDensity: 15,
      particleEmitter: 'FlakSmokeEmitter',
      particleRadius: 0.7,
      soundProfile: 'LightSubFlakCannonMainExplosionSound'
    }
  },
  LightSubFlakCannonSubExplosion: {
    cite: 'script:base/server/weapons/lightsubflakcannon.cs:24',
    data: {
      ...EXPLOSION_DEFAULTS,
      emitters: [
        'GenericMediumFireballEmitter',
        'GenericMediumSubFireballEmitter',
        'GenericMediumSparksEmitter',
        'GenericMediumSparksEmitter'
      ],
      lifetimeMs: 100,
      particleEmitter: 'GenericMediumSmokeEmitter',
      soundProfile: 'LightSubFlakCannonSubExplosionSound',
      subExplosions: [
        'GenericMediumSubExplosion1',
        'GenericMediumSubExplosion2'
      ]
    }
  },
  LightVulcanGunExplosion: {
    cite: 'script:base/server/weapons/lightvulcangun.cs:16',
    data: {
      ...EXPLOSION_DEFAULTS,
      emitters: [
        'BulletMetalSparksEmitter',
        'BulletMetalSparks2Emitter',
        'BulletMetalFlareEmitter'
      ],
      lifetimeMs: 65,
      particleDensity: 4,
      particleEmitter: 'BulletMetalSmokeEmitter',
      particleRadius: 0.3,
      soundProfile: 'LightVulcanGunExplosionSound'
    }
  },
  MachineGunExplosion: {
    cite: 'script:base/server/weapons/machinegun.cs:16',
    data: {
      ...EXPLOSION_DEFAULTS,
      emitters: [
        'WeaponExplosionSmokeEmitter9',
        'WeaponExplosionSparkEmitter1'
      ],
      lifetimeMs: 1200,
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0.5, 0.5, 0],
        startRadius: 6
      },
      shake: {
        amp: [1, 1, 1],
        duration: 0.5,
        enabled: true,
        falloff: 10,
        freq: [10, 11, 10],
        radius: 10
      },
      soundProfile: 'MachineGunExplosionSound'
    }
  },
  NovaGunExplosion: {
    cite: 'script:base/server/weapons/novagun.cs:16',
    data: {
      ...EXPLOSION_DEFAULTS,
      emitters: ['WeaponExplosionSmokeEmitter9'],
      explosionShape: 'shockwave.dts',
      lifetimeMs: 1200,
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0.5, 0.5, 0],
        startRadius: 6
      },
      playSpeed: 1.6,
      shake: {
        amp: [1, 1, 1],
        duration: 0.5,
        enabled: true,
        falloff: 10,
        freq: [10, 11, 10],
        radius: 10
      },
      sizes: [
        [10, 1, 10],
        [10, 1, 10],
        [1, 1, 1]
      ],
      soundProfile: 'NovaGunExplosionSound',
      times: [0, 1, 1]
    }
  },
  NovaGunWaterExplosion: {
    cite: 'script:base/server/weapons/novagun.cs:38',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'WeaponExplosionDebris1',
      debrisNum: 10,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 0.5,
      debrisVelocityVariance: 0.2,
      emitters: [
        'WeaponExplosionBubbleEmitter1',
        'WeaponExplosionWaterSparkEmitter1'
      ],
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0, 0.5, 0.5],
        startRadius: 6
      },
      particleDensity: 375,
      particleEmitter: 'WeaponExplosionBubbleEmitter1',
      particleRadius: 2,
      shake: {
        amp: [3, 3, 3],
        duration: 1.3,
        enabled: true,
        falloff: 10,
        freq: [8, 9, 7],
        radius: 20
      },
      soundProfile: 'NovaGunExplosionSound',
      subExplosions: ['WeaponSubWaterExplosion1', 'WeaponSubWaterExplosion2']
    }
  },
  RespawnTeleportExplosion: {
    cite: 'script:base/server/fxdata.cs:2454',
    data: {
      ...EXPLOSION_DEFAULTS,
      delayMs: 50,
      emitters: ['WeaponExplosionSmokeEmitter8', 'FenceSparkEmitter'],
      lifetimeMs: 2000,
      lifetimeVarianceMs: 500,
      playSpeed: 4,
      soundProfile: 'GuidedTeleportExplosionSound'
    }
  },
  RocketLauncherExplosion: {
    cite: 'script:base/server/weapons/rocketlauncher.cs:16',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'WeaponExplosionDebris1',
      debrisNum: 6,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 1,
      debrisVelocityVariance: 0.5,
      explosionShape: 'shockwave.dts',
      lifetimeMs: 1200,
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0.5, 0.5, 0],
        startRadius: 6
      },
      playSpeed: 1.6,
      shake: {
        amp: [1, 1, 1],
        duration: 0.5,
        enabled: true,
        falloff: 10,
        freq: [10, 11, 10],
        radius: 10
      },
      sizes: [
        [10, 1, 10],
        [10, 1, 10],
        [1, 1, 1]
      ],
      soundProfile: 'RocketLauncherExplosionSound',
      times: [0, 1, 1]
    }
  },
  RocketLauncherWaterExplosion: {
    cite: 'script:base/server/weapons/rocketlauncher.cs:46',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'WeaponExplosionDebris1',
      debrisNum: 10,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 0.5,
      debrisVelocityVariance: 0.2,
      emitters: [
        'WeaponExplosionBubbleEmitter1',
        'WeaponExplosionWaterSparkEmitter1'
      ],
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0, 0.5, 0.5],
        startRadius: 6
      },
      particleDensity: 375,
      particleEmitter: 'WeaponExplosionBubbleEmitter1',
      particleRadius: 2,
      shake: {
        amp: [3, 3, 3],
        duration: 1.3,
        enabled: true,
        falloff: 10,
        freq: [8, 9, 7],
        radius: 20
      },
      soundProfile: 'RocketLauncherExplosionSound',
      subExplosions: ['WeaponSubWaterExplosion1', 'WeaponSubWaterExplosion2']
    }
  },
  RollingGrenadeExplosion: {
    cite: 'script:base/server/weapons/rollinggrenade.cs:16',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'WeaponExplosionDebris3',
      debrisNum: 6,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 1,
      debrisVelocityVariance: 0.5,
      emitters: [
        'WeaponExplosionSmokeEmitter4',
        'WeaponExplosionSparkEmitter1'
      ],
      explosionShape: 'shockwave_mix.dts',
      lifetimeMs: 1200,
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0.5, 0.5, 0],
        startRadius: 6
      },
      particleDensity: 75,
      particleEmitter: 'WeaponExplosionFireEmitter3',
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
      soundProfile: 'RollingGrenadeExplosionSound',
      subExplosions: ['WeaponSubExplosion1', 'WeaponSubExplosion2'],
      times: [0, 1, 1]
    }
  },
  RollingGrenadeWaterExplosion: {
    cite: 'script:base/server/weapons/rollinggrenade.cs:53',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'WeaponExplosionDebris3',
      debrisNum: 6,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 0.5,
      debrisVelocityVariance: 0.2,
      emitters: [
        'WeaponExplosionBubbleEmitter1',
        'WeaponExplosionWaterSparkEmitter1'
      ],
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0, 0.5, 0.5],
        startRadius: 6
      },
      particleDensity: 375,
      particleEmitter: 'WeaponExplosionBubbleEmitter1',
      particleRadius: 2,
      shake: {
        amp: [3, 3, 3],
        duration: 1.3,
        enabled: true,
        falloff: 10,
        freq: [8, 9, 7],
        radius: 20
      },
      soundProfile: 'RollingGrenadeExplosionSound',
      subExplosions: ['WeaponSubWaterExplosion1', 'WeaponSubWaterExplosion2']
    }
  },
  SniperRifleExplosion: {
    cite: 'script:base/server/weapons/sniperrifle.cs:16',
    data: {
      ...EXPLOSION_DEFAULTS,
      emitters: ['WeaponExplosionSmokeEmitter9'],
      explosionShape: 'shockwave.dts',
      lifetimeMs: 1200,
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0.5, 0.5, 0],
        startRadius: 6
      },
      playSpeed: 1.6,
      shake: {
        amp: [1, 1, 1],
        duration: 0.5,
        enabled: true,
        falloff: 10,
        freq: [10, 11, 10],
        radius: 10
      },
      sizes: [
        [2, 1, 2],
        [2, 1, 2],
        [1, 1, 1]
      ],
      soundProfile: 'SniperRifleExplosionSound',
      times: [0, 1, 1]
    }
  },
  SniperRifleWaterExplosion: {
    cite: 'script:base/server/weapons/sniperrifle.cs:38',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'WeaponExplosionDebris1',
      debrisNum: 10,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 0.5,
      debrisVelocityVariance: 0.2,
      emitters: [
        'WeaponExplosionBubbleEmitter1',
        'WeaponExplosionWaterSparkEmitter1'
      ],
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0, 0.5, 0.5],
        startRadius: 6
      },
      particleDensity: 375,
      particleEmitter: 'WeaponExplosionBubbleEmitter1',
      particleRadius: 2,
      shake: {
        amp: [3, 3, 3],
        duration: 1.3,
        enabled: true,
        falloff: 10,
        freq: [8, 9, 7],
        radius: 20
      },
      soundProfile: 'SniperRifleExplosionSound',
      subExplosions: ['WeaponSubWaterExplosion1', 'WeaponSubWaterExplosion2']
    }
  },
  SubFlakCannonMainExplosion: {
    cite: 'script:base/server/weapons/subflakcannon.cs:16',
    data: {
      ...EXPLOSION_DEFAULTS,
      emitters: ['FlakSparksEmitter', 'FlakSmoke2Emitter'],
      lifetimeMs: 50,
      particleDensity: 15,
      particleEmitter: 'FlakSmokeEmitter',
      particleRadius: 0.7,
      soundProfile: 'SubFlakCannonMainExplosionSound'
    }
  },
  SubFlakCannonSubExplosion: {
    cite: 'script:base/server/weapons/subflakcannon.cs:24',
    data: {
      ...EXPLOSION_DEFAULTS,
      emitters: [
        'GenericLargeFireballEmitter',
        'GenericLargeSubFireballEmitter',
        'GenericLargeSparksEmitter',
        'GenericLargeSparksEmitter'
      ],
      lifetimeMs: 100,
      particleEmitter: 'GenericLargeSmokeEmitter',
      soundProfile: 'SubFlakCannonSubExplosionSound',
      subExplosions: ['GenericLargeSubExplosion1', 'GenericLargeSubExplosion2']
    }
  },
  SubFlakCannonWaterExplosion: {
    cite: 'script:base/server/weapons/subflakcannon.cs:27',
    data: {
      ...EXPLOSION_DEFAULTS,
      debris: 'WeaponExplosionDebris2',
      debrisNum: 6,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 0.5,
      debrisVelocityVariance: 0.2,
      emitters: [
        'WeaponExplosionBubbleEmitter1',
        'WeaponExplosionWaterSparkEmitter1'
      ],
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0, 0.5, 0.5],
        startRadius: 6
      },
      particleDensity: 375,
      particleEmitter: 'WeaponExplosionBubbleEmitter1',
      particleRadius: 2,
      shake: {
        amp: [3, 3, 3],
        duration: 1.3,
        enabled: true,
        falloff: 10,
        freq: [8, 9, 7],
        radius: 20
      },
      soundProfile: 'SubFlakCannonSubExplosionSound',
      subExplosions: ['WeaponSubWaterExplosion1', 'WeaponSubWaterExplosion2']
    }
  },
  TargetMajorSubExplosion1: {
    cite: 'script:base/server/fx/explosion_targetmajor.cs:246',
    data: {
      ...EXPLOSION_DEFAULTS,
      emitters: [
        'TargetMajorSubFireballEmitter',
        'TargetMajorSubSmokeEmitter',
        'TargetMajorBlastEmitter'
      ],
      lifetimeMs: 100,
      offset: 2
    }
  },
  TargetMajorSubExplosion2: {
    cite: 'script:base/server/fx/explosion_targetmajor.cs:253',
    data: {
      ...EXPLOSION_DEFAULTS,
      emitters: ['TargetMajorSubFireballEmitter', 'TargetMajorSubSmokeEmitter'],
      lifetimeMs: 100,
      offset: 4
    }
  },
  TargetMajorSubExplosion3: {
    cite: 'script:base/server/fx/explosion_targetmajor.cs:259',
    data: {
      ...EXPLOSION_DEFAULTS,
      emitters: ['TargetMajorSubSmokeEmitter', 'TargetMajorSubFireballEmitter'],
      lifetimeMs: 100,
      offset: 5
    }
  },
  TargetMajorSubExplosion4: {
    cite: 'script:base/server/fx/explosion_targetmajor.cs:265',
    data: {
      ...EXPLOSION_DEFAULTS,
      emitters: ['TargetMajorSubDirtEmitter', 'TargetMajorVolumeEmitter'],
      lifetimeMs: 100
    }
  },
  TargetMinorSubExplosion1: {
    cite: 'script:base/server/fx/explosion_targetminor.cs:226',
    data: {
      ...EXPLOSION_DEFAULTS,
      emitters: ['TargetMinorBlastEmitter'],
      lifetimeMs: 100
    }
  },
  TargetMinorSubExplosion2: {
    cite: 'script:base/server/fx/explosion_targetminor.cs:231',
    data: {
      ...EXPLOSION_DEFAULTS,
      emitters: ['TargetMinorSubFireballEmitter', 'TargetMinorSubSmokeEmitter'],
      lifetimeMs: 100,
      offset: 2
    }
  },
  TargetMinorSubExplosion3: {
    cite: 'script:base/server/fx/explosion_targetminor.cs:237',
    data: {
      ...EXPLOSION_DEFAULTS,
      emitters: ['TargetMinorSubFireballEmitter'],
      lifetimeMs: 100,
      offset: 4
    }
  },
  VulcanGunExplosion: {
    cite: 'script:base/server/weapons/vulcangun.cs:16',
    data: {
      ...EXPLOSION_DEFAULTS,
      emitters: [
        'BulletMetalSparksEmitter',
        'BulletMetalSparks2Emitter',
        'BulletMetalFlareEmitter'
      ],
      lifetimeMs: 65,
      particleDensity: 4,
      particleEmitter: 'BulletMetalSmokeEmitter',
      particleRadius: 0.3,
      soundProfile: 'VulcanGunExplosionSound'
    }
  },
  VulcanGunWaterExplosion: {
    cite: 'script:base/server/weapons/vulcangun.cs:19',
    data: {
      ...EXPLOSION_DEFAULTS,
      debrisNum: 10,
      debrisNumVariance: 2,
      debrisThetaMax: 60,
      debrisVelocity: 0.5,
      debrisVelocityVariance: 0.2,
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0, 0.5, 0.5],
        startRadius: 6
      },
      particleDensity: 375,
      particleRadius: 2,
      shake: {
        amp: [3, 3, 3],
        duration: 1.3,
        enabled: true,
        falloff: 10,
        freq: [8, 9, 7],
        radius: 20
      }
    }
  },
  WallPistolExplosion: {
    cite: 'script:base/server/weapons/wallpistol.cs:16',
    data: {
      ...EXPLOSION_DEFAULTS,
      emitters: ['WeaponExplosionSmokeEmitter8'],
      lifetimeMs: 1200,
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0.5, 0.5, 0],
        startRadius: 6
      },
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
      soundProfile: 'WallPistolExplosionSound',
      times: [0, 1, 1]
    }
  },
  WallPistolWaterExplosion: {
    cite: 'script:base/server/weapons/wallpistol.cs:37',
    data: {
      ...EXPLOSION_DEFAULTS,
      light: {
        endColor: [0, 0, 0],
        endRadius: 3,
        startColor: [0, 0.5, 0.5],
        startRadius: 6
      },
      particleDensity: 375,
      particleEmitter: 'WeaponExplosionBubbleEmitter1',
      particleRadius: 2,
      shake: {
        amp: [3, 3, 3],
        duration: 1.3,
        enabled: true,
        falloff: 10,
        freq: [8, 9, 7],
        radius: 20
      },
      soundProfile: 'WallPistolExplosionSound'
    }
  }
} as const satisfies Record<string, ExplosionBlock>;

export const WEAPON_DEBRIS = {
  TargetMajorDebris: {
    cite: 'script:base/server/fx/explosion_targetmajor.cs:221',
    data: {
      baseRadius: 0.3,
      bounceVariance: 1,
      elasticity: 0.6,
      emitters: ['TargetDebrisFireEmitter', 'TargetDebrisSmokeEmitter'],
      explodeOnMaxBounce: true,
      explosion: '',
      fade: false,
      friction: 0.5,
      gravModifier: 6,
      ignoreWater: false,
      lifetime: 3,
      lifetimeVariance: 0.3,
      maxSpinSpeed: 700,
      minSpinSpeed: 300,
      numBounces: 1,
      shapeFile: 'fx/exp_debris/invisible.dts',
      snapOnMaxBounce: false,
      staticOnMaxBounce: false,
      terminalVelocity: 0,
      useRadiusMass: true,
      velocity: 65,
      velocityVariance: 25
    }
  },
  TargetMinorDebris: {
    cite: 'script:base/server/fx/explosion_targetminor.cs:201',
    data: {
      baseRadius: 0.3,
      bounceVariance: 1,
      elasticity: 0.6,
      emitters: ['TargetDebrisFireEmitter', 'TargetDebrisSmokeEmitter'],
      explodeOnMaxBounce: true,
      explosion: '',
      fade: false,
      friction: 0.5,
      gravModifier: 6,
      ignoreWater: false,
      lifetime: 3,
      lifetimeVariance: 0.3,
      maxSpinSpeed: 700,
      minSpinSpeed: 300,
      numBounces: 1,
      shapeFile: 'fx/exp_debris/invisible.dts',
      snapOnMaxBounce: false,
      staticOnMaxBounce: false,
      terminalVelocity: 0,
      useRadiusMass: true,
      velocity: 60,
      velocityVariance: 20
    }
  },
  WeaponExplosionDebris1: {
    cite: 'script:base/server/fxdata.cs:835',
    data: {
      baseRadius: 0.3,
      bounceVariance: 1,
      elasticity: 0.6,
      emitters: ['WeaponDebrisTrailEmitter1'],
      explodeOnMaxBounce: true,
      explosion: 'WeaponDebrisExplosion1',
      fade: false,
      friction: 0.5,
      gravModifier: 5,
      ignoreWater: true,
      lifetime: 4,
      lifetimeVariance: 0.4,
      maxSpinSpeed: 700,
      minSpinSpeed: 0,
      numBounces: 3,
      shapeFile: 'shapes/weapons/assaultrifle/debris.dts',
      snapOnMaxBounce: false,
      staticOnMaxBounce: false,
      terminalVelocity: 20,
      useRadiusMass: true,
      velocity: 20,
      velocityVariance: 0.5
    }
  },
  WeaponExplosionDebris3: {
    cite: 'script:base/server/fxdata.cs:885',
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
      shapeFile: 'shapes/weapons/grenadelauncher/debris.dts',
      snapOnMaxBounce: false,
      staticOnMaxBounce: false,
      terminalVelocity: 6,
      useRadiusMass: true,
      velocity: 5,
      velocityVariance: 0.5
    }
  }
} as const satisfies Record<string, DebrisBlock>;
