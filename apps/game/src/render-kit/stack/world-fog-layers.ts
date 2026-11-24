// The Modern fog as data (T-455): the layer list every Volumetrics level above `classic` draws, seeded from the map's
// own mission fog, and the two per-fragment evaluators of the same integral on numbers (the closed form of `low`, the
// short march of `medium`), plus the fine numeric reference the closed form is tested against. The TSL evaluators
// (`world-fog-layers-node.ts`) are written to the same formulas; the feature scene's frame check and the Bun tests read
// these. Pure: no three.js import, so Bun runs it without a GPU. Heights are scene Y (Torque Z), distances metres.
// spec: docs/modern-rendering/fog.md#the-modern-fog-as-built

/**
 * One fog layer (fog.md, "One layer"): extinction per metre at distance `r` along the view ray and scene height `h` is
 * `step( r - start ) x density x ( 1 + growth x r / range ) x floor( h ) x ceiling( h )`, with
 * `floor( h ) = min( 1, exp( floorFalloff x ( h - floor ) ) )` and `ceiling( h ) = min( 1, exp( -ceilingFalloff x ( h -
 * ceiling ) ) )`. A falloff of 0 switches its side off. The in-scatter colour is `ambient + sunTint x sunColour x
 * sunWeight x phase( mu, anisotropy )`.
 */
// spec: docs/modern-rendering/fog.md#one-layer
export type FogLayer = Readonly<{
  /** Isotropic in-scatter colour, linear RGB: a look value tuned toward the mission's fog colour. */
  ambient: Rgb;
  /** Henyey-Greenstein `g`, -0.3 to 0.95. */
  anisotropy: number;
  /** Height above which the layer thins, metres (scene Y), or from the camera when `relativeToCamera`. */
  ceiling: number;
  /** Per metre; 0: no ceiling. */
  ceilingFalloff: number;
  /** Extinction per metre. */
  density: number;
  /** Height below which the layer thins. */
  floor: number;
  /** Per metre; 0: no floor. */
  floorFalloff: number;
  /** Increase of density with distance over the fog's range: `1 + growth x r / range`. */
  growth: number;
  /** Heights measured from the camera, not the world. */
  relativeToCamera: boolean;
  /** Distance at which the layer begins, metres (a hard start: the closed form and the march agree on it). */
  start: number;
  /** The sun in-scatter's tint, times the sun light's own colour. */
  sunTint: Rgb;
  /** Sun in-scatter strength, 0 to 10. */
  sunWeight: number;
}>;

/** A map's whole Modern fog: its layer list, the underwater list and the shared values. */
export type FogLook = Readonly<{
  layers: readonly FogLayer[];
  /** The fog's range `R` (the growth term's scale, the sky's distance): the mission's visible distance. */
  range: number;
  /** Fog over the skybox, 0 to 1. */
  skyAffect: number;
  /** The layer list used while the eye is under water (`EyeSubmerged`). */
  underwater: readonly FogLayer[];
}>;

/** The mission `Sky` fields the seed reads (`map-environment.ts` `SkyDesc`, the same names). */
export type FogSeedSky = Readonly<{
  /** sRGB-encoded, as the mission writes it. */
  fogColor: Rgb;
  fogDistance: number;
  fogVolumes?: readonly Readonly<{
    maxHeight: number;
    minHeight: number;
    percentage: number;
    visibleDistance: number;
  }>[];
  visibleDistance: number;
}>;

/** An RGB triple, linear, each channel 0 to 1 (or above, for a light). */
export type Rgb = readonly [number, number, number];

/** A point or a direction in scene axes (y up). */
export type Vec3 = readonly [number, number, number];

/** Most layers a level evaluates (`fog.maxLayers` at `ultra`; fog.md "Parameters"). */
export const MAX_FOG_LAYERS = 6;

/** The fewest and most steps of the per-fragment march (fog.md "Parameters", `fog.marchSteps`). */
export const MARCH_STEPS_RANGE = [4, 16] as const;

/**
 * The transmittance the seeded distance layer leaves at the mission's visible distance (the far plane): 1 %, so
 * geometry clipped at the far plane does not pop out of the fog, as the Classic ramp's 1 there guarantees. Look value.
 */
export const FAR_TRANSMITTANCE = 0.01;

/** The seeded layers' sun weight and anisotropy (look values; fog.md: forward scattering, `g` 0.4 to 0.9). */
// 0.25 (T-455 attempt 2): with the zero-mean lobe below, the fog toward a low coloured sun stays near the mission's fog
// colour (swamp's blue `Sun.color` (0.45, 0.4, 1) at elevation 170 turned 0.5 into a pale lavender ground mist).
const SEED_SUN = { anisotropy: 0.6, sunWeight: 0.25 } as const;

/**
 * The seeded volume layer's height falloff at its floor and ceiling, per metre: an edge soft over about half a metre.
 * The original's fog volumes have hard edges (a ray hazes only over its length inside the band, `sceneState.cc:784-789`).
 * 0.25 (T-455) left 47% of the density 3 m above the ceiling, so on swamp (volume 10 to 41 m, visible distance 15 m)
 * a bot standing on the 40.75 m shore saw its own feet through about 40% fog where the original shows about 5%: the
 * pale lavender veil (T-467, `docs/modern-rendering/reference-frame.md` "Look calibration").
 */
// spec: docs/modern-rendering/fog.md#where-it-lives
const VOLUME_EDGE_FALLOFF = 2;

/** The map look's fog values the seed reads (`modern-look.ts` `MapLook.fog`). */
export type FogLookValues = Readonly<{
  saturation: number;
  valleyDensity: number;
  valleyDepth: number;
  valleyFalloff: number;
  valleyStart: number;
  volumeDensity: number;
}>;

/** A linear colour pushed from its Rec. 709 luminance by `amount` (held at 0); 1 is the colour itself. */
const saturated = (colour: Rgb, amount: number): Rgb => {
  if (amount === 1) return colour;

  const grey = 0.2126 * colour[0] + 0.7152 * colour[1] + 0.0722 * colour[2];

  return [
    Math.max(0, grey + (colour[0] - grey) * amount),
    Math.max(0, grey + (colour[1] - grey) * amount),
    Math.max(0, grey + (colour[2] - grey) * amount)
  ];
};

/** sRGB-encoded to linear, one channel. */
export const srgbToLinear = (value: number) =>
  value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;

/** Linear to sRGB-encoded, one channel. */
export const linearToSrgb = (value: number) =>
  value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;

/** An encoded colour as linear. */
const linearOf = (color: Rgb): Rgb => [
  srgbToLinear(color[0]),
  srgbToLinear(color[1]),
  srgbToLinear(color[2])
];

/**
 * The underwater medium (fog.md "Underwater"): the reference's frame14486 layer 3 (`capture-fog-volumetrics-underwater.md`
 * section 5): density 1.5e-2, ambient (0.014, 0.134, 0.231), sun colour (0.16, 0.35, 0.47) at weight 3, anisotropy 0.6,
 * growth x(1 + 10 r / 5000) written in metres for the map's range, height above the camera with falloff 0.01. Look values.
 */
// spec: docs/modern-rendering/fog.md#underwater
export const underwaterLayers = (range: number): readonly FogLayer[] => [
  {
    ambient: [0.014, 0.134, 0.231],
    anisotropy: 0.6,
    ceiling: 0,
    ceilingFalloff: 0.01,
    density: 0.015,
    floor: 0,
    floorFalloff: 0,
    growth: (10 * range) / 5000,
    relativeToCamera: true,
    start: 0,
    sunTint: [0.16, 0.35, 0.47],
    sunWeight: 3
  }
];

/**
 * The default layer list of a map, from its mission's `Sky` (fog.md "Where it lives"; time-of-day-weather.md 4.6):
 *
 * - a **distance layer** in the mission's `fogColor`, starting at its fog distance (or the dev `fogStart`), dense enough
 *   to leave {@link FAR_TRANSMITTANCE} at the visible distance, with no height terms (the Classic fog has none);
 * - one **volume layer** per live fog volume (percentage above 0 and a visible distance), floor and ceiling at its
 *   minimum and maximum height, density `1 / visibleDistance x percentage` (`sceneState.cc:784-789`, `visFactor` 1 as
 *   `world-fog-volumes.ts` reads it), in the mission's `fogColor`: the original never draws a volume's own colour
 *   (`world-fog-volumes.ts` `FOG_VOLUME_COLOUR_USED`, `bin:0x5e00f0`), so the `fogVolumeColor` RGB and its garbage
 *   alpha are not read at all. A storm volume at percentage 0 adds nothing (world_1, iceland).
 */
// spec: docs/modern-rendering/fog.md#where-it-lives
export const seedFogLook = (
  sky: FogSeedSky,
  options: Readonly<{
    fogStart?: number;
    /** The map's Modern look (T-467, `modern-look.ts` `MapLook.fog`); absent: the mission's fog alone. */
    look?: Readonly<FogLookValues>;
    skyAffect?: number;
  }> = {}
): FogLook => {
  const ambient = saturated(
    linearOf(sky.fogColor),
    options.look?.saturation ?? 1
  );
  const start = options.fogStart ?? sky.fogDistance;
  const span = Math.max(sky.visibleDistance - start, 1);
  const distance: FogLayer = {
    ambient,
    ...SEED_SUN,
    ceiling: 0,
    ceilingFalloff: 0,
    density: -Math.log(FAR_TRANSMITTANCE) / span,
    floor: 0,
    floorFalloff: 0,
    growth: 0,
    relativeToCamera: false,
    start,
    sunTint: [1, 1, 1]
  };
  const volumes = (sky.fogVolumes ?? [])
    .filter((volume) => volume.percentage > 0 && volume.visibleDistance > 0)
    .map((volume): FogLayer => ({
      ambient,
      ...SEED_SUN,
      ceiling: volume.maxHeight,
      ceilingFalloff: VOLUME_EDGE_FALLOFF,
      density:
        (1 / volume.visibleDistance) *
        volume.percentage *
        (options.look?.volumeDensity ?? 1),
      floor: volume.minHeight,
      floorFalloff: VOLUME_EDGE_FALLOFF,
      growth: 0,
      relativeToCamera: false,
      start: 0,
      sunTint: [1, 1, 1]
    }));

  // T-467: the valley haze, the owner's "thicker and coloured where it adds depth": a layer of the fog's colour that
  // starts beyond a typical shot and lies below the eye (heights from the camera), so the playfield stays clear and the
  // far valleys and the terrain under the horizon fill with the map's colour.
  const look = options.look;
  const valley: FogLayer[] =
    look === undefined || look.valleyDensity <= 0
      ? []
      : [
          {
            ambient,
            ...SEED_SUN,
            ceiling: -look.valleyDepth,
            ceilingFalloff: look.valleyFalloff,
            density: look.valleyDensity,
            floor: 0,
            floorFalloff: 0,
            growth: 0,
            relativeToCamera: true,
            start: look.valleyStart,
            sunTint: [1, 1, 1]
          }
        ];

  return {
    layers: [distance, ...volumes, ...valley].slice(0, MAX_FOG_LAYERS),
    range: sky.visibleDistance,
    skyAffect: options.skyAffect ?? 0.35,
    underwater: underwaterLayers(sky.visibleDistance)
  };
};

/** Henyey-Greenstein phase, `( 1 - g^2 ) / ( 4 pi ( 1 + g^2 - 2 g mu )^1.5 )` (fog.md "Phase"). */
// spec: docs/modern-rendering/fog.md#one-layer
export const henyeyGreenstein = (mu: number, g: number) => {
  const g2 = g * g;

  return (1 - g2) / (4 * Math.PI * (1 + g2 - 2 * g * mu) ** 1.5);
};

/** The exponent of a layer's height terms at height `h` (`<= 0`): `min( 0, a ( h - floor ) ) + min( 0, -c ( h - ceiling ) )`. */
const heightExponent = (
  layer: FogLayer,
  h: number,
  floor: number,
  ceiling: number
) =>
  Math.min(0, layer.floorFalloff * (h - floor)) +
  Math.min(0, -layer.ceilingFalloff * (h - ceiling));

/**
 * Below this `|k L|` a piece integrates by the second-order expansion of `exp( k u )` (error about `( k L )^3 / 24`):
 * above it the closed form's terms would cancel in float32.
 */
export const SMALL_EXPONENT = 0.05;

/**
 * `integral p..q of ( alpha + beta r ) x exp( E( r ) ) dr` for `E` linear in `r` with `E( p ) = ep`, `E( q ) = eq`, both
 * `<= 0` (so no exponential exceeds 1). The TSL closed form is written to the same formula.
 */
export const integrateLinearExp = (
  alpha: number,
  beta: number,
  p: number,
  q: number,
  ep: number,
  eq: number
) => {
  const length = q - p;

  if (length <= 0) return 0;

  const k = (eq - ep) / length;
  const a = alpha + beta * p;

  if (Math.abs(k * length) < SMALL_EXPONENT) {
    // e^{ku} ~ 1 + k u + ( k u )^2 / 2 over the piece.
    const l2 = length * length;

    return (
      Math.exp(ep) *
      (a * length +
        ((a * k + beta) * l2) / 2 +
        ((beta * k + (a * k * k) / 2) * l2 * length) / 3 +
        (beta * k * k * l2 * l2) / 8)
    );
  }

  const atQ = Math.exp(eq) * ((a + beta * length) / k - beta / (k * k));
  const atP = Math.exp(ep) * (a / k - beta / (k * k));

  return atQ - atP;
};

/** The layer's floor and ceiling for a camera at `o` (relative layers move with it). */
const heightsOf = (layer: FogLayer, o: Vec3) => {
  const lift = layer.relativeToCamera ? o[1] : 0;

  return { ceiling: layer.ceiling + lift, floor: layer.floor + lift };
};

/** Clamps `value` into `[low, high]`. */
const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));

/** Below this `|d.y|` a ray is horizontal: no height breakpoint lies on it (fog.md "Pitfalls": the `abs( d.y )` limit). */
export const HORIZONTAL_DY = 1e-6;

/**
 * One layer's optical depth from `o` along unit `d` for `t` metres, in closed form (fog.md "Per-fragment evaluation",
 * 1): the ray is cut where it crosses the floor and the ceiling heights, each piece's height exponent is linear in `r`,
 * and each piece times the linear growth term integrates exactly ({@link integrateLinearExp}).
 */
// spec: docs/modern-rendering/fog.md#per-fragment-evaluation-low-medium-and-beyond-the-volume
export const layerDepth = (
  layer: FogLayer,
  o: Vec3,
  d: Vec3,
  t: number,
  range: number
) => {
  const r0 = Math.max(layer.start, 0);
  const r1 = t;

  if (r1 <= r0 || layer.density <= 0) return 0;

  const { ceiling, floor } = heightsOf(layer, o);
  const dy =
    Math.abs(d[1]) < HORIZONTAL_DY
      ? d[1] < 0
        ? -HORIZONTAL_DY
        : HORIZONTAL_DY
      : d[1];
  const atFloor = clamp((floor - o[1]) / dy, r0, r1);
  const atCeiling = clamp((ceiling - o[1]) / dy, r0, r1);
  const b1 = Math.min(atFloor, atCeiling);
  const b2 = Math.max(atFloor, atCeiling);
  const alpha = layer.density;
  const beta = (layer.density * layer.growth) / Math.max(range, 1e-3);
  /** The exponent at distance `r`. */
  const exponent = (r: number) =>
    heightExponent(layer, o[1] + r * d[1], floor, ceiling);

  return (
    integrateLinearExp(alpha, beta, r0, b1, exponent(r0), exponent(b1)) +
    integrateLinearExp(alpha, beta, b1, b2, exponent(b1), exponent(b2)) +
    integrateLinearExp(alpha, beta, b2, r1, exponent(b2), exponent(r1))
  );
};

/** A layer's extinction at distance `r` along the ray, height `h` (the march's per-step density). */
export const layerSigma = (
  layer: FogLayer,
  o: Vec3,
  r: number,
  h: number,
  range: number
) => {
  if (r < layer.start) return 0;

  const { ceiling, floor } = heightsOf(layer, o);

  return (
    layer.density *
    (1 + (layer.growth * r) / Math.max(range, 1e-3)) *
    Math.exp(heightExponent(layer, h, floor, ceiling))
  );
};

/** The sun the in-scatter reads: the direction toward it (unit, scene axes) and its light colour (linear). */
export type FogSun = Readonly<{ color: Rgb; direction: Vec3 }>;

/** The isotropic phase, `1 / ( 4 pi )`: the sphere mean of every Henyey-Greenstein lobe. */
export const ISOTROPIC_PHASE = 1 / (4 * Math.PI);

/**
 * A layer's in-scatter colour for a ray whose cosine to the sun is `mu`: the ambient (the mission's fog colour, the
 * anchor) plus the sun lobe's departure from its sphere mean, `phase( mu, g ) - 1 / ( 4 pi )`, never below 0. The lobe
 * averages to nothing over the sky, so the seeded fog keeps the mission's colour on average and only glows toward the
 * sun and dims away from it (T-455 attempt 2: an added lobe lifted swamp's fog far above its `fogColor`).
 */
// spec: docs/modern-rendering/fog.md#one-layer
export const layerColour = (layer: FogLayer, sun: FogSun, mu: number): Rgb => {
  const lobe =
    layer.sunWeight *
    (henyeyGreenstein(mu, layer.anisotropy) - ISOTROPIC_PHASE);

  return [
    Math.max(0, layer.ambient[0] + layer.sunTint[0] * sun.color[0] * lobe),
    Math.max(0, layer.ambient[1] + layer.sunTint[1] * sun.color[1] * lobe),
    Math.max(0, layer.ambient[2] + layer.sunTint[2] * sun.color[2] * lobe)
  ];
};

/**
 * How much of the layer fog the sky takes along a unit ray (`dy` its height component): all of it at and below the
 * horizon, easing to `skyAffect` at `dy = horizonBlend` and above, so the fogged ground and the sky just above the
 * horizon are the same fog and the painted sky stays above it (fog.md "Sky").
 */
// spec: docs/modern-rendering/fog.md#applying-it
export const skyFogWeight = (
  dy: number,
  skyAffect: number,
  horizonBlend: number
) => {
  const x = Math.min(1, Math.max(0, dy / Math.max(horizonBlend, 1e-3)));
  const s = x * x * (3 - 2 * x);

  return 1 + (skyAffect - 1) * s;
};

/** What an evaluator gives for one ray: `final = surface x transmittance + inscatter`. */
export type FogSample = Readonly<{ inscatter: Rgb; transmittance: number }>;

/** The cosine between a unit view ray and the sun. */
const muOf = (d: Vec3, sun: FogSun) =>
  d[0] * sun.direction[0] + d[1] * sun.direction[1] + d[2] * sun.direction[2];

/**
 * The closed-form evaluator (`low`): every layer's optical depth in closed form; the in-scatter is each layer's colour
 * weighted by its share of the depth, times `1 - T` (fog.md: exact when the colours do not vary along the ray, which
 * holds per layer without shadows).
 */
// spec: docs/modern-rendering/fog.md#per-fragment-evaluation-low-medium-and-beyond-the-volume
export const evaluateClosedForm = (
  layers: readonly FogLayer[],
  o: Vec3,
  d: Vec3,
  t: number,
  range: number,
  sun: FogSun
): FogSample => {
  const mu = muOf(d, sun);
  let depth = 0;
  let red = 0;
  let green = 0;
  let blue = 0;

  for (const layer of layers) {
    const tau = layerDepth(layer, o, d, t, range);
    const colour = layerColour(layer, sun, mu);

    depth += tau;
    red += tau * colour[0];
    green += tau * colour[1];
    blue += tau * colour[2];
  }

  const transmittance = Math.exp(-depth);
  const share = depth > 0 ? (1 - transmittance) / depth : 0;

  return {
    inscatter: [red * share, green * share, blue * share],
    transmittance
  };
};

/**
 * The march evaluator (`medium`): `steps` equal segments from the camera to the surface; per segment every layer's
 * extinction at the segment's middle (times the share of the segment past the layer's start), and the per-step closed
 * form for the in-scatter (`hillaire-2015`; raymarching.md rule 5). Any layer shape; the same sums as the TSL march.
 */
// spec: docs/modern-rendering/fog.md#per-fragment-evaluation-low-medium-and-beyond-the-volume
export const evaluateMarch = (
  layers: readonly FogLayer[],
  o: Vec3,
  d: Vec3,
  t: number,
  range: number,
  sun: FogSun,
  steps: number
): FogSample => {
  const mu = muOf(d, sun);
  const length = t / steps;
  let transmittance = 1;
  let red = 0;
  let green = 0;
  let blue = 0;

  for (let index = 0; index < steps; index += 1) {
    const p = index * length;
    const mid = p + length / 2;
    const h = o[1] + mid * d[1];
    let sigma = 0;
    let sourceRed = 0;
    let sourceGreen = 0;
    let sourceBlue = 0;

    for (const layer of layers) {
      // The share of the segment past the layer's start: the hard start costs no step.
      const covered = clamp((p + length - layer.start) / length, 0, 1);
      const s =
        covered === 0
          ? 0
          : covered * layerSigma({ ...layer, start: 0 }, o, mid, h, range);
      const colour = layerColour(layer, sun, mu);

      sigma += s;
      sourceRed += s * colour[0];
      sourceGreen += s * colour[1];
      sourceBlue += s * colour[2];
    }

    const segment = Math.exp(-sigma * length);
    // integral over the segment of T x S = T x S x ( 1 - segment ) / sigma; S x length when sigma is 0.
    const factor =
      sigma > 1e-9
        ? (transmittance * (1 - segment)) / sigma
        : transmittance * length;

    red += factor * sourceRed;
    green += factor * sourceGreen;
    blue += factor * sourceBlue;
    transmittance *= segment;
  }

  return { inscatter: [red, green, blue], transmittance };
};

/** A layer's optical depth by midpoint sums over `steps` (the fine numeric reference of the closed form's test). */
export const referenceDepth = (
  layer: FogLayer,
  o: Vec3,
  d: Vec3,
  t: number,
  range: number,
  steps = 4096
) => {
  const length = t / steps;
  let depth = 0;

  for (let index = 0; index < steps; index += 1) {
    const p = index * length;
    const covered = clamp((p + length - layer.start) / length, 0, 1);

    if (covered > 0) {
      const mid = Math.max(p + length / 2, layer.start);

      depth +=
        covered *
        length *
        layerSigma({ ...layer, start: 0 }, o, mid, o[1] + mid * d[1], range);
    }
  }

  return depth;
};

/** The fog's look at one surface colour: `c x T + L` for opaque and alpha blending, per channel. */
export const foggedColour = (surface: Rgb, sample: FogSample): Rgb => [
  surface[0] * sample.transmittance + sample.inscatter[0],
  surface[1] * sample.transmittance + sample.inscatter[1],
  surface[2] * sample.transmittance + sample.inscatter[2]
];

/** The evaluators a level can ask for; `volume` is the froxel fog volume (T-462). */
export type FogEvaluatorId = 'classic' | 'closed-form' | 'march' | 'volume';

/** What the fog feature builds for a resolved settings mix. */
export type FogSetup = Readonly<{
  /**
   * The evaluator asked of the fog node: `volume` reads the fog volume the volumetrics built (T-462); the fog feature
   * draws the march when none is built (a device without compute).
   */
  evaluator: 'classic' | 'closed-form' | 'march' | 'volume';
  /** Layers evaluated (the level's cap; the map may define fewer). */
  maxLayers: number;
  model: 'layers' | 'original';
  /** The evaluator the level asked for, reported beside the one drawn. */
  requested: FogEvaluatorId;
}>;

/** The Classic fog: the original's model, nothing Modern built. */
export const CLASSIC_FOG: FogSetup = {
  evaluator: 'classic',
  maxLayers: 0,
  model: 'original',
  requested: 'classic'
};

/** Reads the fog setup from a resolver's parameters (`fog.model`, `fog.evaluator`, `fog.maxLayers`; quality-tiers.md). */
// spec: docs/modern-rendering/fog.md#the-modern-fog-as-built
export const fogSetupOf = (
  params: Readonly<Record<string, unknown>>
): FogSetup => {
  if (params['fog.model'] !== 'layers') return CLASSIC_FOG;

  const asked = params['fog.evaluator'];
  const requested: FogEvaluatorId =
    asked === 'closed-form' || asked === 'march' || asked === 'volume'
      ? asked
      : 'closed-form';
  const cap = params['fog.maxLayers'];

  return {
    // `high` and `ultra` read the fog volume (T-462); the feature falls back to the march when none is built.
    evaluator: requested,
    maxLayers:
      typeof cap === 'number' && cap >= 1
        ? Math.min(MAX_FOG_LAYERS, Math.floor(cap))
        : 1,
    model: 'layers',
    requested
  };
};

/** Whether two setups draw the same fog. */
export const sameFog = (left: FogSetup, right: FogSetup) =>
  left.model === right.model &&
  left.evaluator === right.evaluator &&
  left.maxLayers === right.maxLayers &&
  left.requested === right.requested;

/**
 * The `fog` levers' Modern part (sky-look.ts): each an identity at its default, so a reset is the seeded look. They
 * apply to the map's layers; the underwater list has its own density scale.
 */
export type FogLayerTuning = Readonly<{
  /** Henyey-Greenstein `g` of every map layer (the seeds' 0.6 by default). */
  anisotropy: number;
  /** The distance layer's ceiling height, metres (scene Y), with {@link ceilingFalloff}. */
  ceiling: number;
  /** The distance layer's ceiling falloff per metre; 0 (the seed) keeps it height-free like the Classic fog. */
  ceilingFalloff: number;
  /** Scales every map layer's density. */
  densityScale: number;
  /** The sky ray height (sine of its elevation) over which the sky's fog eases from all of it to `skyAffect`. */
  horizonBlend: number;
  /** The march's steps (`medium` and the volume's fallback), 4 to 16. */
  marchSteps: number;
  /** Fog over the skybox above the horizon band, 0 to 1. */
  skyAffect: number;
  /** Scales every map layer's sun weight. */
  sunWeightScale: number;
  /** Scales the underwater medium's density. */
  underwaterDensityScale: number;
}>;

/** The tuning that leaves the seeded look as it is. */
export const IDENTITY_TUNING: FogLayerTuning = {
  anisotropy: 0.6,
  ceiling: 0,
  ceilingFalloff: 0,
  densityScale: 1,
  horizonBlend: 0.2,
  marchSteps: 12,
  skyAffect: 0.35,
  sunWeightScale: 1,
  underwaterDensityScale: 1
};

/** Applies the levers to a seeded look (not per frame: on a lever write or a reseed). */
// spec: docs/modern-rendering/fog.md#the-modern-fog-as-built
export const tuneFogLook = (
  look: FogLook,
  tuning: FogLayerTuning
): FogLook => ({
  layers: look.layers.map((layer, index) => ({
    ...layer,
    anisotropy: tuning.anisotropy,
    density: layer.density * tuning.densityScale,
    sunWeight: layer.sunWeight * tuning.sunWeightScale,
    ...(index === 0 && tuning.ceilingFalloff > 0
      ? { ceiling: tuning.ceiling, ceilingFalloff: tuning.ceilingFalloff }
      : {})
  })),
  range: look.range,
  skyAffect: tuning.skyAffect,
  underwater: look.underwater.map((layer) => ({
    ...layer,
    density: layer.density * tuning.underwaterDensityScale
  }))
});

/**
 * The sky-to-fog hook (T-460, time-of-day-weather.md 1.5): every above-water layer's base colour (`ambient`) times the
 * sky's horizon tint, so the fog follows a lever-moved sun's sky. A tint of exactly 1 returns the look unchanged (the
 * mission's own elevation, every default frame); the underwater medium never follows the sky.
 */
// spec: docs/modern-rendering/time-of-day-weather.md#15-fog-follows-the-sky-anchored-to-the-mission
export const tintFogLook = (look: FogLook, tint: Rgb): FogLook =>
  tint[0] === 1 && tint[1] === 1 && tint[2] === 1
    ? look
    : {
        ...look,
        layers: look.layers.map((layer) => ({
          ...layer,
          ambient: [
            layer.ambient[0] * tint[0],
            layer.ambient[1] * tint[1],
            layer.ambient[2] * tint[2]
          ] as const
        }))
      };
