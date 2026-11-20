// The probe GI's layout and its CPU references (T-464; global-illumination.md "3. Probe GI baked against the static BVH",
// "Probe GI as built"): a terrain-following grid of probes (columns on a horizontal grid over the probe area, layers at
// fixed heights above the ground under each column), the fixed spherical ray set a probe traces, the projection of ray
// radiance onto folded second-order spherical harmonics of irradiance (the basis and constants of `sky-ambient-sh.ts`,
// so one evaluation serves the sky ambient and the probes), the octahedral map of the Ultra visibility tile, and the
// trilinear placement of a point between probes. The GPU kernels (`probe-gi-bakes.ts`) are these formulas written once
// more in WGSL; the tests pin the CPU side and the feature scene compares the two. Pure: no three.js, nothing allocated
// per call except where a function returns a new layout (load time).
// spec: docs/modern-rendering/global-illumination.md#probe-gi-as-built-t-464
import { surfaceInto, type TerrainBlock } from './ambient-grid.ts';
import { FOLD } from './sky-ambient-sh.ts';

/** Probes per chunk: one probe block (lighting-rebakes.md, "Chunks": "a probe block of 256"). */
export const CHUNK_PROBES = 256;
/** Side of the Ultra visibility tile, texels (octahedral, mean and mean square of the hit distance). */
export const VISIBILITY_TILE = 8;
/** Floats per probe in an irradiance buffer: nine RGB coefficients packed into seven `vec4`s (27 of 28 used). */
export const SH_VEC4 = 7;

/** The real SH basis constants, bands 0 to 2, in the order of `sky-ambient-sh.ts` (`1, y, z, x, xy, yz, 3z^2-1, xz, x^2-y^2`). */
export const BASIS = [
  0.282_095, 0.488_603, 0.488_603, 0.488_603, 1.092_548, 1.092_548, 0.315_392,
  1.092_548, 0.546_274
] as const;

/** The clamped cosine's convolution per coefficient (pi, 2 pi / 3, pi / 4 by band). */
export const BAND_CONVOLUTION = [
  Math.PI,
  (2 * Math.PI) / 3,
  (2 * Math.PI) / 3,
  (2 * Math.PI) / 3,
  Math.PI / 4,
  Math.PI / 4,
  Math.PI / 4,
  Math.PI / 4,
  Math.PI / 4
] as const;

/** Where the probes sit: the area's centre (Torque x, y) and its side, metres. */
export type ProbeArea = {
  readonly centre: readonly [number, number];
  readonly size: number;
};

/** A built layout: columns over the area, layers above the ground, and the nominal probe positions (scene space). */
export type ProbeLayout = {
  /** Per column: scene (x, ground y, z, 0), `side * side` entries, row-major in Torque y then x. */
  readonly columns: Float32Array;
  /** Probe count: `side * side * layers`. */
  readonly count: number;
  /** Heights of the layers above the ground, metres, rising. */
  readonly layerHeights: readonly number[];
  /** Torque (x, y) of the grid's south-west corner (column (0, 0) sits half a spacing inside it). */
  readonly origin: readonly [number, number];
  /** Per probe: nominal scene (x, y, z, 1); the load pass relocates them (`w` 0 is a switched-off probe). */
  readonly positions: Float32Array;
  /** Columns per axis. */
  readonly side: number;
  readonly spacing: number;
};

/**
 * Layer heights above the ground: `layers` values from `bottom` to `top`, geometric (1, 3.5 and 12 m for three layers
 * from 1 to 12; the spec's proposal is 1, 4 and 12). One layer sits at `bottom`.
 */
// spec: docs/modern-rendering/global-illumination.md#probe-layout-a-25d-grid-that-follows-the-terrain
export const layerHeightsOf = (
  layers: number,
  bottom: number,
  top: number
): number[] => {
  const count = Math.max(1, Math.floor(layers));
  const low = Math.max(0.05, bottom);
  const high = Math.max(low, top);

  if (count === 1) return [low];

  return Array.from(
    { length: count },
    (_, index) => low * (high / low) ** (index / (count - 1))
  );
};

/** The layer coordinate (0 to layers - 1, fractional) of a height above the ground: the inverse of `layerHeightsOf`. */
export const layerCoordinate = (
  height: number,
  heights: readonly number[]
): number => {
  const count = heights.length;
  const low = heights[0] ?? 1;
  const high = heights[count - 1] ?? low;

  if (count <= 1 || high <= low) return 0;

  const at = Math.log(Math.max(height, low) / low) / Math.log(high / low);

  return Math.min(count - 1, Math.max(0, at * (count - 1)));
};

const surface = new Float64Array(3);

/**
 * The layout over `area` at `spacing`, clipped to the terrain block: columns at the centres of `spacing` squares, each
 * column's ground the drawn terrain's height there (`surfaceInto`), probes at the layer heights above it. Probe index
 * `p = ( layer * side + j ) * side + i` (column i east, j north).
 */
// spec: docs/modern-rendering/global-illumination.md#probe-layout-a-25d-grid-that-follows-the-terrain
export const createProbeLayout = (
  block: TerrainBlock,
  area: ProbeArea,
  spacing: number,
  layerHeights: readonly number[]
): ProbeLayout => {
  const blockSize = block.squareSize * 256;
  const size = Math.min(area.size, blockSize);
  const side = Math.max(2, Math.floor(size / spacing));
  const span = side * spacing;
  // The grid stays on the block: shift the corner inside it.
  /** The grid's lower corner on one axis, kept on the block. */
  const clampCorner = (centre: number, start: number) =>
    Math.min(Math.max(centre - span / 2, start), start + blockSize - span);
  const origin: [number, number] = [
    clampCorner(area.centre[0], block.origin[0]),
    clampCorner(area.centre[1], block.origin[1])
  ];
  const columns = new Float32Array(side * side * 4);
  const layers = layerHeights.length;
  const count = side * side * layers;
  const positions = new Float32Array(count * 4);

  for (let j = 0; j < side; j += 1) {
    for (let i = 0; i < side; i += 1) {
      const tx = origin[0] + (i + 0.5) * spacing;
      const ty = origin[1] + (j + 0.5) * spacing;

      surfaceInto(surface, block, tx - block.origin[0], ty - block.origin[1]);

      const column = j * side + i;
      const ground = surface[0] ?? 0;

      // Scene x = Torque x, scene z = -Torque y.
      columns[column * 4] = tx;
      columns[column * 4 + 1] = ground;
      columns[column * 4 + 2] = -ty;

      for (let layer = 0; layer < layers; layer += 1) {
        const probe = layer * side * side + column;

        positions[probe * 4] = tx;
        positions[probe * 4 + 1] = ground + (layerHeights[layer] ?? 1);
        positions[probe * 4 + 2] = -ty;
        positions[probe * 4 + 3] = 1;
      }
    }
  }

  return {
    columns,
    count,
    layerHeights: [...layerHeights],
    origin,
    positions,
    side,
    spacing
  };
};

/** The golden ratio's fractional part: the ray sets' turn per index. */
const GOLDEN = 0.618_033_988_75;

/** A probe's rotation of its ray set (fixed per probe index, never the frame: lighting-rebakes.md, oracle 4). */
export const probeRotation = (probe: number) =>
  (((probe * 0.754_877_666_25) % 1) + 1) % 1;

/**
 * Ray `index` of `count` over the whole sphere (spherical Fibonacci: equal-area bands in y, a golden-ratio turn per
 * ray), turned by `rotation` in [0, 1). Uniform over the sphere, so the SH projection weight is `4 pi / count`.
 * Writes the unit scene direction into `out[0..2]`.
 */
// spec: docs/modern-rendering/global-illumination.md#bake
export const sphereRayInto = (
  out: Float32Array | Float64Array,
  index: number,
  count: number,
  rotation: number
) => {
  const y = 1 - (2 * index + 1) / count;
  const r = Math.sqrt(Math.max(0, 1 - y * y));
  const a = 2 * Math.PI * ((index * GOLDEN + rotation) % 1);

  out[0] = r * Math.cos(a);
  out[1] = y;
  out[2] = r * Math.sin(a);
};

/** The nine polynomial terms of a unit direction, in the basis order (reused by the CPU references). */
export const shTermsInto = (
  out: Float64Array,
  x: number,
  y: number,
  z: number
) => {
  out[0] = 1;
  out[1] = y;
  out[2] = z;
  out[3] = x;
  out[4] = x * y;
  out[5] = y * z;
  out[6] = 3 * z * z - 1;
  out[7] = x * z;
  out[8] = x * x - y * y;
};

const terms = new Float64Array(9);
const direction = new Float64Array(3);

/**
 * Projects `count` ray radiances (RGB triples in `radiance`, ray `i` along `sphereRayInto( i, count, rotation )`) onto
 * folded SH of irradiance, written into `out` (27 numbers, coefficient-major): irradiance at a unit normal is then
 * `sum_k out[k] * term_k( n )`, as `shIrradianceInto` evaluates the sky ambient. A ray whose `backFace` entry is true
 * (it hit a back face) is left out and the others renormalised over the valid count. The kernel's `project` twin.
 */
// spec: docs/modern-rendering/global-illumination.md#bake
export const projectRaysInto = (
  out: Float64Array,
  radiance: ArrayLike<number>,
  count: number,
  rotation: number,
  backFace?: ArrayLike<boolean>
) => {
  out.fill(0);

  let valid = 0;

  for (let ray = 0; ray < count; ray += 1)
    if (backFace?.[ray] !== true) valid += 1;

  const weight = (4 * Math.PI) / Math.max(valid, 1);

  for (let ray = 0; ray < count; ray += 1) {
    if (backFace?.[ray] === true) continue;
    sphereRayInto(direction, ray, count, rotation);
    shTermsInto(terms, direction[0] ?? 0, direction[1] ?? 0, direction[2] ?? 0);

    for (let k = 0; k < 9; k += 1) {
      const basis = (BASIS[k] ?? 0) * (terms[k] ?? 0) * weight;

      for (let channel = 0; channel < 3; channel += 1) {
        out[k * 3 + channel] =
          (out[k * 3 + channel] ?? 0) +
          (radiance[ray * 3 + channel] ?? 0) * basis;
      }
    }
  }

  for (let k = 0; k < 9; k += 1) {
    for (let channel = 0; channel < 3; channel += 1) {
      out[k * 3 + channel] = (out[k * 3 + channel] ?? 0) * (FOLD[k] ?? 0);
    }
  }
};

/**
 * The radiance-ready sky coefficients from folded irradiance coefficients (the sky ambient's): radiance from a unit
 * direction is `sum_k R_k term_k( d )` with `R_k = F_k / A_band( k )`, so a probe ray that misses sees the sky the
 * ambient is anchored to. Writes 27 numbers into `out`, times `scale`.
 */
// spec: docs/modern-rendering/global-illumination.md#bake
export const skyRadianceCoefficientsInto = (
  out: Float64Array,
  folded: ArrayLike<number>,
  scale: number
) => {
  for (let k = 0; k < 9; k += 1) {
    for (let channel = 0; channel < 3; channel += 1) {
      out[k * 3 + channel] =
        ((folded[k * 3 + channel] ?? 0) * scale) / (BAND_CONVOLUTION[k] ?? 1);
    }
  }
};

/**
 * Octahedral map of a unit direction to [0, 1]^2 (`cigolle-2014-octahedral`, the DDGI tiles' layout); the Ultra
 * visibility tile's texel of a direction. Writes (u, v) into `out`.
 */
// spec: docs/modern-rendering/global-illumination.md#probe-gi-as-built-t-464
export const octEncodeInto = (
  out: Float64Array,
  x: number,
  y: number,
  z: number
) => {
  const l1 = Math.abs(x) + Math.abs(y) + Math.abs(z);
  let u = x / l1;
  let v = z / l1;

  if (y < 0) {
    const pu = (1 - Math.abs(v)) * (u >= 0 ? 1 : -1);
    const pv = (1 - Math.abs(u)) * (v >= 0 ? 1 : -1);

    u = pu;
    v = pv;
  }

  out[0] = u * 0.5 + 0.5;
  out[1] = v * 0.5 + 0.5;
};

/** The unit direction of octahedral (u, v) in [0, 1]^2: the inverse of `octEncodeInto`. */
export const octDecodeInto = (out: Float64Array, u: number, v: number) => {
  let x = u * 2 - 1;
  let z = v * 2 - 1;
  const y = 1 - Math.abs(x) - Math.abs(z);

  if (y < 0) {
    const px = (1 - Math.abs(z)) * (x >= 0 ? 1 : -1);
    const pz = (1 - Math.abs(x)) * (z >= 0 ? 1 : -1);

    x = px;
    z = pz;
  }

  const length = Math.hypot(x, y, z);

  out[0] = x / length;
  out[1] = y / length;
  out[2] = z / length;
};

/** A point's place between probes: the low corner's column (i, j) and layer, and the fractions toward the next. */
export type ProbeCell = {
  i: number;
  inside: number;
  j: number;
  layer: number;
  wl: number;
  wx: number;
  wz: number;
};

/**
 * Places scene point (x, y, z) in the layout: the column cell from the horizontal position, the ground under it from
 * the four columns' grounds (bilinear), the layer coordinate from the height above that ground. `inside` is 1 inside the
 * grid and fades to 0 over one spacing outside it and over the top layer's height above it (the gather's blend to the
 * sky ambient). The WGSL gather's twin.
 */
// spec: docs/modern-rendering/global-illumination.md#shading
export const probeCellInto = (
  out: ProbeCell,
  layout: ProbeLayout,
  x: number,
  y: number,
  z: number
): ProbeCell => {
  const gx = (x - layout.origin[0]) / layout.spacing - 0.5;
  const gz = (-z - layout.origin[1]) / layout.spacing - 0.5;
  const last = layout.side - 1;
  const fx = Math.floor(gx);
  const fz = Math.floor(gz);
  const i = Math.min(Math.max(fx, 0), last - 1);
  const j = Math.min(Math.max(fz, 0), last - 1);
  const wx = Math.min(1, Math.max(0, gx - i));
  const wz = Math.min(1, Math.max(0, gz - j));
  /** The ground height of a column. */
  const ground = (column: number) => layout.columns[column * 4 + 1] ?? 0;
  const g =
    (ground(j * layout.side + i) * (1 - wx) +
      ground(j * layout.side + i + 1) * wx) *
      (1 - wz) +
    (ground((j + 1) * layout.side + i) * (1 - wx) +
      ground((j + 1) * layout.side + i + 1) * wx) *
      wz;
  const coordinate = layerCoordinate(y - g, layout.layerHeights);
  const layer = Math.min(
    Math.floor(coordinate),
    Math.max(0, layout.layerHeights.length - 2)
  );
  const outsideX = Math.max(0, -0.5 - gx, gx - last - 0.5);
  const outsideZ = Math.max(0, -0.5 - gz, gz - last - 0.5);
  const top = layout.layerHeights[layout.layerHeights.length - 1] ?? 1;
  const above = Math.max(0, (y - g - top) / top);

  out.i = i;
  out.j = j;
  out.layer = layer;
  out.wx = wx;
  out.wz = wz;
  out.wl = layout.layerHeights.length <= 1 ? 0 : coordinate - layer;
  out.inside = Math.max(0, 1 - Math.max(outsideX, outsideZ, above));

  return out;
};

/** Bytes of the probe GI's GPU buffers for a layout (the task's memory record). */
export const probeMemoryBytes = (
  count: number,
  {
    bounces,
    columns,
    rays,
    visibility
  }: {
    readonly bounces: number;
    readonly columns: number;
    readonly rays: number;
    readonly visibility: boolean;
  }
) => {
  const irradiance = count * SH_VEC4 * 16;
  const scratch = Math.min(2, Math.max(0, bounces - 1));

  return {
    /** Display, target and previous copies. */
    irradiance: irradiance * 3,
    /** Probe positions and columns. */
    layout: count * 16 + columns * 16,
    /** One chunk's ray results (radiance and distance per ray). */
    rays: CHUNK_PROBES * rays * 16,
    /** The bounce passes' intermediate copies. */
    scratch: irradiance * scratch,
    /** The Ultra visibility tiles (mean, mean square), geometry-only, one copy. */
    visibility: visibility ? count * VISIBILITY_TILE * VISIBILITY_TILE * 8 : 0
  };
};
