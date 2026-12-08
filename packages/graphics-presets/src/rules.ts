// The dependency rules the settings resolver applies after expanding every setting's level (ADR 0050 Decision 3): a
// combination that cannot run as chosen is adapted, never refused, and every adaptation is reported so a settings
// screen can say why. Then the derived parameters, which no setting owns, are computed from the result. Pure functions
// over a flat parameter map and the device's facts.
// spec: docs/modern-rendering/quality-tiers.md#dependencies-and-fallbacks
import type { ParamValue } from './settings.ts';

/** What the resolver needs to know about the device, read once after `await renderer.init()` and passed in as data. */
export type DeviceFacts = {
  /**
   * The WebGL 2 fallback shell (INV-PLATFORM-001, ADR 0066): every look setting resolves to its `classic` value.
   */
  readonly classicOnly: boolean;
  /** WebGPU in compatibility mode (three.js r187 `WebGPUBackend.js:258`, `compatibilityMode`). */
  readonly compatibility: boolean;
  /** Compute with write-only storage is usable (a WebGPU backend, not the WebGL 2 fallback). */
  readonly compute: boolean;
};

/** A device that can run every level: the host and the tests' default. */
export const FULL_DEVICE: DeviceFacts = {
  classicOnly: false,
  compatibility: false,
  compute: true
};

/** The id and the reason of the Classic lock, as a settings screen reports it. */
// spec: docs/specs/game/engine/renderer-backends.md#the-webgl-2-shell
export const CLASSIC_ONLY_RULE = {
  id: 'webgl2-classic-only',
  reason:
    'This browser has no WebGPU: the game runs on the WebGL 2 fallback, which draws the Classic look only'
} as const;

/**
 * The settings a Classic-only device still lets the player change: the player's comfort (the camera and the frame
 * cap) and the texture settings, which pick texture files and sampler filters and no renderer feature (owner,
 * 2026-12-08).
 */
export const CLASSIC_ONLY_FREE_SETTINGS: ReadonlySet<string> = new Set([
  'cameraFov',
  'cameraShake',
  'limitFps',
  'targetFps',
  'textureFiltering',
  'textureQuality'
]);

/** One change a rule made to one parameter. */
export type Adaptation = {
  readonly from: ParamValue;
  readonly kind: 'adapted';
  readonly param: string;
  readonly reason: string;
  readonly rule: string;
  readonly to: ParamValue;
};

/** One dependency rule: the parameters it may write, and the check that writes them. */
export type Rule = {
  readonly id: string;
  readonly reason: string;
  /** Applies the rule to `params` in place, through `set`, which records each change. */
  readonly run: (
    params: ReadonlyMap<string, ParamValue>,
    set: (param: string, to: ParamValue) => void,
    device: DeviceFacts
  ) => void;
  /** Every parameter `run` may change (the independence test allows exactly these besides a setting's own). */
  readonly writes: readonly string[];
};

const TEMPORAL = new Set<ParamValue>(['taau', 'traa']);
const SCREEN_REFLECTIONS = new Set<ParamValue>([
  'screen',
  'screen+planar',
  'screen-hiz'
]);
const GI_PROBE_PARAMS = [
  'gi.kind',
  'gi.bounces',
  'gi.probeLayers',
  'gi.probeSpacing',
  'gi.raysPerProbe',
  'gi.storage'
] as const;
const SKY_VISIBILITY_PARAMS = [
  'skyVisibility.bend',
  'skyVisibility.rays',
  'skyVisibility.resolution'
] as const;
const FOG_VOLUME_PARAMS = [
  'fog.volumeGrid',
  'fog.volumeHistory',
  'fog.volumeLamps',
  'fog.volumeNoise'
] as const;

/** The off value of a fog-volume parameter: flags turn false, the rest null. */
const fogVolumeOff = (param: string): ParamValue =>
  param === 'fog.volumeLamps' || param === 'fog.volumeNoise' ? false : null;

/** The rules, in the order they run; a later rule sees the earlier ones' changes. */
// spec: docs/modern-rendering/quality-tiers.md#dependencies-and-fallbacks
export const RULES: readonly Rule[] = [
  {
    id: 'traa-with-dynamic-resolution',
    reason:
      'TRAA restarts its history on every size change; TAAU upscales from a moving scale',
    /** Applies the rule (see `reason`). */
    run: (params, set) => {
      if (
        params.get('aa.kind') === 'traa' &&
        params.get('dynamicResolution.enabled') === true
      ) {
        set('aa.kind', 'taau');
      }
    },
    writes: ['aa.kind']
  },
  {
    id: 'traa-with-render-scale',
    reason:
      'TRAA cannot draw below output size; TAAU upscales from a fixed Target resolution below 1 (temporal-aa.md, "Modes")',
    /** Applies the rule (see `reason`). */
    run: (params, set) => {
      const scale = params.get('render.scale');

      if (
        params.get('aa.kind') === 'traa' &&
        params.get('dynamicResolution.enabled') !== true &&
        typeof scale === 'number' &&
        scale < 1
      ) {
        set('aa.kind', 'taau');
      }
    },
    writes: ['aa.kind']
  },
  {
    id: 'gtao-needs-temporal',
    reason:
      'GTAO needs temporal accumulation; without a temporal anti-aliasing the multisample-friendly SSAO runs',
    /** Applies the rule (see `reason`). */
    run: (params, set) => {
      if (
        params.get('ao.kind') === 'gtao' &&
        !TEMPORAL.has(params.get('aa.kind') ?? null)
      ) {
        set('ao.kind', 'ssao');
      }
    },
    writes: ['ao.kind']
  },
  {
    id: 'gi-probes-need-realtime-sun',
    reason:
      'Probe GI injects the real-time sun; with Classic baked lighting the lightmap already holds the bounce',
    /** Applies the rule (see `reason`). */
    run: (params, set) => {
      if (
        params.get('gi.kind') === 'probes' &&
        params.get('lighting.model') === 'baked'
      ) {
        for (const param of GI_PROBE_PARAMS) set(param, null);
      }
    },
    writes: GI_PROBE_PARAMS
  },
  {
    id: 'ambient-needs-realtime-lighting',
    reason:
      'The sky ambient, sky visibility and screen-space AO scale the real-time ambient term; Classic baked lighting has none (T-458)',
    /** Applies the rule (see `reason`). */
    run: (params, set) => {
      if (params.get('lighting.model') === 'realtime') return;

      if (params.get('ambient.model') !== 'classic') {
        set('ambient.model', 'classic');
      }

      if (params.get('skyVisibility.enabled') === true) {
        set('skyVisibility.enabled', false);
        for (const param of SKY_VISIBILITY_PARAMS) set(param, null);
      }

      if (params.get('ao.kind') !== null) {
        set('ao.kind', null);
        set('ao.samples', null);
        set('ao.scale', null);
        set('ao.multiBounce', false);
      }
    },
    writes: [
      'ambient.model',
      'skyVisibility.enabled',
      ...SKY_VISIBILITY_PARAMS,
      'ao.kind',
      'ao.samples',
      'ao.scale',
      'ao.multiBounce'
    ]
  },
  {
    id: 'compute-unusable',
    reason:
      'No usable compute (compatibility mode or no WebGPU backend): compute features fall back or turn off',
    /** Applies the rule (see `reason`). */
    run: (params, set, device) => {
      if (device.compute && !device.compatibility) return;

      if (params.get('gi.kind') === 'probes') {
        for (const param of GI_PROBE_PARAMS) set(param, null);
      }

      if (params.get('fog.evaluator') === 'volume') {
        set('fog.evaluator', 'march');

        for (const param of FOG_VOLUME_PARAMS) set(param, fogVolumeOff(param));
      }

      if (params.get('fog.groundFogDisturbance') === true) {
        set('fog.groundFogDisturbance', false);
      }

      if (params.get('shafts.kind') === 'volume') {
        set('shafts.kind', 'march');
        set('shafts.scale', 0.25);
        set('shafts.steps', 16);
      }

      const rain = params.get('weather.rain');

      if (rain === 'streaks' || rain === 'streaks+far') {
        set('weather.rain', 'composite');
        set('weather.drops', null);
        set('weather.splashes', null);
      }

      const extra = params.get('particles.gpuExtra');

      if (typeof extra === 'number' && extra > 0) set('particles.gpuExtra', 0);
    },
    writes: [
      ...GI_PROBE_PARAMS,
      'fog.evaluator',
      ...FOG_VOLUME_PARAMS,
      'fog.groundFogDisturbance',
      'shafts.kind',
      'shafts.scale',
      'shafts.steps',
      'weather.rain',
      'weather.drops',
      'weather.splashes',
      'particles.gpuExtra'
    ]
  },
  {
    id: 'shafts-need-shadows',
    reason:
      'Light shafts and the volume sample the volumetric shadow map, rendered with the sun shadows',
    /** Applies the rule (see `reason`). */
    run: (params, set) => {
      if (params.get('shadows.cascades') !== 0) return;

      if (params.get('shafts.kind') !== null) {
        set('shafts.kind', null);
        set('shafts.scale', null);
        set('shafts.steps', null);
      }

      if (params.get('volumetricShadow.mapSize') !== null) {
        set('volumetricShadow.mapSize', null);
      }
    },
    writes: [
      'shafts.kind',
      'shafts.scale',
      'shafts.steps',
      'volumetricShadow.mapSize'
    ]
  },
  {
    id: 'flash-lights-need-light-buffer',
    reason:
      'The lightning flash on the ground is a light-buffer rectangle; without it the ambient lift remains',
    /** Applies the rule (see `reason`). */
    run: (params, set) => {
      if (
        params.get('weather.flashLights') !== null &&
        params.get('lights.mode') !== 'buffer'
      ) {
        set('weather.flashLights', null);
      }
    },
    writes: ['weather.flashLights']
  },
  {
    id: 'flash-in-volume-needs-fog-volume',
    reason:
      "The flash term is added in the fog volume's integrate pass; without the volume the layer lift remains",
    /** Applies the rule (see `reason`). */
    run: (params, set) => {
      if (
        params.get('weather.flashInFogVolume') === true &&
        params.get('fog.evaluator') !== 'volume'
      ) {
        set('weather.flashInFogVolume', false);
      }
    },
    writes: ['weather.flashInFogVolume']
  },
  {
    id: 'ripple-stamps-need-ripples',
    reason:
      "Raindrops stamp the water's ripple field; without it the procedural ripple normal is used",
    /** Applies the rule (see `reason`). */
    run: (params, set) => {
      if (
        params.get('weather.rippleStampsPerFrame') !== null &&
        params.get('water.rippleWindow') === null
      ) {
        set('weather.rippleStampsPerFrame', null);
      }
    },
    writes: ['weather.rippleStampsPerFrame']
  },
  {
    id: 'puddles-need-screen-reflections',
    reason:
      'Puddles read the screen-space reflection; without it they reflect the sky cube only',
    /** Applies the rule (see `reason`). */
    run: (params, set) => {
      if (
        params.get('weather.puddles') === 'screen' &&
        !SCREEN_REFLECTIONS.has(params.get('reflections.water') ?? null)
      ) {
        set('weather.puddles', 'sky');
      }
    },
    writes: ['weather.puddles']
  },
  {
    id: 'flash-map-needs-modern-clouds',
    reason:
      'The flash map lights the Modern clouds; over the Classic sky only the ambient lift remains',
    /** Applies the rule (see `reason`). */
    run: (params, set) => {
      if (
        params.get('weather.flashMap') !== null &&
        params.get('clouds.kind') === 'classic'
      ) {
        set('weather.flashMap', null);
      }
    },
    writes: ['weather.flashMap']
  }
];

/** The parameters no setting owns, computed from the adapted ones (never reported: they follow, they are not chosen). */
// spec: docs/modern-rendering/quality-tiers.md#shared-inputs-derived-not-a-setting
export const DERIVED = [
  'depthPyramid',
  'prePass.scale',
  'scenePass.emissive',
  'scenePass.velocity'
] as const;

/** The Liquid levels whose water reads the pre-pass depth (refraction, absorption thickness, shore foam). */
const DEPTH_LIQUIDS: ReadonlySet<ParamValue> = new Set([
  'high',
  'medium',
  'ultra'
]);

/** Computes the derived parameters: the pre-pass at its largest consumer's scale, the pyramid, the MRT attachments. */
export const derive = (
  params: ReadonlyMap<string, ParamValue>
): Readonly<Record<(typeof DERIVED)[number], ParamValue>> => {
  /** A number parameter, or 0. */
  const numberOf = (param: string) => {
    const value = params.get(param);

    return typeof value === 'number' ? value : 0;
  };
  const reflections = params.get('reflections.water') ?? null;
  const prePass = Math.max(
    params.get('ao.kind') === null ? 0 : numberOf('ao.scale'),
    numberOf('shadows.contactScale') > 0 ? 1 : 0,
    SCREEN_REFLECTIONS.has(reflections) ? numberOf('reflections.scale') : 0,
    params.get('lights.mode') === 'buffer' ? 0.5 : 0,
    // spec: docs/modern-rendering/water.md#liquids-as-built-t-461
    // The water's refraction rejection, thickness and shore foam read the scene depth from `medium` up (T-461).
    DEPTH_LIQUIDS.has(params.get('water.level') ?? null) ? 0.5 : 0,
    // spec: docs/modern-rendering/time-of-day-weather.md#particles-and-weather-as-built-t-465
    // Soft particles fade against the scene depth, and the rain's splashes land on it (T-465).
    numberOf('particles.soft') > 0 || numberOf('weather.splashes') > 0
      ? 0.5
      : 0,
    // spec: docs/modern-rendering/fog.md#ground-fog
    // The ground fog sheet's fake-volume ray length reads the pre-pass scene depth from `medium` up (T-541).
    params.get('fog.groundFog') === true ? 0.5 : 0
  );

  return {
    depthPyramid:
      reflections === 'screen-hiz' || reflections === 'screen+planar',
    'prePass.scale': prePass > 0 ? prePass : null,
    'scenePass.emissive': numberOf('bloom.intensity') > 0,
    'scenePass.velocity':
      TEMPORAL.has(params.get('aa.kind') ?? null) ||
      numberOf('motionBlur.amount') > 0
  };
};
