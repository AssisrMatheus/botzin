// Reads a rendered frame back as numbers, for the browser test: where the label and the object are in device
// pixels. The label is a magenta pill and the object cyan, colours the scene never otherwise produces.

/** Pixel statistics of one colour class. */
export type Blob = {
  readonly count: number;
  readonly height: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
};

/** What a frame contains. `x` and `y` are centroids in device pixels, origin top-left. */
export type FrameProbe = {
  readonly height: number;
  readonly label: Blob;
  readonly object: Blob;
  readonly width: number;
};

/** The label pill colour (`world-labels.ts`). */
export const LABEL_RGB = [255, 0, 255] as const;

/** The object colour (`demo-scene.ts`). */
export const OBJECT_RGB = [0, 255, 255] as const;

/** Largest per-channel distance still counted as the class colour (antialiasing, sRGB rounding). */
const TOLERANCE = 40;

/** Measures the pixels near one colour: count, centroid and bounding-box size. */
const measure = (
  pixels: Uint8Array,
  width: number,
  rgb: readonly [number, number, number]
) => {
  let count = 0;
  let sumX = 0;
  let sumY = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (let offset = 0; offset < pixels.length; offset += 4) {
    if (
      Math.abs((pixels[offset] ?? 0) - rgb[0]) > TOLERANCE ||
      Math.abs((pixels[offset + 1] ?? 0) - rgb[1]) > TOLERANCE ||
      Math.abs((pixels[offset + 2] ?? 0) - rgb[2]) > TOLERANCE
    ) {
      continue;
    }

    const x = (offset / 4) % width;
    const y = Math.floor(offset / 4 / width);

    count += 1;
    sumX += x;
    sumY += y;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }

  return {
    count,
    height: count === 0 ? 0 : maxY - minY + 1,
    width: count === 0 ? 0 : maxX - minX + 1,
    x: count === 0 ? NaN : sumX / count,
    y: count === 0 ? NaN : sumY / count
  } satisfies Blob;
};

/** Finds the label and the object in an RGBA frame. */
export const probeFrame = (pixels: Uint8Array, width: number, height: number) =>
  ({
    height,
    label: measure(pixels, width, LABEL_RGB),
    object: measure(pixels, width, OBJECT_RGB),
    width
  }) satisfies FrameProbe;
