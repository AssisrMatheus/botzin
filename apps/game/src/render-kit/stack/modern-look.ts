// The Modern look of each map (T-467): authored multipliers over the mission's own sun, ambient, sky and fog, applied
// only while the frame is lit by the real-time model. The original's sun and ambient were authored for an identity,
// clamped output where the flat ambient is about as bright as the sun on flat ground (world_1: sun (0.7, 0.7, 0.6) at
// 25 degrees, ambient (0.3, 0.3, 0.25)); the reference frames light hand-painted textures with a strongly coloured HDR
// sun several times its ambient (sun (1.91, 0.89, 0.31) in the park, no hemisphere ambient:
// `docs/modern-rendering/research/capture-lighting-shadows-ao.md` section 6) and set one exposure per place. Each map's
// row keeps its mission's hue and mood and pushes it the reference's way: a storm map's sun weak, a snow map's ambient
// and exposure high, an acid map's undersides lit green from below. Authored Modern look values, not original ones; the
// Classic (baked) lighting never reads them. The `look` levers scale the active row for sweeps (1 = the row).
// spec: docs/modern-rendering/reference-frame.md#look-calibration
import { defineLevers } from '@botzin/levers/schema';

/** An RGB triple, linear. */
export type LookRgb = readonly [number, number, number];

/** One map's Modern look (authored values; reference-frame.md "Look calibration", per map). */
export type MapLook = Readonly<{
  /** Below the horizon, how dark the sky's ray gets toward the nadir (1 = as the fog paints it): an abyss under the map. */
  abyssShade: number;
  /** The sky part of the ambient against the mission's `Sun.ambient` (1 = the Classic balance). */
  ambient: number;
  /**
   * How much the ambient keeps the sky's own hue (1) instead of the mission ambient's per channel (0): the shade's
   * cool blue fill under a blue sky.
   */
  ambientHue: number;
  /** Multiplies the clouds' sun and sky light (a storm's dark undersides below 1). */
  cloudLight: number;
  /** Stops added to `tone.exposure` (one exposure per place, as the reference sets it). */
  exposureBias: number;
  /** The fog band and the valley haze (world-fog-layers.ts `seedFogLook`). */
  fog: Readonly<{
    /** Saturation of the fog's in-scatter colour about its luminance (1 = the mission's `fogColor`). */
    saturation: number;
    /** The valley haze's extinction per metre at its densest; 0: none. */
    valleyDensity: number;
    /** Metres below the eye where the valley haze is whole; above it it thins by `valleyFalloff` per metre. */
    valleyDepth: number;
    /** Per metre. */
    valleyFalloff: number;
    /** Where the valley haze starts, metres from the eye: beyond a typical shot, so the playfield stays clear. */
    valleyStart: number;
    /** Multiplies the mission's fog volume layers (1 = the seed; below 1 clears a playfield that stands in one). */
    volumeDensity: number;
  }>;
  /** Irradiance added from below (linear, down-facing normals): a bright or coloured ground's bounce (acid, lava). */
  groundBounce: LookRgb;
  /** The mission's `Sun.color` times this, in the real-time model. */
  sunGain: number;
  /** The sun colour's distance from its own luminance, scaled (1 = the mission's hue as is). */
  sunSaturation: number;
  /** How much the zenith keeps the horizon's (the mission's) hue (1) instead of the atmosphere's blue (0). */
  zenithHue: number;
  /** The zenith's brightness against the anchored horizon's (1 = the atmosphere's). */
  zenithShade: number;
}>;

/**
 * Every map's default (world_1's calibration, round 1 of T-467): the sun 2.2 times the mission's and pushed 1.8 from
 * its grey, the sky ambient 0.3 with most of the sky's hue, the valley haze beyond 150 m.
 */
export const DEFAULT_MAP_LOOK: MapLook = {
  abyssShade: 1,
  ambient: 0.3,
  ambientHue: 0.8,
  cloudLight: 1,
  exposureBias: 0,
  fog: {
    saturation: 1.4,
    valleyDensity: 0.004,
    valleyDepth: 6,
    valleyFalloff: 0.15,
    valleyStart: 150,
    volumeDensity: 1
  },
  groundBounce: [0, 0, 0],
  sunGain: 2.2,
  sunSaturation: 1.8,
  zenithHue: 0,
  zenithShade: 1
};

/**
 * The maps whose mission asks for another look. Each row cites the mission values it answers; T-467 swept them on
 * the kitchen sinks (`work/t-467/`). Maps not listed take {@link DEFAULT_MAP_LOOK}.
 */
// spec: docs/modern-rendering/reference-frame.md#look-calibration
export const MAP_LOOKS: Readonly<
  Record<
    string,
    Partial<Omit<MapLook, 'fog'>> & { fog?: Partial<MapLook['fog']> }
  >
> = {
  // Snow (`iceland.mis`: sun (0.8, 0.8, 0.9) at 15 degrees, ambient 0.4): most snow sees the sky only, so the exposure
  // rises until snow reads white (p50 near 185), not grey.
  // The sky ambient keeps the sky's hue (blue shade); 0.41 keeps the bot's shadow readable (guard 0.6 or less).
  iceland: { ambient: 0.41, ambientHue: 1, exposureBias: 0.8, sunSaturation: 1.4 },
  // Acid (`metalworld_2.mis`: fog (0.4, 0.7, 0.4), ambient (0.2, 0.25, 0.2)): the lake below lights the undersides
  // green; the zenith keeps the map's green, darker than the haze at the horizon.
  metalworld_2: {
    // The void below the platforms darkens toward the nadir: depth instead of a flat green wall.
    abyssShade: 0.3,
    ambient: 0.4,
    // The bot stands inside the mission's three green fog volumes (0 to 60 m): at the seed the playfield is a flat green
    // wall; 0.4 keeps the mood and reads the platforms and their shadows.
    fog: { volumeDensity: 0.4 },
    groundBounce: [0.03, 0.12, 0.04],
    zenithHue: 1,
    zenithShade: 0.45
  },
  // Storm (`swamp.mis`: sun (0.45, 0.4, 1) from behind at 10 degrees, ambient 0.2, a lightning map): a weak, diffuse
  // moon-blue sun, dark storm clouds in the map's hue, a darker exposure, a denser coloured valley mist.
  swamp: {
    ambient: 0.5,
    cloudLight: 0.45,
    exposureBias: -0.65,
    fog: {
      saturation: 2,
      valleyDensity: 0.02,
      valleyDepth: 4,
      valleyFalloff: 0.2,
      valleyStart: 120
    },
    sunGain: 1.1,
    sunSaturation: 1.2
  },
  // Lava (`world_4.mis`): a warm sun over dark rock, the magma's orange bounce on the undersides.
  world_4: { ambient: 0.25, groundBounce: [0.1, 0.035, 0], sunSaturation: 2 }
};

/** The `look` group (development and debug builds only, INV-LEVERS-001): sweeps over the active map's row. */
// spec: docs/modern-rendering/reference-frame.md#look-calibration
export const modernLookLevers = defineLevers(
  'look',
  {
    ambient: {
      cite: "T-467: scales the map row's sky ambient (`MAP_LOOKS`; 1 = the row). It scales the interim hemisphere and the Modern sky ambient; the probes' sun bounce is not scaled. The reference has no hemisphere ambient at all, only probe GI (capture-lighting-shadows-ao.md section 6)",
      number: [1, 0, 4, 0.05]
    },
    cloudLight: {
      cite: "T-467: scales the map row's cloud light (1 = the row)",
      number: [1, 0, 3, 0.05]
    },
    exposureBias: {
      cite: "T-467: stops added to the map row's exposure bias (0 = the row)",
      number: [0, -3, 3, 0.05]
    },
    fogSaturation: {
      cite: "T-467: scales the map row's fog in-scatter saturation (1 = the row)",
      number: [1, 0, 3, 0.05]
    },
    groundBounce: {
      cite: "T-467: scales the map row's ground bounce (1 = the row)",
      number: [1, 0, 4, 0.05]
    },
    sunGain: {
      cite: "T-467: scales the map row's sun gain (1 = the row; the row scales the mission's `Sun.color`)",
      number: [1, 0, 4, 0.05]
    },
    sunSaturation: {
      cite: "T-467: scales the map row's sun saturation (1 = the row). The reference's sun is strongly coloured (1.91, 0.89, 0.31); the missions' are near grey",
      number: [1, 0, 3, 0.05]
    },
    valleyDensity: {
      cite: "T-467: scales the map row's valley haze density (1 = the row; 0 = none)",
      number: [1, 0, 8, 0.05]
    },
    zenithShade: {
      cite: "T-467: scales the map row's zenith shade (1 = the row)",
      number: [1, 0, 3, 0.05]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/stack/modern-look.ts'
  }
);

/** The live `look` lever values; the lever group writes into it (debug builds). */
export const modernLookParams: {
  -readonly [
    K in keyof typeof modernLookLevers.defaults
  ]: (typeof modernLookLevers.defaults)[K];
} = { ...modernLookLevers.defaults };

/** A map's row over the default (a partial row's `fog` merges field by field). */
export const mapLookOf = (map: string): MapLook => {
  const row = MAP_LOOKS[map] ?? {};

  return {
    ...DEFAULT_MAP_LOOK,
    ...row,
    fog: { ...DEFAULT_MAP_LOOK.fog, ...row.fog }
  };
};

/** The resolved look every consumer reads: the active map's row times the levers. `version` grows on each change. */
export type ActiveLook = Record<
  Exclude<keyof MapLook, 'fog' | 'groundBounce'>,
  number
> & {
  fog: { -readonly [K in keyof MapLook['fog']]: number };
  groundBounce: [number, number, number];
  version: number;
};

let activeRow: MapLook = DEFAULT_MAP_LOOK;
/** The lever values the active look was resolved from, in `resolve`'s order (NaN: never). */
const resolvedCells = new Float64Array(9).fill(Number.NaN);

/** The resolved look (module state, as the lever params are): the active map's row times the levers. */
export const activeLook: ActiveLook = {
  abyssShade: 1,
  ambient: 0,
  ambientHue: 0,
  cloudLight: 0,
  exposureBias: 0,
  fog: {
    saturation: 1,
    valleyDensity: 0,
    valleyDepth: 0,
    valleyFalloff: 0,
    valleyStart: 0,
    volumeDensity: 1
  },
  groundBounce: [0, 0, 0],
  sunGain: 0,
  sunSaturation: 0,
  version: 0,
  zenithHue: 0,
  zenithShade: 0
};

/** Resolves {@link activeLook} from the active row and the levers; bumps the version. */
const resolve = () => {
  const p = modernLookParams;
  const row = activeRow;

  activeLook.abyssShade = row.abyssShade;
  activeLook.ambient = row.ambient * p.ambient;
  activeLook.ambientHue = row.ambientHue;
  activeLook.cloudLight = row.cloudLight * p.cloudLight;
  activeLook.exposureBias = row.exposureBias + p.exposureBias;
  activeLook.fog.saturation = row.fog.saturation * p.fogSaturation;
  activeLook.fog.valleyDensity = row.fog.valleyDensity * p.valleyDensity;
  activeLook.fog.valleyDepth = row.fog.valleyDepth;
  activeLook.fog.valleyFalloff = row.fog.valleyFalloff;
  activeLook.fog.valleyStart = row.fog.valleyStart;
  activeLook.fog.volumeDensity = row.fog.volumeDensity;
  activeLook.groundBounce[0] = row.groundBounce[0] * p.groundBounce;
  activeLook.groundBounce[1] = row.groundBounce[1] * p.groundBounce;
  activeLook.groundBounce[2] = row.groundBounce[2] * p.groundBounce;
  activeLook.sunGain = row.sunGain * p.sunGain;
  activeLook.sunSaturation = row.sunSaturation * p.sunSaturation;
  activeLook.zenithHue = row.zenithHue;
  activeLook.zenithShade = row.zenithShade * p.zenithShade;
  activeLook.version += 1;
  resolvedCells[0] = p.ambient;
  resolvedCells[1] = p.cloudLight;
  resolvedCells[2] = p.exposureBias;
  resolvedCells[3] = p.fogSaturation;
  resolvedCells[4] = p.groundBounce;
  resolvedCells[5] = p.sunGain;
  resolvedCells[6] = p.sunSaturation;
  resolvedCells[7] = p.valleyDensity;
  resolvedCells[8] = p.zenithShade;
};

resolve();

/** Selects a map's row (the match calls it with the map's name before it builds the world). */
// spec: docs/modern-rendering/reference-frame.md#look-calibration
export const selectMapLook = (map: string) => {
  activeRow = mapLookOf(map);
  resolve();
};

/**
 * Re-resolves the look when a `look` lever moved since the last call; returns whether it did. Once per frame (the scene
 * lighting's `syncLook`): nine compares, nothing allocated.
 */
export const syncActiveLook = () => {
  const p = modernLookParams;
  const c = resolvedCells;

  // Named fields against a typed-array copy: a `for...in` and a keyed read (`p[key]`) boxed each double every frame in
  // the all-classic match (T-466 allocation gate). The order is `resolve`'s.
  if (
    p.ambient !== c[0] ||
    p.cloudLight !== c[1] ||
    p.exposureBias !== c[2] ||
    p.fogSaturation !== c[3] ||
    p.groundBounce !== c[4] ||
    p.sunGain !== c[5] ||
    p.sunSaturation !== c[6] ||
    p.valleyDensity !== c[7] ||
    p.zenithShade !== c[8]
  ) {
    resolve();

    return true;
  }

  return false;
};

/** Rec. 709 luminance weights: the grey the saturation scales away from. */
const LUMA_709 = [0.2126, 0.7152, 0.0722] as const;

/**
 * A colour pushed away from its own luminance by `saturation` (held at 0) and scaled by `gain`, into `out` (the
 * real-time sun from the mission's `Sun.color`; the fog's in-scatter colour). At gain 1 and saturation 1 it is the colour
 * exactly.
 */
// spec: docs/modern-rendering/reference-frame.md#look-calibration
export const saturatedInto = (
  out: [number, number, number],
  colour: readonly [number, number, number],
  saturation: number,
  gain: number
): [number, number, number] => {
  const grey =
    LUMA_709[0] * colour[0] + LUMA_709[1] * colour[1] + LUMA_709[2] * colour[2];

  for (let channel = 0; channel < 3; channel += 1) {
    const value = colour[channel] ?? 0;

    out[channel] = Math.max(0, grey + (value - grey) * saturation) * gain;
  }

  return out;
};
