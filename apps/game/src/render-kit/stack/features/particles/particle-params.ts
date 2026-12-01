// The Particle quality part of a resolved settings mix as data (T-465, quality-tiers.md "Particles and weather"): the
// Modern particle path (soft against the pre-pass depth, lit by the scene's sun and ambient, the additive layers into
// the bloom input, the extra GPU particles) and the map's own weather drawn at that level (iceland's snow, the storm
// maps' lightning flashes). `classic` builds nothing. Pure data: it imports no three.js, so Bun tests run it without a
// GPU.
// spec: docs/modern-rendering/time-of-day-weather.md#particles-and-weather-as-built-t-465
import { isLevel, type Level } from '@botzin/graphics-presets/settings';
import { defineLevers } from '@botzin/levers/schema';

/** What a Particle quality level builds. */
export type ParticleSetup = {
  /** Rain streaks in the near box (0 without streaks). */
  readonly drops: number;
  /** Ground flash lights in the local-light buffer (0: none; `flash-lights-need-light-buffer`). */
  readonly flashLights: number;
  /** The flash map's size (0: none). */
  readonly flashMap: number;
  /** The extra GPU particles' share of their pool, 0 to 1 (0: none). */
  readonly gpuExtra: number;
  readonly level: Level;
  /** Inverse-alpha particles lit by the scene's sun and ambient, relative to the mission's. */
  readonly lit: boolean;
  /** Puddles, and what they reflect (`null`: none). */
  readonly puddles: 'screen' | 'sky' | null;
  readonly rain: RainKind;
  /** Ripple stamps a frame may add to the water's ripple field (0: none). */
  readonly rippleStamps: number;
  /** The soft-particle fade distance in metres (0: hard). */
  readonly soft: number;
  /** The splash pool (0: none). */
  readonly splashes: number;
  /** Wet ground on a rain map. */
  readonly wet: boolean;
};

/** The rain technique of a level (time-of-day-weather.md 4.2). */
export type RainKind = 'classic' | 'composite' | 'streaks' | 'streaks+far';

/** Particle quality `classic`: the original's emitters and precipitation, nothing built. */
export const CLASSIC_PARTICLES: ParticleSetup = {
  drops: 0,
  flashLights: 0,
  flashMap: 0,
  gpuExtra: 0,
  level: 'classic',
  lit: false,
  puddles: null,
  rain: 'classic',
  rippleStamps: 0,
  soft: 0,
  splashes: 0,
  wet: false
};

/** A non-negative number, or 0. */
const amount = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;

/** Reads the setup from a resolver's parameters; anything unknown is Classic, so all-classic builds nothing. */
// spec: docs/modern-rendering/time-of-day-weather.md#particles-and-weather-as-built-t-465
export const particleSetupOf = (
  params: Readonly<Record<string, unknown>>
): ParticleSetup => {
  const level = params['particles.level'];

  if (!isLevel(level) || level === 'classic') return CLASSIC_PARTICLES;

  const rain = params['weather.rain'];

  return {
    drops: Math.floor(amount(params['weather.drops'])),
    flashLights: Math.floor(amount(params['weather.flashLights'])),
    flashMap: Math.floor(amount(params['weather.flashMap'])),
    gpuExtra: Math.min(1, amount(params['particles.gpuExtra'])),
    level,
    lit: params['particles.lit'] === true,
    puddles:
      params['weather.puddles'] === 'screen' ||
      params['weather.puddles'] === 'sky'
        ? params['weather.puddles']
        : null,
    rain:
      rain === 'composite' || rain === 'streaks' || rain === 'streaks+far'
        ? rain
        : 'classic',
    rippleStamps: Math.floor(amount(params['weather.rippleStampsPerFrame'])),
    soft: amount(params['particles.soft']),
    splashes: Math.floor(amount(params['weather.splashes'])),
    wet: params['weather.wetGround'] === true
  };
};

/** The extra GPU particles' pool at `gpuExtra` 1 (16 Ki sparks, one 64-wide dispatch row each frame). */
export const EMBER_POOL = 16_384;

/** How many extra particles a share draws (whole workgroups of 64). */
export const emberCount = (share: number) =>
  Math.floor((EMBER_POOL * Math.min(1, Math.max(0, share))) / 64) * 64;

/** The near rain box's edge in metres (time-of-day-weather.md 4.2: a 40 m box around the camera). */
export const RAIN_BOX = 40;

/**
 * The Modern rain's rule from the map's own (`HeavyRain`, `environment.cs:1`): its drop size, speeds, masses, texture
 * and wind, with the level's drop count in the near box (time-of-day-weather.md 4.2).
 */
export const modernRainRule = <
  R extends {
    readonly boxHeight: number;
    readonly boxWidth: number;
    readonly numDrops: number;
  }
>(
  rule: R,
  drops: number
): R => ({ ...rule, boxHeight: RAIN_BOX, boxWidth: RAIN_BOX, numDrops: drops });

/**
 * A strike's flash envelope at `t` seconds after it began, from its bolts' start times (time-of-day-weather.md 4.4):
 * one stroke per bolt, a 30 ms rise and a 60 ms fall each, summed and capped at 1.5.
 */
export const flashEnvelope = (
  renderTimes: readonly number[],
  t: number,
  rise = 0.03,
  decay = 0.06
) => {
  let sum = 0;

  for (const start of renderTimes) {
    const u = t - start;

    if (u >= 0)
      sum += Math.min(1, u / rise) * Math.exp(-Math.max(0, u - rise) / decay);
  }

  return Math.min(sum, 1.5);
};

/**
 * The `particles` lever group (T-465): the Modern particle path's look values, read by the built level each frame
 * (`particles.ts`). Development and debug builds only (INV-LEVERS-001).
 */
// spec: docs/modern-rendering/time-of-day-weather.md#particles-and-weather-as-built-t-465
export const particleLevers = defineLevers(
  'particles',
  {
    emberEmissiveCap: {
      cite: 'extra GPU particles: per-channel cap on what one ember writes to MRT emissive so no ember becomes a bloom firefly (authored Modern look, T-517)',
      number: [0.6, 0, 2, 0.05]
    },
    emberEmissiveGain: {
      cite: 'extra GPU particles: scale of an ember colour into MRT emissive (authored Modern look, T-517)',
      number: [0.35, 0, 2, 0.05]
    },
    emberGravity: {
      cite: 'extra GPU particles: downward acceleration of a spark, m/s^2 (look value, T-465)',
      number: [9.8, 0, 30, 0.1]
    },
    emberLife: {
      cite: 'extra GPU particles: a spark lives this many seconds at most (authored Modern look, T-465, T-517)',
      number: [0.7, 0.1, 4, 0.05]
    },
    emberMaxPixels: {
      cite: 'extra GPU particles: maximum screen-space radius of an ember in pixels (authored Modern look, T-517)',
      number: [3, 0.5, 16, 0.5]
    },
    emberMaxSize: {
      cite: 'extra GPU particles: maximum world-space radius of an ember in metres (authored Modern look, T-517)',
      number: [0.06, 0.01, 0.3, 0.005]
    },
    emberRate: {
      cite: 'extra GPU particles: respawn rate of dead ember slots per second while the source layer is live (authored Modern look, T-517)',
      number: [2.5, 0, 15, 0.25]
    },
    emberSize: {
      cite: "extra GPU particles: a spark's radius as a share of its source particle's size, before emberMaxSize (authored Modern look, T-465, T-517)",
      number: [0.03, 0.005, 0.5, 0.005]
    },
    emberSpeed: {
      cite: 'extra GPU particles: the launch speed of a spark, m/s (look value, T-465)',
      number: [4, 0, 30, 0.1]
    },
    flashGain: {
      cite: 'lightning: the ambient and sky lift at a flash envelope of 1 (time-of-day-weather.md 4.4 option (d); look value, T-465)',
      number: [0.6, 0, 4, 0.05]
    },
    flashLightIntensity: {
      cite: "lightning: a flash light's intensity in the local-light buffer at a flash envelope of 1 (look value, T-465)",
      number: [40, 0, 400, 1]
    },
    flashMapGain: {
      cite: 'lightning: the ground light of the flash map at its peak, times the surface colour (look value, T-465)',
      number: [1.2, 0, 8, 0.05]
    },
    fullResAdditive: {
      cite: 'dev only: keeps the additive particle pass at full resolution where it would draw at half (an A/B of the half-resolution pass, T-450 final validator)',
      flag: false
    },
    holdStrike: {
      cite: 'dev only: holds every live flash at its envelope peak (30 ms after the strike), so a capture can catch it (T-465)',
      flag: false
    },
    litSunShare: {
      cite: "lit particles: the sun's share against the ambient (an isotropic phase over a thin medium; look value, T-465)",
      number: [0.5, 0, 1, 0.05]
    },
    playerImpactLift: {
      cite: 'Modern player entry drop maximum extra ballistic lift in metres (T-483)',
      number: [0.84, 0, 2, 0.02]
    },
    playerSpray: {
      cite: "T-517 (owner, 2026-12-01: 'the water particles on modern when stepping and landing on water should be the same as classic's'): draws the T-483 Modern bot water contact (drop silhouettes, entry splash stream, footfall kicks) above Classic Particle quality; off by default, so bots in water show the original's particles at every level; read at match load",
      flag: false
    },
    playerSprayScale: {
      cite: 'Modern bot water contact silhouette scale relative to its authored particle quad (T-483)',
      number: [1, 0.25, 1.5, 0.05]
    },
    puddleCoverage: {
      cite: 'puddles: the share of flat ground under water, 0 to 1 (look value, T-465)',
      number: [0.35, 0, 1, 0.01]
    },
    rainFogGain: {
      cite: 'rain maps: the Modern fog density near the ground times 1 + this while rain draws (time-of-day-weather.md 4.3 `weather.rainFogGain`; look value, T-465)',
      number: [0.6, 0, 4, 0.05]
    },
    rainOpacity: {
      cite: "Modern rain: the streaks' opacity times the drop texture's coverage (look value, T-465)",
      number: [0.6, 0, 1, 0.01]
    },
    rainWidth: {
      cite: "Modern rain: the streak's width as a share of HeavyRain's `dropSize` (look value, T-465)",
      number: [0.05, 0.01, 1, 0.01]
    },
    reduceFlashing: {
      cite: 'accessibility (time-of-day-weather.md 4.4 D10): every flash a smooth pulse of at least 0.3 s, its lift capped at 0.08 and at most 3 a second; off by default (owner)',
      flag: false
    },
    snowPowderGrainSize: {
      cite: 'T-481 Modern snow landing initial grain radius in metres',
      number: [0.085, 0.005, 0.4, 0.005]
    },
    snowPowderLifetime: {
      cite: 'T-481 Modern snow landing grain lifetime in seconds',
      number: [0.36, 0.04, 1.5, 0.01]
    },
    snowPowderLift: {
      cite: 'T-481 Modern snow landing peak lift above the resting grain, metres',
      number: [0.18, 0, 1, 0.01]
    },
    snowPowderOpacity: {
      cite: 'T-481 Modern snow landing grain opacity, zero hides the powder',
      number: [0.9, 0, 1, 0.05]
    },
    snowPowderSpread: {
      cite: 'T-481 Modern snow landing radial travel in metres',
      number: [0.36, 0, 2, 0.01]
    },
    snowPowderWindResponse: {
      cite: 'T-481 Modern snow landing drift in metres per unit of clamped wind',
      number: [0.018, 0, 0.1, 0.001]
    },
    snowSizeSpread: {
      cite: 'T-480 authored Modern snow size spread around the mission dropSize, weighted by fall speed',
      number: [0.55, 0, 0.95, 0.05]
    },
    snowSway: {
      cite: 'T-480 authored Modern lateral sway in metres for the slowest flake',
      number: [0.45, 0, 1.5, 0.05]
    },
    softDistance: {
      cite: "soft particles: scales the level's fade distance (1 = the level file's metres; T-465)",
      number: [1, 0, 8, 0.05]
    },
    strikeNow: {
      cite: 'dev only: writing true starts one flash envelope now, without a strike (T-465)',
      flag: false
    },
    wetness: {
      cite: 'rain maps: how wet the ground is, 0 to 1 (time-of-day-weather.md 4.3 `w`, 1 at full intensity)',
      number: [1, 0, 1, 0.05]
    }
  },
  {
    scope: 'presentation',
    source:
      'apps/game/src/render-kit/stack/features/particles/particle-params.ts'
  }
);

/** The live `particles` tuning the built level reads (the levers write it). */
export const particleTuning = { ...particleLevers.defaults };

/** The tuning's type. */
export type ParticleTuning = typeof particleTuning;
