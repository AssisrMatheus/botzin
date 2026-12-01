// The render-side sky, fog and weather levers (T-452): the sun's direction, colour and intensity, the ambient term, the
// cloud cover and speed, the fog's distances and colour, and an override of the drawn wind. Each value is relative to the
// map's own (offsets of 0, scales of 1, white multipliers): the defaults draw the mission exactly, so every map starts on
// its Classic look and a reset returns to it. They drive only what exists today (the scene lighting's `setSunLight`, the
// fog model's `setFog`, the cloud layers' blend and scroll); the Modern phases extend the same groups (T-450: sky state
// in the simulation is deferred, so sun, wind, clouds and weather are render-side levers for now). Nothing here reads or
// writes the simulation. Pure data and pure functions; the lever schemas are allowed in production, the binding is
// debug-only (`bindSkyLookLevers` takes the engine's binder, which only a debug session has).
// spec: docs/specs/game/scenes/validation.md#render-levers
import type { Bindings } from '@botzin/levers/registry';
import type { GroupSpec, LeverGroup, SpecValue } from '@botzin/levers/schema';

import { defineLevers } from '@botzin/levers/schema';

import type { EngineLevers } from '../../engine/engine.ts';
import type { LightingDesc } from './scene-lighting.ts';
import type { FogLayerTuning } from './world-fog-layers.ts';

import { sunDirectionFromAngles } from '../world/world-environment.ts';
import { transmittanceToSun } from './features/clouds/sky-time-math.ts';
import { viewDistance } from './view-distance.ts';

/** The `sky` group: the sun and the ambient term relative to the mission's `Sun`, and the cloud layers' cover and speed. */
// spec: docs/specs/game/scenes/validation.md#render-levers
export const skyLookLevers = defineLevers(
  'sky',
  {
    ambientColour: {
      cite: "multiplies the mission's `Sun.ambient` per channel (white = the mission's); drives `setSunLight`, so the DTS shading and the lights follow, the terrain's baked lightmap does not (T-452)",
      colour: '#ffffff'
    },
    ambientIntensity: {
      cite: "scales the mission's `Sun.ambient` (1 = the mission's; T-452)",
      number: [1, 0, 4, 0.05]
    },
    atmosphereSun: {
      cite: "the sun's colour through the atmosphere when the elevation lever moves it: Sun.color x T( 0, mu ) / T( 0, mu0 ), 1 at the mission's sun (time-of-day-weather.md 1.3, ADR 0025 R1); off keeps the mission's colour at every elevation (T-460)",
      flag: true
    },
    azimuthOffset: {
      cite: "degrees added to the mission's `Sun.azimuth` (`sunDirectionFromAngles`, stock `sun.cc:88-99`); 0 = the mission's (T-452)",
      number: [0, -180, 180, 1]
    },
    cloudCover: {
      cite: "dev only: the cloud layers' alpha scale (1 = the original's `Cloud::render` alpha); 0 hides every layer. the Modern sky phase replaces it with a coverage (T-452)",
      number: [1, 0, 1, 0.05]
    },
    cloudSpeed: {
      cite: "dev only: scales each layer's scroll speed (`Cloud::updateCoord`, the mission's `cloudSpeed` and wind); 1 = the original's (T-452)",
      number: [1, 0, 20, 0.1]
    },
    elevationOffset: {
      cite: "degrees added to the mission's `Sun.elevation`, the sum clamped to -30..90 (time-of-day-weather.md 3.3); 0 = the mission's (T-452)",
      number: [0, -120, 90, 0.5]
    },
    groundShare: {
      cite: "real-time lighting only (T-453): the hemisphere ambient's ground colour as a share of its sky colour (the ambient); a stand-in for the ground bounce until GI quality builds the sky ambient (global-illumination.md 1). HYPOTHESIS look value",
      number: [0.5, 0, 1, 0.05]
    },
    sunColour: {
      cite: "multiplies the mission's `Sun.color` per channel (white = the mission's; T-452)",
      colour: '#ffffff'
    },
    sunIntensity: {
      cite: "scales the mission's `Sun.color` (1 = the mission's; T-452)",
      number: [1, 0, 4, 0.05]
    },
    turbidity: {
      cite: 'Modern sky only (T-460): the @pmndrs/sky Mie scale (1 = Earth default, ADR 0025); a change re-bakes the sky, Classic never reads it',
      number: [1, 0, 10, 0.05]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/stack/sky-look.ts'
  }
);

/**
 * The `fog` group: the haze's distances and colour relative to the mission's `Sky` (both models: the Modern layers are
 * seeded from them), and the Modern layer fog's own values (T-455; Volumetrics quality above `classic` only, identity at
 * their defaults: `world-fog-layers.ts` `IDENTITY_TUNING`).
 */
// spec: docs/specs/game/scenes/validation.md#render-levers
// spec: docs/modern-rendering/fog.md#the-modern-fog-as-built
export const fogLookLevers = defineLevers(
  'fog',
  {
    anisotropy: {
      cite: "Modern fog: the Henyey-Greenstein `g` of every map layer (the seeds' 0.6; fog.md 'Phase'); toward the sun the fog glows more as it rises (T-455)",
      number: [0.6, -0.3, 0.95, 0.01]
    },
    ceiling: {
      cite: "Modern fog: the distance layer's ceiling height, metres (scene Y = Torque Z), read with `ceilingFalloff` (T-455)",
      number: [0, -200, 800, 1]
    },
    ceilingFalloff: {
      cite: "Modern fog: the distance layer's thinning per metre above `ceiling`; 0 (the seed) keeps it height-free like the Classic fog (fog.md 'One layer'; T-455)",
      number: [0, 0, 0.2, 0.001]
    },
    colour: {
      cite: "multiplies the mission's sRGB-encoded `Sky.fogColor` per channel (white = the mission's); `FogModel.setFog` (T-452)",
      colour: '#ffffff'
    },
    densityScale: {
      cite: "Modern fog: scales every map layer's density (1 = the seeded layers; T-455)",
      number: [1, 0, 8, 0.05]
    },
    distanceScale: {
      cite: "scales the mission's `Sky.fogDistance`, where the haze starts (1 = the mission's; T-452)",
      number: [1, 0, 4, 0.05]
    },
    horizonBlend: {
      cite: "Modern fog: the sky ray height (sine of its elevation) over which the skybox's fog eases from all of it at the horizon to `skyAffect`, so fogged ground and sky meet without a seam (fog.md 'Sky'; T-455)",
      number: [0.2, 0.01, 1, 0.01]
    },
    horizonFalloff: {
      cite: "Modern fog: stretches the horizon layer's band above the lower ban (1 = the original's fog bans from the mission's `visibleDistance` and fog volumes, `sky-state.ts` `skyBansInto`; above 1 the band climbs higher, below 1 it hugs the horizon; fog.md 'The horizon layer'; T-517 Part I)",
      number: [1, 0.25, 4, 0.05]
    },
    horizonStrength: {
      cite: "Modern fog: the horizon layer's weight over the Modern sky, clouds and far fog (1 = the original's bans whole: the mission's `fogColor` as Classic displays it at the horizon; 0 = no layer; fog.md 'The horizon layer'; T-517 Part I)",
      number: [1, 0, 1, 0.01]
    },
    marchSteps: {
      cite: "Modern fog: the per-fragment march's steps at `medium` (and `high`/`ultra` until the fog volume), 4 to 16 (fog.md 'Parameters'; T-455)",
      number: [12, 4, 16, 1]
    },
    modernUnderwater: {
      cite: "Modern fog: an eye under water switches the fog to the Modern underwater medium (the 2026-11-10 colours) instead of the original's (0.2, 0.6, 0.6) filter; off by default: the owner's 2026-11-29 answer keeps the original's underwater look at every level (fog.md 'Underwater'; T-517 Part H)",
      flag: false
    },
    skyAffect: {
      cite: "Modern fog: the far fog over the skybox, 0 to 1 (fog.md 'Sky', `godot-env` `fog_sky_affect`; low by default so the painted sky stays; T-455)",
      number: [0.35, 0, 1, 0.05]
    },
    sunWeightScale: {
      cite: "Modern fog: scales every map layer's sun in-scatter weight (1 = the seeded 0.25, a zero-mean lobe; T-455)",
      number: [1, 0, 10, 0.1]
    },
    underwaterDensityScale: {
      cite: "Modern fog: scales the underwater medium's density (1 = the reference's 0.015 per metre; fog.md 'Underwater'; T-455)",
      number: [1, 0, 8, 0.05]
    },
    visibleScale: {
      cite: "scales the mission's `Sky.visibleDistance`, where the haze is whole (1 = the mission's); the far plane and the sky box keep the mission's (T-452)",
      number: [1, 0.1, 4, 0.05]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/stack/sky-look.ts'
  }
);

/** The `weather` group: the drawn wind, a render-side override of the snapshot's (validation scenes only, T-452). */
// spec: docs/specs/game/scenes/validation.md#render-levers
export const weatherLookLevers = defineLevers(
  'weather',
  {
    windAzimuth: {
      cite: 'dev only: the direction the overridden wind blows towards, degrees clockwise from north (+y, Torque axes; T-452)',
      number: [0, 0, 360, 1]
    },
    windOverride: {
      cite: "dev only: draw this wind instead of the snapshot's `hud.windDirection`/`windSpeed` (validation scenes; the simulation never sees it; T-452)",
      flag: false
    },
    windSpeed: {
      cite: 'dev only: the overridden wind speed, the units of `hud.windSpeed` (T-452)',
      number: [0, 0, 50, 0.5]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/stack/sky-look.ts'
  }
);

/** A group's live values, as a mutable record the levers write and the frame reads. */
type Live<G extends { readonly defaults: object }> = {
  -readonly [K in keyof G['defaults']]: G['defaults'][K];
};

/** The live `sky` values: the cloud layers read `cloudCover` and `cloudSpeed` each frame; the rest apply on a write. */
export const skyLookParams: Live<typeof skyLookLevers> = {
  ...skyLookLevers.defaults
};

/** The live `fog` values; they apply on a write. */
export const fogLookParams: Live<typeof fogLookLevers> = {
  ...fogLookLevers.defaults
};

/** The live `weather` values; a validation scene reads them when it draws its frozen snapshot. */
export const weatherLookParams: Live<typeof weatherLookLevers> = {
  ...weatherLookLevers.defaults
};

/** An RGB triple, each channel 0 to 1 (or above, for a scaled light). */
export type Rgb = readonly [number, number, number];

/** `#rrggbb` as three channels 0 to 1; anything else is white (the identity). */
export const hexToRgb = (hex: string): Rgb => {
  const match = /^#([0-9a-f]{6})$/iu.exec(hex);

  if (match === null) return [1, 1, 1];

  const value = Number.parseInt(match[1] ?? 'ffffff', 16);

  return [
    ((value >> 16) & 0xff) / 255,
    ((value >> 8) & 0xff) / 255,
    (value & 0xff) / 255
  ];
};

/** The mission's fog as the levers start from it. */
export type MissionFog = Readonly<{
  /** sRGB-encoded, as the mission writes it. */
  color: Rgb;
  distance: number;
  visibleDistance: number;
}>;

/** The mission's `Sun` as the levers start from it. */
export type MissionSun = Readonly<{
  ambient: Rgb;
  azimuth: number;
  color: Rgb;
  elevation: number;
}>;

/** The lowest and highest sun elevation the levers allow (time-of-day-weather.md 3.3: `sky.elevation` -30 to 90). */
const ELEVATION_RANGE = [-30, 90] as const;

/** Multiplies a colour by a multiplier colour and a scale. */
const scaled = (base: Rgb, multiplier: Rgb, scale: number): Rgb => [
  base[0] * multiplier[0] * scale,
  base[1] * multiplier[1] * scale,
  base[2] * multiplier[2] * scale
];

// spec: docs/modern-rendering/time-of-day-weather.md#13-sun-colour-per-altitude-anchored-to-the-missions-sun
/**
 * A ground sun colour carried from the mission's elevation to another through the atmosphere's transmittance (T-460):
 * the same colour at the mission's own elevation, darker and redder toward the horizon, black below it.
 */
const atmosphereScaled = (
  colour: Rgb,
  missionElevation: number,
  elevation: number
): Rgb => {
  if (elevation === missionElevation) return colour;

  const radians = Math.PI / 180;
  const anchor = transmittanceToSun(0, Math.sin(missionElevation * radians));
  const here = transmittanceToSun(0, Math.sin(elevation * radians));

  return [
    (colour[0] * here[0]) / Math.max(anchor[0], 1e-6),
    (colour[1] * here[1]) / Math.max(anchor[1], 1e-6),
    (colour[2] * here[2]) / Math.max(anchor[2], 1e-6)
  ];
};

/**
 * The lighting the `sky` levers ask for over the mission's `Sun`. At the defaults it is the mission's exactly: the same
 * colours and `sunDirectionFromAngles(azimuth, elevation)`, the function the map reader used.
 */
// spec: docs/specs/game/scenes/validation.md#render-levers
export const lightingOf = (
  sun: MissionSun,
  params: Readonly<Live<typeof skyLookLevers>>
): LightingDesc => {
  const elevation = Math.min(
    ELEVATION_RANGE[1],
    Math.max(ELEVATION_RANGE[0], sun.elevation + params.elevationOffset)
  );

  return {
    ambient: scaled(
      sun.ambient,
      hexToRgb(params.ambientColour),
      params.ambientIntensity
    ),
    color: atmosphereScaled(
      scaled(sun.color, hexToRgb(params.sunColour), params.sunIntensity),
      sun.elevation,
      params.atmosphereSun && params.elevationOffset !== 0
        ? elevation
        : sun.elevation
    ),
    direction:
      params.azimuthOffset === 0 && params.elevationOffset === 0
        ? sunDirectionFromAngles(sun.azimuth, sun.elevation)
        : sunDirectionFromAngles(sun.azimuth + params.azimuthOffset, elevation),
    groundShare: params.groundShare
  };
};

/** The fog the `fog` levers ask for over the mission's; at the defaults the mission's exactly. */
// spec: docs/specs/game/scenes/validation.md#render-levers
export const fogOf = (
  fog: MissionFog,
  params: Readonly<
    Pick<
      Live<typeof fogLookLevers>,
      'colour' | 'distanceScale' | 'visibleScale'
    >
  >
): MissionFog => {
  // View distance (T-465) scales the haze under the levers, so a lever write keeps the player's view distance.
  const visibleDistance =
    fog.visibleDistance * params.visibleScale * viewDistance.scale;

  return {
    color: scaled(fog.color, hexToRgb(params.colour), 1),
    distance: Math.min(
      fog.distance * params.distanceScale * viewDistance.scale,
      visibleDistance
    ),
    visibleDistance
  };
};

/** The Modern layer fog's tuning the `fog` levers ask for (T-455); at the defaults the seeded look exactly. */
// spec: docs/modern-rendering/fog.md#the-modern-fog-as-built
export const fogTuningOf = (
  params: Readonly<Live<typeof fogLookLevers>>
): FogLayerTuning => ({
  anisotropy: params.anisotropy,
  ceiling: params.ceiling,
  ceilingFalloff: params.ceilingFalloff,
  densityScale: params.densityScale,
  horizonBlend: params.horizonBlend,
  marchSteps: params.marchSteps,
  skyAffect: params.skyAffect,
  sunWeightScale: params.sunWeightScale,
  underwaterDensityScale: params.underwaterDensityScale
});

/**
 * Writes the overridden wind into `direction` (a unit vector, Torque axes) and returns its speed, or returns `undefined`
 * and leaves `direction` alone when the override is off. Allocates nothing.
 */
// spec: docs/specs/game/scenes/validation.md#render-levers
export const windInto = (
  params: Readonly<Live<typeof weatherLookLevers>>,
  direction: [number, number, number]
): number | undefined => {
  if (!params.windOverride) return undefined;

  const radians = (params.windAzimuth * Math.PI) / 180;

  direction[0] = Math.sin(radians);
  direction[1] = Math.cos(radians);
  direction[2] = 0;

  return params.windSpeed;
};

/** What the look moves: the scene lighting's and the fog model's dev setters. */
export type SkyLookTargets = Readonly<{
  fog: {
    /** The Modern layer fog's tuning (T-455); absent on a target with no Modern fog. */
    readonly modern?: { readonly setTuning: (tuning: FogLayerTuning) => void };
    readonly setFog: (fog: MissionFog) => void;
  };
  lighting: { readonly setSunLight: (light: LightingDesc) => void };
  missionFog: MissionFog;
  missionSun: MissionSun;
}>;

/** Applies the `sky` and `fog` levers to the targets; called on a lever write, never per frame. */
// spec: docs/specs/game/scenes/validation.md#render-levers
export const applySkyLook = (targets: SkyLookTargets) => {
  targets.lighting.setSunLight(lightingOf(targets.missionSun, skyLookParams));
  targets.fog.setFog(fogOf(targets.missionFog, fogLookParams));
  targets.fog.modern?.setTuning(fogTuningOf(fogLookParams));
};

/** Binds one group over its live record, calling `after` once a write has landed. */
const bindGroup = <S extends GroupSpec>(
  binder: EngineLevers,
  group: LeverGroup<S>,
  state: { -readonly [K in keyof S]: SpecValue<S[K]> },
  after: () => void
) =>
  binder.bind(
    group,
    // One binding per key of the record, which `defineLevers` built from the same spec.
    Object.fromEntries(
      Object.keys(group.spec).map((key: keyof S) => [
        key,
        {
          /** Reads the key. */
          read: () => state[key],
          /** Writes the key, then applies the look. */
          write: (value: SpecValue<S[keyof S]>) => {
            state[key] = value;
            after();
          }
        }
      ])
    ) as Bindings<S>
  );

/**
 * Binds the `sky`, `fog` and `weather` groups over the live values; a write to `sky` or `fog` applies the look once. The
 * values are reset to the defaults first, so a scene starts on its mission's look; the returned unbinder resets them
 * again and applies the mission's look, so nothing outlives the scene that bound them.
 */
// spec: docs/specs/game/scenes/validation.md#render-levers
export const bindSkyLookLevers = (
  binder: EngineLevers,
  targets: SkyLookTargets
) => {
  /** Puts every value back to its default. */
  const reset = () => {
    Object.assign(skyLookParams, skyLookLevers.defaults);
    Object.assign(fogLookParams, fogLookLevers.defaults);
    Object.assign(weatherLookParams, weatherLookLevers.defaults);
  };
  /** Applies the sky and fog values to the targets. */
  const apply = () => {
    applySkyLook(targets);
  };

  reset();

  const unbinds = [
    bindGroup(binder, skyLookLevers, skyLookParams, apply),
    bindGroup(binder, fogLookLevers, fogLookParams, apply),
    bindGroup(binder, weatherLookLevers, weatherLookParams, () => undefined)
  ];

  return () => {
    for (const unbind of unbinds) unbind();
    reset();
    apply();
  };
};
