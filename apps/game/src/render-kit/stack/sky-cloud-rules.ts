// The sky's cloud layers as pure rules (T-231), from Botzin's `Cloud` code (stock TGE `Cloud`, `sky.cc:1297-1490`; Botzin's
// own is at the addresses below, decompiled from `work/t-183/botzin.patch.exe` with REA/Ghidra 12.1.2). No three.js here, so
// the rules run under Bun's test runner; `sky-clouds.ts` draws them. Coordinates are Torque's (x right, y forward, z up) and
// relative to the camera, as the sky's.
//
// What the binary does (`Sky::render` `bin:0x611d90`, `Cloud::render` `bin:0x611790`):
//
// * `Sky::loadDml` takes every material from the eighth entry on as a cloud layer (`CloudMaterialOffset` 7, `sky.cc:1242`),
//   clamp off (the texture repeats). `Sky::initSkyData` `bin:0x6108a0` sets, for each of the three layers, `setHeights(h,
//   h - 0.05, 0.05)` with `h` = `cloudHeightPer[i]` (`0x722090` double 0.05, `0x7289d4` float 0.05) and `setSpeed(windDir *
//   cloudSpeed[i])`, `windDir` the wind's xy normalised, then `setPoints`.
// * `Cloud::setPoints` `bin:0x60ffb0`: a 5 x 5 grid over x and y in `[-R, R]` (`R = Cloud::mRadius = visibleDistance * 0.95`,
//   `bin:0x9b4840`), `xyDiff = 2R / 4` (`0x7252b0` double 0.25 times `2R`), z by the 25-entry table below (centre `R * h`,
//   ring `R * (h - 0.05)`, edge `R * 0.05`), then the four corners pulled onto one plane (`0.5` at `0x71c730`, `2.0` at
//   `0x71c6c0`).
// * `Cloud::calcAlpha` `bin:0x60dec0`: `1.3 - |xy| / R` (`0x746828` float 1.3), below 0.4 (`0x728c98`) is 0, above 0.8
//   (`0x7278b8`) is 1.
// * `Cloud::render`: draws 16 quads, each a `GL_TRIANGLE_FAN` of the grid points `+0, +5, +6, +1` (two triangles
//   `(a, b, c)` and `(a, c, d)`), clipped to the four planes `(+-sin a, 0, cos a)` and `(0, +-sin a, cos a)` through the
//   camera, `a = atan(lowerBanHeight / half)`, with `GL_MODULATE` colour `(1, 1, 1, vertexAlpha)` times the texel, blended
//   `GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA` (`0x302, 0x303`) into the 8-bit framebuffer. Texture coordinates of grid point
//   `(x, y)`: `(x * 1 + baseOffset.x, y * 1 + baseOffset.y)`: the binary ADDS the y offset (`bin:0x61185e` `FADD [ESI +
//   0x1b8]`), where stock 1.4 `sky.cc:1505` subtracts it. The scale is the constructor's 1 (`bin:0x60dade`,
//   `setTextPer` is never called, `bin:0x60e190` is not even a function).
// * `Cloud::updateCoord` `bin:0x60dc50`: `baseOffset += speed * offset`, then each axis wrapped into `[0, 1)` (a negative
//   speed wraps toward `(-1, 0]`). `offset` is `(now - last) / 32` (`0x7232d0` double 1/32; sim ms), 1 on the first draw
//   (`bin:0x6117a9`), and `last` is the time of the layer's last draw.
// * `Sky::render` draws layers `0 .. min(smNumCloudsOn, mNumCloudLayers)` when `smCloudsOn && mStormCloudsOn && smSkyOn`
//   (`bin:0x904e2c..0x904e30` = 1, 1, 1, 3), after the box and before the bans, and only when `alphaBan[1] < 1 || depthInFog
//   < 0`.
import { encodedBanBlend } from './sky-ban-blend.ts';

/** `MAX_NUM_LAYERS` (`sky.h`; `smNumCloudsOn` starts at 3, `bin:0x904e30`). */
export const MAX_CLOUD_LAYERS = 3;
/** `CloudMaterialOffset` (`sky.h:176`): the `.dml` entries before the first cloud layer. */
export const CLOUD_MATERIAL_OFFSET = 7;
/** `setHeights(h, h - 0.05, 0.05)`: the ring's drop below the centre and the edge's height (`bin:0x6108a0`). */
export const CLOUD_RING_DROP = 0.05;
export const CLOUD_EDGE_HEIGHT = 0.05;
/** The grid is 5 x 5 points, 4 x 4 quads. */
export const CLOUD_GRID = 5;
export const CLOUD_CELLS = 16;
/** `Cloud::render`'s tick: the offset is the elapsed time in units of 32 ms (`bin:0x7232d0`). */
export const CLOUD_TICK_MS = 32;

/** The determinant at or below which a ray counts as parallel to a triangle (the shader's `PARALLEL` is the same). */
const PARALLEL = 1e-6;

/** A Torque point. */
export type Point = readonly [x: number, y: number, z: number];

/** The cloud layers a `.dml` with `entries` materials holds (at most three: the layer table's size). */
export const cloudLayerCount = (entries: number) =>
  Math.min(MAX_CLOUD_LAYERS, Math.max(0, entries - CLOUD_MATERIAL_OFFSET));

/** `Sky::initSkyData` `bin:0x6108a0`: the centre, ring and edge heights of a layer, as fractions of the radius. */
export const cloudHeights = (heightPer: number) => ({
  centre: heightPer,
  edge: CLOUD_EDGE_HEIGHT,
  ring: Math.fround(heightPer - CLOUD_RING_DROP)
});

/**
 * `Cloud::setPoints` `bin:0x60ffb0`: the 25 grid points of a layer for radius `radius`. The z table is `edge` on the outer
 * ring, `ring` on the ring inside it and `centre` in the middle; the four corners are then moved onto the plane of their
 * neighbours (`mPoints[0] = P6 + ((P5 + (P1 - P5) * 0.5) - P6) * 2`, and the same for 4, 20 and 24).
 */
export const cloudPoints = (
  radius: number,
  heights: ReturnType<typeof cloudHeights>
): Point[] => {
  const step = (radius + radius) * 0.25;
  const centre = radius * heights.centre;
  const ring = radius * heights.ring;
  const edge = radius * heights.edge;
  // Stock `zValue[25]` (`sky.cc:1372`); the binary's stack initialisation (`bin:0x60ffb0`) has the same layout.
  const z = [
    edge,
    edge,
    edge,
    edge,
    edge,
    edge,
    ring,
    ring,
    ring,
    edge,
    edge,
    ring,
    centre,
    ring,
    edge,
    edge,
    ring,
    ring,
    ring,
    edge,
    edge,
    edge,
    edge,
    edge,
    edge
  ];
  const points: [number, number, number][] = [];

  for (let y = 0; y < CLOUD_GRID; y += 1) {
    for (let x = 0; x < CLOUD_GRID; x += 1) {
      points.push([
        -radius + step * x,
        radius - step * y,
        z[y * CLOUD_GRID + x] ?? 0
      ]);
    }
  }

  /** `target = base + (((p + (q - p) * 0.5) - base) * 2)`. */
  const corner = (target: number, base: number, p: number, q: number) => {
    const a = points[base];
    const b = points[p];
    const c = points[q];

    if (a === undefined || b === undefined || c === undefined) {
      return;
    }

    points[target] = [
      a[0] + (b[0] + (c[0] - b[0]) * 0.5 - a[0]) * 2,
      a[1] + (b[1] + (c[1] - b[1]) * 0.5 - a[1]) * 2,
      a[2] + (b[2] + (c[2] - b[2]) * 0.5 - a[2]) * 2
    ];
  };

  // Stock `sky.cc:1380-1391`: (target, base, p, q) with `vec = (P[p] + (P[q] - P[p]) * 0.5) - P[base]`.
  corner(0, 6, 5, 1);
  corner(4, 8, 9, 3);
  corner(20, 16, 21, 15);
  corner(24, 18, 23, 19);

  return points;
};

/** `Cloud::calcAlpha` `bin:0x60dec0`: the vertex alpha of every grid point, from its distance to the vertical axis. */
export const cloudAlphas = (points: readonly Point[], radius: number) =>
  points.map(([x, y]) => {
    const alpha = 1.3 - Math.hypot(x, y) / radius;

    if (alpha < 0.4) {
      return 0;
    }

    return alpha > 0.8 ? 1 : alpha;
  });

/** A wind's xy normalised, as `Sky::initSkyData` does for the cloud direction; a calm wind gives no direction. */
export const windDirection = (x: number, y: number) => {
  const length = Math.hypot(x, y);

  // `HYPOTHESIS`: the engine's `Point2F::normalize` of a zero vector is not decompiled; a calm wind scrolls nothing here.
  return length === 0 ? ([0, 0] as const) : ([x / length, y / length] as const);
};

/** `setSpeed(windDir * cloudSpeed[i])`: a layer's texture speed, in texture units per 32 ms tick. */
export const cloudSpeed = (wind: readonly [number, number], speed: number) =>
  [wind[0] * speed, wind[1] * speed] as const;

/** The time a draw advances the scroll by, in ticks: 1 on a layer's first draw, else `(now - last) / 32` (ms). */
export const cloudOffset = (nowMs: number, lastMs: number | undefined) =>
  lastMs === undefined ? 1 : (nowMs - lastMs) / CLOUD_TICK_MS;

/** `Cloud::updateCoord` for one axis: add `speed * offset`, then wrap into `[0, 1)` (toward `(-1, 0]` for a negative speed). */
export const advanceCoordinate = (
  base: number,
  speed: number,
  offset: number
) => {
  const moved = base + speed * offset;

  return speed < 0 ? moved - Math.ceil(moved) : moved - Math.floor(moved);
};

/** The scroll of one layer: its base offset and the time of its last draw. */
export type CloudScroll = {
  /** Whether the layer has drawn: a flag, not `lastMs: undefined`, which makes the field tagged and boxes every store (T-340). */
  drawn: boolean;
  lastMs: number;
  /** The time of the draw in progress, written by the caller before {@link advanceScroll}. */
  nowMs: number;
  x: number;
  y: number;
};

/** A fresh scroll (`mBaseOffset (0, 0)`, `mLastTime 0`: never drawn). */
export const createCloudScroll = (): CloudScroll => ({
  drawn: false,
  lastMs: 0,
  nowMs: 0,
  x: 0,
  y: 0
});

/** One draw of a layer at `nowMs` (`Cloud::render` then `updateCoord`): moves the scroll in place, no allocation. */
export const stepCloudScroll = (
  scroll: CloudScroll,
  speed: readonly [number, number],
  nowMs: number
) => {
  scroll.nowMs = nowMs;
  advanceScroll(scroll, speed);
};

/** {@link stepCloudScroll} at `time.seconds` (times 1000), read from an object so no double is passed (T-340). */
export const stepCloudScrollTo = (
  scroll: CloudScroll,
  speed: readonly [number, number],
  time: { readonly seconds: number }
) => {
  scroll.nowMs = time.seconds * 1000;
  advanceScroll(scroll, speed);
};

/** The step itself, at `scroll.nowMs`: `cloudOffset` and `advanceCoordinate` written inline (the same operations). */
const advanceScroll = (
  scroll: CloudScroll,
  speed: readonly [number, number]
) => {
  const offset = scroll.drawn
    ? (scroll.nowMs - scroll.lastMs) / CLOUD_TICK_MS
    : 1;

  scroll.drawn = true;
  scroll.lastMs = scroll.nowMs;

  const movedX = scroll.x + speed[0] * offset;
  const movedY = scroll.y + speed[1] * offset;

  scroll.x =
    speed[0] < 0 ? movedX - Math.ceil(movedX) : movedX - Math.floor(movedX);
  scroll.y =
    speed[1] < 0 ? movedY - Math.ceil(movedY) : movedY - Math.floor(movedY);
};

/** The texture coordinate of grid point `(x, y)` (`bin:0x611790`: scale 1, the y offset added). */
export const cloudTexCoord = (
  x: number,
  y: number,
  scroll: Pick<CloudScroll, 'x' | 'y'>
) => [x + scroll.x, y + scroll.y] as const;

/**
 * Whether a point survives the four clip planes of `Sky::render` (`bin:0x611d90`): `(+-sin a, 0, cos a)` and `(0, +-sin a,
 * cos a)` through the camera, `a = atan(lower / half)`. It is `z >= lower / half * max(|x|, |y|)`, the same cone as the box
 * sides' clip at the lower ban height, so a point on a ray survives exactly where the box side does.
 */
export const cloudKeeps = (lower: number, half: number, [x, y, z]: Point) => {
  const angle = Math.atan(lower / half);
  const xy = Math.sin(angle);
  const zz = Math.cos(angle);

  return (
    xy * x + zz * z >= 0 &&
    -xy * x + zz * z >= 0 &&
    xy * y + zz * z >= 0 &&
    -xy * y + zz * z >= 0
  );
};

/** The three-vertex draws of the grid: for cell `i` (row `i >> 2`, column `i & 3`) the fan `a, b, c, d` is `(a, b, c)`, `(a, c, d)`. */
export const cellVertices = (cell: number) => {
  const start = (cell >> 2) * CLOUD_GRID + (cell & 3);

  // `Cloud::setRenderPoints`: offsets `{0, 5, 6, 1}`.
  return [start, start + 5, start + 6, start + 1] as const;
};

/** Floats per cell in {@link packCloudLayer}: four vertices (xyz, alpha) and the cell's bounds (min, max). */
export const CLOUD_CELL_VEC4S = 6;

/**
 * A layer's geometry as the shader reads it, per cell: the four fan vertices `a, b, c, d` as `(x, y, z, alpha)` and the
 * cell's axis-aligned bounds `(min x, min y, min z, 0)` and `(max x, max y, max z, 0)`.
 */
export const packCloudLayer = (
  points: readonly Point[],
  alphas: readonly number[]
) => {
  const data = new Float32Array(CLOUD_CELLS * CLOUD_CELL_VEC4S * 4);

  for (let cell = 0; cell < CLOUD_CELLS; cell += 1) {
    const base = cell * CLOUD_CELL_VEC4S * 4;
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];

    for (const [slot, index] of cellVertices(cell).entries()) {
      const point = points[index] ?? [0, 0, 0];

      for (let axis = 0; axis < 3; axis += 1) {
        data[base + slot * 4 + axis] = point[axis] ?? 0;
        min[axis] = Math.min(min[axis] ?? Infinity, point[axis] ?? 0);
        max[axis] = Math.max(max[axis] ?? -Infinity, point[axis] ?? 0);
      }

      data[base + slot * 4 + 3] = alphas[index] ?? 0;
    }

    for (let axis = 0; axis < 3; axis += 1) {
      data[base + 16 + axis] = min[axis] ?? 0;
      data[base + 20 + axis] = max[axis] ?? 0;
    }
  }

  return data;
};

/** Where a ray from the camera meets a layer. */
export type CloudHit = {
  /** The vertex alpha at the hit (`mAlpha` interpolated). */
  readonly alpha: number;
  /** The grid coordinate `(x, y)` at the hit, `0..4`, before the scroll offset. */
  readonly grid: readonly [number, number];
  /** The ray parameter. */
  readonly t: number;
};

/** The dot product. */
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** The cross product. */
const cross = (a: Point, b: Point): Point => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0]
];
/** The difference `a - b`. */
const sub = (a: Point, b: Point): Point => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2]
];

/**
 * The reference for the shader's ray cast (`sky-clouds.ts`), over the data {@link packCloudLayer} builds: the nearest hit of
 * the ray `t * direction` with the layer's 32 triangles (Moller-Trumbore), with the vertex alpha and grid coordinate
 * interpolated by the barycentric weights, which are perspective-correct along a ray.
 */
export const cloudRayHit = (
  data: Float32Array,
  direction: Point
): CloudHit | undefined => {
  let best: CloudHit | undefined;

  for (let cell = 0; cell < CLOUD_CELLS; cell += 1) {
    const base = cell * CLOUD_CELL_VEC4S * 4;
    /** The position of a cell's vertex by slot (a, b, c, d). */
    const vertex = (slot: number): Point => [
      data[base + slot * 4] ?? 0,
      data[base + slot * 4 + 1] ?? 0,
      data[base + slot * 4 + 2] ?? 0
    ];
    /** The alpha of a cell's vertex by slot. */
    const alpha = (slot: number) => data[base + slot * 4 + 3] ?? 0;
    const column = cell & 3;
    const row = cell >> 2;
    // Grid coordinates of a, b, c, d: (col, row), (col, row + 1), (col + 1, row + 1), (col + 1, row).
    const grid = [
      [column, row],
      [column, row + 1],
      [column + 1, row + 1],
      [column + 1, row]
    ] as const;

    for (const [first, second, third] of [
      [0, 1, 2],
      [0, 2, 3]
    ] as const) {
      const a = vertex(first);
      const e1 = sub(vertex(second), a);
      const e2 = sub(vertex(third), a);
      const p = cross(direction, e2);
      const det = dot(e1, p);

      if (Math.abs(det) <= PARALLEL) {
        continue;
      }

      const inverse = 1 / det;
      const toOrigin: Point = [-a[0], -a[1], -a[2]];
      const u = dot(toOrigin, p) * inverse;
      const q = cross(toOrigin, e1);
      const v = dot(direction, q) * inverse;
      const t = dot(e2, q) * inverse;

      if (u < 0 || v < 0 || u + v > 1 || t <= 0 || (best && t >= best.t)) {
        continue;
      }

      const w = 1 - u - v;
      const g0 = grid[first];
      const g1 = grid[second];
      const g2 = grid[third];

      best = {
        alpha: w * alpha(first) + u * alpha(second) + v * alpha(third),
        grid: [
          w * g0[0] + u * g1[0] + v * g2[0],
          w * g0[1] + u * g1[1] + v * g2[1]
        ],
        t
      };
    }
  }

  return best;
};

/**
 * The layer's blend on encoded bytes (`GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA` into the 8-bit framebuffer): `dst * (1 - a) +
 * texel * a`, with `a` the vertex alpha times the texel's alpha (`GL_MODULATE` of `(1, 1, 1, alpha)` with an RGBA texel).
 */
export const cloudBlend = (
  dst: number,
  texel: number,
  vertexAlpha: number,
  texelAlpha: number
) => encodedBanBlend(dst, texel, vertexAlpha * texelAlpha);
