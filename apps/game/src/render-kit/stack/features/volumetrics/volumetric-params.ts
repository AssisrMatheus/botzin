// The Modern volumetrics as data (T-462): what a resolved Volumetrics quality level asks of the light shafts, the froxel
// fog volume and the volumetric shadow map, which change rebuilds, the `volumetrics` lever group (look and debug values
// no level sets), and the pure maths the kernels mirror (cubic slices, the exact per-cell integration) so Bun tests pin
// them. No three.js here.
// spec: docs/modern-rendering/volumetrics.md#volumetrics-as-built-t-462
import { defineLevers } from '@botzin/levers/schema';

/** What a Volumetrics quality level gives the volumetrics (`quality-tiers.md`, "Volumetrics"). */
export type VolumetricsSetup = Readonly<{
  /** `fog.volumeGrid`: the froxel grid `[ X, Y, Z ]`, or `null` without the volume. */
  grid: null | readonly [number, number, number];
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
  grid: null,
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

  return {
    grid,
    history:
      grid !== null && typeof history === 'number'
        ? Math.min(0.98, Math.max(0, history))
        : 0,
    lamps: grid !== null && params['fog.volumeLamps'] === true,
    layers: typeof cap === 'number' && cap >= 1 ? Math.floor(cap) : 1,
    noise: grid !== null && params['fog.volumeNoise'] === true,
    shadowMapSize:
      shafts !== null && typeof size === 'number' && size >= 64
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
  left.history === right.history &&
  left.lamps === right.lamps &&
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
    forceLit: {
      cite: 'debug: the volumetric shadow map reads all-lit (volumetrics.md oracle 3: with it the shafts vanish)',
      flag: false
    },
    jitter: {
      cite: 'fog.volume.jitter: the per-frame jitter of each cell along its slice (blue noise + golden ratio, volumetrics.md)',
      flag: true
    },
    range: {
      cite: 'fog.volume.range: the far end of the volume, metres; 0 = the map fog range (volumetrics.md "Parameters")',
      number: [0, 0, 5000, 10]
    },
    shadowAmbient: {
      cite: 'share of a fog layer ambient a shadowed cell keeps (the caster hides part of the sky; volumetrics.md: the shadowed side holds darker haze; look value, 1 = no darkening)',
      number: [0.6, 0, 1, 0.01]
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
      cite: 'how much a shadowed cell loses of the direct sun lobe, in lobes (1 = physical; look value so shafts read at the seed sun weight)',
      number: [3, 0, 10, 0.1]
    },
    shaftDensity: {
      cite: 'shafts.density: strength of the screen-march shafts added in the sun colour (look value, volumetrics.md "Parameters")',
      number: [0.35, 0, 2, 0.01]
    },
    shaftMaxDensity: {
      cite: 'shafts.maxDensity: brightness cap of the screen-march shafts (look value)',
      number: [0.5, 0, 1, 0.01]
    },
    shaftRange: {
      cite: 'metres the screen march covers from the camera (clipped to the shadow box; look value)',
      number: [200, 20, 1500, 10]
    },
    view: {
      cite: 'debug view of the screen-march shafts: 0 the frame, 1 the shafts amount, 2 the sun visibility at the scene depth, 3 the shadow map over the frame (caster or not), 4 whether a caster covers the map texel of the scene point',
      number: [0, 0, 4, 1]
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
 * A lamp's in-scatter per unit extinction at `distance` (no phase): r187 `getDistanceAttenuation` with decay 2,
 * `max( d^2, 0.01 )^-1 x saturate( 1 - ( d / cutoff )^4 )^2`, times its intensity (the kernel's falloff).
 */
export const lampFalloff = (distance: number, cutoff: number) => {
  const falloff = 1 / Math.max(distance * distance, 0.01);

  if (cutoff <= 0) return falloff;

  const window = Math.min(1, Math.max(0, 1 - (distance / cutoff) ** 4));

  return falloff * window * window;
};
