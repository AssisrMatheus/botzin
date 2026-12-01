// The probe GI as data (T-464; global-illumination.md "3. Probe GI", "Probe GI as built"): what a resolved GI quality
// level asks of the probes (spacing, layers, rays per probe, bounces, storage), and the `gi` lever group (the look and
// bake values no level sets). Probes exist only with the Modern ambient (the real-time lighting model, `ambientSetupOf`)
// and a level whose `gi.kind` is `probes`; every other mix builds none of this. Pure: no three.js, so Bun tests run it.
// spec: docs/modern-rendering/global-illumination.md#probe-gi-as-built-t-464
import { defineLevers } from '@botzin/levers/schema';

/** What a resolved level asks of the probes. */
export type ProbeSetup = {
  readonly bounces: number;
  readonly layers: number;
  readonly rays: number;
  readonly spacing: number;
  readonly storage: ProbeStorage;
};

/** How a probe stores its light: SH9 irradiance, plus on Ultra an octahedral hit-distance tile for visibility (ADR 0054). */
export type ProbeStorage = 'sh' | 'sh+visibility';

/** A positive number parameter, or `null`. */
const positive = (value: unknown) =>
  typeof value === 'number' && value > 0 ? value : null;

/**
 * Reads the probes from a resolver's parameters: `null` unless `gi.kind` is `probes` (or `probes+ssgi`) with every
 * size set. `gi.storage` `octahedral` (the level file's proposal before ADR 0054) reads as `sh+visibility`.
 */
// spec: docs/modern-rendering/global-illumination.md#probe-gi-as-built-t-464
export const probeSetupOf = (
  params: Readonly<Record<string, unknown>>
): null | ProbeSetup => {
  const kind = params['gi.kind'];
  const spacing = positive(params['gi.probeSpacing']);
  const layers = positive(params['gi.probeLayers']);
  const rays = positive(params['gi.raysPerProbe']);
  const bounces = positive(params['gi.bounces']);

  if (
    (kind !== 'probes' && kind !== 'probes+ssgi') ||
    spacing === null ||
    layers === null ||
    rays === null ||
    bounces === null
  ) {
    return null;
  }

  const storage = params['gi.storage'];

  return {
    bounces: Math.min(4, Math.max(1, Math.floor(bounces))),
    layers: Math.min(4, Math.max(1, Math.floor(layers))),
    // A multiple of 32 keeps the trace's workgroups whole; 16 to 256 (global-illumination.md, "Parameters").
    rays: Math.min(256, Math.max(32, Math.round(rays / 32) * 32)),
    spacing: Math.min(16, Math.max(2, spacing)),
    storage:
      storage === 'sh+visibility' || storage === 'octahedral'
        ? 'sh+visibility'
        : 'sh'
  };
};

/** Two setups need the same buffers and kernels (the layout, the ray scratch and the bounce chain). */
export const sameProbeBuild = (
  left: null | ProbeSetup,
  right: null | ProbeSetup
) =>
  left === right ||
  (left !== null &&
    right !== null &&
    left.spacing === right.spacing &&
    left.layers === right.layers &&
    left.rays === right.rays &&
    left.bounces === right.bounces &&
    left.storage === right.storage);

/** The `gi` group (development and debug builds only, INV-LEVERS-001): Modern-only look and bake values of the probes. */
// spec: docs/modern-rendering/global-illumination.md#probe-gi-as-built-t-464
export const giLevers = defineLevers(
  'gi',
  {
    backfaceRatio: {
      cite: 'share of back-face first hits that marks a probe inside geometry (`gi.backfaceRatio`, proposal 25 %, global-illumination.md 3 "Relocation"); geometry-only bake',
      number: [0.25, 0.05, 0.75, 0.01]
    },
    bounce: {
      cite: "the screen-space bounce over the probes (`probes+ssgi`, global-illumination.md 4; a T-464 lever, not a level, quality-tiers.md): r187 `SSGINode` from the pre-pass and the previous frame's lit colour, its AO replacing the AO setting's node; needs the probes (GI quality high or ultra), the pre-pass and `rg11b10ufloat-renderable`; rebuilds the lighting",
      flag: false
    },
    bounceIntensity: {
      cite: "the bounce's strength (`SSGINode.giIntensity`; r187's default 10, the example composites `diffuse x gi`, which the port matches by adding pi x gi to the irradiance); look value, live",
      number: [10, 0, 40, 0.5]
    },
    bounceRadius: {
      cite: 'the bounce search radius, world metres (`gi.radius`, global-illumination.md "Parameters": 1 to 25); live',
      number: [8, 1, 25, 0.5]
    },
    bounceScale: {
      cite: "the bounce's resolution against the drawing buffer (`SSGINode.resolutionScale`, r187 `SSGINode.js:94`); 0.5 keeps it inside the all-max budget (T-464 measured); live",
      number: [0.5, 0.25, 1, 0.05]
    },
    bounceSlices: {
      cite: 'hemisphere slices per pixel (`gi.slices`, 1 to 4; r187 temporal presets 1x12, 2x8, 3x16); live',
      number: [2, 1, 4, 1]
    },
    bounceSteps: {
      cite: 'depth steps per slice side (`gi.steps`, 4 to 32); samples per pixel are slices x steps x 2; live',
      number: [8, 4, 32, 1]
    },
    cloudTransmittance: {
      cite: "the cloud layer's mean sun transmittance at the bake (global-illumination.md 3 Bake 3); the clouds publish no mean yet, so 1 until they do (T-464 HYPOTHESIS); rebakes",
      number: [1, 0, 1, 0.01]
    },
    emissiveScale: {
      cite: 'scale of the static emissive term at probe-ray hits (the BVH `emissive` attribute: material emissive or `userData.giEmissive`; the local-lights phase fills it); rebakes',
      number: [1, 0, 8, 0.05]
    },
    extent: {
      cite: 'side of the probe area, metres, centred on the static world (the spec counts probes over a 512 m square); rebuilds the layout',
      number: [512, 64, 2048, 32]
    },
    intensity: {
      cite: 'scale of the probe irradiance (`gi.intensity`, look value, global-illumination.md "Parameters"). T-517 Part F: 1 (with `skyFromSh` fixed to exact 1x sky anchor, probes match `low`/`medium` ambient on open ground); live',
      number: [1, 0, 2, 0.05]
    },
    layerBottom: {
      cite: 'height of the lowest probe layer above the ground, metres (global-illumination.md 3 layout: 1, 4 and 12 m proposed); rebuilds the layout',
      number: [1, 0.25, 4, 0.25]
    },
    layerTop: {
      cite: 'height of the highest probe layer above the ground, metres (proposal 12); layers between are geometric; rebuilds the layout',
      number: [12, 2, 48, 1]
    },
    normalBias: {
      cite: "the gather's sample point moved off the surface along its normal, metres (DDGI's surface bias, `majercik-2019-ddgi`); live",
      number: [0.3, 0, 2, 0.05]
    },
    rayRange: {
      cite: 'probe ray length, metres; a ray that reaches it takes the sky (global-illumination.md 3 Bake 4); rebakes',
      number: [192, 16, 1024, 8]
    },
    share: {
      cite: "debug A/B: the probes' share of the ambient (1 = probes replace the sky ambient where they exist, 0 = the sky ambient alone, i.e. GI quality medium's term); live",
      number: [1, 0, 1, 0.05]
    },
    skyBoost: {
      cite: 'T-517 Part J: scales the sky\'s contribution to the indirect light only (the sky ambient at every Modern level and the sky the probe rays see), times the map\'s `giSkyBoost`; not the drawn sky, the direct sun or bloom (global-illumination.md "Indirect boost"); rebakes the probes',
      number: [1, 0, 8, 0.05]
    },
    sunBias: {
      cite: "the sun ray's origin off a probe ray's hit along its normal, metres (global-illumination.md Pitfalls, self-hits); rebakes",
      number: [0.05, 0.001, 1, 0.005]
    },
    sunBoost: {
      cite: 'T-517 Part J: scales the sun\'s contribution to the indirect light only (the sun the probe rays gather at their hits), times the map\'s `giSunBoost`; not the direct sun, which the materials take from the light; no effect without probes (GI quality low and medium) (global-illumination.md "Indirect boost"); rebakes the probes',
      number: [1, 0, 8, 0.05]
    },
    texturedAlbedo: {
      cite: "mean albedo assumed for a textured material's texture (the BVH albedo is material colour x this; a mean per texture from the content pipeline replaces it: `userData.giAlbedo`). T-464 HYPOTHESIS look value; rebuilds the BVH",
      number: [0.5, 0, 1, 0.01]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/stack/features/probe-gi-params.ts'
  }
);

/** The tuning record the `gi` levers write in place. */
export type GiTuning = {
  backfaceRatio: number;
  bounce: boolean;
  bounceIntensity: number;
  bounceRadius: number;
  bounceScale: number;
  bounceSlices: number;
  bounceSteps: number;
  cloudTransmittance: number;
  emissiveScale: number;
  extent: number;
  intensity: number;
  layerBottom: number;
  layerTop: number;
  normalBias: number;
  rayRange: number;
  share: number;
  skyBoost: number;
  sunBias: number;
  sunBoost: number;
  texturedAlbedo: number;
};

/** The source defaults (the levers' defaults). */
export const DEFAULT_GI_TUNING: Readonly<GiTuning> = {
  backfaceRatio: 0.25,
  bounce: false,
  bounceIntensity: 10,
  bounceRadius: 8,
  bounceScale: 0.5,
  bounceSlices: 2,
  bounceSteps: 8,
  cloudTransmittance: 1,
  emissiveScale: 1,
  extent: 512,
  intensity: 1,
  layerBottom: 1,
  layerTop: 12,
  normalBias: 0.3,
  rayRange: 192,
  share: 1,
  skyBoost: 1,
  sunBias: 0.05,
  sunBoost: 1,
  texturedAlbedo: 0.5
};

/**
 * What writing a tuning key does: a uniform, a rebake (`GiLook`), the geometry pass, the layout, the BVH, the screen-space
 * bounce built or dropped (`bounce`), or one of its live values (`screen`).
 */
export type GiEffect =
  'bounce' | 'bvh' | 'geometry' | 'layout' | 'live' | 'rebake' | 'screen';

/** The controller's dispatch per key. */
export const GI_EFFECT: Readonly<Record<keyof GiTuning, GiEffect>> = {
  backfaceRatio: 'geometry',
  bounce: 'bounce',
  bounceIntensity: 'screen',
  bounceRadius: 'screen',
  bounceScale: 'screen',
  bounceSlices: 'screen',
  bounceSteps: 'screen',
  cloudTransmittance: 'rebake',
  emissiveScale: 'rebake',
  extent: 'layout',
  intensity: 'live',
  layerBottom: 'layout',
  layerTop: 'layout',
  normalBias: 'live',
  rayRange: 'rebake',
  share: 'live',
  skyBoost: 'rebake',
  sunBias: 'rebake',
  sunBoost: 'rebake',
  texturedAlbedo: 'bvh'
};
