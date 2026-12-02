// The Modern ambient as data (T-458): what a resolved GI quality, AO quality and Shadow quality mix asks of the ambient
// (the sky ambient's model, the terrain sky visibility, the static sun shadow, screen-space AO), which change rebuilds
// what, and the `ambient` lever group (the look values and bake values no level sets). The ambient exists only under
// the real-time lighting model (Shadow quality above `classic`): the baked materials of Classic have no ambient,
// indirect or AO term to feed, so a mix with the baked model builds none of it and all-classic is today's frame. Pure:
// no three.js, so Bun tests run it.
// spec: docs/modern-rendering/global-illumination.md#ambient-as-built-t-458
import { defineLevers } from '@botzin/levers/schema';

import { type ProbeSetup, probeSetupOf } from './probe-gi-params.ts';

/** The sky ambient's shape (global-illumination.md, "1. Sky ambient"). */
export type AmbientModel = 'hemisphere' | 'sh';

/** What a resolved mix asks of the ambient; `undefined` builds nothing. */
export type AmbientSetup = {
  readonly ao: null | {
    readonly kind: 'gtao' | 'ssao';
    readonly multiBounce: boolean;
    readonly samples: number;
    readonly scale: number;
  };
  readonly model: AmbientModel;
  /** Probe GI (GI quality `high` and `ultra`, T-464); `null` on the levels without it. */
  readonly probes: null | ProbeSetup;
  readonly skyVisibility: null | {
    readonly bend: number;
    readonly rays: number;
    readonly resolution: number;
  };
  /** The static sun shadow (Shadow quality's `shadows.terrainHorizon`); `null` when the level has none. */
  readonly staticSun: boolean;
  /**
   * The view depth, metres, where the cascades end (`shadows.distance`): inside it the cascades carry every caster at
   * their own resolution and the static term (one texel per half terrain square) fades out (T-450 fix wave: its texels
   * drew a saw-tooth over the cascades' edges); `null` without cascades.
   */
  readonly staticSunNear: null | number;
};

/** A positive number parameter, or `null`. */
const positive = (value: unknown) =>
  typeof value === 'number' && value > 0 ? value : null;

/**
 * Reads the ambient from a resolver's parameters: `undefined` unless the lighting model is `realtime` and GI quality
 * has a sky ambient (`ambient.model` `hemisphere` or `sh`), so all-classic and every baked mix build nothing. AO and the
 * static sun shadow ride on it: they scale the ambient term and the real-time sun only this model has.
 */
// spec: docs/modern-rendering/global-illumination.md#ambient-as-built-t-458
export const ambientSetupOf = (
  params: Readonly<Record<string, unknown>>
): AmbientSetup | undefined => {
  const model = params['ambient.model'];

  if (
    params['lighting.model'] !== 'realtime' ||
    (model !== 'hemisphere' && model !== 'sh')
  ) {
    return undefined;
  }

  const kind = params['ao.kind'];
  const aoScale = positive(params['ao.scale']);
  const aoSamples = positive(params['ao.samples']);
  const rays = positive(params['skyVisibility.rays']);
  const resolution = positive(params['skyVisibility.resolution']);
  const bend = params['skyVisibility.bend'];

  return {
    ao:
      (kind === 'ssao' || kind === 'gtao') &&
      aoScale !== null &&
      aoSamples !== null
        ? {
            kind,
            multiBounce: params['ao.multiBounce'] === true,
            samples: aoSamples,
            scale: Math.min(1, aoScale)
          }
        : null,
    model,
    probes: probeSetupOf(params),
    skyVisibility:
      params['skyVisibility.enabled'] === true &&
      rays !== null &&
      resolution !== null
        ? {
            bend: typeof bend === 'number' ? Math.min(1, Math.max(0, bend)) : 0,
            rays: Math.floor(rays),
            resolution: Math.max(1, Math.min(2, Math.floor(resolution)))
          }
        : null,
    staticSun:
      params['shadows.terrainHorizon'] === true &&
      typeof params['shadows.cascades'] === 'number' &&
      params['shadows.cascades'] > 0,
    staticSunNear: positive(params['shadows.distance'])
  };
};

/** Whether the static BVH is needed (a bake traces it). */
export const needsBvh = (setup: AmbientSetup | undefined) =>
  setup !== undefined &&
  (setup.skyVisibility !== null || setup.staticSun || setup.probes !== null);

/** Two setups' AO nodes are the same build (kind, samples baked into GTAO, scale). */
export const sameAo = (left: AmbientSetup['ao'], right: AmbientSetup['ao']) =>
  left === right ||
  (left !== null &&
    right !== null &&
    left.kind === right.kind &&
    left.samples === right.samples &&
    left.scale === right.scale &&
    left.multiBounce === right.multiBounce);

/** The `ambient` group (development and debug builds only, INV-LEVERS-001). Modern-only look and bake values. */
// spec: docs/modern-rendering/global-illumination.md#ambient-as-built-t-458
export const ambientLevers = defineLevers(
  'ambient',
  {
    aoDirect: {
      cite: "share of the AO micro-shadow on the sun term: `saturate( NoL / sqrt( 1 - ao ) )` (Filament `computeMicroShadowing`, after Chan 2018), so creases and a prop's base darken in sun as in shade (T-450 fix wave, T-458). 1: the full micro-shadow; 0: AO on the ambient only (T-458's first build)",
      number: [1, 0, 1, 0.05]
    },
    aoIntensity: {
      cite: 'screen-space AO strength: `pow( ao, intensity )` (ambient-occlusion.md "Parameters", SSAONode `intensity`, GTAONode `scale`). T-517 look value: 2.2 (was 2 in T-467, 1 in T-458) to keep undersides and contacts grounded; the reference runs ASSAO at power 3 (capture-lighting-shadows-ao.md section 3)',
      number: [2.2, 0, 4, 0.05]
    },
    aoRadius: {
      cite: 'screen-space AO world radius, metres (ambient-occlusion.md "Parameters"); Botzin props are metre-scale, a bot about 2 m. T-458 look value',
      number: [1, 0.1, 4, 0.05]
    },
    aoThickness: {
      cite: 'GTAO only: depth range a sample may occlude over, metres (GTAONode `thickness`). T-458 look value',
      number: [1, 0.1, 4, 0.05]
    },
    cutouts: {
      cite: 'alpha-tested and transparent triangles in the static BVH: exclude (default) or solid (ADR 0027 Decision 4); rebuilds the BVH',
      options: ['exclude', 'solid'],
      value: 'exclude'
    },
    groundAlbedo: {
      cite: "the sky ambient's lower hemisphere: mean ground albedo x sun colour x sun elevation sine (global-illumination.md 1). Look value until the terrain's mean albedo is measured",
      number: [0.3, 0, 1, 0.01]
    },
    intensity: {
      cite: 'the sky ambient over the mission level (global-illumination.md 1, `ambient.intensity`, tier-independent look value); 1 is the mission `Sun.ambient` on flat ground',
      number: [1, 0, 3, 0.05]
    },
    skyBias: {
      cite: 'sky-visibility ray origins off the ground along its normal, metres (global-illumination.md 2, two-sided triangles); rebakes',
      number: [0.05, 0.001, 1, 0.005]
    },
    skyLift: {
      cite: "sky visibility's second height above the ground, metres (`skyVisibility.liftRange`: a bot's head under a deck); rebakes",
      number: [2, 0.5, 8, 0.1]
    },
    skyRange: {
      cite: 'sky-visibility ray length, metres (`skyVisibility.range`: a farther hill does not darken the valley); rebakes',
      number: [64, 8, 256, 1]
    },
    staticSunBias: {
      cite: 'static sun shadow ray origins off the ground along its normal, metres (lighting-shadows.md 2); rebakes',
      number: [0.1, 0.001, 1, 0.005]
    },
    staticSunDisc: {
      cite: "static sun shadow: the sun disc's angular diameter, degrees; its points give the penumbra (lighting-shadows.md 2, `fernando-pcss`). The real sun is 0.53; T-458 look value",
      number: [1, 0.1, 6, 0.05]
    },
    staticSunFade: {
      cite: 'height above the ground over which the static sun shadow fades out, metres (lighting-shadows.md 2, "Use": objects above the ground fade it as sky visibility does)',
      number: [4, 0.5, 20, 0.1]
    },
    staticSunRays: {
      cite: 'static sun shadow rays per texel (`shadows.staticSunRays`, proposal 8, lighting-shadows.md 2); rebakes',
      number: [8, 1, 32, 1]
    },
    virtualShadowTexel: {
      cite: 'world metres per virtual static-shadow texel (lighting-shadows.md, Virtual shadow pages)',
      number: [0.5, 0.125, 2, 0.125]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/stack/features/ambient-params.ts'
  }
);

/** The tuning record the `ambient` levers write in place. */
export type AmbientTuning = {
  aoDirect: number;
  aoIntensity: number;
  aoRadius: number;
  aoThickness: number;
  cutouts: 'exclude' | 'solid';
  groundAlbedo: number;
  intensity: number;
  skyBias: number;
  skyLift: number;
  skyRange: number;
  staticSunBias: number;
  staticSunDisc: number;
  staticSunFade: number;
  staticSunRays: number;
  virtualShadowTexel: number;
};

/**
 * The source defaults: the levers' own defaults, read from them (T-450 fix wave). A separate copy here had drifted:
 * T-467 raised the `aoIntensity` lever to 2 and this record kept 1, so a page that never reset its levers drew AO at
 * half the strength the levers report (the final validator's 1 % T-458 reading).
 */
export const DEFAULT_AMBIENT_TUNING: Readonly<AmbientTuning> = {
  ...(ambientLevers.defaults as AmbientTuning)
};

/** Which part of the ambient a tuning key changes. */
export type TuningEffect = 'bvh' | 'live' | 'look' | 'sky-bake' | 'sun-bake';

/** What a tuning key does when written (the controller's dispatch). */
export const TUNING_EFFECT: Readonly<
  Record<keyof AmbientTuning, TuningEffect>
> = {
  aoDirect: 'live',
  aoIntensity: 'live',
  aoRadius: 'live',
  aoThickness: 'live',
  cutouts: 'bvh',
  groundAlbedo: 'look',
  intensity: 'look',
  skyBias: 'sky-bake',
  skyLift: 'sky-bake',
  skyRange: 'sky-bake',
  staticSunBias: 'sun-bake',
  staticSunDisc: 'sun-bake',
  staticSunFade: 'live',
  staticSunRays: 'sun-bake',
  virtualShadowTexel: 'live'
};
