// The Modern volumetrics as data (T-462): what a resolved Volumetrics quality level asks of the light shafts, the froxel
// fog volume and the volumetric shadow map, which change rebuilds, the `volumetrics` lever group (look and debug values
// no level sets), and the pure maths the kernels mirror (cubic slices, the exact per-cell integration) so Bun tests pin
// them. No three.js here.
// spec: docs/modern-rendering/volumetrics.md#volumetrics-as-built-t-462
import { defineLevers } from '@botzin/levers/schema';

import {
  type FogLayer,
  type FogSample,
  type FogSun,
  henyeyGreenstein,
  layerColour,
  layerSigma,
  type Vec3
} from '../../world-fog-layers.ts';

/** What a Volumetrics quality level gives the volumetrics (`quality-tiers.md`, "Volumetrics"). */
export type VolumetricsSetup = Readonly<{
  /** `weather.flashInFogVolume`: a storm's lightning lights the volume (Particle quality; needs the volume). */
  flashes: boolean;
  /** `fog.volumeGrid`: the froxel grid `[ X, Y, Z ]`, or `null` without the volume. */
  grid: null | readonly [number, number, number];
  /** `fog.groundFog`: low-lying ground fog sheet on opt-in maps (`high`, `ultra`; T-541). */
  groundFog: boolean;
  /** `fog.groundFogDisturbance`: GPU ping-pong bot disturbance trail on the ground fog (`high`, `ultra`; T-541). */
  /** `fog.groundFogDensity`: the tier's multiplier over the map's ground fog density (1 without the sheet). */
  groundFogDensity: number;
  groundFogDisturbance: boolean;
  /** `fog.volumeHistory`: the temporal weight of the reprojected history (0 without the volume). */
  history: number;
  /** `fog.volumeLamps`: placed lamps flagged volumetric are injected (the local-light input, the local-lights phase). */
  lamps: boolean;
  /** `fog.maxLayers`: the fog layers the volume and the shafts weigh (the level's cap). */
  layers: number;
  /** `fog.volumeNoise`: the layers' drifting 3D noise (not built; reported). */
  noise: boolean;
  /** `volumetricShadow.mapSize`: texels per side of the volumetric shadow map, or `null` without one. */
  shadowMapSize: null | number;
  /** `shafts.kind`: `march` (the screen march, `medium`), `volume` (the volume draws them), or `null`. */
  shafts: 'march' | 'volume' | null;
  /** `shafts.scale`: the march's share of the frame per axis. */
  shaftScale: number;
  /** `shafts.steps`: the march's steps. */
  shaftSteps: number;
}>;

/** Nothing built: Classic, `low`, and any level without shafts or a volume. */
export const NO_VOLUMETRICS: VolumetricsSetup = {
  flashes: false,
  grid: null,
  groundFog: false,
  groundFogDensity: 1,
  groundFogDisturbance: false,
  history: 0,
  lamps: false,
  layers: 1,
  noise: false,
  shadowMapSize: null,
  shafts: null,
  shaftScale: 0.25,
  shaftSteps: 16
};

/** A grid value of the level file: three positive integers. */
const gridOf = (value: unknown): null | readonly [number, number, number] => {
  if (!Array.isArray(value) || value.length !== 3) return null;

  const [x, y, z] = value as unknown[];

  return typeof x === 'number' &&
    typeof y === 'number' &&
    typeof z === 'number' &&
    x >= 1 &&
    y >= 1 &&
    z >= 2
    ? [Math.floor(x), Math.floor(y), Math.floor(z)]
    : null;
};

/**
 * Reads the volumetrics setup from a resolver's parameters (`fog.volumeGrid`, `fog.volumeHistory`, `fog.volumeLamps`,
 * `fog.volumeNoise`, `shafts.*`, `volumetricShadow.mapSize`; quality-tiers.md "Volumetrics"). The Classic fog model
 * builds nothing whatever the other values say.
 */
// spec: docs/modern-rendering/volumetrics.md#volumetrics-as-built-t-462
export const volumetricsSetupOf = (
  params: Readonly<Record<string, unknown>>
): VolumetricsSetup => {
  if (params['fog.model'] !== 'layers') return NO_VOLUMETRICS;

  const grid =
    params['fog.evaluator'] === 'volume'
      ? gridOf(params['fog.volumeGrid'])
      : null;
  const kind = params['shafts.kind'];
  const shafts =
    kind === 'march'
      ? 'march'
      : kind === 'volume' && grid !== null
        ? 'volume'
        : null;
  const size = params['volumetricShadow.mapSize'];
  const history = params['fog.volumeHistory'];
  const scale = params['shafts.scale'];
  const steps = params['shafts.steps'];
  const cap = params['fog.maxLayers'];

  const groundFog = params['fog.groundFog'] === true;
  const density = params['fog.groundFogDensity'];

  return {
    flashes: grid !== null && params['weather.flashInFogVolume'] === true,
    grid,
    groundFog,
    groundFogDensity: groundFog && typeof density === 'number' ? density : 1,
    groundFogDisturbance:
      groundFog && params['fog.groundFogDisturbance'] === true,
    history:
      grid !== null && typeof history === 'number'
        ? Math.min(0.98, Math.max(0, history))
        : 0,
    lamps: grid !== null && params['fog.volumeLamps'] === true,
    layers: typeof cap === 'number' && cap >= 1 ? Math.floor(cap) : 1,
    noise: grid !== null && params['fog.volumeNoise'] === true,
    shadowMapSize:
      (shafts !== null || grid !== null) &&
      typeof size === 'number' &&
      size >= 64
        ? Math.round(size)
        : null,
    shafts,
    shaftScale:
      typeof scale === 'number' ? Math.min(1, Math.max(0.125, scale)) : 0.25,
    shaftSteps:
      typeof steps === 'number'
        ? Math.min(64, Math.max(4, Math.round(steps)))
        : 16
  };
};

/** Whether two setups build the same resources (anything else is a uniform). */
export const sameVolumetrics = (
  left: VolumetricsSetup,
  right: VolumetricsSetup
) =>
  left.grid?.join() === right.grid?.join() &&
  left.groundFog === right.groundFog &&
  left.groundFogDensity === right.groundFogDensity &&
  left.groundFogDisturbance === right.groundFogDisturbance &&
  left.history === right.history &&
  left.lamps === right.lamps &&
  left.flashes === right.flashes &&
  left.layers === right.layers &&
  left.noise === right.noise &&
  left.shafts === right.shafts &&
  left.shaftScale === right.shaftScale &&
  left.shaftSteps === right.shaftSteps &&
  left.shadowMapSize === right.shadowMapSize;

/**
 * The `volumetrics` group: the look values no Volumetrics level sets, and the debug switches the frame check uses.
 * Modern-only values; none is the original's.
 */
// spec: docs/modern-rendering/volumetrics.md#volumetrics-as-built-t-462
export const volumetricLevers = defineLevers(
  'volumetrics',
  {
    airAmbient: {
      cite: 'the beam medium: share of the first fog layer colour it scatters as ambient (look value; T-467: 0.2, was 0.4, a uniform veil from the camera that lifted near blacks)',
      number: [0.2, 0, 1, 0.01]
    },
    airDensity: {
      cite: 'the beam medium: extinction per metre of the thin haze within the volumetric shadow map reach that carries the shafts (look value; 0 = only the map fog; T-467: 0.0005, was 0.0015, which veiled 14% of a dark surface at 100 m and kept the playfield hazy)',
      number: [0.0005, 0, 0.02, 0.0001]
    },
    airScatter: {
      cite: 'the beam medium: sun colour times the beam lobe it scatters where lit (look value)',
      number: [1, 0, 8, 0.05]
    },
    beamAnisotropy: {
      cite: 'Henyey-Greenstein g of the beams (sunScatter): a forward lobe, so the beams read toward the sun and the open fog away from it stays the layer fog (look value)',
      number: [0.7, 0, 0.95, 0.01]
    },
    beamExtinction: {
      cite: 'the shaft medium (`beamMedium`): its extinction as a share of its scattering; low, so the beams read without dimming what lies behind them (look value, T-450 fix wave)',
      number: [0.25, 0.01, 1, 0.01]
    },
    beamLobe: {
      cite: 'the shaft medium: Henyey-Greenstein g of its scatter; lower than `beamAnisotropy`, so the sheets of light read from the side as well as toward the sun (look value, T-450 fix wave)',
      number: [0.3, 0, 0.95, 0.01]
    },
    beamMedium: {
      cite: 'the shaft medium: scattering per metre of a thin medium within the volumetric shadow map reach that only scatters the sun through the beam lobe where the map sees it (no ambient term), so shafts can read between casters while the playfield haze (`airDensity`) stays thin (T-450 fix wave). 0 until a look pass tunes it: on the `sunward` pose 0.001 to 0.006 added a veil toward the sun and no readable beam (`work/t-450/fix-a/w3-sunward*`)',
      number: [0, 0, 0.05, 0.0005]
    },
    beamScatter: {
      cite: 'the shaft medium: times the sun colour and the beam lobe it scatters where lit (look value, T-450 fix wave)',
      number: [1, 0, 8, 0.05]
    },
    flashRadius: {
      cite: 'lightning in the volume: metres at which a flash in-scatter has fallen to half (volumetrics.md oracle 6: the fog within 300 m of a strike brightens; look value)',
      number: [300, 20, 2000, 10]
    },
    flashScatter: {
      cite: 'lightning in the volume: the in-scatter strength of a flash at its envelope peak (look value; volumetrics.md "Lights", time-of-day-weather.md 4.4)',
      number: [2, 0, 400, 0.1]
    },
    forceLit: {
      cite: 'debug: the volumetric shadow map reads all-lit (volumetrics.md oracle 3: with it the shafts vanish)',
      flag: false
    },
    godRayAir: {
      cite: "screen-space god rays (T-467 round 4): extinction per metre of the air a ray's light crosses between the camera and the pixel; the light reaching a pixel at distance d is 1 - e^(-d x this), so the near playfield takes no veil and the beams read over distant ground and sky (look value)",
      number: [0.01, 0, 0.05, 0.0005]
    },
    godRayDecay: {
      cite: 'screen-space god rays: weight kept per tap along the radial march (GPU Gems 3 ch. 13 `decay`; look value)',
      number: [0.97, 0.8, 1, 0.005]
    },
    godRayDensity: {
      cite: 'screen-space god rays: share of the way to the sun the march covers (GPU Gems 3 ch. 13 `density`; look value)',
      number: [0.85, 0.1, 1, 0.01]
    },
    godRayIntensity: {
      cite: "screen-space god rays: the beams' strength over the sun colour (GPU Gems 3 ch. 13 `exposure`; 0 = off; look value)",
      number: [0.4, 0, 8, 0.05]
    },
    godRaySamples: {
      cite: 'screen-space god rays: taps along the radial march, at a quarter of the resolution, jittered per pixel and per frame (the temporal resolve averages them)',
      number: [12, 4, 64, 1]
    },
    godRaySun: {
      cite: "screen-space god rays: how fast the light source fades with the sky's screen distance from the sun (per screen height); higher keeps the beams to the sun's neighbourhood instead of the whole sky (look value)",
      number: [6, 0.5, 20, 0.1]
    },
    jitter: {
      cite: 'fog.volume.jitter: the per-frame jitter of each cell along its slice (blue noise + golden ratio, volumetrics.md)',
      flag: true
    },
    lamps: {
      cite: 'debug: placed lamps reach the volume (fog.volumeLamps at ultra); off to compare a frame without them',
      flag: true
    },
    lampScatter: {
      cite: 'placed lamps in the volume: times the local lights gain (localLights.gain), with their decay (T-517 Part F look value: 1.5, was 6, restrained glow on real lava and lamps)',
      number: [1.5, 0, 50, 0.1]
    },
    noiseAmount: {
      cite: 'fog.volumeNoise: depth of the drifting noise on the layers density, mean kept (look value)',
      number: [0.6, 0, 1, 0.01]
    },
    noiseScale: {
      cite: 'fog.volumeNoise: metres one repeat of the drifting noise spans (look value)',
      number: [90, 10, 500, 1]
    },
    range: {
      cite: 'fog.volume.range: the far end of the volume, metres; 0 = the map fog range (volumetrics.md "Parameters")',
      number: [0, 0, 5000, 10]
    },
    shadowAmbient: {
      cite: 'share of a fog layer ambient a shadowed cell keeps (the caster hides part of the sky; volumetrics.md: the shadowed side holds darker haze; look value, 1 = no darkening)',
      number: [0.7, 0, 1, 0.01]
    },
    shadowInterval: {
      cite: 'frames between re-renders of the volumetric shadow map while nothing moved its fit (volumetrics.md: the far cascade cadence)',
      number: [4, 1, 60, 1]
    },
    shadowRange: {
      cite: 'half the side of the volumetric shadow map box, metres, centred on the camera (volumetrics.md "The volumetric shadow map"; look value)',
      number: [150, 50, 1500, 10]
    },
    shadowStrength: {
      cite: 'sun lobes a shadowed cell loses beyond the direct ones it does not get (look value; 0 = only the beams light up)',
      number: [2, 0, 10, 0.1]
    },
    shaftDensity: {
      cite: 'shafts.density: the strength of the medium shafts, times the volume rule (beams lit, loss shadowed; look value, volumetrics.md "Parameters")',
      number: [1, 0, 2, 0.01]
    },
    shaftMaxDensity: {
      cite: 'shafts.maxDensity: cap on the lit in-scatter share the medium beams take (look value)',
      number: [1, 0, 1, 0.01]
    },
    shaftRange: {
      cite: 'metres the screen march covers from the camera (clipped to the shadow box; look value)',
      number: [200, 20, 1500, 10]
    },
    sunScatter: {
      cite: 'extra direct-sun lobes a lit cell scatters (the beams, brightest toward the sun; reference-frame.md: soft warm readable beams; look value, 0 = the per-fragment fog colour)',
      number: [1, 0, 12, 0.01]
    },
    view: {
      cite: 'debug view of the screen-march shafts: 0 the frame, 1 the shafts amount, 2 the sun visibility at the scene depth, 3 the shadow map over the frame (caster or not), 4 whether a caster covers the map texel of the scene point; of the god rays (T-467 round 4): 5 the radial march, 6 the sky mask',
      number: [0, 0, 6, 1]
    }
  },
  {
    scope: 'presentation',
    source:
      'apps/game/src/render-kit/stack/features/volumetrics/volumetric-params.ts'
  }
);

/** The live `volumetrics` tuning: the levers write it, the feature reads it once a frame. */
export type VolumetricTuning = {
  -readonly [
    K in keyof typeof volumetricLevers.defaults
  ]: (typeof volumetricLevers.defaults)[K];
};

/** The one live tuning record (development and debug builds write it through the levers). */
export const volumetricTuning: VolumetricTuning = {
  ...volumetricLevers.defaults
};

/** View distance of slice coordinate `s` of `slices` (cubic spacing, as the reference): `R ( s / Z )^3`. */
// spec: docs/modern-rendering/volumetrics.md#structure
export const sliceDistance = (s: number, slices: number, range: number) =>
  range * (s / slices) ** 3;

/** The inverse: the continuous slice coordinate of distance `t`: `Z cbrt( t / R )`. */
export const sliceOf = (t: number, slices: number, range: number) =>
  slices * Math.cbrt(Math.max(t, 0) / Math.max(range, 1e-6));

/**
 * The volume texture's `w` for distance `t`: slice `i`'s texel holds the integral to the far end of slice `i`
 * (distance `z( i + 1 )`), so `t` maps to `( s - 0.5 ) / Z`, clamped to the first and last texel centres.
 */
export const lookupW = (t: number, slices: number, range: number) =>
  Math.min(
    1 - 0.5 / slices,
    Math.max(0.5 / slices, (sliceOf(t, slices, range) - 0.5) / slices)
  );

/** The integrated value at the far end of a slice: accumulated in-scatter and `1 - T`. */
export type IntegratedCell = Readonly<{
  light: [number, number, number];
  opacity: number;
}>;

/** One cell of a column: in-scatter colour per unit extinction (rgb) and the extinction `sigma`, per metre. */
export type VolumeCell = Readonly<{
  colour: readonly [number, number, number];
  sigma: number;
}>;

/**
 * The integrate kernel's maths on the CPU (volumetrics.md "Structure", step 2): front to back over a column, each cell's
 * optical depth `d = sigma x length`, `L += T x colour x ( 1 - e^-d )` (Hillaire's exact form for constant in-scatter,
 * with the colour stored per unit extinction), `T *= e^-d`. The kernel in `fog-volume.ts` is the same sum.
 */
// spec: docs/modern-rendering/volumetrics.md#structure
export const integrateColumn = (
  cells: readonly VolumeCell[],
  range: number
): IntegratedCell[] => {
  const slices = cells.length;
  const light: [number, number, number] = [0, 0, 0];
  let transmittance = 1;

  return cells.map((cell, index) => {
    const length =
      sliceDistance(index + 1, slices, range) -
      sliceDistance(index, slices, range);
    const keep = Math.exp(-Math.max(cell.sigma, 0) * length);

    for (let channel = 0; channel < 3; channel += 1) {
      light[channel] =
        (light[channel] ?? 0) +
        transmittance * (cell.colour[channel] ?? 0) * (1 - keep);
    }

    transmittance *= keep;

    return {
      light: [light[0], light[1], light[2]],
      opacity: 1 - transmittance
    };
  });
};

/** The golden-ratio sequence's frame offset in `[0, 1)` (the jitter's temporal part). */
export const goldenJitter = (frame: number) =>
  (frame * 0.618_033_988_749_895) % 1;

/** At most this many lightning flashes light the volume at once (volumetrics.md "Lights": at most 4). */
export const MAX_FLASHES = 4;

/** At most this many local fog volumes add density in the inject step (volumetrics.md "Local fog volumes"). */
export const MAX_LOCAL_VOLUMES = 4;

/**
 * A local fog volume (volumetrics.md "Local fog volumes"): an axis-aligned ellipsoid (`shape: 'ellipsoid'`) or box of
 * extra extinction, world centre and half size (three.js axes), its density per metre, its in-scatter colour, and the
 * width of its soft edge as a share of the half size. It fades on its owner's clock, never through the history.
 */
export type LocalFogVolume = Readonly<{
  centre: readonly [number, number, number];
  colour: readonly [number, number, number];
  density: number;
  edge: number;
  halfSize: readonly [number, number, number];
  shape: 'box' | 'ellipsoid';
}>;

/**
 * A lightning flash the volume lights for one frame, outside its history (volumetrics.md "Lights"; the weather phase drives it):
 * world position (three.js axes), its intensity now (the envelope applied), the in-scatter colour and the radius at
 * which its light has fallen to half.
 */
export type VolumeFlash = Readonly<{
  colour: readonly [number, number, number];
  intensity: number;
  position: readonly [number, number, number];
  radius: number;
}>;

/** At most this many placed lamps light the volume (the local-lights phase's static emitter budget, `MAX_STATIC_LIGHTS`). */
export const MAX_VOLUME_LAMPS = 16;

/**
 * A placed lamp the volume injects (volumetrics.md "Lights": only lamps flagged volumetric, never explosion or projectile
 * lights, which would trail through the history). The shape is a subset of the local-lights phase's `StaticEmitter`
 * (`local-lights/pool.ts`), so `pipeline.volumetrics.setLamps( localLights.statics() )` wires them: scene-axes
 * position, linear colour, intensity, and the cutoff of r187's windowed falloff (`getDistanceAttenuation`).
 */
export type VolumeLamp = Readonly<{
  colour: readonly [number, number, number];
  cutoff: number;
  intensity: number;
  position: readonly [number, number, number];
}>;

/** The forward-peaked lobe of a lamp's in-scatter (volumetrics.md "Lights"; Henyey-Greenstein `g`, look value). */
export const LAMP_ANISOTROPY = 0.3;

/**
 * A lamp's in-scatter per unit extinction at `distance` (no phase): r187 `getDistanceAttenuation`,
 * `max( d^decay, 0.01 )^-1 x saturate( 1 - ( d / cutoff )^4 )^2`, at the local lights' decay (the kernel's falloff).
 */
export const lampFalloff = (
  distance: number,
  cutoff: number,
  decay: number
) => {
  const falloff = 1 / Math.max(distance ** decay, 0.01);

  if (cutoff <= 0) return falloff;

  const window = Math.min(1, Math.max(0, 1 - (distance / cutoff) ** 4));

  return falloff * window * window;
};

/**
 * The fog a fully lit fog volume draws along a ray (`fog-volume.ts` inject at visibility 1, integrate): a fine march of
 * the layers whose colour is the per-fragment one (`layerColour`) plus `sunScatter` beam lobes of the sun term
 * `sunWeight x sunTint x sunColour x phase( mu, beamAnisotropy )`. The fog feature scene's reference for `high` and
 * `ultra` (with the shadow map forced lit and the noise off).
 */
// spec: docs/modern-rendering/volumetrics.md#volumetrics-as-built-t-462
export const evaluateVolumeLit = (
  layers: readonly FogLayer[],
  o: Vec3,
  d: Vec3,
  t: number,
  range: number,
  sun: FogSun,
  beam: Readonly<{ anisotropy: number; scatter: number }>,
  steps: number
): FogSample => {
  const mu =
    d[0] * sun.direction[0] + d[1] * sun.direction[1] + d[2] * sun.direction[2];
  const beamPhase = henyeyGreenstein(mu, beam.anisotropy) * beam.scatter;
  const length = t / steps;
  let transmittance = 1;
  const light: [number, number, number] = [0, 0, 0];

  for (let index = 0; index < steps; index += 1) {
    const mid = (index + 0.5) * length;
    const h = o[1] + mid * d[1];
    let sigma = 0;
    const source: [number, number, number] = [0, 0, 0];

    for (const layer of layers) {
      const s = layerSigma(layer, o, mid, h, range);
      const colour = layerColour(layer, sun, mu);

      sigma += s;
      for (let c = 0; c < 3; c += 1) {
        const extra =
          layer.sunWeight *
          (layer.sunTint[c] ?? 0) *
          (sun.color[c] ?? 0) *
          beamPhase;

        source[c] = (source[c] ?? 0) + s * ((colour[c] ?? 0) + extra);
      }
    }

    const keep = Math.exp(-sigma * length);
    const factor =
      sigma > 1e-9
        ? (transmittance * (1 - keep)) / sigma
        : transmittance * length;

    for (let c = 0; c < 3; c += 1)
      light[c] = (light[c] ?? 0) + factor * (source[c] ?? 0);
    transmittance *= keep;
  }

  return { inscatter: [light[0], light[1], light[2]], transmittance };
};
