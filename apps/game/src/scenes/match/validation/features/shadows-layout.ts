// The `shadows` feature scene's layout as data (T-454): the ground's mound, where a point's shadow lands for a sun
// direction, and the frame check's two probes (inside the column's predicted shadow, and beside it). Pure: no three.js,
// so Bun tests run it.
// spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built

/** The ground's side and grid, metres and quads per side. */
export const GROUND_SIZE = 120;
export const GROUND_GRID = 192;
/** The column: side and height, metres, at the origin. */
export const COLUMN_SIDE = 1.5;
export const COLUMN_HEIGHT = 8;
/** The mound: Torque centre, radius and height, metres. */
const MOUND = { height: 5, radius: 10, x: -22, y: 22 } as const;
/** How far beside the shadow the outside probe sits, metres (the column is 1.5 m wide). */
const PROBE_SIDE = 4;
/** Where along the shadow, from the column's foot, the inside probe sits (0 = foot, 1 = the top's shadow). */
const PROBE_ALONG = 0.45;

/** The ground height at Torque `(x, y)`: flat, with one smooth mound (cosine profile) to shade the ground behind it. */
// spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built
export const groundHeight = (x: number, y: number) => {
  const distance = Math.hypot(x - MOUND.x, y - MOUND.y);

  return distance >= MOUND.radius
    ? 0
    : (MOUND.height * (1 + Math.cos((Math.PI * distance) / MOUND.radius))) / 2;
};

/**
 * Where the shadow of the point `top` (Torque) lands on the ground for a sun toward which `toSun` points (Torque, unit):
 * a march down the ray in 5 cm steps until it meets {@link groundHeight}; `undefined` for a sun at or below the horizon.
 */
// spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built
export const shadowOnGround = (
  top: readonly [number, number, number],
  toSun: readonly [number, number, number]
): [number, number, number] | undefined => {
  if (toSun[2] <= 0.01) return undefined;

  for (let t = 0; t < 2000; t += 0.05) {
    const x = top[0] - toSun[0] * t;
    const y = top[1] - toSun[1] * t;
    const z = top[2] - toSun[2] * t;
    const ground = groundHeight(x, y);

    if (z <= ground) return [x, y, ground];
  }

  return undefined;
};

/** The inside and outside probes' Torque points for a sun direction: along the column's shadow, and beside it. */
// spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built
export const probePoints = (toSun: readonly [number, number, number]) => {
  const tip = shadowOnGround([0, 0, COLUMN_HEIGHT], toSun);

  if (tip === undefined) return undefined;

  const along = [tip[0] * PROBE_ALONG, tip[1] * PROBE_ALONG] as const;
  const length = Math.hypot(tip[0], tip[1]);
  // The horizontal perpendicular to the shadow, toward +x of it.
  const side =
    length > 0
      ? ([tip[1] / length, -tip[0] / length] as const)
      : ([1, 0] as const);
  const outside = [
    along[0] + side[0] * PROBE_SIDE,
    along[1] + side[1] * PROBE_SIDE
  ] as const;

  return {
    inside: [along[0], along[1], groundHeight(along[0], along[1])] as const,
    outside: [
      outside[0],
      outside[1],
      groundHeight(outside[0], outside[1])
    ] as const,
    tip
  };
};

/** The penumbra band's share of the light-to-shadow range cut off at each end. */
const BAND_MARGIN = 0.15;

/**
 * The grain of a shadow edge (T-454 wave-B fix): over the pixels of an RGBA frame inside `box` (pixel bounds) whose luma
 * lies inside the penumbra band, `BAND_MARGIN` of the range in from the lit (`lit`) and shadowed (`shadowed`) lumas, the
 * mean distance of a pixel's luma from the mean of its four neighbours, over the range. A smooth penumbra is a ramp,
 * whose four-neighbour mean is the pixel itself: near 0. A disc rotated per pixel by a fixed noise (r187
 * `PCFShadowFilter`'s way, the grain T-454 attempt 3 removed) gives each pixel a different subset of the edge: a static
 * dither of several percent of the range.
 */
// spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built
export const edgeGrain = (
  pixels: Uint8Array,
  width: number,
  box: Readonly<{ x0: number; x1: number; y0: number; y1: number }>,
  lit: number,
  shadowed: number
) => {
  const range = lit - shadowed;
  const low = shadowed + range * BAND_MARGIN;
  const high = lit - range * BAND_MARGIN;
  /** Rec. 709 luma of the pixel at (x, y). */
  const lumaAt = (x: number, y: number) => {
    const at = (y * width + x) * 4;

    return (
      0.2126 * (pixels[at] ?? 0) +
      0.7152 * (pixels[at + 1] ?? 0) +
      0.0722 * (pixels[at + 2] ?? 0)
    );
  };
  let sum = 0;
  let count = 0;

  for (let y = Math.max(1, box.y0); y < box.y1 - 1; y += 1) {
    for (let x = Math.max(1, box.x0); x < Math.min(width - 1, box.x1); x += 1) {
      const value = lumaAt(x, y);

      if (value <= low || value >= high) continue;

      const around =
        (lumaAt(x - 1, y) +
          lumaAt(x + 1, y) +
          lumaAt(x, y - 1) +
          lumaAt(x, y + 1)) /
        4;

      sum += Math.abs(value - around);
      count += 1;
    }
  }

  return {
    grain: count === 0 || range <= 0 ? null : sum / count / range,
    pixels: count
  };
};

/** The contact grain check's ground patch around the bot, Torque `[x0, y0, x1, y1]`, metres (the bot stands at (-6, -5)). */
export const CONTACT_PATCH = [-7.5, -6, -3, -4] as const;

/**
 * The luma below which `share` of the pixels of an RGBA frame inside `box` (pixel bounds) lie (Rec. 709, nearest-rank on a
 * 256-bin histogram). The contact grain check (T-503) reads its lit and shadowed lumas from the patch itself with it, so
 * it needs no predicted shadow position.
 */
// spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built
export const lumaPercentile = (
  pixels: Uint8Array,
  width: number,
  box: Readonly<{ x0: number; x1: number; y0: number; y1: number }>,
  share: number
) => {
  const bins = new Array<number>(256).fill(0);
  let count = 0;

  for (let y = Math.max(0, box.y0); y < box.y1; y += 1) {
    for (let x = Math.max(0, box.x0); x < Math.min(width, box.x1); x += 1) {
      const at = (y * width + x) * 4;
      const luma =
        0.2126 * (pixels[at] ?? 0) +
        0.7152 * (pixels[at + 1] ?? 0) +
        0.0722 * (pixels[at + 2] ?? 0);

      const bin = Math.min(255, Math.round(luma));

      bins[bin] = (bins[bin] ?? 0) + 1;
      count += 1;
    }
  }

  const target = count * Math.min(1, Math.max(0, share));
  let seen = 0;

  for (let value = 0; value < 256; value += 1) {
    seen += bins[value] ?? 0;
    if (seen >= target && count > 0) return value;
  }

  return 0;
};
