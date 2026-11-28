// The sun shadows as data (T-454): what a resolved Shadow quality level asks the sun's cascaded shadow maps for, which
// change needs a rebuild, the `shadows` lever group (the tuning no level sets: softness, biases, margins, the contact
// march), and the per-cascade arithmetic the feature applies (texel size, filter radius in texels, depth bias, shadow
// camera depth range). Pure data: it imports no three.js, so Bun tests run it without a GPU.
// spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built
import { defineLevers } from '@botzin/levers/schema';

/** The shadow filters of the levels (lighting-shadows.md, "3. Filtering"). */
export const SHADOW_FILTERS = ['pcf', 'pcf-wide', 'pcss'] as const;

/** One shadow filter. */
export type ShadowFilter = (typeof SHADOW_FILTERS)[number];

/** What a Shadow quality level gives the sun's shadow; `undefined` when it builds none (`classic`). */
export type SunShadowParams = {
  /** Number of cascades, 1 to 4. */
  readonly cascades: number;
  /** Contact shadows' resolution scale, or `null` when off (`low`, `medium`). */
  readonly contactScale: null | number;
  /** The far end of the cascades, metres. */
  readonly distance: number;
  /** Cross-fade between cascades. */
  readonly fade: boolean;
  readonly filter: ShadowFilter;
  /** Texels per cascade side. */
  readonly mapSize: number;
  /**
   * Whether the level asks for the static sun shadow (the terrain horizon, wave B ambient phase). Not built yet: the terrain casts
   * into the cascades meanwhile ({@link terrainCastsInCascades}).
   */
  readonly terrainHorizon: boolean;
};

/** Whether `value` is one of the shadow filters. */
const isFilter = (value: unknown): value is ShadowFilter =>
  typeof value === 'string' &&
  (SHADOW_FILTERS as readonly string[]).includes(value);

/**
 * Reads the sun shadow from a resolver's parameters (`ResolvedSettings.params`): `undefined` when the lighting model is
 * baked or the level has no cascade, so all-classic builds nothing.
 */
// spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built
export const sunShadowParamsOf = (
  params: Readonly<Record<string, unknown>>
): SunShadowParams | undefined => {
  const cascades = params['shadows.cascades'];
  const mapSize = params['shadows.mapSize'];
  const distance = params['shadows.distance'];
  const filter = params['shadows.filter'];
  const contact = params['shadows.contactScale'];

  if (
    params['lighting.model'] !== 'realtime' ||
    typeof cascades !== 'number' ||
    cascades < 1 ||
    typeof mapSize !== 'number' ||
    typeof distance !== 'number' ||
    !isFilter(filter)
  ) {
    return undefined;
  }

  return {
    cascades: Math.min(4, Math.floor(cascades)),
    contactScale: typeof contact === 'number' && contact > 0 ? contact : null,
    distance,
    fade: params['shadows.fade'] === true,
    filter,
    mapSize,
    terrainHorizon: params['shadows.terrainHorizon'] === true
  };
};

/**
 * Whether a change from `previous` to `next` rebuilds the shadow node (lighting-shadows.md, "Parameters": cascades, map
 * size, fade and filter are `rebuild`; distance and the contact scale are `live`). Contact shadows on or off adds or
 * removes the `lighting` contribution, which the feature does without rebuilding the cascades.
 */
export const shadowNeedsRebuild = (
  previous: SunShadowParams,
  next: SunShadowParams
) =>
  previous.cascades !== next.cascades ||
  previous.mapSize !== next.mapSize ||
  previous.fade !== next.fade ||
  previous.filter !== next.filter;

/**
 * Whether the terrain casts into the cascades: until the static sun shadow exists (wave B) it must, or hills would cast
 * nothing. Once it is built and the level asks for it, the terrain's self-shadow comes from that texture and the
 * cascades hold the props and bots only (lighting-shadows.md, "Who casts, who receives").
 */
export const terrainCastsInCascades = (
  params: SunShadowParams,
  staticSunShadowBuilt: boolean
) => !(params.terrainHorizon && staticSunShadowBuilt);

/** The static sun shadow (wave B) is not built yet: the hook it will fill (lighting-shadows.md, "2. Static sun shadow"). */
export const STATIC_SUN_SHADOW_BUILT = false;

/**
 * The `shadows` group: the tuning no Shadow quality level sets, found with these levers on the steepest terrain and the
 * thinnest prop (lighting-shadows.md, "3. Filtering"). Modern-only values: none of them is the original's.
 */
// spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built
export const shadowLevers = defineLevers(
  'shadows',
  {
    contactBias: {
      cite: 'contact shadows: the depth gap a hit needs, metres per metre of view distance (plus 5 mm), against the false hits of ground seen at a grazing angle (contact-shadows.ts). T-454',
      number: [0.002, 0, 0.02, 0.0005]
    },
    contactDenoiseDepth: {
      cite: 'contact shadows denoise: the relative view-z difference at which a tap keeps 61 % of its weight, the guide that stops the blur at silhouettes (the depth guide of three-gpu-pathtracer OIDNDenoiser.js, whose auxiliary albedo and normal buffers guide its network). T-503 look value',
      number: [0.05, 0.001, 0.2, 0.001]
    },
    contactDenoiseSigma: {
      cite: 'contact shadows denoise: Gaussian sigma in texels of the march target, 0 = off (three-gpu-pathtracer DenoiseMaterial.js v0.0.7, glslSmartDeNoise `sigma`); the radius is capped at 4 texels (contact-shadows.ts DENOISE_RADIUS). T-503 look value',
      number: [1.5, 0, 2, 0.1]
    },
    contactDenoiseThreshold: {
      cite: 'contact shadows denoise: value-difference Gaussian over the 0..1 shadow value, smaller keeps edges harder (three-gpu-pathtracer DenoiseMaterial.js v0.0.7, glslSmartDeNoise `threshold`). T-503 look value',
      number: [1, 0.01, 1, 0.01]
    },
    contactDistance: {
      cite: 'contact shadows: the march length toward the sun, metres (r187 SSSNode.js header suggests under 1 m). T-467 look value: 0.95 (was 0.6), the most under the r187 limit of 1 m that darkens under-object contact on the sinks (1.2 measured world_1 p5 54 to 50, no haloing at the bot pose)',
      number: [0.95, 0.05, 1, 0.05]
    },
    contactFade: {
      cite: 'contact shadows: view distance, metres, at which the contact term has faded out (from 60 % of it); a contact is only visible near the eye, and far away the march meets depth-precision noise. T-454 look value',
      number: [30, 5, 200, 1]
    },
    contactThickness: {
      cite: 'contact shadows: how far behind the depth buffer a sample still occludes, metres (r187 SSSNode `thickness`, default 0.01). T-454 look value',
      number: [0.3, 0.01, 2, 0.01]
    },
    depthBias: {
      cite: 'constant depth bias toward the sun, metres, divided per cascade by its shadow camera depth range (r187 ShadowNode.js setupShadowCoord adds `bias` in depth units). T-454',
      number: [0.05, 0, 2, 0.01]
    },
    lightMargin: {
      cite: 'how far behind the view the cascade cameras start, metres, so casters outside the view still cast (r187 CSMShadowNode `lightMargin`, default 200)',
      number: [200, 20, 1000, 10]
    },
    normalBias: {
      cite: 'receiver offset along its normal in cascade texels, converted per cascade to metres (r187 LightShadow `normalBias` is in world units). T-454',
      number: [1.5, 0, 6, 0.1]
    },
    softness: {
      cite: 'PCF disc radius in metres, converted per cascade to texels so the penumbra keeps its width across a split (lighting-shadows.md 3). T-454 look value',
      number: [0.12, 0, 0.5, 0.01]
    },
    sunAngularSize: {
      cite: 'pcss only: the sun disc in degrees; the penumbra is (receiver - blocker) depth x tan(size) (lighting-shadows.md 3). Real sun 0.53; T-454 look value',
      number: [2, 0.5, 6, 0.1]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/stack/features/sun-shadow-params.ts'
  }
);

/** The per-cascade values the feature writes into each cascade's `LightShadow` and filter uniforms. */
export type CascadeValues = {
  /** `LightShadow.bias`, in the shadow map's depth units (negative: toward the sun). */
  readonly bias: number;
  /** The shadow camera's far plane, metres. */
  readonly far: number;
  /** `LightShadow.normalBias`, metres. */
  readonly normalBias: number;
  /** `LightShadow.radius`, texels: the filter radius. */
  readonly radius: number;
  /** One texel's size, metres. */
  readonly texel: number;
};

/** The live `shadows` tuning: the levers write it, the feature applies it per cascade. */
export type ShadowTuning = {
  -readonly [
    K in keyof typeof shadowLevers.defaults
  ]: (typeof shadowLevers.defaults)[K];
};

/** The shadow camera's near plane, metres. */
export const SHADOW_NEAR = 0.5;

/**
 * The smallest filter radius, texels (T-454 wave-B fix). A coarse cascade's texel can be wider than the softness (Shadow
 * quality `medium`'s second cascade: 187 m over 1024 texels, 0.18 m, against 0.12 m), and a low sun stretches each texel
 * along the ground by `1 / sin( elevation )`; a disc of one texel then leaves the shadow map's texel steps on the edge
 * as a saw-tooth of about 1 m. Two texels merge them into one ramp (measured on the `gi` scene's block shadow from above:
 * 1 and 1.3 texels toothed, 2 and 2.6 smooth, `work/t-450/fix-a/shadowgi-sweep-sheet.png`); the softness in metres
 * still rules wherever it spans more. 2.5 since the T-450 fix wave: with GI on, 2 texels and 16 taps still left fine
 * teeth on that view (`work/t-450/fix-a/w3-item4-taps-zoom.png`).
 */
export const MIN_FILTER_TEXELS = 2.5;

/**
 * One cascade's values from its square's side (`width`, metres), the map size and the tuning. The far plane covers the
 * margin behind the view plus the cascade's own depth (at most its diagonal, about 1.5 sides), so the depth range and
 * with it the bias stay as tight as the cascade allows.
 */
// spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built
export const cascadeValues = (
  width: number,
  mapSize: number,
  tuning: Readonly<ShadowTuning>
): CascadeValues => {
  const texel = width / mapSize;
  const far = tuning.lightMargin + 1.5 * width;

  return {
    bias: -tuning.depthBias / (far - SHADOW_NEAR),
    far,
    normalBias: tuning.normalBias * texel,
    radius:
      texel > 0
        ? Math.max(MIN_FILTER_TEXELS, tuning.softness / texel)
        : MIN_FILTER_TEXELS,
    texel
  };
};
