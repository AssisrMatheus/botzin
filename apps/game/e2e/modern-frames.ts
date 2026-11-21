// The numbers `e2e/modern.ts` reads from its frames (T-452): whether a frame is drawn (not black) and how far two frames
// of one pose agree. Pure over decoded RGB images (`map-capture.ts` `decodePng`), so Bun tests run it.
// spec: docs/specs/game/scenes/validation.md#the-harness
import type { Image } from './map-capture.ts';

/** A frame counts as drawn when its mean luma is at least this (0 to 255)... */
export const MIN_MEAN_LUMA = 12;
/** ...and at least this share of its pixels has a channel above {@link DARK_LEVEL}. */
export const MIN_LIT_FRACTION = 0.5;
/** A pixel whose every channel is at or below this is dark. */
export const DARK_LEVEL = 16;
/**
 * ...and its luma's standard deviation is at least this (0 to 255): a frame of one flat colour is not drawn, however
 * bright. T-454's poisoned scene pass left the canvas at the page background, rgb(16, 20, 24), standard deviation 0,
 * which passed the two checks above with a lit share of 1 (T-450 handoff, "Known issues to carry"). A real frame of a
 * scene is far above it (sky gradients, terrain texture, HUD).
 */
export const MIN_LUMA_STDEV = 1;

/** Mean Rec. 709 luma, its standard deviation and the share of pixels that are not dark. */
// spec: docs/specs/game/scenes/validation.md#the-harness
export const frameStats = ({ data, height, width }: Image) => {
  const pixels = width * height;
  let luma = 0;
  let lumaSquares = 0;
  let lit = 0;

  for (let at = 0; at < pixels * 3; at += 3) {
    const r = data[at] ?? 0;
    const g = data[at + 1] ?? 0;
    const b = data[at + 2] ?? 0;

    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;

    luma += y;
    lumaSquares += y * y;
    if (r > DARK_LEVEL || g > DARK_LEVEL || b > DARK_LEVEL) lit += 1;
  }

  const meanLuma = pixels === 0 ? 0 : luma / pixels;

  return {
    litFraction: pixels === 0 ? 0 : lit / pixels,
    lumaStdev:
      pixels === 0
        ? 0
        : Math.sqrt(Math.max(lumaSquares / pixels - meanLuma * meanLuma, 0)),
    meanLuma
  };
};

/**
 * The mean Rec. 709 luma of the square of side `2 * half + 1` pixels around the screen fraction `(u, v)` (0..1 from the
 * top left), clamped to the frame: a feature scene's probe (T-454, the `shadows` scene's inside and outside points).
 */
// spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built
export const probeLuma = (
  { data, height, width }: Image,
  u: number,
  v: number,
  half = 7
) => {
  const cx = Math.round(u * (width - 1));
  const cy = Math.round(v * (height - 1));
  let luma = 0;
  let count = 0;

  for (
    let y = Math.max(0, cy - half);
    y <= Math.min(height - 1, cy + half);
    y += 1
  ) {
    for (
      let x = Math.max(0, cx - half);
      x <= Math.min(width - 1, cx + half);
      x += 1
    ) {
      const at = (y * width + x) * 3;

      luma +=
        0.2126 * (data[at] ?? 0) +
        0.7152 * (data[at + 1] ?? 0) +
        0.0722 * (data[at + 2] ?? 0);
      count += 1;
    }
  }

  return count === 0 ? Number.NaN : luma / count;
};

/** Whether a frame is drawn: bright enough on average, mostly not dark, and not one flat colour. */
export const isDrawn = (stats: ReturnType<typeof frameStats>) =>
  stats.meanLuma >= MIN_MEAN_LUMA &&
  stats.litFraction >= MIN_LIT_FRACTION &&
  stats.lumaStdev >= MIN_LUMA_STDEV;

/** A rectangle of rows and columns, as fractions of the frame (0 to 1). */
export type Region = Readonly<{
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}>;

/** The whole frame. */
export const WHOLE: Region = { x0: 0, x1: 1, y0: 0, y1: 1 };

/**
 * How far two frames of one size agree inside `region`: the share of pixels whose every channel differs by at most
 * `tolerance`, and the mean absolute channel difference. Frames of different sizes agree nowhere.
 */
// spec: docs/specs/game/scenes/validation.md#the-harness
export const agreement = (
  a: Image,
  b: Image,
  tolerance: number,
  region: Region = WHOLE
) => {
  if (a.width !== b.width || a.height !== b.height) {
    return { meanDifference: 255, pixels: 0, share: 0 };
  }

  const x0 = Math.floor(region.x0 * a.width);
  const x1 = Math.ceil(region.x1 * a.width);
  const y0 = Math.floor(region.y0 * a.height);
  const y1 = Math.ceil(region.y1 * a.height);
  let within = 0;
  let total = 0;
  let difference = 0;

  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const at = (y * a.width + x) * 3;
      let worst = 0;

      for (let channel = 0; channel < 3; channel += 1) {
        const delta = Math.abs(
          (a.data[at + channel] ?? 0) - (b.data[at + channel] ?? 0)
        );

        difference += delta;
        if (delta > worst) worst = delta;
      }

      if (worst <= tolerance) within += 1;
      total += 1;
    }
  }

  return {
    meanDifference: total === 0 ? 0 : difference / (total * 3),
    pixels: total,
    share: total === 0 ? 0 : within / total
  };
};

/**
 * A luma step to a right or lower neighbour above this (0 to 255) counts as a full jump (T-456): about three quarters of
 * the dark-wire-on-sky range of the `resolve` feature scene (luma 16 to 210), which an anti-aliased edge spreads over two
 * or more pixels and an aliased one takes in one.
 */
export const EDGE_STEP = 150;

/**
 * The edge-gradient measure of an anti-aliasing level on a still frame (T-456, temporal-aa.md oracle addition 2): how
 * many pixels have a luma step above `threshold` to their right or lower neighbour (an aliased edge is one full jump; an
 * anti-aliased one spreads it over several smaller steps), that count as a share of the region, and the mean step size.
 */
// spec: docs/modern-rendering/temporal-aa.md#as-built-t-456
export const edgeStats = (
  { data, height, width }: Image,
  threshold = EDGE_STEP,
  region: Region = WHOLE
) => {
  const x0 = Math.floor(region.x0 * width);
  const x1 = Math.min(width - 1, Math.ceil(region.x1 * width));
  const y0 = Math.floor(region.y0 * height);
  const y1 = Math.min(height - 1, Math.ceil(region.y1 * height));
  /** Rec. 709 luma of one pixel. */
  const luma = (x: number, y: number) => {
    const at = (y * width + x) * 3;

    return (
      0.2126 * (data[at] ?? 0) +
      0.7152 * (data[at + 1] ?? 0) +
      0.0722 * (data[at + 2] ?? 0)
    );
  };
  let hard = 0;
  let total = 0;
  let sum = 0;

  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const here = luma(x, y);
      const step = Math.max(
        Math.abs(here - luma(x + 1, y)),
        Math.abs(here - luma(x, y + 1))
      );

      sum += step;
      if (step > threshold) hard += 1;
      total += 1;
    }
  }

  return {
    hardEdges: hard,
    hardShare: total === 0 ? 0 : hard / total,
    meanStep: total === 0 ? 0 : sum / total
  };
};
