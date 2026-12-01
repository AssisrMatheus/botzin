// The Modern sky and clouds as data (T-460): what a resolved Clouds quality level asks for (`clouds.kind` of
// `cloudsQuality.json`: `classic`, `layer`, `layer-march`, `slab-map`, `slab-march`), each technique's fixed sizes, the
// `clouds` lever group (the look values no level sets: cover, density, speed, lighting, shadows, the storm flash hook),
// and each map's coverage. Pure data: it imports no three.js, so Bun tests run it without a GPU.
// spec: docs/modern-rendering/clouds.md#the-ladder
import { defineLevers } from '@botzin/levers/schema';

import { CLOUD_SHAPE, cloudColumn } from './clouds-math.ts';

/** The techniques of the ladder, low to ultra (clouds.md, "The ladder"). */
export const CLOUD_KINDS = [
  'layer',
  'layer-march',
  'slab-map',
  'slab-march'
] as const;

/** One technique. */
export type CloudKind = (typeof CLOUD_KINDS)[number];

/** What a Clouds quality level builds: the Modern sky under one cloud technique; `undefined` at `classic`. */
export type CloudsParams = {
  /** The sky cube's face size published as the `skyCube` frame input (clouds.md section 9: 64 to 128). */
  readonly cubeSize: number;
  readonly kind: CloudKind;
  /** The cloud map's side, texels (clouds.md section 3: 1024). */
  readonly mapSize: number;
  /** View steps through the slab (High's sky map, Ultra's per-pixel march); 0 below High. */
  readonly marchSteps: number;
  /** Ultra keeps a history only when the anti-aliasing setting is temporal (raymarching.md rule 4). */
  readonly temporal: boolean;
  /** High's sky map side (512) and Ultra's march scale (a quarter of the frame per axis); 0 when unused. */
  readonly volumeSize: number;
};

/**
 * The techniques the code has built (T-460: Low and Medium). A level whose technique is not built resolves to no
 * clouds, so the frame stays the Classic sky and the resolver's report says "not built" (`cloudsQuality.json` `built`).
 */
export const BUILT_CLOUD_KINDS: ReadonlySet<CloudKind> = new Set(CLOUD_KINDS);

/** Whether `value` is one of the techniques. */
const isKind = (value: unknown): value is CloudKind =>
  typeof value === 'string' &&
  (CLOUD_KINDS as readonly string[]).includes(value);

/**
 * Reads the clouds from a resolver's parameters (`ResolvedSettings.params`): `undefined` at `classic` (the painted
 * skybox and the original's cloud layers stay; all-classic builds nothing).
 */
// spec: docs/modern-rendering/clouds.md#the-ladder
export const cloudsParamsOf = (
  params: Readonly<Record<string, unknown>>
): CloudsParams | undefined => {
  const kind = params['clouds.kind'];

  if (!isKind(kind) || !BUILT_CLOUD_KINDS.has(kind)) return undefined;

  return {
    cubeSize: kind === 'layer' ? 64 : 128,
    kind,
    mapSize: 1024,
    marchSteps:
      kind === 'slab-map'
        ? SLAB_MAP_STEPS
        : kind === 'slab-march'
          ? SLAB_MARCH_STEPS
          : 0,
    temporal:
      kind === 'slab-march' &&
      (params['aa.kind'] === 'taau' || params['aa.kind'] === 'traa'),
    volumeSize: kind === 'slab-map' ? 512 : kind === 'slab-march' ? 4 : 0
  };
};

/** High's view steps per sky-map texel (a slice is 8,192 texels a frame, so the steps cost little). */
export const SLAB_MAP_STEPS = 48;

/** Ultra's view steps per quarter-resolution pixel, cut to fit the frame budget (measured, T-460 Attempt log). */
export const SLAB_MARCH_STEPS = 32;

/** Whether a change from `previous` to `next` replaces the built clouds (a technique change; the rest is live). */
export const cloudsNeedRebuild = (previous: CloudsParams, next: CloudsParams) =>
  previous.kind !== next.kind ||
  previous.mapSize !== next.mapSize ||
  previous.cubeSize !== next.cubeSize ||
  previous.volumeSize !== next.volumeSize ||
  previous.marchSteps !== next.marchSteps ||
  previous.temporal !== next.temporal;

/**
 * Each map's coverage at match start (clouds.md section 1; time-of-day-weather.md 4.1): overcast on the rain and storm
 * maps, the lever's default elsewhere. Look values, not the original's (it draws no cloud layer).
 */
// spec: docs/modern-rendering/clouds.md#1-the-cloud-description
export const MAP_COVERAGE: Readonly<Record<string, number>> = {
  // T-517 Part I: iceland (0.75) and swamp (0.8) take the default 0.5 now. Overcast hid the missions' painted skies,
  // which show a patchy sky (iceland's pink sky and mountains, swamp's night box with its clouds): sky hue against the
  // clean Classic frame went from 52 to 58 degrees (iceland, low sky) and 23 to 29 (swamp) to within 2 at 0.5 at every
  // level (`work/look-pass/i/ice1/`, `work/look-pass/i/sw5/`).
  deadcolony: 0.8
};

/** A map's coverage: its entry, else the `clouds.coverage` default. */
export const mapCoverage = (map: string | undefined, fallback: number) =>
  (map === undefined ? undefined : MAP_COVERAGE[map]) ?? fallback;

/**
 * The `clouds` group: the look values of the Modern clouds no level sets (clouds.md section 2). The shape levers
 * (`coverage`, `density`, `thickness`) re-bake the cloud map (two dispatches, no graph rebuild); the rest are uniforms.
 * Modern-only: Classic never reads them.
 */
// spec: docs/modern-rendering/clouds.md#2-the-lever-group
export const cloudsLevers = defineLevers(
  'clouds',
  {
    ambientGain: {
      cite: 'sky light on the cloud, times the anchored ambient by height (time-of-day-weather.md 2.3); look value (T-460)',
      number: [0.9, 0, 3, 0.01]
    },
    base: {
      cite: 'layer base height, metres above y = 0; cumulus bases 0.5 to 2 km (clouds.md section 2); look value',
      number: [1500, 300, 4000, 10]
    },
    coverage: {
      cite: "Schneider 2015 remap threshold of the density field (0.45 covers about a quarter of the sky); -1 = the map's own (MAP_COVERAGE); re-bakes",
      number: [-1, -1, 1, 0.01]
    },
    density: {
      cite: 'extinction = density x 0.01 per metre; cumulus is 5 to 12 (hillaire-2016), 1 reads softer; re-bakes',
      number: [1, 0.1, 12, 0.05]
    },
    evolvePeriod: {
      cite: 'seconds of one two-phase evolution cycle (vlachos-2010 two-phase blend)',
      number: [120, 10, 600, 1]
    },
    flash: {
      cite: 'storm hook (the weather phase): an in-cloud flash, 0 = none; the weather phase drives it per strike (time-of-day-weather.md 4.4)',
      number: [0, 0, 20, 0.1]
    },
    phaseG0: {
      cite: 'forward Henyey-Greenstein lobe (takram default 0.7)',
      number: [0.7, 0, 0.95, 0.01]
    },
    phaseG1: {
      cite: 'backward lobe (takram default -0.2)',
      number: [-0.2, -0.9, 0, 0.01]
    },
    phaseMix: {
      cite: 'weight of the backward lobe (takram default 0.5)',
      number: [0.5, 0, 1, 0.01]
    },
    shadowShareMax: {
      cite: 'the most of the ground a cloud shadow may cover, whatever the coverage (owner, 2026-11-21: clouds never put the whole map in shadow); T-467 look value (clouds.md "Ground cloud shadows")',
      number: [0.5, 0, 1, 0.01]
    },
    shadowShareSlope: {
      cite: "the ground's shadowed share per unit of sky coverage, before the cap: coverage 0.5 shades 0.3 of the ground; T-467 look value",
      number: [0.6, 0, 2, 0.01]
    },
    shadowSoftness: {
      cite: "the share of a ground shadow patch's area in its soft rim, 0 = a hard edge (T-450 final validator fix: a share of the patch, not a width of cloud density, so the rim is the same at every coverage); look value",
      number: [0.5, 0, 0.95, 0.01]
    },
    shadowStrength: {
      cite: "how much of the sun term a cloud shadow removes on the ground, at most (clouds.md section 8): a light-function strength, as Unreal's `cloud_shadow_on_surface_strength` and HDRP's cloud layer `shadowMultiplier`; T-467: 0.55 (was 0.75), so the sun under a cloud keeps 45 %",
      number: [0.55, 0, 1, 0.01]
    },
    skyAffect: {
      cite: 'fog-band blend over the clouds at the horizon (fog.md, godot-env fog_sky_affect)',
      number: [1, 0, 1, 0.01]
    },
    speed: {
      cite: 'cloud drift in m/s per unit of gameplay wind speed (1 to 7, research/game-rules.md "Wind"); 0 freezes the drift; look value',
      number: [3, 0, 40, 0.1]
    },
    steps: {
      cite: 'Medium: view steps through the slab (clouds.md, 8 to 16); High and Ultra march 4 times as many',
      number: [12, 8, 16, 1]
    },
    sunGain: {
      cite: 'sun light on the cloud, times the anchored sun colour at base and top (time-of-day-weather.md 2.1); look value',
      number: [1.4, 0, 4, 0.01]
    },
    thickness: {
      cite: 'layer thickness at full column, metres; re-bakes',
      number: [600, 50, 2000, 10]
    },
    windEase: {
      cite: 'seconds for the drift to settle on a re-rolled gameplay wind (owner 2026-11-10: clouds follow the gameplay wind)',
      number: [12, 0.5, 60, 0.5]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/stack/features/clouds/clouds-params.ts'
  }
);

/** The live `clouds` values: the clouds read them each frame; the lever group writes them (debug builds). */
export type CloudsTuning = {
  -readonly [
    K in keyof typeof cloudsLevers.defaults
  ]: (typeof cloudsLevers.defaults)[K];
};

/** The live record the levers write and the built clouds read. */
export const cloudsTuning: CloudsTuning = { ...cloudsLevers.defaults };

/** The levers whose change re-bakes the cloud map (two dispatches, not a graph rebuild). */
export const SHAPE_LEVERS = ['coverage', 'density', 'thickness'] as const;

/** Metres per map tile (clouds.md Conventions: 8 m per texel at 1024²). */
export const TILE_METRES = 8192;

/**
 * The share of the ground a cloud shadow covers for a sky coverage (T-467, owner 2026-11-21: "clouds should never put
 * the whole map in shadow"; clouds.md "Ground cloud shadows"): `min( shareMax, slope x coverage )`, coverage 0 to 0, 0.5
 * to 0.3, 1 to the cap 0.5.
 */
// spec: docs/modern-rendering/clouds.md#ground-cloud-shadows
export const groundShadowShare = (
  coverage: number,
  tuning: Readonly<{ shadowShareMax: number; shadowShareSlope: number }>
) =>
  coverage > 0
    ? Math.max(
        0,
        Math.min(tuning.shadowShareMax, tuning.shadowShareSlope * coverage)
      )
    : 0;

/** Columns across the table of the cloud map's densities the ground shadow's thresholds read (64², once per coverage). */
const BAND_GRID = 64;

/** The cloud map's column densities at {@link bandCoverage}, sorted ascending. */
const bandDensities = new Float64Array(BAND_GRID * BAND_GRID);

/** The coverage the table holds (NaN: none yet). */
let bandCoverage = Number.NaN;

/** The sorted densities of the cloud map baked at `coverage` (`cloudColumn`, the GPU shape pass's twin). */
const densitiesAt = (coverage: number) => {
  if (coverage === bandCoverage) return bandDensities;

  const shape = { ...CLOUD_SHAPE, coverage };

  for (let j = 0; j < BAND_GRID; j += 1) {
    for (let i = 0; i < BAND_GRID; i += 1) {
      bandDensities[j * BAND_GRID + i] = cloudColumn(
        (i + 0.5) / BAND_GRID,
        (j + 0.5) / BAND_GRID,
        shape
      ).density;
    }
  }

  bandDensities.sort();
  bandCoverage = coverage;

  return bandDensities;
};

/** The density `share` of the columns exceed (2, above any density, when the share is 0). */
const densityAbove = (sorted: Float64Array, share: number) => {
  if (!(share > 0)) return 2;

  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.floor((1 - share) * sorted.length))
  );

  // A share past the clouds' own (a thin sky) stops at the cloud: clear sky casts nothing.
  return Math.max(sorted[index] ?? 2, 1e-3);
};

/** The ground shadow mask's cloud-density band: shade starts at `lower` and is full at `upper`. */
export type GroundShadowBand = { lower: number; upper: number };

/**
 * The ground cloud shadow's density band for a sky coverage: `lower` is the density the target share of the map's
 * columns ({@link groundShadowShare}) exceeds, `upper` the one `share x (1 - shadowSoftness)` exceeds, read from the
 * bake's own density distribution. T-450 final validator fix: the band was `1 - share / coverage`, which took the
 * density as spread evenly from 0 to 1 inside the clouds; the bake's peaks at the default coverage 0.5 reach 0.6 (90 %
 * of the columns under 0.23), so Clouds low and medium shaded 0.9 % of the map against 30 % asked (shadowed share 0.000
 * on `feature:sky`). Writes `out`; builds the 64² table only when the coverage changed.
 */
// spec: docs/modern-rendering/clouds.md#ground-cloud-shadows
export const groundShadowBand = (
  coverage: number,
  tuning: Readonly<{
    shadowShareMax: number;
    shadowShareSlope: number;
    shadowSoftness: number;
  }>,
  out: GroundShadowBand
) => {
  const share = groundShadowShare(coverage, tuning);

  if (!(share > 0)) {
    out.lower = 2;
    out.upper = 2.001;

    return out;
  }

  const sorted = densitiesAt(coverage);

  out.lower = densityAbove(sorted, share);
  out.upper = Math.max(
    densityAbove(
      sorted,
      share * (1 - Math.min(Math.max(tuning.shadowSoftness, 0), 0.95))
    ),
    out.lower + 1e-3
  );

  return out;
};
