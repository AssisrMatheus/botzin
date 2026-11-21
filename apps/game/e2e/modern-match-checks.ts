// T-466: the pure measures of `e2e/modern-match.ts`, the closing phase's match harness (a real match at every setting's
// highest level). Kept apart from the browser flow so Bun tests pin them. Frames are 8-bit RGB (`map-capture.ts` `decodePng`).
// spec: docs/specs/game/scenes/validation.md#the-match-harness-t-466
import type { Image } from './map-capture.ts';

/** A box in pixels, inclusive of `x0`/`y0`, exclusive of `x1`/`y1`. */
export type PixelBox = Readonly<{ x0: number; x1: number; y0: number; y1: number }>;

/** Clamps a box to an image; an empty box has `x1 <= x0` or `y1 <= y0`. */
export const clampBox = (box: PixelBox, image: Pick<Image, 'height' | 'width'>): PixelBox => ({
  x0: Math.max(0, Math.min(image.width, Math.floor(box.x0))),
  x1: Math.max(0, Math.min(image.width, Math.ceil(box.x1))),
  y0: Math.max(0, Math.min(image.height, Math.floor(box.y0))),
  y1: Math.max(0, Math.min(image.height, Math.ceil(box.y1)))
});

/** Normalised device coordinates (`x` right, `y` up, -1 to 1) to pixels of an image. */
export const ndcToPixel = (
  ndc: Readonly<{ x: number; y: number }>,
  image: Pick<Image, 'height' | 'width'>
) => ({ x: ((ndc.x + 1) / 2) * image.width, y: ((1 - ndc.y) / 2) * image.height });

/**
 * The per-pixel difference of two frames inside a box: each pixel's largest channel difference (0 to 255); returns the
 * mean, the 99th percentile and the share of pixels above `level`. Frames must have one size.
 */
export const boxDifference = (a: Image, b: Image, box: PixelBox, level = 24) => {
  if (a.width !== b.width || a.height !== b.height) throw new Error('frames differ in size');

  const { x0, x1, y0, y1 } = clampBox(box, a);
  const values: number[] = [];

  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const at = (y * a.width + x) * 3;
      let most = 0;

      for (let channel = 0; channel < 3; channel += 1) {
        const delta = Math.abs((a.data[at + channel] ?? 0) - (b.data[at + channel] ?? 0));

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
    p99: values[Math.min(values.length - 1, Math.floor(values.length * 0.99))] ?? 0,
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
      if (Math.abs(red - 128) > level || Math.abs(green - 128) > level) moving += 1;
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
        0.2126 * (image.data[at] ?? 0) + 0.7152 * (image.data[at + 1] ?? 0) + 0.0722 * (image.data[at + 2] ?? 0);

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
const VOLATILE = [/^calls$/u, /^shadows\./u, /^decals\.newest/u, /^audio\./u, /^live\.frames$/u, /^programsSize$/u];

/** The counters a restart or a settings round trip must bring back: every key but the volatile ones. */
export const ownedCounters = (counters: Counters): Counters =>
  Object.fromEntries(Object.entries(counters).filter(([key]) => !VOLATILE.some((pattern) => pattern.test(key))));

/** The keys whose value differs between two readings, as `key before -> after`. */
export const countersDiffer = (before: Counters, after: Counters) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((key) => before[key] !== after[key])
    .sort()
    .map((key) => `${key} ${String(before[key])} -> ${String(after[key])}`);

/** The share of a box's pixels whose luma rose by more than `level` from `before` to `after` (a glow against its scene). */
export const brighterShare = (before: Image, after: Image, box: PixelBox, level = 40) => {
  const { x0, x1, y0, y1 } = clampBox(box, after);
  let brighter = 0;
  let total = 0;
  /** Rec. 709 luma of the pixel at `at`. */
  const luma = (image: Image, at: number) =>
    0.2126 * (image.data[at] ?? 0) + 0.7152 * (image.data[at + 1] ?? 0) + 0.0722 * (image.data[at + 2] ?? 0);

  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const at = (y * after.width + x) * 3;

      total += 1;
      if (luma(after, at) - luma(before, at) > level) brighter += 1;
    }
  }

  return total === 0 ? 0 : brighter / total;
};
