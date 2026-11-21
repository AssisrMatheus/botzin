// T-466: the pure measures of `e2e/modern-match.ts`, the closing phase's match harness (a real match at every setting's
// highest level). Kept apart from the browser flow so Bun tests pin them. Frames are 8-bit RGB (`map-capture.ts` `decodePng`).
// spec: docs/specs/game/scenes/validation.md#the-match-harness-t-466
import type { Image } from './map-capture.ts';

/** A box in pixels, inclusive of `x0`/`y0`, exclusive of `x1`/`y1`. */
export type PixelBox = Readonly<{
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}>;

/** Clamps a box to an image; an empty box has `x1 <= x0` or `y1 <= y0`. */
export const clampBox = (
  box: PixelBox,
  image: Pick<Image, 'height' | 'width'>
): PixelBox => ({
  x0: Math.max(0, Math.min(image.width, Math.floor(box.x0))),
  x1: Math.max(0, Math.min(image.width, Math.ceil(box.x1))),
  y0: Math.max(0, Math.min(image.height, Math.floor(box.y0))),
  y1: Math.max(0, Math.min(image.height, Math.ceil(box.y1)))
});

/** Normalised device coordinates (`x` right, `y` up, -1 to 1) to pixels of an image. */
export const ndcToPixel = (
  ndc: Readonly<{ x: number; y: number }>,
  image: Pick<Image, 'height' | 'width'>
) => ({
  x: ((ndc.x + 1) / 2) * image.width,
  y: ((1 - ndc.y) / 2) * image.height
});

/**
 * The per-pixel difference of two frames inside a box: each pixel's largest channel difference (0 to 255); returns the
 * mean, the 99th percentile and the share of pixels above `level`. Frames must have one size.
 */
export const boxDifference = (
  a: Image,
  b: Image,
  box: PixelBox,
  level = 24
) => {
  if (a.width !== b.width || a.height !== b.height)
    throw new Error('frames differ in size');

  const { x0, x1, y0, y1 } = clampBox(box, a);
  const values: number[] = [];

  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const at = (y * a.width + x) * 3;
      let most = 0;

      for (let channel = 0; channel < 3; channel += 1) {
        const delta = Math.abs(
          (a.data[at + channel] ?? 0) - (b.data[at + channel] ?? 0)
        );

        if (delta > most) most = delta;
      }

      values.push(most);
    }
  }

  if (values.length === 0) return { above: 0, mean: 0, p99: 0, pixels: 0 };
  values.sort((left, right) => left - right);

  return {
    above: values.filter((value) => value > level).length / values.length,
    mean: values.reduce((sum, value) => sum + value, 0) / values.length,
    p99:
      values[Math.min(values.length - 1, Math.floor(values.length * 0.99))] ??
      0,
    pixels: values.length
  };
};

/**
 * The velocity view's verdict in a box (`frame.view` `velocity`: `rg = velocity x stretch + 0.5`, so a still pixel reads
 * 128, 128): the share of pixels whose red or green leaves 128 by more than `level`.
 */
export const movingShare = (image: Image, box: PixelBox, level = 6) => {
  const { x0, x1, y0, y1 } = clampBox(box, image);
  let moving = 0;
  let total = 0;

  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const at = (y * image.width + x) * 3;
      const red = image.data[at] ?? 128;
      const green = image.data[at + 1] ?? 128;

      total += 1;
      if (Math.abs(red - 128) > level || Math.abs(green - 128) > level)
        moving += 1;
    }
  }

  return total === 0 ? 0 : moving / total;
};

/** Luma of the brightest pixels in a box: the count above `level` and the peak (Rec. 709 weights on encoded values). */
export const brightIn = (image: Image, box: PixelBox, level = 200) => {
  const { x0, x1, y0, y1 } = clampBox(box, image);
  let count = 0;
  let peak = 0;

  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const at = (y * image.width + x) * 3;
      const luma =
        0.2126 * (image.data[at] ?? 0) +
        0.7152 * (image.data[at + 1] ?? 0) +
        0.0722 * (image.data[at + 2] ?? 0);

      if (luma > level) count += 1;
      if (luma > peak) peak = luma;
    }
  }

  return { count, peak };
};

/** Readings flattened to numbers, as `mvp.ts` `gatedCounters` gives them. */
export type Counters = Readonly<Record<string, number>>;

/**
 * Counter keys that move with the frame, not with ownership: draw calls, the projected shadows' live centres and
 * timers, the newest decal's place, the audio voices, the GPU timing queries, and the frames counter.
 */
const VOLATILE = [
  /^calls$/u,
  /^shadows\./u,
  /^decals\.newest/u,
  /^audio\./u,
  /^live\.frames$/u,
  /^programsSize$/u
];

/** The counters a restart or a settings round trip must bring back: every key but the volatile ones. */
export const ownedCounters = (counters: Counters): Counters =>
  Object.fromEntries(
    Object.entries(counters).filter(
      ([key]) => !VOLATILE.some((pattern) => pattern.test(key))
    )
  );

/** The keys whose value differs between two readings, as `key before -> after`. */
export const countersDiffer = (before: Counters, after: Counters) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((key) => before[key] !== after[key])
    .sort()
    .map((key) => `${key} ${String(before[key])} -> ${String(after[key])}`);

/** The share of a box's pixels whose luma rose by more than `level` from `before` to `after` (a glow against its scene). */
export const brighterShare = (
  before: Image,
  after: Image,
  box: PixelBox,
  level = 40
) => {
  const { x0, x1, y0, y1 } = clampBox(box, after);
  let brighter = 0;
  let total = 0;
  /** Rec. 709 luma of the pixel at `at`. */
  const luma = (image: Image, at: number) =>
    0.2126 * (image.data[at] ?? 0) +
    0.7152 * (image.data[at + 1] ?? 0) +
    0.0722 * (image.data[at + 2] ?? 0);

  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const at = (y * after.width + x) * 3;

      total += 1;
      if (luma(after, at) - luma(before, at) > level) brighter += 1;
    }
  }

  return total === 0 ? 0 : brighter / total;
};

/** A frame's luma ratio to another, block-averaged: one value per `block`² pixels (off-frame luma under 8 reads 1). */
export type RatioMap = Readonly<{
  data: Float32Array;
  height: number;
  width: number;
}>;

/** Rec. 601 luma of the pixel at byte offset `at`. */
const lumaAt = (data: Uint8Array, at: number) =>
  0.299 * (data[at] ?? 0) +
  0.587 * (data[at + 1] ?? 0) +
  0.114 * (data[at + 2] ?? 0);

/**
 * The ratio of `on`'s luma to `off`'s, averaged over `block`² blocks (T-450 final validator, the cloud-shadow drift and
 * mask checks): the ground's static texture cancels, the cloud shadow's mask stays.
 */
export const ratioMap = (on: Image, off: Image, block: number): RatioMap => {
  if (on.width !== off.width || on.height !== off.height)
    throw new Error('frames differ in size');

  const width = Math.floor(on.width / block);
  const height = Math.floor(on.height / block);
  const data = new Float32Array(width * height);

  for (let by = 0; by < height; by += 1) {
    for (let bx = 0; bx < width; bx += 1) {
      let a = 0;
      let b = 0;

      for (let y = by * block; y < (by + 1) * block; y += 1) {
        for (let x = bx * block; x < (bx + 1) * block; x += 1) {
          const at = (y * on.width + x) * 3;

          a += lumaAt(on.data, at);
          b += lumaAt(off.data, at);
        }
      }

      data[by * width + bx] = b >= 8 * block * block ? a / b : 1;
    }
  }

  return { data, height, width };
};

/** The mean absolute difference of `b` shifted by (`dx`, `dy`) cells against `a`, over their overlap. */
export const shiftedDifference = (
  a: RatioMap,
  b: RatioMap,
  dx: number,
  dy: number
) => {
  let sum = 0;
  let count = 0;

  for (
    let y = Math.max(0, -dy);
    y < Math.min(a.height, a.height - dy);
    y += 1
  ) {
    for (
      let x = Math.max(0, -dx);
      x < Math.min(a.width, a.width - dx);
      x += 1
    ) {
      sum += Math.abs(
        (a.data[y * a.width + x] ?? 0) -
          (b.data[(y + dy) * b.width + x + dx] ?? 0)
      );
      count += 1;
    }
  }

  return count === 0 ? Number.POSITIVE_INFINITY : sum / count;
};

/**
 * The shift of `b` against `a` (cells, `x` right, `y` down) that matches them best, searched over +-`reach` cells, with
 * a parabola through the neighbours for the sub-cell part; also the difference at the best shift and at no shift.
 */
export const bestShift = (a: RatioMap, b: RatioMap, reach: number) => {
  let best = { dx: 0, dy: 0, error: Number.POSITIVE_INFINITY };

  for (let dy = -reach; dy <= reach; dy += 1) {
    for (let dx = -reach; dx <= reach; dx += 1) {
      const error = shiftedDifference(a, b, dx, dy);

      if (error < best.error) best = { dx, dy, error };
    }
  }

  /** The parabola's vertex offset through three errors at -1, 0, +1. */
  const vertex = (minus: number, middle: number, plus: number) => {
    const curve = minus - 2 * middle + plus;

    return curve > 1e-12
      ? Math.max(-0.5, Math.min(0.5, (minus - plus) / (2 * curve)))
      : 0;
  };
  const x =
    best.dx +
    vertex(
      shiftedDifference(a, b, best.dx - 1, best.dy),
      best.error,
      shiftedDifference(a, b, best.dx + 1, best.dy)
    );
  const y =
    best.dy +
    vertex(
      shiftedDifference(a, b, best.dx, best.dy - 1),
      best.error,
      shiftedDifference(a, b, best.dx, best.dy + 1)
    );

  return { error: best.error, still: shiftedDifference(a, b, 0, 0), x, y };
};

/** The spread of a ratio map: its standard deviation (a flat map has no shape to follow). */
export const ratioSpread = (map: RatioMap) => {
  let sum = 0;
  let squares = 0;

  for (const value of map.data) {
    sum += value;
    squares += value * value;
  }

  const mean = sum / Math.max(map.data.length, 1);

  return Math.sqrt(
    Math.max(0, squares / Math.max(map.data.length, 1) - mean * mean)
  );
};

/** Pearson correlation of two ratio maps of one size (1: the same mask). */
export const ratioCorrelation = (a: RatioMap, b: RatioMap) => {
  const n = Math.min(a.data.length, b.data.length);
  let sa = 0;
  let sb = 0;

  for (let i = 0; i < n; i += 1) {
    sa += a.data[i] ?? 0;
    sb += b.data[i] ?? 0;
  }

  const ma = sa / Math.max(n, 1);
  const mb = sb / Math.max(n, 1);
  let cov = 0;
  let va = 0;
  let vb = 0;

  for (let i = 0; i < n; i += 1) {
    const da = (a.data[i] ?? 0) - ma;
    const db = (b.data[i] ?? 0) - mb;

    cov += da * db;
    va += da * da;
    vb += db * db;
  }

  return va > 0 && vb > 0 ? cov / Math.sqrt(va * vb) : 0;
};
