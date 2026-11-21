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
  /**
   * Multiplies `tone.contrast` (the Lottes curve's power, ADR 0051) for this map: above 1 deepens the darks about the
   * fixed mid-grey (T-467 round 4: the owner's "thicker over washed out").
   */
  contrast: number;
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
  /** Authored Modern liquid presentation by map (T-482). */
  // spec: docs/modern-rendering/water.md#liquids-as-built-t-461
  liquids: Readonly<{
    /** Offshore crest strength. */
    openWaterFoam: number;
    /** Foam strength at a bank, independent of offshore crests. */
    shoreFoam: number;
    /** Minimum visual wave excursion at a bank, metres. */
    shoreWaveHeight: number;
  }>;
  /** Multiplies `tone.saturation` for this map (1 = the shared output saturation). */
  outputSaturation: number;
  /** Multiplies `gi.intensity`, the probe GI's irradiance, for this map (1 = the shared value). */
  probeGain: number;
  /**
   * The Modern sun's azimuth, degrees (Torque's `Sun.azimuth` convention, `sunDirectionFromAngles`); NaN keeps the
   * mission's. Read with {@link MapLook.sunElevation}; the `sky` levers' offsets move it as they move the mission's.
   */
  sunAzimuth: number;
  /**
   * The Modern sun's elevation, degrees; NaN keeps the mission's. An authored look value (T-467 round 4, ADR 0057): the
   * missions' low suns (10 to 25 degrees) leave most playable slopes facing away or in terrain self-shadow, so the
   * real-time frame casts few readable shadows. The baked (Classic) lighting always keeps the mission's sun.
   */
  sunElevation: number;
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
  contrast: 1,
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
  liquids: { openWaterFoam: 0, shoreFoam: 1, shoreWaveHeight: 0 },
  outputSaturation: 1,
  probeGain: 1,
  sunAzimuth: Number.NaN,
  sunElevation: Number.NaN,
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
    Partial<Omit<MapLook, 'fog' | 'liquids'>> & {
      fog?: Partial<MapLook['fog']>;
      liquids?: MapLook['liquids'];
    }
  >
> = {
  // Snow (`iceland.mis`: sun (0.8, 0.8, 0.9) at 15 degrees, ambient 0.4): most snow sees the sky only, so the exposure
  // rises until snow reads white (p50 near 185), not grey.
  // The sky ambient keeps the sky's hue (blue shade); 0.41 keeps the bot's shadow readable (guard 0.6 or less).
  // T-467 round 4: the washed white (p5 121, p99 clipping) was the fill: sky and probe bounce near the sun's level, the
  // exposure pushing snow into the curve's shoulder where lit and shaded snow both read white. Less fill, a stronger sun
  // and less exposure: snow still reads white in the sun, the shade reads blue, the bot's shadow reads.
  iceland: {
    ambient: 0.16,
    ambientHue: 1,
    contrast: 1.15,
    exposureBias: -0.15,
    liquids: { openWaterFoam: 0.36, shoreFoam: 0.7, shoreWaveHeight: 0.5 },
    probeGain: 0.5,
    // ADR 0057: the mission's sun (`iceland.mis`: azimuth 20, elevation 15) grazes the sink's slope; from azimuth -70
    // at 40 degrees it lights the slope and lays the bot's shadow across it.
    sunAzimuth: -70,
    sunElevation: 40,
    sunGain: 3.5,
    sunSaturation: 1.4
  },
  // The open sea around the island cliffs carries persistent foam streaks between banks.
  Islands: {
    liquids: { openWaterFoam: 1.2, shoreFoam: 0.84, shoreWaveHeight: 1 }
  },
  // Acid (`metalworld_2.mis`: fog (0.4, 0.7, 0.4), ambient (0.2, 0.25, 0.2)): the lake below lights the undersides
  // green; the zenith keeps the map's green, darker than the haze at the horizon.
  metalworld_2: {
    // The void below the platforms darkens toward the nadir: depth instead of a flat green wall.
    abyssShade: 0.15,
    ambient: 0.4,
    contrast: 1.15,
    // The bot stands inside the mission's three green fog volumes (0 to 60 m): at the seed the playfield is a flat green
    // wall; 0.4 keeps the mood and reads the platforms and their shadows.
    fog: { volumeDensity: 0.4 },
    groundBounce: [0.03, 0.12, 0.04],
    liquids: { openWaterFoam: 0, shoreFoam: 0, shoreWaveHeight: 0 },
    zenithHue: 1,
    zenithShade: 0.45
  },
  // Storm (`swamp.mis`: sun (0.45, 0.4, 1) from behind at 10 degrees, ambient 0.2, a lightning map): a weak, diffuse
  // moon-blue sun, dark storm clouds in the map's hue, a darker exposure, a denser coloured valley mist.
  swamp: {
    ambient: 0.5,
    cloudLight: 0.45,
    // T-467 round 4: swamp read flat (local contrast 4.4): a deeper curve darkens the foreground shore and keeps the glint.
    contrast: 1.3,
    exposureBias: -0.65,
    fog: {
      saturation: 2,
      valleyDensity: 0.02,
      valleyDepth: 4,
      valleyFalloff: 0.2,
      valleyStart: 120
    },
    liquids: { openWaterFoam: 0, shoreFoam: 0.48, shoreWaveHeight: 0.06 },
    // ADR 0057: the mission's moon sits 10 degrees up in front of the sink's view (elevation 170 from azimuth 180);
    // raised to 28 on the same bearing it keeps the glint on the water ahead and the storm's low light, and lays the
    // bot's shadow toward the camera instead of along the ground at grazing.
    sunAzimuth: 0,
    sunElevation: 28,
    sunGain: 1.1,
    sunSaturation: 1.2
  },
  // ADR 0057: the mission's sun (`world_1.mis`: azimuth 240, elevation 25) leaves the sink's slope facing away from it
  // (N.L -0.08 at the bot's shadow); from azimuth 120 at 40 degrees the shadows of the bot, the rib bones and the skull fall
  // across the view toward the left and the lit faces turn to the camera (sweep `work/t-467/r4/w1-sweep1.png`).
  // T-467 round 4: with the slope now sunlit the frame read bright and flat (p5 83, p50 157 against the park's 23 and 51):
  // a deeper curve and a quarter stop less.
  world_1: {
    contrast: 1.25,
    exposureBias: -0.25,
    liquids: { openWaterFoam: 0, shoreFoam: 0.91, shoreWaveHeight: 0.5 },
    outputSaturation: 1.1,
    sunAzimuth: 120,
    sunElevation: 40
  },
  // The submerged ruins of world_3 have offshore swell throughout the playfield.
  world_3: {
    liquids: { openWaterFoam: 0.78, shoreFoam: 0, shoreWaveHeight: 0 }
  },
  // Lava (`world_4.mis`): a warm sun over dark rock, the magma's orange bounce on the undersides.
  world_4: {
    ambient: 0.25,
    contrast: 1.1,
    groundBounce: [0.1, 0.035, 0],
    liquids: { openWaterFoam: 0, shoreFoam: 0, shoreWaveHeight: 0 },
    // ADR 0057: the mission's bearing (`world_4.mis`: azimuth 120, elevation 19) raised to 35 degrees: the island's
    // casters throw readable shadows on the rock and the lava side stays in the low warm light.
    sunAzimuth: 120,
    sunElevation: 35,
    sunSaturation: 2
  },
  // The green acid and the lava retain their hazard materials.
  world_5: {
    liquids: { openWaterFoam: 0, shoreFoam: 0, shoreWaveHeight: 0 }
  }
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
  Exclude<keyof MapLook, 'fog' | 'groundBounce' | 'liquids'>,
  number
> & {
  fog: { -readonly [K in keyof MapLook['fog']]: number };
  groundBounce: [number, number, number];
  liquids: MapLook['liquids'];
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
  contrast: 1,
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
  liquids: DEFAULT_MAP_LOOK.liquids,
  outputSaturation: 1,
  probeGain: 1,
  sunAzimuth: Number.NaN,
  sunElevation: Number.NaN,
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
  activeLook.contrast = row.contrast;
  activeLook.liquids = row.liquids;
  activeLook.outputSaturation = row.outputSaturation;
  activeLook.probeGain = row.probeGain;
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
  activeLook.sunAzimuth = row.sunAzimuth;
  activeLook.sunElevation = row.sunElevation;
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

/** Azimuth and elevation, degrees, of a Torque light travel direction (the inverse of `sunDirectionFromAngles`). */
const anglesOf = (direction: readonly [number, number, number]) => {
  const [x, y, z] = direction;
  const length = Math.hypot(x, y, z) || 1;

  return {
    azimuth: (Math.atan2(-x, -y) * 180) / Math.PI,
    elevation:
      (Math.asin(Math.min(1, Math.max(-1, -z / length))) * 180) / Math.PI
  };
};

/** The highest Modern elevation a lever offset may reach (a sun straight overhead casts no readable shadow). */
const MODERN_ELEVATION_MAX = 89;

/**
 * The real-time sun's travel direction (Torque axes) into `out`: the look's authored Modern azimuth and elevation, moved
 * by however far `current` (the mission's sun as the `sky` levers last set it) sits from `mission` (the map's own sun),
 * so the levers sweep the Modern sun as they sweep the mission's. With no Modern sun in the look it is `current` as is.
 * Allocates nothing.
 */
// spec: docs/modern-rendering/reference-frame.md#look-calibration
export const modernSunInto = (
  out: [number, number, number],
  mission: readonly [number, number, number],
  current: readonly [number, number, number],
  look: Readonly<Pick<MapLook, 'sunAzimuth' | 'sunElevation'>>
): [number, number, number] => {
  if (Number.isNaN(look.sunAzimuth) || Number.isNaN(look.sunElevation)) {
    out[0] = current[0];
    out[1] = current[1];
    out[2] = current[2];

    return out;
  }

  const base = anglesOf(mission);
  const now = anglesOf(current);
  const azimuth =
    ((look.sunAzimuth + now.azimuth - base.azimuth) * Math.PI) / 180;
  const elevation =
    (Math.min(
      MODERN_ELEVATION_MAX,
      Math.max(-90, look.sunElevation + now.elevation - base.elevation)
    ) *
      Math.PI) /
    180;

  // `sunDirectionFromAngles` (world-environment.ts, stock `sun.cc:88-99`), written in place.
  out[0] = -Math.cos(elevation) * Math.sin(azimuth);
  out[1] = -Math.cos(elevation) * Math.cos(azimuth);
  out[2] = -Math.sin(elevation);

  return out;
};
