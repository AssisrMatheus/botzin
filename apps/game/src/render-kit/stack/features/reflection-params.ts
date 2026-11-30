// The water reflection as data (T-459): what a resolved Reflection quality level asks for (the technique, the march's
// scale and step cap, the planar fallback's scale, the sky cube's face size), which change rebuilds the feature, what each
// technique builds, and the `reflections` lever group (the look values no level sets). Pure data: it imports no three.js,
// so Bun tests run it without a GPU.
// spec: docs/modern-rendering/reflections.md#reflections-as-built-t-459
import { defineLevers } from '@botzin/levers/schema';

import {
  type ReflectiveClass,
  REFLECTIVE_TABLE as TABLE
} from './reflective-materials.ts';

/** The techniques of `reflections.water` (reflections.md, "`reflections.water`: the tiers"), `classic` the original's. */
export const REFLECTION_TECHNIQUES = [
  'classic',
  'sky',
  'screen',
  'screen-hiz',
  'screen+planar'
] as const;

/** What a Reflection quality level gives the water (`quality-tiers.md`, "Reflections"). */
export type ReflectionSetup = {
  /** The march's step count (`screen`) or iteration cap (pyramid march); `null` without a march. */
  readonly maxSteps: null | number;
  /** The planar fallback's resolution against the drawing buffer; `null` without one. */
  readonly planarScale: null | number;
  /** The march target's resolution against the scene pass; `null` without a march. */
  readonly scale: null | number;
  /** The sky cube's face size in texels; `null` in Classic. */
  readonly skyCubeSize: null | number;
  /**
   * Where the sky the reflection falls back to comes from: `modern`, the Modern sky and clouds' `skyCube` frame input
   * (T-460) while Clouds quality is above `classic`; `classic`, a cube of the map's painted sky this feature renders.
   */
  readonly skySource: 'classic' | 'modern';
  readonly technique: ReflectionTechnique;
};

/** One technique. */
export type ReflectionTechnique = (typeof REFLECTION_TECHNIQUES)[number];

/** The Classic setup: the original's reflection only (T-205's environment pass), nothing built. */
export const CLASSIC_REFLECTIONS: ReflectionSetup = {
  maxSteps: null,
  planarScale: null,
  scale: null,
  skyCubeSize: null,
  skySource: 'classic',
  technique: 'classic'
};

/** Whether `value` is a technique. */
const isTechnique = (value: unknown): value is ReflectionTechnique =>
  typeof value === 'string' &&
  (REFLECTION_TECHNIQUES as readonly string[]).includes(value);

/** A positive number parameter, or `null`. */
const positive = (value: unknown) =>
  typeof value === 'number' && value > 0 ? value : null;

/**
 * Reads the reflection setup from a resolver's parameters (`ResolvedSettings.params`). Anything but a known technique is
 * Classic, so all-classic builds nothing.
 */
// spec: docs/modern-rendering/reflections.md#reflections-as-built-t-459
export const reflectionSetupOf = (
  params: Readonly<Record<string, unknown>>
): ReflectionSetup => {
  const technique = params['reflections.water'];

  if (!isTechnique(technique) || technique === 'classic')
    return CLASSIC_REFLECTIONS;

  const marches = technique !== 'sky';

  return {
    maxSteps: marches
      ? Math.floor(positive(params['reflections.maxSteps']) ?? 16)
      : null,
    planarScale:
      technique === 'screen+planar'
        ? (positive(params['reflections.planarScale']) ?? 0.5)
        : null,
    scale: marches
      ? Math.min(1, positive(params['reflections.scale']) ?? 0.5)
      : null,
    skyCubeSize: Math.floor(positive(params['reflections.skyCubeSize']) ?? 64),
    skySource:
      typeof params['clouds.kind'] === 'string' &&
      params['clouds.kind'] !== 'classic'
        ? 'modern'
        : 'classic',
    technique
  };
};

/**
 * What a setup builds: the sky cube, the march (linear or over the depth pyramid), the planar fallback, and whether the
 * reflective materials march too (`ultra` only: reflections.md "Reflective materials", the page's `ssr()` row).
 */
export type ReflectionPlan = {
  readonly march: 'hiz' | 'linear' | null;
  readonly materialsMarch: boolean;
  readonly planar: boolean;
  readonly sky: boolean;
};

/** The pieces a setup builds (reflections.md, "`reflections.water`: the tiers"). */
// spec: docs/modern-rendering/reflections.md#reflections-as-built-t-459
export const reflectionPlan = (setup: ReflectionSetup): ReflectionPlan => ({
  march:
    setup.technique === 'screen'
      ? 'linear'
      : setup.technique === 'screen-hiz' || setup.technique === 'screen+planar'
        ? 'hiz'
        : null,
  materialsMarch: setup.technique === 'screen+planar',
  planar: setup.technique === 'screen+planar',
  sky: setup.technique !== 'classic'
});

/** Whether two setups draw the same. */
export const sameReflections = (
  left: ReflectionSetup,
  right: ReflectionSetup
) =>
  left.technique === right.technique &&
  left.scale === right.scale &&
  left.maxSteps === right.maxSteps &&
  left.planarScale === right.planarScale &&
  left.skyCubeSize === right.skyCubeSize &&
  left.skySource === right.skySource;

/**
 * Whether a change rebuilds the feature (reflections.md, "Parameters": the technique, the scales and the cube size are
 * `rebuild`); the step cap alone is `live`.
 */
export const reflectionsNeedRebuild = (
  previous: ReflectionSetup,
  next: ReflectionSetup
) =>
  previous.technique !== next.technique ||
  previous.scale !== next.scale ||
  previous.planarScale !== next.planarScale ||
  previous.skyCubeSize !== next.skyCubeSize ||
  previous.skySource !== next.skySource;

/** Schlick's Fresnel at `cosTheta` (the cosine between the view direction and the normal) for `f0`. */
// spec: docs/modern-rendering/reflections.md#what-the-water-shader-gets
export const schlickFresnel = (cosTheta: number, f0: number) =>
  f0 + (1 - f0) * (1 - Math.max(0, Math.min(1, cosTheta))) ** 5;

/**
 * Roughness-attenuated Schlick Fresnel (Lagarde, *Moving Frostbite to PBR*; T-517): caps grazing reflectance at
 * `max(1 - roughness, f0)` so rough painted or plated surfaces never pick up a full-strength plastic rim.
 */
// spec: docs/modern-rendering/reflections.md#reflective-materials
export const roughnessFresnel = (
  cosTheta: number,
  f0: number,
  roughness: number
) => {
  const c = Math.max(0, Math.min(1, cosTheta));
  const r = Math.max(0, Math.min(1, roughness));
  const f90 = Math.max(1 - r, f0);

  return f0 + (f90 - f0) * (1 - c) ** 5;
};

/** Hermite smoothstep in `[0, 1]`. */
const smoothstepScalar = (edge0: number, edge1: number, x: number) => {
  const span = edge1 - edge0;
  const t =
    span <= 0
      ? x >= edge1
        ? 1
        : 0
      : Math.max(0, Math.min(1, (x - edge0) / span));

  return t * t * (3 - 2 * t);
};

/**
 * Cavity mask from linear Rec. 709 albedo luminance (T-517): painted seams, rivets and dark crevices below `min`
 * reflect nothing, rising smoothly to 1 at `max`.
 */
// spec: docs/modern-rendering/reflections.md#reflective-materials
export const albedoCavity = (luma: number, min = 0.06, max = 0.35) =>
  smoothstepScalar(min, max, luma);

/**
 * Lagarde specular occlusion from ambient occlusion and roughness (`PhysicalLightingModel.js:908-913`; T-517):
 * `clamp((dotNV + ao)^(2^(-16 * roughness - 1)) - 1 + ao, 0, 1)`.
 */
// spec: docs/modern-rendering/reflections.md#reflective-materials
export const specularOcclusion = (
  dotNV: number,
  ao: number,
  roughness: number
) => {
  const nv = Math.max(0, Math.min(1, dotNV));
  const occ = Math.max(0, Math.min(1, ao));
  const r = Math.max(0, Math.min(1, roughness));
  const exp = 2 ** (-16 * r - 1);

  return Math.max(0, Math.min(1, Math.max(nv + occ, 1e-4) ** exp - 1 + occ));
};

/** Soft wrapped Lambert diffuse for shapes (`clamp((dotNL + wrap) / (1 + wrap), 0, 1)`; T-517). */
// spec: docs/modern-rendering/lighting-shadows.md#stylized-direct-lighting-t-517
export const wrappedLambert = (dotNL: number, wrap: number) => {
  const w = Math.max(0, wrap);

  return Math.max(0, Math.min(1, (dotNL + w) / (1 + w)));
};

/** Blinn-Phong specular exponent derived from perceptual roughness (`2^(8 * (1 - r) + 1)`; T-517). */
// spec: docs/modern-rendering/lighting-shadows.md#stylized-direct-lighting-t-517
export const specExponentOf = (roughness: number) =>
  2 ** (8 * (1 - Math.max(0, Math.min(1, roughness))) + 1);

/** Lit-side-only bot rim factor (T-517): zero on shaded backsides and inside shadows, subtle on lit edges. */
// spec: docs/modern-rendering/lighting-shadows.md#stylized-direct-lighting-t-517
export const botRimFactor = (
  dotNV: number,
  dotNL: number,
  sunVis: number,
  power: number
) => {
  const nv = Math.max(0, Math.min(1, dotNV));
  const nl = Math.max(0, Math.min(1, dotNL));
  const vis = Math.max(0, Math.min(1, sunVis));

  return (1 - nv) ** power * smoothstepScalar(0, 0.35, nl) * vis;
};

/**
 * The `reflections` group: the look values no Reflection quality level sets (reflections.md, "Parameters") plus the
 * T-517 stylized surface shading levers. Modern-only values: none of them is the original's.
 */
// spec: docs/modern-rendering/reflections.md#reflections-as-built-t-459
export const reflectionLevers = defineLevers(
  'reflections',
  {
    albedoTint: {
      cite: "reflective materials: how much a non-glass reflection takes the linear albedo's colour (without normalising out darkness), 0 = neutral sky reflection. T-517 look value (was 0.7 normalised in T-467)",
      number: [0.55, 0, 1, 0.05]
    },
    botRimPower: {
      cite: 'stylized bot rim: Fresnel falloff exponent for the lit-side-only sky-tinted rim on bots (player, bot_g202). T-517 authored Modern look value',
      number: [3.5, 1.5, 6, 0.1]
    },
    botRimStrength: {
      cite: 'stylized bot rim: strength of the subtle lit-side-only sky-tinted rim on bots (masked by N.L, sun visibility and AO); 0 turns it off. T-517 authored Modern look value',
      number: [0.14, 0, 0.4, 0.01]
    },
    cavityMax: {
      cite: 'albedo cavity mask upper luminance threshold (linear Rec. 709): surfaces at or above this reach full specular/reflection response. T-517 authored Modern look value',
      number: [0.35, 0.1, 0.8, 0.01]
    },
    cavityMin: {
      cite: 'albedo cavity mask lower luminance threshold (linear Rec. 709): painted seams and dark crevices below this reflect nothing. T-517 authored Modern look value',
      number: [0.06, 0, 0.3, 0.01]
    },
    debugView: {
      cite: 'debug view of the march pass in the water and materials: 0 the reflection, 1 the hits alone (black where none), 2 the hit weight. T-459',
      number: [0, 0, 2, 1]
    },
    edgeFade: {
      cite: 'fraction of the screen height over which a hit near the top or bottom edge fades to the fallback (reflections.md "Parameters", 0 to 0.25). T-459 look value',
      number: [0.1, 0, 0.25, 0.01]
    },
    edgeFadeX: {
      cite: 'the same fade at the left and right edges, fraction of the width; narrower, since a near-flat mirror sends few rays sideways. T-459 look value',
      number: [0.03, 0, 0.25, 0.01]
    },
    envMappedAmount: {
      cite: `reflective materials, class env-mapped: ${TABLE['env-mapped'].reason} (reflective-materials.ts, Modern look value)`,
      number: [TABLE['env-mapped'].amount, 0, 1, 0.01]
    },
    envMappedRoughness: {
      cite: 'reflective materials, class env-mapped: sky cube blur (mip fraction), Modern look value',
      number: [TABLE['env-mapped'].roughness, 0, 1, 0.05]
    },
    fresnelF0: {
      cite: 'Schlick Fresnel at normal incidence, `water.fresnelF0` (reflections.md "What the water shader gets": 0.02 is the reference and the textbook value for water)',
      number: [0.02, 0.02, 0.05, 0.001]
    },
    glassAmount: {
      cite: `reflective materials, class glass: ${TABLE.glass.reason} (Modern look value)`,
      number: [TABLE.glass.amount, 0, 1, 0.01]
    },
    glassRoughness: {
      cite: 'reflective materials, class glass: sky cube blur (mip fraction), Modern look value',
      number: [TABLE.glass.roughness, 0, 1, 0.05]
    },
    materialAmount: {
      cite: 'reflective materials: global multiplier over every class amount (reflections.md "Reflective materials"); 0 turns the material reflections off',
      number: [1, 0, 2, 0.05]
    },
    maxDistance: {
      cite: 'ray length in metres (reflections.md "Parameters", 20 to 500; code sketch default 150)',
      number: [150, 20, 500, 5]
    },
    paintedMetalAmount: {
      cite: `reflective materials, class painted-metal: ${TABLE['painted-metal'].reason} (Modern look value)`,
      number: [TABLE['painted-metal'].amount, 0, 1, 0.01]
    },
    paintedMetalRoughness: {
      cite: 'reflective materials, class painted-metal: sky cube blur (mip fraction), Modern look value',
      number: [TABLE['painted-metal'].roughness, 0, 1, 0.05]
    },
    paintedStructureAmount: {
      cite: `reflective materials, class painted-structure: ${TABLE['painted-structure'].reason} (Modern look value)`,
      number: [TABLE['painted-structure'].amount, 0, 1, 0.01]
    },
    paintedStructureRoughness: {
      cite: 'reflective materials, class painted-structure: sky cube blur (mip fraction), Modern look value',
      number: [TABLE['painted-structure'].roughness, 0, 1, 0.05]
    },
    platedMetalAmount: {
      cite: `reflective materials, class plated-metal: ${TABLE['plated-metal'].reason} (Modern look value)`,
      number: [TABLE['plated-metal'].amount, 0, 1, 0.01]
    },
    platedMetalRoughness: {
      cite: 'reflective materials, class plated-metal: sky cube blur (mip fraction), Modern look value',
      number: [TABLE['plated-metal'].roughness, 0, 1, 0.05]
    },
    roughness: {
      cite: 'the sky cube mip as a fraction of its chain: 0 is the roughness-free mirror (Classic water has no wave-slope texture to take a variance from). T-459 look value',
      number: [0, 0, 1, 0.05]
    },
    shadowOcclusion: {
      cite: 'how much sun shadow attenuates material environment reflections (0 = none, 1 = full); keeps shadowed plates from glowing with bright sky glare. T-517 authored Modern look value',
      number: [0.65, 0, 1, 0.05]
    },
    shapeWrap: {
      cite: 'soft wrapped diffuse terminator on shapes (`(N.L + w) / (1 + w)`, 0 on terrain and interiors). T-517 authored Modern look value',
      number: [0.08, 0, 0.3, 0.01]
    },
    skyRefreshFrames: {
      cite: 'frames between sky cube re-renders (moving clouds, the sky levers); 0 renders it once per build. the sky phase will refresh it on a sky-state change',
      number: [30, 0, 600, 1]
    },
    sunSpecGain: {
      cite: 'global multiplier for the stylized cavity-masked direct sun highlight on metal classes and glass (0 turns it off). T-517 authored Modern look value',
      number: [1, 0, 2, 0.05]
    },
    thickness: {
      cite: 'how far behind the depth buffer a ray point still hits, metres at 10 m, grown linearly with view distance (reflections.md code sketch, `mcguire-2014-ssrt`)',
      number: [0.4, 0.05, 4, 0.05]
    },
    wornMetalAmount: {
      cite: `reflective materials, class worn-metal: ${TABLE['worn-metal'].reason} (Modern look value)`,
      number: [TABLE['worn-metal'].amount, 0, 1, 0.01]
    },
    wornMetalRoughness: {
      cite: 'reflective materials, class worn-metal: sky cube blur (mip fraction), Modern look value',
      number: [TABLE['worn-metal'].roughness, 0, 1, 0.05]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/stack/features/reflection-params.ts'
  }
);

/** The live `reflections` tuning: the levers write it, the feature copies it into its uniforms once a frame. */
export type ReflectionTuning = {
  -readonly [
    K in keyof typeof reflectionLevers.defaults
  ]: (typeof reflectionLevers.defaults)[K];
};

/** The one live tuning record (development and debug builds write it through the levers). */
export const reflectionTuning: ReflectionTuning = {
  ...reflectionLevers.defaults
};

/** A class's amount and roughness, written by {@link classTuning}. */
export type ClassValues = { amount: number; roughness: number };

/**
 * A class's live amount (times the global multiplier) and roughness from the tuning; matte is always 0. Writes `out`
 * (a fresh record by default), so the once-a-frame copy allocates nothing.
 */
// spec: docs/modern-rendering/reflections.md#reflective-materials
export const classTuning = (
  tuning: Readonly<ReflectionTuning>,
  cls: ReflectiveClass,
  out: ClassValues = { amount: 0, roughness: 1 }
): ClassValues => {
  let amount = 0;
  let roughness = 1;

  switch (cls) {
    case 'env-mapped':
      amount = tuning.envMappedAmount;
      roughness = tuning.envMappedRoughness;
      break;
    case 'glass':
      amount = tuning.glassAmount;
      roughness = tuning.glassRoughness;
      break;
    case 'matte':
      break;
    case 'painted-metal':
      amount = tuning.paintedMetalAmount;
      roughness = tuning.paintedMetalRoughness;
      break;
    case 'painted-structure':
      amount = tuning.paintedStructureAmount;
      roughness = tuning.paintedStructureRoughness;
      break;
    case 'plated-metal':
      amount = tuning.platedMetalAmount;
      roughness = tuning.platedMetalRoughness;
      break;
    case 'worn-metal':
      amount = tuning.wornMetalAmount;
      roughness = tuning.wornMetalRoughness;
      break;
  }

  out.amount = amount * tuning.materialAmount;
  out.roughness = roughness;

  return out;
};
