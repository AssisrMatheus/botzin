// The Modern liquids as data (T-461): what a resolved Liquid quality level asks for (the water level, the cascades, the FFT
// size, the ripple window, caustics, acid and lava), what each level builds, which change rebuilds, the liquid kind of a
// block, and the `liquids` lever group (the look values no level sets). Pure data: no three.js, so Bun tests run it.
// spec: docs/modern-rendering/water.md#liquids-as-built-t-461
import { defineLevers } from '@botzin/levers/schema';

import type { LiquidKind } from '../../../world/liquid-surface.ts';

/** The Liquid quality levels (quality-tiers.md "Liquids"). */
export const LIQUID_LEVELS = [
  'classic',
  'low',
  'medium',
  'high',
  'ultra'
] as const;

/** One level. */
export type LiquidLevel = (typeof LIQUID_LEVELS)[number];

/** What a Liquid quality level gives the liquids (`quality-tiers.md`, "Liquids"). */
export type LiquidSetup = {
  /** `liquids.acidLava`: acid and lava take the Modern model (`modern`) or stay the original's (`classic`). */
  readonly acidLava: 'classic' | 'modern';
  /** `water.waveCascades`. */
  readonly cascades: number;
  /** `water.caustics`. */
  readonly caustics: boolean;
  /** `water.fftSize`; `null` without a live FFT. */
  readonly fftSize: null | number;
  /** `water.gridQuads`: camera-following warped grid subdivisions per axis (`medium`..`ultra`), or `null` for Classic mesh. */
  readonly gridQuads: null | number;
  /** `water.level`. */
  readonly level: LiquidLevel;
  /** `water.rippleWindow` texels; `null` without ripples. */
  readonly rippleWindow: null | number;
};

/** The Classic setup: the original's water, acid and lava, nothing built. */
export const CLASSIC_LIQUIDS: LiquidSetup = {
  acidLava: 'classic',
  cascades: 0,
  caustics: false,
  fftSize: null,
  gridQuads: null,
  level: 'classic',
  rippleWindow: null
};

/**
 * The cascade tile lengths in metres, in the order the levels take them (water.md "Per-level numbers": related by
 * `phi^3`; Ultra's seventh is the 1060 m swell).
 */
export const CASCADE_LENGTHS = [
  250, 59, 13.9, 3.29, 0.776, 0.183, 1060
] as const;

/** Whether `value` is a level. */
const isLevel = (value: unknown): value is LiquidLevel =>
  typeof value === 'string' &&
  (LIQUID_LEVELS as readonly string[]).includes(value);

/** A positive integer parameter, or `null`. */
const count = (value: unknown) =>
  typeof value === 'number' && value > 0 ? Math.floor(value) : null;

/** Reads the liquid setup from a resolver's parameters; anything unknown is Classic, so all-classic builds nothing. */
// spec: docs/modern-rendering/water.md#liquids-as-built-t-461
export const liquidSetupOf = (
  params: Readonly<Record<string, unknown>>
): LiquidSetup => {
  const level = params['water.level'];

  if (!isLevel(level) || level === 'classic') return CLASSIC_LIQUIDS;

  return {
    acidLava: params['liquids.acidLava'] === 'modern' ? 'modern' : 'classic',
    cascades: Math.min(
      CASCADE_LENGTHS.length,
      count(params['water.waveCascades']) ?? 2
    ),
    caustics: params['water.caustics'] === true,
    fftSize: count(params['water.fftSize']),
    gridQuads: count(params['water.gridQuads']),
    level,
    rippleWindow: count(params['water.rippleWindow'])
  };
};

/** What a setup builds (water.md "Levels", as built by T-461). */
export type LiquidPlan = {
  /** Caustics on the bed seen through the water. */
  readonly caustics: boolean;
  /** Live FFT cascades (`null`: no FFT, Low's analytic normals). */
  readonly fft: null | {
    /** Cascades whose heights move the surface vertices (2 on Classic grid, up to 4 on fine grid). */
    readonly heightCascades: number;
    /** Tile lengths, one per cascade. */
    readonly lengths: readonly number[];
    readonly n: number;
    /** One cascade per frame (Medium) or all every frame. */
    readonly roundRobin: boolean;
  };
  /** Foam quality: none, the crest history and shore filaments, or additional shore wisps and detail. */
  readonly foam: 'layers' | 'none' | 'single';
  /** Camera-following warped grid quads per axis (T-517 Part F, water.md section 6), or `null` to keep Classic mesh. */
  readonly gridQuads: null | number;
  /** Acid and lava on the Modern model. */
  readonly modernAcidLava: boolean;
  /** Refraction of the scene behind with depth absorption and scatter (Medium and up). */
  readonly refraction: boolean;
  /** The ripple window's size in texels, `null` without ripples. */
  readonly ripples: null | number;
  /** Something is built at all. */
  readonly surface: boolean;
};

/**
 * The pieces a setup builds (water.md "Levels"). `foam` is the `liquids.foam` lever (T-517 Part H): the T-482 shore and
 * open-water foam is built (Medium one pattern layer, High and Ultra two) only while it is on, so the default frame
 * carries no foam node at all.
 */
// spec: docs/modern-rendering/water.md#liquids-as-built-t-461
// spec: docs/modern-rendering/water.md#foam-behind-a-lever-t-517-part-h
export const liquidPlan = (setup: LiquidSetup, foam = false): LiquidPlan => {
  const live =
    setup.level === 'medium' ||
    setup.level === 'high' ||
    setup.level === 'ultra';
  const gridQuads = live ? setup.gridQuads : null;

  return {
    caustics: false,
    fft: live
      ? {
          heightCascades: Math.min(gridQuads === null ? 2 : 4, setup.cascades),
          lengths: CASCADE_LENGTHS.slice(0, setup.cascades),
          n: setup.fftSize ?? (setup.level === 'medium' ? 128 : 256),
          roundRobin: setup.level === 'medium'
        }
      : null,
    foam:
      !foam || !live ? 'none' : setup.level === 'medium' ? 'single' : 'layers',
    gridQuads,
    modernAcidLava: setup.level !== 'classic' && setup.acidLava === 'modern',
    refraction: false,
    ripples: live ? setup.rippleWindow : null,
    surface: setup.level !== 'classic'
  };
};

/** Whether two setups draw the same. */
export const sameLiquids = (left: LiquidSetup, right: LiquidSetup) =>
  left.level === right.level &&
  left.cascades === right.cascades &&
  left.fftSize === right.fftSize &&
  left.gridQuads === right.gridQuads &&
  left.rippleWindow === right.rippleWindow &&
  left.caustics === right.caustics &&
  left.acidLava === right.acidLava;

/**
 * The kind of a block from its `liquidType` and surface texture. Lava is `WaterBlock::isLava` (`Lava`, `HotLava`,
 * `CrustyLava`); acid has no type of its own in the original (metalworld_2's block is `OceanWater` with
 * `~/data/textures/water_green`, `metalworld_2.mis`), so a green or acid surface texture marks it: a Modern look choice.
 */
// spec: docs/modern-rendering/water.md#acid-and-lava-as-built-t-461
export const liquidKindOf = (
  liquidType: string,
  surfaceTexture = ''
): LiquidKind => {
  const type = liquidType.toLowerCase();

  if (type === 'lava' || type === 'hotlava' || type === 'crustylava')
    return 'lava';

  return /green|acid/i.test(surfaceTexture) ? 'acid' : 'water';
};

/** The spectrum keys: a change rebuilds `h0` (everything else is a live uniform). */
export const SPECTRUM_KEYS = [
  'fetch',
  'spread',
  'swell',
  'windSpeed',
  'spectrumDepth'
] as const;

/**
 * The `liquids` group: the look values no Liquid quality level sets (water.md "The lever group", renamed for the three
 * liquids). Modern-only values: none of them is the original's.
 */
// spec: docs/modern-rendering/water.md#liquids-as-built-t-461
export const liquidLevers = defineLevers(
  'liquids',
  {
    absorptionB: {
      cite: 'per metre; blue absorbed least (pope-fry, pure water about 0.015 /m at 440 nm); look value (0.08 since 2026-11-20)',
      number: [0.08, 0, 2, 0.005]
    },
    absorptionG: {
      cite: 'per metre (water.md section 9); look value (0.14 since 2026-11-20: deep water reads dark blue-green, not milky)',
      number: [0.14, 0, 2, 0.005]
    },
    absorptionR: {
      cite: 'per metre; red absorbed first (pope-fry, about 0.35 /m at 650 nm); look value',
      number: [0.45, 0, 2, 0.005]
    },
    acidAbsorption: {
      cite: 'acid: per-metre extinction of the murky liquid, all channels times the acid tint (T-461 look value)',
      number: [0.6, 0, 4, 0.01]
    },
    acidGlow: {
      cite: 'acid: emissive strength of its tint, the glow hook the local lights read (T-461 look value; 0 = no glow)',
      number: [0.15, 0, 4, 0.01]
    },
    acidTint: {
      cite: 'acid: the in-liquid scatter colour (T-461 look value)',
      colour: '#5cd82a'
    },
    acidViscosity: {
      cite: 'acid: the wave clock and slope scale, below 1 for a thick liquid (T-461 look value)',
      number: [0.45, 0.05, 1, 0.01]
    },
    causticDepth: {
      cite: 'metres over which caustics fade in from the waterline and out with depth (look value)',
      number: [6, 0.5, 40, 0.1]
    },
    causticStrength: {
      cite: 'caustics: blend of the area-ratio gain onto the bed seen through the water; 0 turns them off (look value)',
      number: [0.8, 0, 2, 0.01]
    },
    choppiness: {
      cite: 'lambda of x + lambda D(x) (tessendorf eq. 44)',
      number: [0.8, 0, 2, 0.01]
    },
    fetch: {
      cite: 'JONSWAP fetch in metres (horvath); a river is fetch-limited; rebuilds h0',
      number: [20000, 100, 500000, 100]
    },
    foam: {
      cite: "T-517 Part H (owner, 2026-11-29: 'keep it configurable but remove in favor of original effects for now'): builds the T-482 shore and open-water foam on Medium and up; off by default, so the shipped surfaces show only the original's effects",
      flag: false
    },
    foamBrightness: {
      cite: "foam's energy over a white Lambert surface under the same light (sea foam scatters more than a matte white; T-450 final validator fix: at 1 the shore foam read as the sand it covers); look value",
      number: [1.6, 0.5, 4, 0.05]
    },
    foamCore: {
      cite: 'field offset above foamEdge where the brighter inner tone starts; cartoon two-tone look (owner 2026-11-10)',
      number: [0.15, 0, 0.5, 0.01]
    },
    foamDecay: {
      cite: 'per second, exp(-decay dt) (godot-ocean fft_unpack)',
      number: [0.6, 0, 10, 0.01]
    },
    foamEdge: {
      cite: 'threshold on the weighted foam field: the cartoon edge (owner 2026-11-10; research/foam.md)',
      number: [0.5, 0.05, 0.95, 0.01]
    },
    foamGrow: {
      cite: 'per second where J < whitecap bias (godot-ocean)',
      number: [2, 0, 20, 0.05]
    },
    foamScale: {
      cite: 'metres per pattern tile at the rest position; look value',
      number: [6, 0.5, 40, 0.1]
    },
    foamShallowDepth: {
      cite: 'vertical water depth in metres under which shallow and shore foam grows (water.md "Foam"); look value',
      number: [0.8, 0, 5, 0.05]
    },
    foamShoreBand: {
      cite: 'metres from the waterline over which the shore foam fades out, whatever the depth (owner 2026-11-20: a narrow band, a few metres at most on shallow flats); look value',
      number: [4, 0.25, 20, 0.05]
    },
    foamShoreSpacing: {
      cite: 'metres of vertical water depth between shoreline foam bands (fontmarty-foam); look value',
      number: [0.6, 0.1, 5, 0.05]
    },
    foamStrandWidth: {
      cite: 'width multiplier of the Modern shoreline lip and filaments; foamShoreBand controls their offshore reach',
      number: [1.55, 0.25, 3, 0.05]
    },
    foamStrength: {
      cite: 'multiplier after the clamped sum, as the reference (cap-water, ps_376804.txt:804-807)',
      number: [1, 0, 2, 0.01]
    },
    foamWhitecap: {
      cite: 'Jacobian bias below which foam grows (tessendorf eq. 45-47)',
      number: [0.97, -1, 2, 0.01]
    },
    heightScale: {
      cite: "the Modern wave height (T-517 Part H, owner 2026-11-29: 'keep it configurable but leave it similar to original for now'): multiplies the whole vertex displacement, mission trains and FFT cascades (Decision 7); 1 keeps the mission trains' crest at 0.73 of the original's waveMagnitude / 2 (water.md 'Wave height')",
      number: [1, 0, 3, 0.01]
    },
    lavaCrack: {
      cite: 'lava: width in metres of the glowing cracks between the crust plates (owner, T-450 final validator: thin bright cracks; T-467 round 4: 0.2, a dense crack net under bloom washed the crust orange); look value',
      number: [0.2, 0.02, 2, 0.01]
    },
    lavaFlow: {
      cite: 'lava: drift of the crust in metres per second along the flow (slow, T-461 look value)',
      number: [0.25, 0, 4, 0.01]
    },
    lavaGlow: {
      cite: 'T-517: emissive strength of the bright texels in the original lavapool texture (MRT emissive and bloom; 0 = off)',
      number: [1.4, 0, 10, 0.05]
    },
    lavaScale: {
      cite: 'lava: metres across a crust plate (owner, T-450 final validator: large irregular plates of several metres; was 40 m a tile of the baked cell pattern, which read as a net; T-467 round 4: 9, about half the plates split in two finer ones, so plates run 4 to 9 m); look value',
      number: [9, 1, 40, 0.1]
    },
    lavaWaveScale: {
      cite: 'T-517: slow viscous swell height of lava as a share of water wave height (~0.25); 0 = flat',
      number: [0.25, 0, 1, 0.01]
    },
    lowSlope: {
      cite: 'Low: slope amplitude of the four analytic wave trains that animate its normal (water.md section 12, the cheap path)',
      number: [0.06, 0, 0.5, 0.005]
    },
    openWaterFoam: {
      cite: 'offshore foam strength; negative uses the authored map look, zero clears the crests',
      number: [-1, -1, 2, 0.05]
    },
    phaseG: {
      cite: 'Henyey-Greenstein mean cosine of the in-water scatter (pbr-hg); look value',
      number: [0.5, -0.9, 0.95, 0.01]
    },
    refractionScale: {
      cite: 'screen offset per unit slope per metre of thickness: the reference 0.005 (cap-water)',
      number: [0.005, 0, 0.05, 0.0005]
    },
    rippleDamping: {
      cite: 'per step: the reference 0.97 (cap-water S-RIPPLE)',
      number: [0.97, 0.8, 1, 0.001]
    },
    rippleStepHz: {
      cite: 'fixed step rate, never per frame: speed is about 0.6 texel per step (water-reference.ts rippleRadiusAfter)',
      number: [30, 5, 120, 1]
    },
    rippleStrength: {
      cite: 'multiplier on every stamp (water.md section 11 table); look value',
      number: [1, 0, 4, 0.01]
    },
    roughnessBase: {
      cite: 'base roughness before the variance term (cap-water Normals)',
      number: [0.02, 0, 1, 0.005]
    },
    scatter: {
      cite: 'in-water scatter albedo colour (cap-water); look value (deepened from #1d5a52 on 2026-11-20, owner: saturated depth, not a pale sheet)',
      colour: '#0e4650'
    },
    shoreFade: {
      cite: 'thickness in metres over which the water fades in: the reference 0.5 (cap-water)',
      number: [0.5, 0, 4, 0.05]
    },
    shoreFoam: {
      cite: 'shore foam strength; negative uses the map look, zero clears the shore wash',
      number: [-1, -1, 2, 0.05]
    },
    shoreWaveHeight: {
      cite: 'minimum Modern water wave excursion at a bank in metres; negative uses the map look',
      number: [-1, -1, 2, 0.01]
    },
    spectrumDepth: {
      cite: 'depth in metres of the dispersion and TMA factor (the map ShoreDepth, 20 on world_1); rebuilds h0',
      number: [20, 1, 200, 1]
    },
    spread: {
      cite: 'multiplies the cos-2s spreading exponent (horvath; 1 = his fit); rebuilds h0',
      number: [1, 0.1, 4, 0.05]
    },
    swell: {
      cite: 'Horvath swell term 0..1: narrows the directional spread; rebuilds h0',
      number: [0, 0, 1, 0.01]
    },
    timeScale: {
      cite: 'multiplies the liquids clock (waves, ripples, flow, lava); 0 freezes them for a frame comparison (T-461)',
      number: [1, 0, 4, 0.01]
    },
    waveGlint: {
      cite: 'T-517: tightly capped sun glint added over the Classic surface (off on lava and murky swamp water; 0 = off)',
      number: [0.14, 0, 0.5, 0.01]
    },
    waveGlintRoughness: {
      cite: 'T-517: minimum GGX roughness of the capped sun glint so distant water never sparkles into a white sheet',
      number: [0.22, 0.08, 0.6, 0.01]
    },
    waveSlopeShade: {
      cite: 'T-517: subtle ±slope shading from the wave normal over the Classic surface (hue unchanged; 0 = flat Classic)',
      number: [0.08, 0, 0.25, 0.01]
    },
    windAngle: {
      cite: 'radians the waves travel toward in scene xz (a render-side lever until the sim frame carries the wind, T-450 scope)',
      number: [0.6, -3.15, 3.15, 0.01]
    },
    windSpeed: {
      cite: 'JONSWAP U10 in m/s (horvath); rebuilds h0',
      number: [6, 0.5, 30, 0.1]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/stack/features/liquids/liquid-params.ts'
  }
);

/** The live `liquids` tuning: the levers write it, the feature copies it into uniforms once a frame. */
export type LiquidTuning = {
  -readonly [
    K in keyof typeof liquidLevers.defaults
  ]: (typeof liquidLevers.defaults)[K];
};

/** The one live tuning record (development and debug builds write it through the levers). */
export const liquidTuning: LiquidTuning = { ...liquidLevers.defaults };

/** A `#rrggbb` colour as linear-free 0..1 components (the lever's value as authored, written into `out`). */
export const hexColour = (
  hex: string,
  out: [number, number, number] = [0, 0, 0]
): [number, number, number] => {
  const value = Number.parseInt(hex.replace('#', ''), 16);

  out[0] = ((value >> 16) & 255) / 255;
  out[1] = ((value >> 8) & 255) / 255;
  out[2] = (value & 255) / 255;

  return out;
};

/** The spectrum parameters of the tuning (built along +x; the wave frame rotates by `windAngle` at sampling). */
export const spectrumParamsOf = (tuning: Readonly<LiquidTuning>) => ({
  depth: tuning.spectrumDepth,
  fetch: tuning.fetch,
  gamma: 3.3,
  spread: tuning.spread,
  swell: tuning.swell,
  windAngle: 0,
  windSpeed: tuning.windSpeed
});

/**
 * Whether a spectrum key moved since `last` (one number per {@link SPECTRUM_KEYS} entry), and records the new values: the
 * once-a-frame check allocates nothing.
 */
export const spectrumChanged = (
  tuning: Readonly<LiquidTuning>,
  last: number[]
) => {
  let changed = false;

  for (let index = 0; index < SPECTRUM_KEYS.length; index += 1) {
    const key = SPECTRUM_KEYS[index];
    const value = key === undefined ? 0 : tuning[key];

    if (last[index] !== value) {
      last[index] = value;
      changed = true;
    }
  }

  return changed;
};

/** A negative live override follows the current map, while zero explicitly disables the effect. */
// spec: docs/modern-rendering/water.md#liquids-as-built-t-461
export const liquidLookValue = (override: number, authored: number) =>
  override < 0 ? authored : override;
