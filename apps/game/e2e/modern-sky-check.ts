// T-460: the frame checks of the Modern sky and clouds, over the `feature:sky` frames `e2e/modern.ts` saved. Each check
// compares a run with the clouds on against a run with `clouds.coverage` 0 (the same sky, no cloud), pose by pose:
//
// * cover: the share of the `overview` sky pixels the clouds changed (luma by more than `CHANGED`), per coverage lever;
// * shadow: on the nine ground poses (`ground` and the eight `ground<compass>` patches 1 km around it, straight down
//   from 250 m), the ratio of ground luma with clouds to without, pooled: its 5th percentile (inside a cloud's shadow)
//   and the shadowed share (ratio under 0.9);
// * horizon: on the `horizon` pose of the cloud-free run, the mean colour of the band 1 to 4 degrees above the horizon
//   against the mission's `Sky.fogColor` (the sky's anchor), per channel;
// * dusk: the mean R/B of every cloud pixel (those the clouds changed) in `overview` at a dusk sun against a high sun.
//
//   bun run e2e/modern-sky-check.ts --on DIR --off DIR [--horizon 209,209,209] [--dusk DIR --noon DIR]
//
// One `CHECK <name> ... PASS|FAIL` line per check and `PASS|FAIL modern-sky summary`. Pure functions are exported for
// the Bun test beside it.
// spec: docs/modern-rendering/clouds.md#oracle-additions
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Frames are RGB, 3 bytes a pixel (`map-capture.ts` `decodePng`, as `modern-frames.ts` reads them).
import {
  lottesCoefficients,
  toneParams
} from '../src/render-kit/stack/features/tone-params.ts';
import { decodePng, type Image } from './map-capture.ts';

/** The luma change that counts a pixel as cloud (8-bit). */
export const CHANGED = 12;

/** Rec. 709 luma of one pixel. */
const luma = (data: Uint8Array, at: number) =>
  0.2126 * (data[at] ?? 0) +
  0.7152 * (data[at + 1] ?? 0) +
  0.0722 * (data[at + 2] ?? 0);

/** The share of pixels in rows `[y0, y1)` whose luma differs between two frames by more than `CHANGED`. */
export const changedShare = (on: Image, off: Image, y0 = 0, y1 = on.height) => {
  let changed = 0;
  let total = 0;

  for (let y = y0; y < y1; y += 1) {
    for (let x = 0; x < on.width; x += 1) {
      const at = (y * on.width + x) * 3;

      total += 1;
      if (Math.abs(luma(on.data, at) - luma(off.data, at)) > CHANGED)
        changed += 1;
    }
  }

  return total === 0 ? 0 : changed / total;
};

/** Ground luma ratios on/off over one or more frame pairs, pooled: the 5th percentile and the share under 0.9 (pixels lit at least 8 in both). */
export const shadowRatios = (pairs: readonly (readonly [Image, Image])[]) => {
  const ratios: number[] = [];

  for (const [on, off] of pairs) {
    for (let at = 0; at < on.data.length; at += 3) {
      const a = luma(on.data, at);
      const b = luma(off.data, at);

      if (b >= 8) ratios.push(a / b);
    }
  }

  ratios.sort((left, right) => left - right);

  return {
    p5: ratios[Math.floor(ratios.length * 0.05)] ?? 1,
    shadowed:
      ratios.filter((ratio) => ratio < 0.9).length / Math.max(ratios.length, 1)
  };
};

/**
 * The ground poses the shadow check pools (T-460 fix, `features/sky.ts`): the centre and eight patches 1 km around it.
 * One 500 m patch under km-sized clouds read all clear or all shadow by where the clouds happened to be.
 */
export const GROUND_POSES = [
  'ground',
  'groundSW',
  'groundS',
  'groundSE',
  'groundW',
  'groundE',
  'groundNW',
  'groundN',
  'groundNE'
] as const;

/** The mean colour of rows `[y0, y1)`. */
export const bandColour = (image: Image, y0: number, y1: number) => {
  const sum = [0, 0, 0];
  let count = 0;

  for (let y = Math.max(0, y0); y < Math.min(image.height, y1); y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const at = (y * image.width + x) * 3;

      sum[0] = (sum[0] ?? 0) + (image.data[at] ?? 0);
      sum[1] = (sum[1] ?? 0) + (image.data[at + 1] ?? 0);
      sum[2] = (sum[2] ?? 0) + (image.data[at + 2] ?? 0);
      count += 1;
    }
  }

  return sum.map((value) => value / Math.max(count, 1));
};

/**
 * The mean R/B of every cloud pixel: those the clouds changed (T-460 fix: back to the region scored first; attempt 1
 * had moved it to the brightest quarter after a FAIL, which a tone curve then filled with near-white pixels).
 */
export const cloudRedOverBlue = (on: Image, off: Image) => {
  let red = 0;
  let blue = 0;

  for (let at = 0; at < on.data.length; at += 3) {
    if (Math.abs(luma(on.data, at) - luma(off.data, at)) > CHANGED) {
      red += on.data[at] ?? 0;
      blue += on.data[at + 2] ?? 0;
    }
  }

  return red / Math.max(blue, 1);
};

/** The rows of the band `from` to `to` degrees above a level horizon at the frame's centre (vertical FOV in degrees). */
export const bandRows = (
  height: number,
  verticalFov: number,
  pitch: number,
  from: number,
  to: number
) => {
  /** The row of an elevation, degrees. */
  const row = (elevation: number) => {
    const half = Math.tan((verticalFov * Math.PI) / 360);
    const offset = Math.tan(((elevation - pitch) * Math.PI) / 180) / half;

    return Math.round((height / 2) * (1 - offset));
  };

  return [row(to), row(from)] as const;
};

/** sRGB-encoded 0..1 to linear. */
const toLinear = (value: number) =>
  value <= 0.040_45 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;

/** Linear 0..1 to sRGB-encoded 0..1. */
const toSrgb = (value: number) =>
  value <= 0.003_130_8 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;

/**
 * The 8-bit display value of an sRGB-encoded mission colour after ADR 0051's Modern output (exposure, then the Lottes
 * curve at the `tone` defaults; a grey keeps its saturation), the curve every real-time-lit frame takes since T-457
 * (`features/output-transform.ts`). Classic frames take the identity: the colour itself.
 */
export const toneDisplay = (srgb: number) => {
  const { b, c } = lottesCoefficients(toneParams);
  const x = toLinear(srgb) * toneParams.exposure;
  const xa = x ** toneParams.contrast;
  const toned = Math.min(
    1,
    Math.max(0, xa / (xa ** toneParams.shoulder * b + c))
  );

  return Math.round(toSrgb(toned) * 255);
};

/** Reads one pose's frame of a `modern.ts` output directory. */
const frame = (dir: string, pose: string) =>
  decodePng(
    new Uint8Array(readFileSync(join(dir, 'feature-sky', `${pose}.png`)))
  );

if (import.meta.main) {
  /** Reads `--name value`. */
  const arg = (name: string) => {
    const index = process.argv.indexOf(`--${name}`);

    return index > 0 ? process.argv[index + 1] : undefined;
  };
  const onDir = arg('on');
  const offDir = arg('off');

  if (onDir === undefined || offDir === undefined)
    throw new Error('--on DIR --off DIR');

  const results: boolean[] = [];
  /** Prints one check line. */
  const check = (name: string, ok: boolean, detail: string) => {
    results.push(ok);
    console.log(`CHECK ${name} ${detail} ${ok ? 'PASS' : 'FAIL'}`);
  };
  const overviewOn = frame(onDir, 'overview');
  const overviewOff = frame(offDir, 'overview');
  // The sky in `overview` is the upper part of the frame (the ground starts at about 0.8 of the height).
  const cover = changedShare(
    overviewOn,
    overviewOff,
    0,
    Math.floor(overviewOn.height * 0.75)
  );

  check(
    'cover',
    cover > 0.05 && cover < 0.95,
    `overview sky share changed by the clouds ${cover.toFixed(3)}`
  );

  const ground = shadowRatios(
    GROUND_POSES.map(
      (pose) => [frame(onDir, pose), frame(offDir, pose)] as const
    )
  );

  // T-450 final validator: the owner's cap (clouds never shade the whole map: about half at most, and a patch keeps at
  // least 45 % of the sun), not only "some shadow, not all": shadowed share at most 0.55, the darkest 5 % at least 0.45.
  check(
    'shadow',
    ground.p5 <= 0.85 &&
      ground.p5 >= 0.45 &&
      ground.shadowed > 0.02 &&
      ground.shadowed <= 0.55,
    `ground luma on/off over ${String(GROUND_POSES.length)} patches p5 ${ground.p5.toFixed(3)}, shadowed share ${ground.shadowed.toFixed(3)}`
  );

  const horizon = frame(offDir, 'horizon');
  // `--tone modern`: the frame took ADR 0051's output curve (real-time lighting since T-457); the anchor is scene-linear,
  // so the expected display value is the mission's fog colour through the same curve.
  const missionFog = (arg('fog') ?? '0.82,0.82,0.82').split(',').map(Number);
  const expected =
    arg('tone') === 'modern'
      ? missionFog.map((value) => toneDisplay(value))
      : (arg('horizon') ?? '209,209,209').split(',').map(Number);
  // The `horizon` pose looks 20 m up at 1 km: a pitch of 1.03 degrees; 90 degrees horizontal at 16:9.
  const verticalFov =
    (2 *
      Math.atan(Math.tan(Math.PI / 4) / (horizon.width / horizon.height)) *
      180) /
    Math.PI;
  const [top, bottom] = bandRows(
    horizon.height,
    verticalFov,
    (Math.atan(18 / 1000) * 180) / Math.PI,
    1,
    4
  );
  const colour = bandColour(horizon, top, bottom);
  const worst = Math.max(
    ...colour.map((value, index) => Math.abs(value - (expected[index] ?? 0)))
  );

  check(
    'horizon',
    worst <= 12,
    `band 1-4 deg above the horizon ${colour.map((value) => value.toFixed(1)).join(',')} vs ${expected.join(',')} (max diff ${worst.toFixed(1)})`
  );

  const duskDir = arg('dusk');
  const noonDir = arg('noon');

  if (duskDir !== undefined && noonDir !== undefined) {
    const duskOff = arg('dusk-off') ?? duskDir;
    const noonOff = arg('noon-off') ?? noonDir;
    const dusk = cloudRedOverBlue(
      frame(duskDir, 'overview'),
      frame(duskOff, 'overview')
    );
    const noon = cloudRedOverBlue(
      frame(noonDir, 'overview'),
      frame(noonOff, 'overview')
    );

    check(
      'dusk',
      dusk > noon * 1.15,
      `cloud R/B at dusk ${dusk.toFixed(3)}, at noon ${noon.toFixed(3)}`
    );
  }

  const passed = results.every(Boolean);

  console.log(
    `${passed ? 'PASS' : 'FAIL'} modern-sky summary: ${String(results.filter(Boolean).length)}/${String(results.length)} checks`
  );
  process.exitCode = passed ? 0 : 1;
}
