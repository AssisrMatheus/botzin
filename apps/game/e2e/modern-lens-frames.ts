// T-457: the numbers the output and lens smoke reads from its frames, one property per effect: sharpness (depth of
// field against depth, motion blur on the moving block), the red-blue split at a corner (chromatic aberration), the
// best-fitting scale of one frame against another (lens distortion near an edge, Camera FOV at the centre), a halo's
// light (bloom) and the mean luma (the tone curve). Pure over decoded RGB images (`map-capture.ts` `decodePng`), so Bun
// tests run it; `bun run e2e/modern-lens-frames.ts <scene dir>` prints the report for a `--variants` run.
// spec: docs/modern-rendering/lens-effects.md#oracle
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { decodePng, type Image } from './map-capture.ts';
import { frameStats, type Region } from './modern-frames.ts';

/** A region's pixel bounds. */
const boundsOf = ({ height, width }: Image, region: Region) => ({
  x0: Math.max(0, Math.floor(region.x0 * width)),
  x1: Math.min(width, Math.ceil(region.x1 * width)),
  y0: Math.max(0, Math.floor(region.y0 * height)),
  y1: Math.min(height, Math.ceil(region.y1 * height))
});

/** One channel (0 red, 1 green, 2 blue) or the Rec. 709 luma (3) at a pixel, clamped to the frame. */
const sample = (image: Image, x: number, y: number, channel: number) => {
  const cx = Math.min(image.width - 1, Math.max(0, Math.round(x)));
  const cy = Math.min(image.height - 1, Math.max(0, Math.round(y)));
  const at = (cy * image.width + cx) * 3;

  if (channel < 3) return image.data[at + channel] ?? 0;

  return (
    0.2126 * (image.data[at] ?? 0) +
    0.7152 * (image.data[at + 1] ?? 0) +
    0.0722 * (image.data[at + 2] ?? 0)
  );
};

/**
 * Edge sharpness inside a region: the mean of the top 2 % of absolute luma gradients (horizontal plus vertical). A blur
 * keeps the total change across an edge (the mean gradient) but spreads it, so the steepest gradients fall: this is
 * what drops with depth of field and motion blur. 0 for a flat region.
 */
// spec: docs/modern-rendering/lens-effects.md#oracle
export const sharpness = (image: Image, region: Region) => {
  const { x0, x1, y0, y1 } = boundsOf(image, region);
  const gradients: number[] = [];

  for (let y = y0; y < y1 - 1; y += 1) {
    for (let x = x0; x < x1 - 1; x += 1) {
      const here = sample(image, x, y, 3);

      gradients.push(
        Math.abs(sample(image, x + 1, y, 3) - here) +
          Math.abs(sample(image, x, y + 1, 3) - here)
      );
    }
  }

  if (gradients.length === 0) return 0;
  gradients.sort((a, b) => b - a);

  const top = gradients.slice(
    0,
    Math.max(1, Math.ceil(gradients.length * 0.02))
  );

  return top.reduce((sum, value) => sum + value, 0) / top.length;
};

/**
 * The shift in pixels of the blue channel against the red along the line from the frame centre through the region's
 * centre (positive: blue lies further out), the integer shift in `[-max, max]` with the least mean absolute difference.
 */
// spec: docs/modern-rendering/lens-effects.md#chromatic-aberration-and-lens-distortion
export const channelSplit = (image: Image, region: Region, max = 16) => {
  const { x0, x1, y0, y1 } = boundsOf(image, region);
  const cx = (x0 + x1) / 2 - image.width / 2;
  const cy = (y0 + y1) / 2 - image.height / 2;
  const norm = Math.hypot(cx, cy) || 1;
  const [dx, dy] = [cx / norm, cy / norm];
  let best = 0;
  let bestError = Number.POSITIVE_INFINITY;

  for (let shift = -max; shift <= max; shift += 1) {
    let error = 0;
    let count = 0;

    for (let y = y0; y < y1; y += 2) {
      for (let x = x0; x < x1; x += 2) {
        error += Math.abs(
          sample(image, x, y, 0) -
            sample(image, x + dx * shift, y + dy * shift, 2)
        );
        count += 1;
      }
    }

    if (error / count < bestError) {
      bestError = error / count;
      best = shift;
    }
  }

  return best;
};

/**
 * The scale `s` about the frame centre that best maps `reference` onto `image` inside the region:
 * `image(c + d) ~ reference(c + d s)`. Below 1 the content moved outward (barrel at an edge, a narrower FOV).
 */
// spec: docs/modern-rendering/lens-effects.md#oracle
export const bestScale = (
  image: Image,
  reference: Image,
  region: Region,
  scales: readonly number[]
) => {
  const { x0, x1, y0, y1 } = boundsOf(image, region);
  const cx = image.width / 2;
  const cy = image.height / 2;
  let best = 1;
  let bestError = Number.POSITIVE_INFINITY;

  for (const scale of scales) {
    let error = 0;
    let count = 0;

    for (let y = y0; y < y1; y += 2) {
      for (let x = x0; x < x1; x += 2) {
        error += Math.abs(
          sample(image, x, y, 3) -
            sample(reference, cx + (x - cx) * scale, cy + (y - cy) * scale, 3)
        );
        count += 1;
      }
    }

    if (error / count < bestError) {
      bestError = error / count;
      best = scale;
    }
  }

  return best;
};

/**
 * The smeared share of a dark object over a flat bright background (the moving block against the sky): of the pixels
 * darker than the background's median by more than 8, the share that is not solid (not within 40 % of the darkest).
 * A hard silhouette keeps it small; motion blur spreads the object into partial pixels.
 */
// spec: docs/modern-rendering/lens-effects.md#motion-blur-motion-blur-amount
export const smearShare = (image: Image, region: Region) => {
  const { x0, x1, y0, y1 } = boundsOf(image, region);
  const lumas: number[] = [];

  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) lumas.push(sample(image, x, y, 3));
  }

  if (lumas.length === 0) return 0;

  const sorted = lumas.toSorted((a, b) => a - b);
  const background = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const darkest = sorted[0] ?? 0;
  const solid = background - 0.6 * (background - darkest);
  const dark = lumas.filter((luma) => luma < background - 8);

  return dark.length === 0
    ? 0
    : dark.filter((luma) => luma > solid).length / dark.length;
};

/** Mean luma of a region (a bloom halo, a tone curve's mid-tones). */
export const meanLuma = (image: Image, region: Region) => {
  const { x0, x1, y0, y1 } = boundsOf(image, region);
  let sum = 0;
  let count = 0;

  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      sum += sample(image, x, y, 3);
      count += 1;
    }
  }

  return count === 0 ? 0 : sum / count;
};

/** Scales from `from` to `to` in steps of `step`. */
export const scaleRange = (from: number, to: number, step: number) =>
  Array.from(
    { length: Math.round((to - from) / step) + 1 },
    (_, index) => from + index * step
  );

/**
 * The lens scene's regions at its `front` pose (fractions of the frame), read off the frames of the first run:
 * the near board, the focus board, the far boards, the moving block's sky band, a ground corner, a halo beside the
 * glowing spheres, an edge strip and the centre.
 */
export const LENS_REGIONS = {
  centre: { x0: 0.4, x1: 0.6, y0: 0.35, y1: 0.65 },
  corner: { x0: 0.86, x1: 0.98, y0: 0.84, y1: 0.97 },
  edge: { x0: 0.9, x1: 0.99, y0: 0.6, y1: 0.95 },
  far: { x0: 0.25, x1: 0.32, y0: 0.36, y1: 0.46 },
  focus: { x0: 0.44, x1: 0.56, y0: 0.42, y1: 0.58 },
  halo: { x0: 0.36, x1: 0.64, y0: 0.3, y1: 0.42 },
  mover: { x0: 0, x1: 1, y0: 0, y1: 0.34 },
  near: { x0: 0.02, x1: 0.2, y0: 0.62, y1: 0.95 }
} as const satisfies Record<string, Region>;

/** The report of one `--variants` run of the lens scene: every property against the `off` variant. */
// spec: docs/modern-rendering/lens-effects.md#oracle
export const lensReport = (
  frames: Readonly<Record<string, Image>>,
  regions = LENS_REGIONS
) => {
  const off = frames.off;

  if (off === undefined) return new Error('the variants need one named "off"');

  /** The ratio of a region's sharpness in a variant to `off`. */
  const sharpRatio = (name: string, region: Region) => {
    const frame = frames[name];

    return frame === undefined
      ? null
      : sharpness(frame, region) / Math.max(1e-6, sharpness(off, region));
  };
  const report: Record<string, unknown> = {};

  for (const name of ['dof-medium', 'dof-high', 'dof-ultra']) {
    if (frames[name] !== undefined) {
      report[name] = {
        far: sharpRatio(name, regions.far),
        focus: sharpRatio(name, regions.focus),
        near: sharpRatio(name, regions.near)
      };
    }
  }

  if (frames.motion !== undefined) {
    report.motion = {
      focus: sharpRatio('motion', regions.focus),
      smear: smearShare(frames.motion, regions.mover),
      smearOff: smearShare(off, regions.mover)
    };
  }

  if (frames.aberration !== undefined) {
    report.aberration = {
      corner: channelSplit(frames.aberration, regions.corner),
      off: channelSplit(off, regions.corner)
    };
  }

  const fine = scaleRange(0.9, 1.05, 0.002);

  if (frames.distortion !== undefined) {
    report.distortion = {
      centre: bestScale(frames.distortion, off, regions.centre, fine),
      edge: bestScale(frames.distortion, off, regions.edge, fine)
    };
  }

  if (frames.fov70 !== undefined) {
    // A narrower FOV magnifies: image(c + d) ~ off(c + d s) with s = tan(35) / tan(45) = 0.700.
    report.fov70 = {
      centre: bestScale(
        frames.fov70,
        off,
        regions.centre,
        scaleRange(0.6, 1.1, 0.005)
      )
    };
  }

  if (frames.bloom !== undefined) {
    report.bloom = {
      halo: meanLuma(frames.bloom, regions.halo) - meanLuma(off, regions.halo)
    };
  }

  for (const [name, frame] of Object.entries(frames)) {
    if (name.startsWith('tone'))
      report[name] = { meanLuma: frameStats(frame).meanLuma };
  }

  return report;
};

if (import.meta.main) {
  const dir = process.argv[2];

  if (dir === undefined) {
    console.error(
      'usage: bun run e2e/modern-lens-frames.ts <scene dir of a --variants run>'
    );
    process.exit(2);
  }

  const records = JSON.parse(
    readFileSync(join(dir, 'variants.json'), 'utf8')
  ) as {
    frames: string[];
    name: string;
  }[];
  const frames = Object.fromEntries(
    records
      .filter((record) => record.frames[0] !== undefined)
      .map((record) => [
        record.name,
        decodePng(new Uint8Array(readFileSync(record.frames[0] ?? '')))
      ])
  );
  const report = lensReport(frames);

  writeFileSync(
    join(dir, 'lens-report.json'),
    `${JSON.stringify(report, undefined, 1)}\n`
  );
  console.log(JSON.stringify(report, undefined, 1));
}
