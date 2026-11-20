// The terrain grid the Modern ambient bakes run over (T-458): one texel per terrain square times the level's resolution,
// its ground point and normal on the exact triangulated surface the terrain draws (the split rule of
// `packages/terrain-view/src/terrain-mesh.ts`), and the ray sets of the two bakes written once in TypeScript as the CPU
// reference of the WGSL kernels (`ambient-bakes.ts`): the cosine-weighted hemisphere of sky visibility and the sun-disc
// points of the static sun shadow. Every set is fixed per texel (a hash of the texel, never the frame), so a bake is a
// function of its inputs (ADR 0028 Decision 10). Pure: no three.js, so Bun tests run it.
// spec: docs/modern-rendering/global-illumination.md#2-terrain-sky-visibility
import { BLOCK_SIZE, HEIGHT_SCALE } from '@botzin/terrain-view/terrain-mesh';

/** A grid over a block: `side` x `side` texels, each with a ground point and a normal in scene axes. */
export type AmbientGrid = {
  /** Scene (x, y, z, 0) of each texel's ground point, row by row (Torque y rows, x columns). */
  readonly ground: Float32Array;
  /** Scene (x, y, z, 0) unit normal of the triangle under each texel. */
  readonly normals: Float32Array;
  readonly origin: readonly [number, number];
  /** Texels per side: `BLOCK_SIZE x resolution`. */
  readonly side: number;
  /** Texel size in metres. */
  readonly texel: number;
};

/** The terrain block a grid covers: its heights, its square size and its south-west corner in Torque (x, y). */
export type TerrainBlock = {
  readonly heights: Uint16Array;
  /** Torque (x, y) of the block's south-west corner (the mesh sits at scene (x, 0, -y)). */
  readonly origin: readonly [number, number];
  readonly squareSize: number;
};

/** Raw height at a grid corner; the field is periodic (`terrData.h` `BlockMask`). */
const heightAt = (heights: Uint16Array, x: number, y: number) =>
  (heights[
    (((y % BLOCK_SIZE) + BLOCK_SIZE) % BLOCK_SIZE) * BLOCK_SIZE +
      (((x % BLOCK_SIZE) + BLOCK_SIZE) % BLOCK_SIZE)
  ] ?? 0) * HEIGHT_SCALE;

/**
 * Height and slope of the drawn surface at block-local Torque (tx, ty), metres. The square's diagonal follows the
 * terrain mesh: `((x ^ y) & 1) == 0` splits from (x, y) to (x + 1, y + 1), any other square from (x + 1, y) to
 * (x, y + 1) (`terrain-mesh.ts`, `terrData.cc:1552`). Writes `[height, dh/dx, dh/dy]` into `out`.
 */
// spec: docs/modern-rendering/global-illumination.md#2-terrain-sky-visibility
export const surfaceInto = (
  out: Float64Array,
  block: TerrainBlock,
  tx: number,
  ty: number
) => {
  const s = block.squareSize;
  const gx = Math.floor(tx / s);
  const gy = Math.floor(ty / s);
  const fx = tx / s - gx;
  const fy = ty / s - gy;
  const h00 = heightAt(block.heights, gx, gy);
  const h10 = heightAt(block.heights, gx + 1, gy);
  const h01 = heightAt(block.heights, gx, gy + 1);
  const h11 = heightAt(block.heights, gx + 1, gy + 1);
  let dx: number;
  let dy: number;
  let h: number;

  if (((gx ^ gy) & 1) === 0) {
    if (fx >= fy) {
      dx = h10 - h00;
      dy = h11 - h10;
      h = h00 + fx * dx + fy * dy;
    } else {
      dx = h11 - h01;
      dy = h01 - h00;
      h = h00 + fx * dx + fy * dy;
    }
  } else if (fx + fy <= 1) {
    dx = h10 - h00;
    dy = h01 - h00;
    h = h00 + fx * dx + fy * dy;
  } else {
    dx = h11 - h01;
    dy = h11 - h10;
    h = h11 - (1 - fx) * dx - (1 - fy) * dy;
  }

  out[0] = h;
  out[1] = dx / s;
  out[2] = dy / s;
};

/** Builds the grid of a block at `resolution` texels per square (the level's `skyVisibility.resolution`). */
// spec: docs/modern-rendering/global-illumination.md#2-terrain-sky-visibility
export const createAmbientGrid = (
  block: TerrainBlock,
  resolution: number
): AmbientGrid => {
  const side = BLOCK_SIZE * resolution;
  const texel = block.squareSize / resolution;
  const ground = new Float32Array(side * side * 4);
  const normals = new Float32Array(side * side * 4);
  const surface = new Float64Array(3);
  const [ox, oy] = block.origin;

  for (let j = 0; j < side; j += 1) {
    for (let i = 0; i < side; i += 1) {
      const tx = (i + 0.5) * texel;
      const ty = (j + 0.5) * texel;
      const at = (j * side + i) * 4;

      surfaceInto(surface, block, tx, ty);

      const [h = 0, sx = 0, sy = 0] = surface;
      // Torque normal (-dh/dx, -dh/dy, 1); the scene is (x, z, -y) of Torque.
      const length = Math.hypot(sx, sy, 1);

      ground[at] = ox + tx;
      ground[at + 1] = h;
      ground[at + 2] = -(oy + ty);
      normals[at] = -sx / length;
      normals[at + 1] = 1 / length;
      normals[at + 2] = sy / length;
    }
  }

  return { ground, normals, origin: block.origin, side, texel };
};

/** The fractional part, as WGSL `fract`. */
const fract = (value: number) => value - Math.floor(value);

/**
 * A texel's rotation of the fixed ray sets, in [0, 1): interleaved gradient noise of the texel coordinate (Jimenez
 * 2014). The WGSL twin is `bz_hashCell` in `ambient-bakes.ts`.
 */
export const hashCell = (i: number, j: number) =>
  fract(52.982_918_9 * fract(0.067_110_56 * i + 0.005_837_15 * j));

/** The golden ratio's fractional part: the turn between consecutive rays of a set. */
const GOLDEN = 0.618_033_988_75;

/** An orthonormal pair (t, b) around the unit vector `n`, written into `out` as t then b. */
const basisInto = (out: Float64Array, nx: number, ny: number, nz: number) => {
  // axis = (1, 0, 0) where n is within 0.001 of z, else z (global-illumination.md, "cosineHemisphere").
  const [ax, ay, az] = Math.abs(nz) > 0.999 ? [1, 0, 0] : [0, 0, 1];
  let tx = ay * nz - az * ny;
  let ty = az * nx - ax * nz;
  let tz = ax * ny - ay * nx;
  const tl = Math.hypot(tx, ty, tz);

  tx /= tl;
  ty /= tl;
  tz /= tl;
  out[0] = tx;
  out[1] = ty;
  out[2] = tz;
  out[3] = ny * tz - nz * ty;
  out[4] = nz * tx - nx * tz;
  out[5] = nx * ty - ny * tx;
};

const basis = new Float64Array(6);

/**
 * Ray `index` of `count` over the hemisphere around `n`, cosine-weighted (disc to hemisphere: stratified radius
 * `sqrt(u1)`, golden-ratio turn plus `rotation`), into `out` (length 3). The CPU reference of `bz_cosineHemisphere`;
 * allocates nothing.
 */
// spec: docs/modern-rendering/global-illumination.md#2-terrain-sky-visibility
export const cosineHemisphereInto = (
  out: Float64Array,
  nx: number,
  ny: number,
  nz: number,
  index: number,
  count: number,
  rotation: number
) => {
  const u1 = (index + 0.5) / count;
  const u2 = fract(index * GOLDEN + rotation);
  const r = Math.sqrt(u1);
  const a = 2 * Math.PI * u2;
  const c = r * Math.cos(a);
  const s = r * Math.sin(a);
  const h = Math.sqrt(1 - u1);

  basisInto(basis, nx, ny, nz);

  const x = (basis[0] ?? 0) * c + (basis[3] ?? 0) * s + nx * h;
  const y = (basis[1] ?? 0) * c + (basis[4] ?? 0) * s + ny * h;
  const z = (basis[2] ?? 0) * c + (basis[5] ?? 0) * s + nz * h;
  const length = Math.hypot(x, y, z);

  out[0] = x / length;
  out[1] = y / length;
  out[2] = z / length;
};

/**
 * Point `index` of `count` on the sun's disc of angular radius `atan(tanRadius)` around the unit direction `toSun`,
 * as a unit direction into `out`: a Vogel spiral turned by `rotation`. The CPU reference of `bz_sunDisc`.
 */
// spec: docs/modern-rendering/lighting-shadows.md#2-static-sun-shadow-formerly-the-terrain-horizon-shadow
export const sunDiscInto = (
  out: Float64Array,
  lx: number,
  ly: number,
  lz: number,
  index: number,
  count: number,
  tanRadius: number,
  rotation: number
) => {
  const r = Math.sqrt((index + 0.5) / count) * tanRadius;
  const a = 2 * Math.PI * fract(index * GOLDEN + rotation);
  const c = r * Math.cos(a);
  const s = r * Math.sin(a);

  basisInto(basis, lx, ly, lz);

  const x = lx + (basis[0] ?? 0) * c + (basis[3] ?? 0) * s;
  const y = ly + (basis[1] ?? 0) * c + (basis[4] ?? 0) * s;
  const z = lz + (basis[2] ?? 0) * c + (basis[5] ?? 0) * s;
  const length = Math.hypot(x, y, z);

  out[0] = x / length;
  out[1] = y / length;
  out[2] = z / length;
};

/** An occlusion query: whether a ray from (ox, oy, oz) along unit (dx, dy, dz) hits within `maxDist` (0: unbounded). */
export type AnyHit = (
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDist: number
) => boolean;

/** The sky-visibility bake's values (the `skyVisibility.*` levels and levers). */
export type SkyVisibilityValues = {
  /** Origin offset along the ground normal, metres. */
  readonly bias: number;
  /** The second height (`a` channel) above the ground, metres. */
  readonly liftRange: number;
  /** Ray length; a hill farther than this does not darken the valley, metres. */
  readonly range: number;
  readonly rays: number;
};

const direction = new Float64Array(3);

/**
 * The CPU reference of one sky-visibility texel: `[bentX, bentZ, ground, lifted]` packed as the kernel stores them
 * (bent normal's horizontal part to 0..1, then the open fractions), into `out`.
 */
// spec: docs/modern-rendering/global-illumination.md#2-terrain-sky-visibility
export const skyVisibilityTexelInto = (
  out: Float64Array,
  grid: AmbientGrid,
  cell: number,
  values: SkyVisibilityValues,
  anyHit: AnyHit
) => {
  const at = cell * 4;
  const gx = grid.ground[at] ?? 0;
  const gy = grid.ground[at + 1] ?? 0;
  const gz = grid.ground[at + 2] ?? 0;
  const nx = grid.normals[at] ?? 0;
  const ny = grid.normals[at + 1] ?? 1;
  const nz = grid.normals[at + 2] ?? 0;
  const rotation = hashCell(cell % grid.side, Math.floor(cell / grid.side));
  let openGround = 0;
  let openLifted = 0;
  let bentX = 0;
  let bentZ = 0;

  for (let index = 0; index < values.rays; index += 1) {
    cosineHemisphereInto(direction, nx, ny, nz, index, values.rays, rotation);

    const [dx = 0, dy = 0, dz = 0] = direction;
    const ox = gx + nx * values.bias;
    const oy = gy + ny * values.bias;
    const oz = gz + nz * values.bias;

    if (!anyHit(ox, oy, oz, dx, dy, dz, values.range)) {
      openGround += 1;
      bentX += dx;
      bentZ += dz;
    }

    if (!anyHit(ox, oy + values.liftRange, oz, dx, dy, dz, values.range)) {
      openLifted += 1;
    }
  }

  out[0] = (bentX / values.rays) * 0.5 + 0.5;
  out[1] = (bentZ / values.rays) * 0.5 + 0.5;
  out[2] = openGround / values.rays;
  out[3] = openLifted / values.rays;
};

/** The static sun shadow's values (`shadows.staticSunRays` and the `ambient` levers). */
export type StaticSunValues = {
  readonly bias: number;
  readonly rays: number;
  /** tan of the sun disc's angular radius. */
  readonly tanRadius: number;
};

/**
 * The CPU reference of one static sun shadow texel: the fraction of the sun's disc points (toward the unit `toSun`,
 * scene axes) whose any-hit ray from the ground leaves every static occluder. A ground facing away from the sun is 0.
 */
// spec: docs/modern-rendering/lighting-shadows.md#2-static-sun-shadow-formerly-the-terrain-horizon-shadow
export const staticSunTexel = (
  grid: AmbientGrid,
  cell: number,
  toSun: readonly [number, number, number],
  values: StaticSunValues,
  anyHit: AnyHit
) => {
  const at = cell * 4;
  const nx = grid.normals[at] ?? 0;
  const ny = grid.normals[at + 1] ?? 1;
  const nz = grid.normals[at + 2] ?? 0;
  const [lx, ly, lz] = toSun;

  if (nx * lx + ny * ly + nz * lz <= 0) return 0;

  const ox = (grid.ground[at] ?? 0) + nx * values.bias;
  const oy = (grid.ground[at + 1] ?? 0) + ny * values.bias;
  const oz = (grid.ground[at + 2] ?? 0) + nz * values.bias;
  const rotation = hashCell(cell % grid.side, Math.floor(cell / grid.side));
  let open = 0;

  for (let index = 0; index < values.rays; index += 1) {
    sunDiscInto(
      direction,
      lx,
      ly,
      lz,
      index,
      values.rays,
      values.tanRadius,
      rotation
    );

    if (
      !anyHit(
        ox,
        oy,
        oz,
        direction[0] ?? 0,
        direction[1] ?? 0,
        direction[2] ?? 0,
        0
      )
    ) {
      open += 1;
    }
  }

  return open / values.rays;
};
