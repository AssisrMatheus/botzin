// The Modern clouds' pure functions (T-460; clouds.md, "Shared parts"): the tiling lattice noise and the cloud column
// the bake writes, the CPU reference of the bake's sun march, the phase and scattering terms, the wind's easing and
// two-phase evolution, the fog bans' profile, the shell intersection, the High map's hemi-octahedral mapping and the
// Ultra Bayer order. The TSL nodes (`clouds-nodes.ts`) mirror these, and the Bun tests hold the two to the same values.
// No three.js here: these run under Bun's test runner. The look values are the spec's, not the original's (the original
// draws no cloud layer on these maps: `research/sky-water.md`, "Sky").
// spec: docs/modern-rendering/clouds.md#3-the-cloud-map

/** The pcg3d integer constants (Jarzynski and Olano, JCGT 9(3) 2020, p. 32). */
const PCG_MUL = 1_664_525;
const PCG_ADD = 1_013_904_223;

/** pcg3d: u32 wrap-around arithmetic on three lanes, as WGSL `u32` does. */
// spec: docs/modern-rendering/clouds.md#3-the-cloud-map
export const pcg3d = (x: number, y: number, z: number) => {
  let a = (Math.imul(x >>> 0, PCG_MUL) + PCG_ADD) >>> 0;
  let b = (Math.imul(y >>> 0, PCG_MUL) + PCG_ADD) >>> 0;
  let c = (Math.imul(z >>> 0, PCG_MUL) + PCG_ADD) >>> 0;

  a = (a + Math.imul(b, c)) >>> 0;
  b = (b + Math.imul(c, a)) >>> 0;
  c = (c + Math.imul(a, b)) >>> 0;
  a = (a ^ (a >>> 16)) >>> 0;
  b = (b ^ (b >>> 16)) >>> 0;
  c = (c ^ (c >>> 16)) >>> 0;
  a = (a + Math.imul(b, c)) >>> 0;
  b = (b + Math.imul(c, a)) >>> 0;
  c = (c + Math.imul(a, b)) >>> 0;

  return [a, b, c] as const;
};

/** A u32 to [-1, 1) through its top 24 bits, exact in f32 on both sides. */
const signedUnit = (h: number) => (h >>> 8) / 8_388_608 - 1;

/** Euclidean modulo (WGSL `%` truncates toward zero; the shader uses the same two-step form). */
export const wrap = (value: number, period: number) =>
  ((value % period) + period) % period;

/** The lattice gradient at integer cell (i, j) of a grid that repeats every `period` cells. */
export const gradient = (
  i: number,
  j: number,
  period: number,
  seed: number
) => {
  const [hx, hy] = pcg3d(wrap(i, period), wrap(j, period), seed);

  return [signedUnit(hx), signedUnit(hy)] as const;
};

/** Quintic fade, 6t^5 - 15t^4 + 10t^3. */
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** 2D gradient noise with period `period` cells, about [-1, 1]. */
// spec: docs/modern-rendering/clouds.md#3-the-cloud-map
export const tilingNoise = (
  x: number,
  y: number,
  period: number,
  seed: number
) => {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const fx = x - i;
  const fy = y - j;
  /** One corner's contribution. */
  const corner = (di: number, dj: number) => {
    const [gx, gy] = gradient(i + di, j + dj, period, seed);

    return gx * (fx - di) + gy * (fy - dj);
  };
  const u = fade(fx);
  const v = fade(fy);
  const bottom = corner(0, 0) + (corner(1, 0) - corner(0, 0)) * u;
  const top = corner(0, 1) + (corner(1, 1) - corner(0, 1)) * u;

  return bottom + (top - bottom) * v;
};

/** The bake's shape constants; `coverage` is the lever, the rest are fixed per build. */
export type CloudShape = {
  /** Noise cells across one tile at the first octave (4). */
  readonly cells: number;
  readonly coverage: number;
  /** Octaves (5); frequency doubles, amplitude halves. */
  readonly octaves: number;
  readonly seed: number;
  /** Cells across the tile of the coverage field (2). */
  readonly weatherCells: number;
};

/** The shape every map's bake uses: 4 cells, 5 octaves, a 2-cell coverage field (clouds.md section 3). */
export const CLOUD_SHAPE: Omit<CloudShape, 'coverage'> = {
  cells: 4,
  octaves: 5,
  seed: 7,
  weatherCells: 2
};

/** Clamps to [0, 1]. */
export const saturate = (x: number) => Math.min(1, Math.max(0, x));

/** Density (R) and thickness fraction (G) at tile coordinates (u, v): Schneider's remap over a tiling fbm. */
// spec: docs/modern-rendering/clouds.md#3-the-cloud-map
export const cloudColumn = (u: number, v: number, shape: CloudShape) => {
  let sum = 0;
  let amplitude = 0.5;
  let norm = 0;

  for (let octave = 0; octave < shape.octaves; octave += 1) {
    const cells = shape.cells * 2 ** octave;

    sum +=
      amplitude * tilingNoise(u * cells, v * cells, cells, shape.seed + octave);
    norm += amplitude;
    amplitude *= 0.5;
  }

  const field = 0.5 + 0.5 * (sum / norm) * 1.6;
  const weather =
    0.5 +
    0.5 *
      tilingNoise(
        u * shape.weatherCells,
        v * shape.weatherCells,
        shape.weatherCells,
        shape.seed + 97
      );
  const local = saturate(shape.coverage + (weather - 0.5) * 0.5);
  // Schneider's remap( field, 1 - local, 1, 0, 1 ), written as the shader writes it.
  const density = saturate((field - (1 - local)) / Math.max(local, 1e-4));

  return { density, thickness: Math.sqrt(density) };
};

/** A square RGBA float map, row-major, tiling. */
export type CloudMap = { readonly data: Float32Array; readonly size: number };

/** Bakes R and G of a `size`² map on the CPU (the test's reference for the GPU shape pass). */
export const bakeShape = (size: number, shape: CloudShape): CloudMap => {
  const data = new Float32Array(size * size * 4);

  for (let j = 0; j < size; j += 1) {
    for (let i = 0; i < size; i += 1) {
      const column = cloudColumn((i + 0.5) / size, (j + 0.5) / size, shape);
      const at = (j * size + i) * 4;

      data[at] = column.density;
      data[at + 1] = column.thickness;
    }
  }

  return { data, size };
};

/** Bilinear, wrapped read of one channel at (u, v); texel centres at (i + 0.5) / size, as the GPU sampler. */
export const sampleChannel = (
  map: CloudMap,
  u: number,
  v: number,
  channel: number
) => {
  const x = u * map.size - 0.5;
  const y = v * map.size - 0.5;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = x - x0;
  const ty = y - y0;
  /** One wrapped texel. */
  const at = (i: number, j: number) =>
    map.data[
      (wrap(j, map.size) * map.size + wrap(i, map.size)) * 4 + channel
    ] ?? 0;
  const bottom = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * tx;
  const top = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * tx;

  return bottom + (top - bottom) * ty;
};

/** What the sun bake needs. */
export type SunBake = {
  /** Extinction per metre at density 1: `clouds.density` x 0.01. */
  readonly sigma: number;
  /** 32 in the bake. */
  readonly steps: number;
  /** `clouds.thickness`, metres. */
  readonly thicknessMetres: number;
  readonly tileMetres: number;
  /** Unit vector toward the sun, scene axes; y below 0 for a sun below the horizontal (time-of-day-weather.md 2.2). */
  readonly toSun: readonly [number, number, number];
};

/** The sun march's step count in the bake. */
export const SUN_BAKE_STEPS = 32;

/** The shallowest sun the bake marches toward: below it the path is clamped (a horizontal sun never leaves the layer). */
export const MIN_SUN_SINE = 0.02;

/** B and A of one texel: the optical depth toward the sun from mid-column, and the ambient transmittance above. */
// spec: docs/modern-rendering/clouds.md#3-the-cloud-map
export const sunOpticalDepth = (
  map: CloudMap,
  u: number,
  v: number,
  bake: SunBake
) => {
  const [lx, rawLy, lz] = bake.toSun;
  // A sun at the horizontal would march forever: the bake clamps |l.y| (the shader does the same).
  const ly =
    rawLy >= 0 ? Math.max(rawLy, MIN_SUN_SINE) : Math.min(rawLy, -MIN_SUN_SINE);
  const horizontal = Math.hypot(lx, lz);
  const dirU = horizontal > 0 ? lx / horizontal : 0;
  const dirV = horizontal > 0 ? lz / horizontal : 0;
  const start = sampleChannel(map, u, v, 1) * bake.thicknessMetres * 0.5;
  // The ray leaves the layer when it rises above the thickest column or, for a sun below the horizontal, falls below
  // the base (time-of-day-weather.md 2.2).
  const pathLength = (ly >= 0 ? bake.thicknessMetres - start : -start) / ly;
  const ds = pathLength / bake.steps;
  let depth = 0;

  for (let step = 0; step < bake.steps; step += 1) {
    const s = (step + 0.5) * ds;
    const height = start + s * ly;
    const metres = s * horizontal;
    const su = u + (dirU * metres) / bake.tileMetres;
    const sv = v + (dirV * metres) / bake.tileMetres;
    const top = sampleChannel(map, su, sv, 1) * bake.thicknessMetres;
    // A soft edge one twentieth of the layer deep: a hard in/out test converges slowly with the step count.
    const inside = saturate((top - height) / (0.05 * bake.thicknessMetres));

    depth += bake.sigma * sampleChannel(map, su, sv, 0) * inside * ds;
  }

  const above = Math.max(
    0,
    sampleChannel(map, u, v, 1) * bake.thicknessMetres - start
  );
  const ambient = Math.exp(-bake.sigma * sampleChannel(map, u, v, 0) * above);

  return { ambient, depth };
};

/** Henyey-Greenstein, normalised so an isotropic medium gives 1; the base is clamped for half precision. */
// spec: docs/modern-rendering/clouds.md#4-lighting
export const henyeyGreenstein = (cosTheta: number, g: number) =>
  (1 - g * g) / Math.max(1 + g * g - 2 * g * cosTheta, 1e-4) ** 1.5;

/** Two lobes (hillaire-2016 Eq. 18). */
export const dualLobe = (cosTheta: number, g0: number, g1: number, w: number) =>
  henyeyGreenstein(cosTheta, g0) * (1 - w) + henyeyGreenstein(cosTheta, g1) * w;

/** The phase's three levers. */
export type Phase = {
  readonly g0: number;
  readonly g1: number;
  readonly w: number;
};

/** Sun light through optical depth `depth` with `octaves` octaves, a = b = c = 1/2 (wrenninge-2013). */
// spec: docs/modern-rendering/clouds.md#4-lighting
export const sunScatter = (
  depth: number,
  cosTheta: number,
  phase: Phase,
  octaves: number
) => {
  let sum = 0;

  for (let i = 0; i < octaves; i += 1) {
    const k = 0.5 ** i;

    sum +=
      k *
      dualLobe(cosTheta, phase.g0 * k, phase.g1 * k, phase.w) *
      Math.exp(-k * Math.min(depth, 64));
  }

  return sum;
};

/** Powder: edges darken only when looking away from the sun (`three-pr-35438`). */
export const powder = (viewDepth: number, cosTheta: number) => {
  const dark = 1 - 0.36 * Math.exp(-1.3 * viewDepth);

  return dark + (1 - dark) * Math.max(0, cosTheta);
};

/** Energy-conserving step (hillaire-2016 Eq. 17); 8 and 64 steps agree to 5 digits on a constant medium. */
// spec: docs/modern-rendering/clouds.md#4-lighting
export const integrateStep = (
  state: { light: number; transmittance: number },
  source: number,
  sigma: number,
  ds: number
) => {
  const s = Math.max(sigma, 1e-6);
  const stepT = Math.exp(-s * ds);

  state.light += state.transmittance * ((source - source * stepT) / s);
  state.transmittance *= stepT;
};

/** A drift: angle in radians (scene XZ, atan2(z, x)) and speed in metres per second. */
export type Drift = { angle: number; speed: number };

/** Eases the drift toward the gameplay wind, angle and speed separately; `ease` in seconds. Writes into `out`. */
// spec: docs/modern-rendering/clouds.md#5-wind-and-evolution
export const easeWindInto = (
  current: Readonly<Drift>,
  target: Readonly<Drift>,
  ease: number,
  seconds: number,
  out: Drift
) => {
  const k = 1 - Math.exp(-seconds / Math.max(ease, 1e-3));
  // Shortest signed arc, -pi to pi.
  const turn = Math.atan2(
    Math.sin(target.angle - current.angle),
    Math.cos(target.angle - current.angle)
  );
  // With wind off the target speed is 0; keep the old angle so the clouds slow down instead of turning.
  const angle = target.speed === 0 ? current.angle : current.angle + turn * k;

  out.speed = current.speed + (target.speed - current.speed) * k;
  out.angle = angle;

  return out;
};

/** The gameplay wind (Torque axes: x right, y forward) as a drift on the scene XZ plane, scaled to m/s. */
// spec: docs/modern-rendering/clouds.md#1-the-cloud-description
export const windTargetInto = (
  windX: number,
  windY: number,
  windSpeed: number,
  windScale: number,
  out: Drift
) => {
  // Scene XZ of a Torque (x, y) is (x, -y).
  const length = Math.hypot(windX, windY);

  out.angle = length > 0 ? Math.atan2(-windY, windX) : out.angle;
  out.speed = length > 0 ? windSpeed * windScale : 0;

  return out;
};

/** Two-phase weights at `seconds`; a read's jump offset is a hash of its cycle number (vlachos-2010). */
// spec: docs/modern-rendering/clouds.md#5-wind-and-evolution
export const twoPhase = (seconds: number, period: number) =>
  twoPhaseInto(seconds, period, {
    cycleA: 0,
    cycleB: 0,
    weightA: 0,
    weightB: 0
  });

/** The two phases' state, written in place by {@link twoPhaseInto}. */
export type TwoPhase = {
  cycleA: number;
  cycleB: number;
  weightA: number;
  weightB: number;
};

/** {@link twoPhase} into `out` (the frame path: nothing allocated, T-466); the same numbers. */
export const twoPhaseInto = (
  seconds: number,
  period: number,
  out: TwoPhase
) => {
  const phaseA = wrap(seconds / period, 1);
  const weightA = 1 - Math.abs(2 * phaseA - 1);

  out.cycleA = Math.floor(seconds / period);
  out.cycleB = Math.floor(seconds / period + 0.5);
  out.weightA = weightA;
  out.weightB = 1 - weightA;

  return out;
};

/** A cycle's jump offset in tile units, from the same hash as the bake. */
export const jumpOffset = (cycle: number, lane: number) => {
  const [hx, hy] = pcg3d(cycle >>> 0, lane, 0x51_ed);

  return [(hx >>> 8) / 16_777_216, (hy >>> 8) / 16_777_216] as const;
};

/** The fog bans' heights and alphas the clouds read (`sky-state.ts` `skyBans`). */
export type BanProfile = {
  readonly alphaLower: number;
  readonly alphaUpper: number;
  readonly lower: number;
  readonly upper: number;
};

/** The fog bans' alpha at height `h` on the sky box (sky-state.ts skyBanMesh profile). */
// spec: docs/modern-rendering/clouds.md#6-fog-and-the-horizon
export const banFog = (h: number, bans: BanProfile, sphereHeight: number) => {
  if (h <= bans.lower) return 1;

  if (h <= bans.upper) {
    const t = (h - bans.lower) / Math.max(bans.upper - bans.lower, 1e-6);

    return 1 + (bans.alphaLower - 1) * t;
  }

  const t = Math.min(
    1,
    (h - bans.upper) / Math.max(sphereHeight - bans.upper, 1e-6)
  );

  return bans.alphaLower + (bans.alphaUpper - bans.alphaLower) * t;
};

/** The planet radius the layer's shell curves around, metres (hillaire-2020's Earth). */
export const EARTH_RADIUS = 6_360_000;

/** Distance along a unit ray from height `eyeY` to the flat layer at `layerY`. */
// spec: docs/modern-rendering/clouds.md#low
export const rayPlane = (eyeY: number, dirY: number, layerY: number) =>
  dirY > 0 && layerY > eyeY ? (layerY - eyeY) / dirY : Number.POSITIVE_INFINITY;

/** The same layer as a sphere of radius `radius + layerY` around a centre `radius` below y = 0 (factored form). */
// spec: docs/modern-rendering/clouds.md#low
export const rayShell = (
  eyeY: number,
  dirY: number,
  layerY: number,
  radius: number
) => {
  const r0 = radius + eyeY;
  const r1 = radius + layerY;
  const b = r0 * dirY;
  const disc = b * b - (r0 - r1) * (r0 + r1);

  return disc < 0 ? Number.POSITIVE_INFINITY : -b + Math.sqrt(disc);
};

/** Screen angle a feature moves when the camera moves from `a` to `b` (radians). */
export const parallaxAngle = (
  feature: readonly [number, number, number],
  a: readonly [number, number, number],
  b: readonly [number, number, number]
) => {
  const da = feature.map((value, i) => value - (a[i] ?? 0));
  const db = feature.map((value, i) => value - (b[i] ?? 0));
  const dot = da.reduce((sum, value, i) => sum + value * (db[i] ?? 0), 0);

  return Math.acos(Math.min(1, dot / (Math.hypot(...da) * Math.hypot(...db))));
};

/** A cloud shadow's ground offset from the point under the cloud, along the sun's azimuth. */
// spec: docs/modern-rendering/clouds.md#8-cloud-shadows
export const shadowOffset = (height: number, elevationRadians: number) =>
  height / Math.tan(elevationRadians);

/** Hermite smoothstep. */
export const smoothstep = (e0: number, e1: number, x: number) => {
  const t = saturate((x - e0) / (e1 - e0));

  return t * t * (3 - 2 * t);
};

/** Medium's height profile: rounded bases and tops, zero outside the column. */
// spec: docs/modern-rendering/clouds.md#medium
export const heightProfile = (hf: number, columnTop: number) =>
  smoothstep(0, 0.08, hf) *
  (1 - smoothstep(0.75 * columnTop, Math.max(columnTop, 1e-4), hf));

/** Upper-hemisphere direction to hemi-octahedral [0, 1]^2 (cigolle-2014 octahedral map, folded). */
// spec: docs/modern-rendering/clouds.md#high
export const hemiOctEncode = (x: number, y: number, z: number) => {
  const n = Math.abs(x) + Math.abs(y) + Math.abs(z);
  const px = x / n;
  const pz = z / n;

  // Rotate 45 degrees so the |px| + |pz| <= 1 diamond fills the square.
  return [(px + pz + 1) / 2, (pz - px + 1) / 2] as const;
};

/** The inverse, for the bake: texel centre to direction (y >= 0). */
// spec: docs/modern-rendering/clouds.md#high
export const hemiOctDecode = (u: number, v: number) => {
  const a = u * 2 - 1;
  const b = v * 2 - 1;
  const px = (a - b) / 2;
  const pz = (a + b) / 2;
  const py = 1 - Math.abs(px) - Math.abs(pz);
  const n = Math.hypot(px, py, pz);

  return [px / n, py / n, pz / n] as const;
};

/** The 4x4 Bayer order (Ultra's per-frame interleave; also the ordered jitter of the march starts). */
// spec: docs/modern-rendering/clouds.md#ultra
export const bayer4 = (x: number, y: number) => {
  const table = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

  return table[(y & 3) * 4 + (x & 3)] ?? 0;
};

/**
 * The fraction of the sky straight overhead a cloud covers: the share of a `size`² map's texels whose zenith view
 * alpha, `1 - exp( -sigma x R x G x thickness )` after Low's `smoothstep( 0.05, 0.6, R )` sharpening, is above
 * `threshold`. The feature scene's cover check compares the frame with this (T-460).
 */
// spec: docs/modern-rendering/clouds.md#low
export const coverFraction = (
  shape: CloudShape,
  sigma: number,
  thicknessMetres: number,
  size = 128,
  threshold = 0.5
) => {
  let covered = 0;

  for (let j = 0; j < size; j += 1) {
    for (let i = 0; i < size; i += 1) {
      const column = cloudColumn((i + 0.5) / size, (j + 0.5) / size, shape);
      const density = smoothstep(0.05, 0.6, column.density);
      const alpha =
        1 -
        Math.exp(
          -Math.min(sigma * density * column.thickness * thicknessMetres, 64)
        );

      if (alpha > threshold) covered += 1;
    }
  }

  return covered / (size * size);
};

/**
 * A ground point's cloud transmittance toward the sun on Low and Medium: the column the sun ray crosses at mid-layer,
 * `exp( -sigma x R x G x thickness / l.y )`, faded to 1 as the sun reaches the horizon (clouds.md section 8).
 */
// spec: docs/modern-rendering/clouds.md#8-cloud-shadows
export const groundShadow = (
  density: number,
  thickness: number,
  sigma: number,
  thicknessMetres: number,
  sunSine: number,
  strength: number
) => {
  const transmittance = Math.exp(
    -Math.min(
      (sigma * density * thickness * thicknessMetres) / Math.max(sunSine, 0.05),
      64
    )
  );
  // Fades out below 5 degrees of sun elevation (sin 5 deg = 0.087) and is gone at the horizon.
  const fade = smoothstep(0, 0.087, sunSine);

  return 1 + (transmittance - 1) * strength * fade;
};

/**
 * The High and Ultra slab's expected column density over Low's, for a cloud map cover `c` (`smoothstep( 0.05, 0.6, R )`)
 * (T-517 Part I): the slab erodes the cover by its 3D base noise (`clouds-volume.ts` `slabDensity`, Schneider's remap
 * of `base x profile` from `1 - cover`, then the detail erosion), and its base noise is narrow (5 % to 95 % between
 * 0.71 and 0.84 over the 64^3 bake), so the slab is close to a threshold on the cover: under cover 0.33 it draws no
 * cloud, at full cover about half Low's column. Integrated over the bake's own noise and the slab's height profile
 * (`work/look-pass/i/tools/slabshare.py`, numpy port of `NOISE3`): 0.00, 0.08, 0.18, 0.27, 0.41, 0.53 at covers 0.3,
 * 0.4, 0.5, 0.6, 0.8, 1, the same within 0.03 for every column height. Low and Medium scale their density by it, so the
 * two cloud models cover the sky alike at every level.
 */
// spec: docs/modern-rendering/clouds.md#one-coverage-at-every-level-t-517-part-i
export const slabShare = (cover: number) =>
  SLAB_SHARE_MAX *
  Math.max(
    0,
    Math.min(1, (cover - SLAB_SHARE_START) / (1 - SLAB_SHARE_START))
  ) **
    SLAB_SHARE_POWER;

/** {@link slabShare}: the cover under which the slab draws nothing. */
export const SLAB_SHARE_START = 0.33;
/** {@link slabShare}: the slab's column over Low's at full cover. */
export const SLAB_SHARE_MAX = 0.53;
/** {@link slabShare}: the curve between the two. */
export const SLAB_SHARE_POWER = 0.8;
/**
 * Medium's height profile (`clouds-dome.ts` `marchColour`) integrates to about 0.8 of Low's `cover x thickness`
 * column (0.74 to 0.83 over column heights 0.3 to 0.9), so Medium takes {@link slabShare} over it.
 */
export const MEDIUM_PROFILE_SHARE = 0.8;

/**
 * Medium's column height for a cloud map cover, as a share of the map's own column (G) (T-517 Part K): the slab's
 * expected column over Medium's profile, {@link slabShare} over {@link MEDIUM_PROFILE_SHARE}. Medium thins its slab by
 * squashing the column, not by thinning its density: a cloud keeps its full density inside and its edge falls to zero
 * height where the cover meets {@link SLAB_SHARE_START}, so a thinned sky loses whole small clouds and keeps soft rounded
 * tops, as the High and Ultra slab erodes (Part I scaled the density instead, which drew translucent flat-topped
 * blocks with step banding at Medium).
 */
// spec: docs/modern-rendering/clouds.md#one-coverage-at-every-level-t-517-part-i
export const mediumColumnHeight = (cover: number) =>
  Math.min(1, slabShare(cover) / MEDIUM_PROFILE_SHARE);

/**
 * Medium's density at height fraction `hf` for a cover and the map's column top `G` (T-517 Part K): the cover times
 * {@link heightProfile} squashed by {@link mediumColumnHeight}; zero where the column has no height.
 */
// spec: docs/modern-rendering/clouds.md#one-coverage-at-every-level-t-517-part-i
export const mediumDensity = (cover: number, columnTop: number, hf: number) => {
  const height = mediumColumnHeight(cover);

  return height > 0 ? cover * heightProfile(hf / height, columnTop) : 0;
};

/**
 * Medium's cirrus alpha for the cirrus tap's cover `smoothstep( 0.1, 0.7, R )` (T-517 Part K): thinned as the slab is,
 * {@link slabShare} over its own maximum, so the cirrus keeps its 0.25 peak but draws nothing under
 * {@link SLAB_SHARE_START}. Unthinned at three times the map's frequency it drew a field of small white specks over
 * the thinned slab (world_4, world_5, metalworld_2).
 */
// spec: docs/modern-rendering/clouds.md#medium
export const cirrusAlpha = (cover: number) =>
  0.25 * cover * (slabShare(cover) / SLAB_SHARE_MAX);

/**
 * The cirrus tap's mip bias over its own footprint (T-517 Part K): four times coarser, a low-pass so what the thinning
 * keeps reads as soft wisps, not dashes.
 */
export const CIRRUS_LOD_BIAS = 2;
