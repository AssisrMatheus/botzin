// The water reflection's screen-space marches on the CPU (T-459): the same two walks the reflection pass runs on the GPU
// (`reflections.ts`), over a raw depth buffer and its min/max pyramid, so Bun tests pin their behaviour (hit placement,
// the fallback, the pyramid walk agreeing with the linear march; reflections.md "Oracle additions" 1 to 3) without a GPU,
// and the mirror arithmetic the feature scene's frame check predicts rows with. Screen space here is the texture's: `u`
// right and `v` down in 0..1, `z` the raw perspective depth in 0..1 (WebGPU, not reversed). Pure: no three.js.
// spec: docs/modern-rendering/reflections.md#reflections-as-built-t-459

import { PYRAMID_MIN_SIDE } from './pyramid-size.ts';

/** A raw depth buffer: `data[y * width + x]`, row 0 at the top. */
export type DepthBuffer = {
  readonly data: Float32Array;
  readonly height: number;
  readonly width: number;
};

/** What both marches compare with: the view distance of a raw depth, and the thickness rule. */
export type MarchDepth = {
  /** The positive view distance (metres) of a raw depth. */
  readonly linearize: (depth: number) => number;
  /** Metres at 10 m behind the depth buffer that still hit, grown linearly with the distance beyond 10 m. */
  readonly thickness: number;
};

/** A march's result: whether it hit, where (screen), and how far along the ray (0..1). */
export type MarchHit = {
  readonly hit: boolean;
  readonly iterations: number;
  readonly t: number;
  readonly u: number;
  readonly v: number;
};

/** One pyramid level: the nearest (`min`) and farthest (`max`) depth of the texels below it. */
export type PyramidLevel = DepthBuffer & { readonly max: Float32Array };

/** A screen point: `u`, `v` (texture axes, 0..1) and the raw depth. */
export type ScreenPoint = readonly [number, number, number];

/** The thickness at a view distance (reflections.md code sketch: grows linearly with distance past 10 m). */
// spec: docs/modern-rendering/reflections.md#reflections-as-built-t-459
export const thicknessAt = (thickness: number, distance: number) =>
  thickness * Math.max(1, distance / 10);

/**
 * Whether a ray point at raw depth `ray` hits a surface at raw depth `scene`: at or behind it, within the thickness plus
 * `stride` (metres the ray moved in depth since the last sample, so a thin surface between two samples still counts).
 */
const hits = (ray: number, scene: number, depth: MarchDepth, stride = 0) => {
  if (ray < scene) return false;

  const rayDistance = depth.linearize(ray);

  return (
    rayDistance - depth.linearize(scene) <=
    thicknessAt(depth.thickness, rayDistance) + stride
  );
};

/** The depth texel under a screen point (nearest, clamped). */
const depthAt = (buffer: DepthBuffer, u: number, v: number) => {
  const x = Math.min(
    buffer.width - 1,
    Math.max(0, Math.floor(u * buffer.width))
  );
  const y = Math.min(
    buffer.height - 1,
    Math.max(0, Math.floor(v * buffer.height))
  );

  return buffer.data[y * buffer.width + x] ?? 1;
};

/** Whether a screen point is outside the screen. */
const offScreen = (u: number, v: number) => u < 0 || u > 1 || v < 0 || v > 1;

/** The point at `t` along `start -> end`. */
const along = (
  start: ScreenPoint,
  end: ScreenPoint,
  t: number
): ScreenPoint => [
  start[0] + (end[0] - start[0]) * t,
  start[1] + (end[1] - start[1]) * t,
  start[2] + (end[2] - start[2]) * t
];

/** A miss. */
const miss = (iterations: number): MarchHit => ({
  hit: false,
  iterations,
  t: 1,
  u: -1,
  v: -1
});

/** The parameter (0..1) at which the screen segment `start -> end` leaves the screen: the linear march's steps stop there. */
export const onScreenEnd = (start: ScreenPoint, end: ScreenPoint) => {
  const du = end[0] - start[0];
  const dv = end[1] - start[1];
  /** One axis's exit parameter. */
  const exit = (from: number, delta: number) =>
    delta > 1e-9 ? (1 - from) / delta : delta < -1e-9 ? -from / delta : 1;

  return Math.min(1, exit(start[0], du), exit(start[1], dv));
};

/**
 * The `screen` march (reflections.md, "The screen-space march" 4): `steps` equal steps over the on-screen part of
 * `start -> end` ({@link onScreenEnd}), the first offset by `jitter` (0..1) of a step; a sample hits within the thickness plus the depth the ray moved since the last one
 * (so a thin surface between samples is not skipped); at the first hit, one bisection between the last miss and the hit.
 * A sample that has passed the depth of the surface under the last sample, over something farther, tests the one point
 * where the ray met that depth (so the ray is not lost past a surface's silhouette edge between two samples). Depth is affine
 * along a projected line, so interpolating the raw depth in screen space is exact.
 */
// spec: docs/modern-rendering/reflections.md#reflections-as-built-t-459
export const marchLinear = (
  buffer: DepthBuffer,
  start: ScreenPoint,
  end: ScreenPoint,
  steps: number,
  jitter: number,
  depth: MarchDepth
): MarchHit => {
  let previous = 0;
  // The scene depth under the last sample (1: nothing there yet; the start is the water, not in the depth).
  let previousScene = 1;
  const span = onScreenEnd(start, end);
  const dz = end[2] - start[2];

  for (let step = 0; step < steps; step += 1) {
    const t = Math.min(1, (step + jitter + 1) / steps) * span;
    const [u, v, z] = along(start, end, t);

    if (offScreen(u, v)) return miss(step + 1);

    const stride = Math.abs(
      depth.linearize(z) - depth.linearize(along(start, end, previous)[2])
    );
    const scene = depthAt(buffer, u, v);

    if (hits(z, scene, depth, stride)) {
      const middle = (previous + t) / 2;
      const [mu, mv, mz] = along(start, end, middle);
      const refined = hits(mz, depthAt(buffer, mu, mv), depth, stride / 2);
      const at = refined ? middle : t;
      const [hu, hv] = along(start, end, at);

      return { hit: true, iterations: step + 1, t: at, u: hu, v: hv };
    }

    // The silhouette edge (T-459 wave-B defect 2): the last sample was in front of a surface and this one is past that
    // surface's depth but over something farther (its edge lies between them, as at a pole's top). The ray met that
    // depth at one parameter (raw depth is affine along the screen line); it hit the surface if the surface is there.
    if (z >= previousScene && dz !== 0) {
      const cross = Math.min(
        t,
        Math.max(previous, (previousScene - start[2]) / dz)
      );
      const [cu, cv, cz] = along(start, end, cross);

      if (hits(cz, depthAt(buffer, cu, cv), depth)) {
        return { hit: true, iterations: step + 1, t: cross, u: cu, v: cv };
      }
    }

    previous = t;
    previousScene = scene;
  }

  return miss(steps);
};

/**
 * The min/max pyramid of a depth buffer, as the GPU builds it (`depth-pyramid.ts`): level 0 is the depth, each next level
 * half the size (down to a larger side of `minSide`, as the GPU chain stops), each texel the min and max of a 3x3 block of the level below clamped at the edge, so an
 * odd size folds its last row and column in (conservative bounds).
 */
// spec: docs/modern-rendering/frame.md#the-frame-backbone-as-built
export const buildPyramid = (
  buffer: DepthBuffer,
  minSide = PYRAMID_MIN_SIDE
): PyramidLevel[] => {
  const levels: PyramidLevel[] = [
    {
      data: buffer.data,
      height: buffer.height,
      max: buffer.data,
      width: buffer.width
    }
  ];

  while (levels.length < 32) {
    const below = levels[levels.length - 1];

    if (below === undefined || (below.width === 1 && below.height === 1)) break;

    const width = Math.max(1, Math.floor(below.width / 2));
    const height = Math.max(1, Math.floor(below.height / 2));

    // The GPU chain stops at a larger side of `minSide` (`depth-pyramid.ts` `builtPyramidLevels`).
    if (Math.max(width, height) < minSide) break;
    const min = new Float32Array(width * height);
    const max = new Float32Array(width * height);

    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        let nearest = 1;
        let farthest = 0;

        for (let dy = 0; dy < 3; dy += 1) {
          for (let dx = 0; dx < 3; dx += 1) {
            const sx = Math.min(x * 2 + dx, below.width - 1);
            const sy = Math.min(y * 2 + dy, below.height - 1);

            nearest = Math.min(nearest, below.data[sy * below.width + sx] ?? 1);
            farthest = Math.max(
              farthest,
              below.max[sy * below.width + sx] ?? 0
            );
          }
        }

        min[y * width + x] = nearest;
        max[y * width + x] = farthest;
      }
    }

    levels.push({ data: min, height, max, width });
  }

  return levels;
};

/** The parameter at which the ray leaves the cell of `cells` it is in at `t`. */
const exitOf = (
  cells: DepthBuffer,
  start: ScreenPoint,
  du: number,
  dv: number,
  t: number
) => {
  const u = start[0] + du * t;
  const v = start[1] + dv * t;
  const x = Math.floor(u * cells.width);
  const y = Math.floor(v * cells.height);
  const tx =
    du === 0 ? Infinity : ((du > 0 ? x + 1 : x) / cells.width - start[0]) / du;
  const ty =
    dv === 0 ? Infinity : ((dv > 0 ? y + 1 : y) / cells.height - start[1]) / dv;

  return Math.min(tx, ty);
};

/** The parameter step past a cell boundary, so the next cell is entered. */
export const CELL_EPSILON = 1e-5;

/**
 * The pyramid walk (reflections.md, "The screen-space march" 4, `screen-hiz`): from the start, step to the exit of the
 * current cell; where the ray's depth range over the cell overlaps the cell's min and max (within the thickness behind
 * the max), go one level finer, else one coarser and on; a level-0 overlap is the hit, placed where the ray reaches the
 * cell's depth. Stops at `maxIterations`, off screen, or past the ray's end.
 */
// spec: docs/modern-rendering/reflections.md#reflections-as-built-t-459
export const marchHiZ = (
  pyramid: readonly PyramidLevel[],
  start: ScreenPoint,
  end: ScreenPoint,
  maxIterations: number,
  depth: MarchDepth
): MarchHit => {
  const du = end[0] - start[0];
  const dv = end[1] - start[1];
  const dz = end[2] - start[2];
  const top = pyramid.length - 1;
  let level = 0;
  let t = 0;

  // Leave the start's own level-0 texel first: the start is the water, which the depth does not hold.
  {
    const base = pyramid[0];

    if (base === undefined) return miss(0);
    t = exitOf(base, start, du, dv, 0) + CELL_EPSILON;
  }

  for (let iteration = 0; iteration < maxIterations; iteration += 1) {
    if (t >= 1) return miss(iteration);

    const cells = pyramid[level];

    if (cells === undefined) return miss(iteration);

    const [u, v] = along(start, end, t);

    if (offScreen(u, v)) return miss(iteration);

    const x = Math.min(cells.width - 1, Math.floor(u * cells.width));
    const y = Math.min(cells.height - 1, Math.floor(v * cells.height));
    const exit = Math.min(1, exitOf(cells, start, du, dv, t));
    const zA = start[2] + dz * t;
    const zB = start[2] + dz * exit;
    const rayMin = Math.min(zA, zB);
    const rayMax = Math.max(zA, zB);
    const cellMin = cells.data[y * cells.width + x] ?? 1;
    const cellMax = cells.max[y * cells.width + x] ?? 1;
    const rayDistance = depth.linearize(rayMin);
    const overlap =
      rayMax >= cellMin &&
      rayDistance - depth.linearize(cellMax) <=
        thicknessAt(depth.thickness, rayDistance);

    if (overlap) {
      if (level === 0) {
        const at =
          dz === 0 ? t : Math.min(exit, Math.max(t, (cellMin - start[2]) / dz));
        const [hu, hv] = along(start, end, at);

        return { hit: true, iterations: iteration + 1, t: at, u: hu, v: hv };
      }

      level -= 1;
    } else {
      t = exit + CELL_EPSILON;
      level = Math.min(top, level + 1);
    }
  }

  return miss(maxIterations);
};

/** A point in scene axes (y up). */
export type Vec3 = readonly [number, number, number];

/** The mirror image of a point in the horizontal plane at height `planeY` (scene axes, y up). */
// spec: docs/modern-rendering/reflections.md#oracle-additions
export const mirrorPoint = (point: Vec3, planeY: number): Vec3 => [
  point[0],
  2 * planeY - point[1],
  point[2]
];

/** The reflection of a view direction `d` about the up normal of a horizontal plane. */
export const reflectUp = (d: Vec3): Vec3 => [d[0], -d[1], d[2]];
