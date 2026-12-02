// The Modern look of each map (T-467, retuned in T-517): authored multipliers over the mission's own sun, ambient,
// sky, fog and bounded procedural 32^3 display LUT grade, applied only while the frame is lit by the real-time model.
// The original's sun and ambient were authored for an identity, clamped output where the flat ambient is about as
// bright as the sun on flat ground (world_1: sun (0.7, 0.7, 0.6) at 25 degrees, ambient (0.3, 0.3, 0.25)); the
// reference frames light hand-painted textures with a strongly coloured HDR sun several times its ambient (sun
// (1.91, 0.89, 0.31) in the park, no hemisphere ambient: `docs/modern-rendering/research/capture-lighting-shadows-ao.md`
// section 6) and grade each place with a subtle 32^3 display LUT. Each map's row keeps its mission's hue and mood
// (within 8 degrees of Classic). Authored Modern look values, not original ones; the Classic (baked) lighting never
// reads them. The `look` levers scale the active row for sweeps (1 = the row).
// spec: docs/modern-rendering/reference-frame.md#look-calibration
import { defineLevers } from '@botzin/levers/schema';

/** One map's low-lying ground fog sheet look (T-541, opt-in per map; null = none). */
// spec: docs/modern-rendering/fog.md#ground-fog
export type GroundFogLook = Readonly<{
  /** Tint multiplied with the scene's fog/ambient lighting, linear RGB. */
  colour: LookRgb;
  /** Coverage noise threshold [0, 1]; higher creates wider bare patches. */
  coverageCutoff: number;
  /** Coverage noise world frequency (1/m). */
  coverageScale: number;
  /** Coverage smoothstep width [0.01, 1]. */
  coverageSoftness: number;
  /** Optical density per metre of view-ray thickness. */
  density: number;
  /** Maximum fog sheet height above dry ground, metres. */
  height: number;
  /** Hill noise world frequency (1/m). */
  hillScale: number;
  /** Blend between flat emissive fog colour (0) and scene-lit fog (1). */
  lighting: number;
  /** Wind drift multiplier from the mission wind (m/s) to noise UV drift. */
  windScale: number;
}>;

/** An RGB triple. */
export type LookRgb = readonly [number, number, number];

/** One map's bounded procedural 32^3 display LUT grade (T-517, ADR 0051 Amendment 2). */
export type MapGrade = Readonly<{
  /** Gentle S-curve contrast around display mid-grey; clamped in code to [-0.10, +0.10]. */
  contrast: number;
  /** Highlight tint RGB offsets; each channel clamped in code to [-0.035, +0.035]. */
  highlightTint: LookRgb;
  /** Display saturation around Rec. 709 luma (1 = neutral); clamped in code to [0.7, 1.3]. */
  saturation: number;
  /** Shadow tint RGB offsets; each channel clamped in code to [-0.035, +0.035]. */
  shadowTint: LookRgb;
  /** Mix between ungraded and graded display image [0, 1]. */
  strength: number;
  /** White-balance multipliers around 1; each offset from 1 clamped in code to [-0.06, +0.06]. */
  whiteBalance: LookRgb;
}>;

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
  /**
   * Whether the screen shows the mission's Classic painted sky box under the Modern clouds instead of the atmosphere
   * (T-517 Part G: world_1's sunset, world_5's night with its moon, iceland's pink haze are painted, and the atmosphere
   * read as another place). The atmosphere still lights the clouds and fills the sky cube.
   */
  classicSkyBox: boolean;
  /** Multiplies the clouds' sun and sky light (a storm's dark undersides below 1). */
  cloudLight: number;
  /**
   * Multiplies `tone.contrast` (the pre-curve shadow-anchor contrast pivoted about 0.18, ADR 0051 Amendment 2) for
   * this map.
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
  /**
   * Multiplies the sky's contribution to the indirect light only (`gi.skyBoost`, T-517 Part J): the sky ambient and the
   * probes' sky, never the drawn sky. 1 = the `ambient` balance as is.
   */
  // spec: docs/modern-rendering/global-illumination.md#indirect-boost-t-517-part-j
  giSkyBoost: number;
  /**
   * Multiplies the sun's contribution to the indirect light only (`gi.sunBoost`, T-517 Part J): the sun bounce the
   * probes gather, never the direct sun. 1 = the sun light as is.
   */
  giSunBoost: number;
  /** Bounded procedural 32^3 display LUT grade anchored to this map's mission palette (T-517, ADR 0051 Amendment 2). */
  grade: MapGrade;
  /** Irradiance added from below (linear, down-facing normals): a bright or coloured ground's bounce (acid, lava). */
  groundBounce: LookRgb;
  /** Low-lying ground fog sheet opt-in and authored parameters (T-541); `null` draws no ground fog on this map. */
  // spec: docs/modern-rendering/fog.md#ground-fog
  groundFog: GroundFogLook | null;
  /**
   * Authored Modern liquid presentation by map (T-482). The foam strengths are read only while the `liquids.foam` lever
   * builds the foam (off by default since T-517 Part H, owner 2026-11-29: the original's effects only).
   */
  // spec: docs/modern-rendering/water.md#liquids-as-built-t-461
  liquids: Readonly<{
    /** Offshore crest strength (T-482; only with `liquids.foam`). */
    openWaterFoam: number;
    /** Foam strength at a bank, independent of offshore crests (T-482; only with `liquids.foam`). */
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
  /**
   * Multiplies the gameplay wind's strength in the Modern foliage sway only (`world/foliage-wind.ts`; 1 = the wind as
   * the simulation rolls it). Visual only: the simulation's wind is unchanged.
   */
  windSway: number;
  /** How much the zenith keeps the horizon's (the mission's) hue (1) instead of the atmosphere's blue (0). */
  zenithHue: number;
  /** The zenith's brightness against the anchored horizon's (1 = the atmosphere's). */
  zenithShade: number;
}>;

/**
 * Every map's default (world_1's calibration, T-517 under Khronos PBR Neutral): the sun 2 times the mission's and
 * pushed 1.35 from its grey, the sky ambient 0.24 with most of the sky's hue, the valley haze beyond 150 m, and a
 * subtle warm-sun / cool-slate display LUT grade.
 */
export const DEFAULT_MAP_LOOK: MapLook = {
  abyssShade: 1,
  ambient: 0.24,
  ambientHue: 0.8,
  classicSkyBox: false,
  cloudLight: 1,
  contrast: 1,
  exposureBias: 0,
  fog: {
    saturation: 1.05,
    valleyDensity: 0.004,
    valleyDepth: 6,
    valleyFalloff: 0.15,
    valleyStart: 150,
    volumeDensity: 1
  },
  giSkyBoost: 1,
  giSunBoost: 1,
  grade: {
    contrast: 0.06,
    highlightTint: [0.022, 0.006, -0.014],
    saturation: 1.05,
    shadowTint: [-0.01, -0.006, 0.018],
    strength: 1,
    whiteBalance: [1.03, 0.99, 0.97]
  },
  groundBounce: [0, 0, 0],
  groundFog: null,
  liquids: { openWaterFoam: 0, shoreFoam: 1, shoreWaveHeight: 0 },
  outputSaturation: 1,
  probeGain: 1,
  sunAzimuth: Number.NaN,
  sunElevation: Number.NaN,
  sunGain: 2,
  sunSaturation: 1.05,
  windSway: 1,
  zenithHue: 0,
  zenithShade: 1
};

/**
 * Every shipped map's authored Modern look row (T-467, retuned for Khronos PBR Neutral + per-map 32^3 display LUTs in
 * T-517). Each row answers its mission's sun, ambient, fog and water so sky, terrain and liquid stay within 8 degrees
 * of Classic. Maps not listed take {@link DEFAULT_MAP_LOOK}.
 */
// spec: docs/modern-rendering/reference-frame.md#look-calibration
export const MAP_LOOKS: Readonly<
  Record<
    string,
    Partial<Omit<MapLook, 'fog' | 'grade' | 'liquids'>> & {
      fog?: Partial<MapLook['fog']>;
      grade?: Partial<MapGrade>;
      liquids?: MapLook['liquids'];
    }
  >
> = {
  // Ashen toxic ruin (`deadcolony.mis`: sun (0.58, 0.58, 0.55), fog (0.43, 0.43, 0.35), storm): deep interiors,
  // olive-ash concrete and pale storm breaks.
  deadcolony: {
    ambient: 0.24,
    exposureBias: -0.05,
    fog: { saturation: 0.95 },
    grade: {
      contrast: 0.09,
      highlightTint: [0.015, 0.012, -0.01],
      saturation: 0.96,
      shadowTint: [-0.008, 0.004, -0.01],
      strength: 1,
      whiteBalance: [1.01, 1.01, 0.96]
    },
    sunGain: 1.55,
    sunSaturation: 1.05
  },
  // Glacial snowfield (`iceland.mis`: sun (0.8, 0.8, 0.9), ambient 0.4, fog (0.82, 0.82, 0.82)): T-517 lowers sunGain
  // from 3.5 to 2.15 and exposureBias to -0.22 under Neutral so sunlit snow stays textured without clipping and bots
  // are not bleached, while Part F raises ambient to 0.36 and probeGain to 1 (matching fixed 1x probe sky) so low,
  // medium, high and ultra agree without heavy black shadows at medium.
  iceland: {
    ambient: 0.36,
    ambientHue: 1,
    // T-517 Part G: the mission's painted sky box under the Modern clouds (the atmosphere read as another place).
    classicSkyBox: true,
    exposureBias: -0.22,
    fog: { saturation: 0.85 },
    // T-517 Part J: snow 15 and the bot 18 darker than Classic at every level with boost 1; a 3x sky and 2x sun
    // boost bring both within 5 (work/look-pass/j).
    giSkyBoost: 3,
    giSunBoost: 2,
    grade: {
      contrast: 0.06,
      highlightTint: [0, -0.004, 0.006],
      saturation: 1.03,
      shadowTint: [-0.014, -0.002, 0.018],
      strength: 1,
      whiteBalance: [0.99, 0.99, 1.02]
    },
    liquids: { openWaterFoam: 0.36, shoreFoam: 0.7, shoreWaveHeight: 0.5 },
    probeGain: 1,
    // ADR 0057: the mission's sun (`iceland.mis`: azimuth 20, elevation 15) grazes the sink's slope; from azimuth -70
    // at 40 degrees it lights the slope and lays the bot's shadow across it.
    sunAzimuth: -70,
    sunElevation: 40,
    sunGain: 2.15,
    sunSaturation: 1.05
  },
  // Tropical archipelago (`Islands.mis`: sun (0.7, 0.7, 0.7), fog (0.2, 0.7, 1.0), `water2`): bright lush greens and
  // azure ocean with cool shadows.
  Islands: {
    ambient: 0.25,
    exposureBias: 0,
    fog: { saturation: 1 },
    grade: {
      contrast: 0.06,
      highlightTint: [0.018, 0.014, -0.008],
      saturation: 1.07,
      shadowTint: [-0.015, 0.005, 0.022],
      strength: 1,
      whiteBalance: [1.01, 1.01, 0.98]
    },
    liquids: { openWaterFoam: 1.2, shoreFoam: 0.84, shoreWaveHeight: 1 },
    sunGain: 2.1,
    sunSaturation: 1.25
  },
  // Toxic emerald steelworks (`metalworld_2.mis`: sun (0.7, 0.7, 0.7), fog (0.4, 0.7, 0.4), ambient (0.2, 0.25, 0.2)):
  // keeps its green sky without neon oversaturation; lower probeGain keeps riveted plates crisp instead of pale grey.
  metalworld_2: {
    // The void below the platforms darkens toward the nadir: depth instead of a flat green wall.
    abyssShade: 0.15,
    ambient: 0.28,
    // T-517 Part G: the mission's painted sky box under the Modern clouds (the atmosphere read as another place).
    classicSkyBox: true,
    exposureBias: 0.08,
    // The bot stands inside the mission's three green fog volumes (0 to 60 m): 0.4 keeps the mood and reads platforms.
    fog: { saturation: 0.8, volumeDensity: 0.4 },
    grade: {
      contrast: 0.07,
      // T-517 Part G: no red lift in the highlights (the green sky read 10 degrees yellower than Classic's).
      highlightTint: [-0.006, 0.006, 0.008],
      saturation: 1.02,
      shadowTint: [-0.008, 0.012, -0.004],
      strength: 1,
      whiteBalance: [0.99, 1.01, 0.99]
    },
    groundBounce: [0.025, 0.09, 0.03],
    liquids: { openWaterFoam: 0, shoreFoam: 0, shoreWaveHeight: 0 },
    probeGain: 1,
    sunGain: 2.05,
    sunSaturation: 1.05,
    zenithHue: 1,
    zenithShade: 0.45
  },
  // Storm marsh (`swamp.mis`: sun (0.45, 0.4, 1.0) at 10 degrees, ambient (0.2, 0.2, 0.2), fog (0.4, 0.4, 0.5),
  // `water_brown`): T-517 cuts fog.saturation to 0.50 and sunSaturation to 0.40, with +G/-B WB so earthy brown mud
  // and water separate cleanly from the cool slate storm sky. Part F lifts ambient (0.90), sunGain (1.85) and
  // exposureBias (0.20) so matte terrain mud (Part D) reads as dark rich earth instead of near-black.
  swamp: {
    ambient: 0.9,
    // T-517 Part I: the mission's painted night box (`sky_nightsky.dml`) under the Modern clouds: the atmosphere drew a
    // violet sky (hue 25 to 29 degrees from the clean Classic frame's grey-blue, `work/look-pass/i/before/`).
    classicSkyBox: true,
    cloudLight: 0.62,
    exposureBias: 0.2,
    fog: {
      saturation: 0.5,
      valleyDensity: 0.015,
      valleyDepth: 4,
      valleyFalloff: 0.2,
      valleyStart: 120
    },
    // T-517 Part G: violet-grey balance (was +G/-B [0.98, 1.04, 0.95], which turned the Classic frame's
    // violet-grey mud red-brown); the water is compensated through the inverse grade, so it keeps Classic's colour.
    // T-517 Part J: the mud 21 darker than Classic at every level with boost 1; a 2.5x sky boost brings it within 2
    // at medium and ultra (work/look-pass/j).
    giSkyBoost: 2.5,
    giSunBoost: 1,
    grade: {
      contrast: 0.08,
      highlightTint: [0, -0.004, 0.01],
      saturation: 1,
      shadowTint: [0.004, -0.008, 0.02],
      strength: 1,
      whiteBalance: [1.02, 0.97, 1.02]
    },
    // T-541: low-lying marsh mist hugging dry ground above the swamp water surface (`fog.md#ground-fog`).
    groundFog: {
      colour: [1.1, 1.15, 1.25],
      coverageCutoff: 0.3,
      coverageScale: 0.015,
      coverageSoftness: 0.35,
      density: 1.3,
      height: 0.5,
      hillScale: 0.025,
      lighting: 0.65,
      windScale: 0.03
    },
    liquids: { openWaterFoam: 0, shoreFoam: 0.48, shoreWaveHeight: 0.06 },
    // ADR 0057: the mission's moon sits 10 degrees up in front of the sink's view (elevation 170 from azimuth 180);
    // raised to 28 on the same bearing it keeps the storm's low light and lays the bot's shadow toward the camera.
    sunAzimuth: 0,
    sunElevation: 28,
    sunGain: 1.85,
    sunSaturation: 0.4,
    // The storm's trees bend at twice the rolled wind, for the storm's drama (owner, 2026-11-30); visual only.
    windSway: 2
  },
  // Sun-baked desert canyon (`world_1.mis`: sun (0.7, 0.7, 0.6), fog (0.82, 0.82, 0.82), `water2`).
  // ADR 0057: the mission's sun (azimuth 240, elevation 25) leaves the sink's slope facing away; from azimuth 120 at
  // 40 degrees the shadows of the bot, the rib bones and the skull fall across the view toward the left.
  world_1: {
    ambient: 0.24,
    // T-517 Part G: the mission's painted sky box under the Modern clouds (the atmosphere read as another place).
    classicSkyBox: true,
    exposureBias: 0,
    fog: { saturation: 1 },
    grade: {
      contrast: 0.06,
      highlightTint: [0.024, 0.004, -0.014],
      saturation: 1.05,
      shadowTint: [-0.01, -0.006, 0.018],
      strength: 1,
      whiteBalance: [1.03, 0.99, 0.97]
    },
    liquids: { openWaterFoam: 0, shoreFoam: 0.91, shoreWaveHeight: 0.5 },
    sunAzimuth: 120,
    sunElevation: 40,
    sunGain: 2,
    sunSaturation: 1.05
  },
  // Deep-space arena (`world_2.mis`: sun (0.8, 0.8, 0.8), fog (0, 0, 0), `sky_cosmo`): crisp lit platforms over pitch void.
  world_2: {
    ambient: 0.2,
    exposureBias: 0,
    fog: { saturation: 1 },
    grade: {
      contrast: 0.07,
      highlightTint: [0.01, 0.01, 0.008],
      saturation: 1.04,
      shadowTint: [-0.01, -0.005, 0.018],
      strength: 1,
      whiteBalance: [0.99, 1, 1.02]
    },
    sunGain: 2.1,
    sunSaturation: 1
  },
  // Sunken turquoise ruins (`world_3.mis`: sun (0.4, 0.6, 0.7), fog (0.0, 0.5, 1.0), `water2` op 0.4).
  world_3: {
    ambient: 0.36,
    exposureBias: 0.1,
    fog: { saturation: 0.95 },
    grade: {
      contrast: 0.07,
      highlightTint: [0.008, 0.016, 0.01],
      saturation: 1.04,
      shadowTint: [-0.015, 0.005, 0.02],
      strength: 1,
      whiteBalance: [0.96, 1.01, 1.03]
    },
    liquids: { openWaterFoam: 0.78, shoreFoam: 0, shoreWaveHeight: 0 },
    sunGain: 2,
    sunSaturation: 1.1
  },
  // Volcanic caldera (`world_4.mis`: sun (0.7, 0.7, 0.65), fog (0.65, 0.34, 0.0), `lavapool`): warm sandstone rock
  // and charcoal crevices with magma orange bounce on undersides.
  world_4: {
    ambient: 0.22,
    // T-517 Part J sweep (`work/look-pass/j/sweep6`): at 0.85 with the boosts below the lit sand is level with Classic
    // and the shaded rock 3/255 under it; at 0.05 both sat 22 to 30 under.
    exposureBias: 0.85,
    fog: { saturation: 1.1 },
    // T-517 Part J: lit:shaded luma 4.7 (ultra) to 6.4 (medium) against Classic's 2.8; with the frame's level
    // matched (exposure +0.75, not a GI field) a 3x sky and 3x sun boost give the shaded rock within 4 and a ratio of
    // 3.1 (work/look-pass/j).
    giSkyBoost: 3,
    giSunBoost: 3,
    grade: {
      contrast: 0.08,
      highlightTint: [0.014, 0.014, -0.012],
      saturation: 1.04,
      shadowTint: [0.008, -0.006, -0.012],
      strength: 1,
      whiteBalance: [1.01, 1.01, 0.97]
    },
    groundBounce: [0.1, 0.035, 0],
    liquids: { openWaterFoam: 0, shoreFoam: 0, shoreWaveHeight: 0 },
    // ADR 0057: the mission's bearing (`world_4.mis`: azimuth 120, elevation 19) raised to 35 degrees: the island's
    // casters throw readable shadows on the rock and the lava side stays in the low warm light.
    sunAzimuth: 120,
    sunElevation: 35,
    sunGain: 2.05,
    sunSaturation: 1
  },
  // Ochre industrial space-dock (`world_5.mis`: sun (0.85, 0.85, 0.75), ambient (0.4, 0.4, 0.4), fog (0.67, 0.53,
  // 0.28), `water_green`): ADR 0057 raises the mission's 10-degree grazing sun (`elevation 170`) to 38 degrees
  // (matching its baked lightmap `direction = 0.577, 0.577, -0.577`) so the horizontal deck receives direct neutral-
  // warm sunlight instead of green acid bounce; clears fog volume veil (`volumeDensity 0.25`) and keeps warm tan deck
  // and clean cool grey inlays matching Classic.
  world_5: {
    ambient: 0.38,
    ambientHue: 0.15,
    // T-517 Part G: the mission's painted sky box under the Modern clouds (the atmosphere read as another place).
    classicSkyBox: true,
    exposureBias: -0.05,
    fog: { saturation: 0.8, volumeDensity: 0.25 },
    // T-517 Part G: warm white balance and blue-free shadows (was magenta-leaning [1.04, 0.97, 1.03], which turned the
    // ochre deck red and the sky mauve against the Classic frame's orange deck).
    grade: {
      contrast: 0.06,
      highlightTint: [0.012, 0.006, -0.006],
      saturation: 1.05,
      shadowTint: [0, -0.004, 0.012],
      strength: 1,
      whiteBalance: [1.02, 1, 0.98]
    },
    liquids: { openWaterFoam: 0, shoreFoam: 0, shoreWaveHeight: 0 },
    probeGain: 1,
    sunAzimuth: 135,
    sunElevation: 38,
    sunGain: 1.75,
    sunSaturation: 0.25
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

/** A map's row over the default (a partial row's `fog` and `grade` merge field by field). */
export const mapLookOf = (map: string): MapLook => {
  const row = MAP_LOOKS[map] ?? {};

  return {
    ...DEFAULT_MAP_LOOK,
    ...row,
    fog: { ...DEFAULT_MAP_LOOK.fog, ...row.fog },
    grade: { ...DEFAULT_MAP_LOOK.grade, ...row.grade }
  };
};

/** The resolved look every consumer reads: the active map's row times the levers. `version` grows on each change. */
export type ActiveLook = Record<
  Exclude<
    keyof MapLook,
    'classicSkyBox' | 'fog' | 'grade' | 'groundBounce' | 'groundFog' | 'liquids'
  >,
  number
> & {
  classicSkyBox: boolean;
  fog: { -readonly [K in keyof MapLook['fog']]: number };
  grade: MutableGrade;
  groundBounce: [number, number, number];
  groundFog: GroundFogLook | null;
  liquids: MapLook['liquids'];
  version: number;
};

/** Mutable view of {@link MapGrade} written in place by `resolve` (zero per-frame allocation). */
type MutableGrade = {
  contrast: number;
  highlightTint: [number, number, number];
  saturation: number;
  shadowTint: [number, number, number];
  strength: number;
  whiteBalance: [number, number, number];
};

let activeRow: MapLook = DEFAULT_MAP_LOOK;
/** The lever values the active look was resolved from, in `resolve`'s order (NaN: never). */
const resolvedCells = new Float64Array(9).fill(Number.NaN);

/** The resolved look (module state, as the lever params are): the active map's row times the levers. */
export const activeLook: ActiveLook = {
  abyssShade: 1,
  ambient: 0,
  ambientHue: 0,
  classicSkyBox: false,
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
  giSkyBoost: 1,
  giSunBoost: 1,
  grade: {
    contrast: 0,
    highlightTint: [0, 0, 0],
    saturation: 1,
    shadowTint: [0, 0, 0],
    strength: 1,
    whiteBalance: [1, 1, 1]
  },
  groundBounce: [0, 0, 0],
  groundFog: null,
  liquids: DEFAULT_MAP_LOOK.liquids,
  outputSaturation: 1,
  probeGain: 1,
  sunAzimuth: Number.NaN,
  sunElevation: Number.NaN,
  sunGain: 0,
  sunSaturation: 0,
  version: 0,
  windSway: 1,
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
  activeLook.giSkyBoost = row.giSkyBoost;
  activeLook.giSunBoost = row.giSunBoost;
  activeLook.exposureBias = row.exposureBias + p.exposureBias;
  activeLook.fog.saturation = row.fog.saturation * p.fogSaturation;
  activeLook.fog.valleyDensity = row.fog.valleyDensity * p.valleyDensity;
  activeLook.fog.valleyDepth = row.fog.valleyDepth;
  activeLook.fog.valleyFalloff = row.fog.valleyFalloff;
  activeLook.fog.valleyStart = row.fog.valleyStart;
  activeLook.fog.volumeDensity = row.fog.volumeDensity;
  activeLook.grade.contrast = row.grade.contrast;
  activeLook.grade.saturation = row.grade.saturation;
  activeLook.grade.strength = row.grade.strength;
  activeLook.grade.whiteBalance[0] = row.grade.whiteBalance[0];
  activeLook.grade.whiteBalance[1] = row.grade.whiteBalance[1];
  activeLook.grade.whiteBalance[2] = row.grade.whiteBalance[2];
  activeLook.grade.shadowTint[0] = row.grade.shadowTint[0];
  activeLook.grade.shadowTint[1] = row.grade.shadowTint[1];
  activeLook.grade.shadowTint[2] = row.grade.shadowTint[2];
  activeLook.grade.highlightTint[0] = row.grade.highlightTint[0];
  activeLook.grade.highlightTint[1] = row.grade.highlightTint[1];
  activeLook.grade.highlightTint[2] = row.grade.highlightTint[2];
  activeLook.groundBounce[0] = row.groundBounce[0] * p.groundBounce;
  activeLook.groundBounce[1] = row.groundBounce[1] * p.groundBounce;
  activeLook.groundBounce[2] = row.groundBounce[2] * p.groundBounce;
  activeLook.groundFog = row.groundFog;
  activeLook.sunAzimuth = row.sunAzimuth;
  activeLook.sunElevation = row.sunElevation;
  activeLook.sunGain = row.sunGain * p.sunGain;
  activeLook.sunSaturation = row.sunSaturation * p.sunSaturation;
  activeLook.classicSkyBox = row.classicSkyBox;
  activeLook.windSway = row.windSway;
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
