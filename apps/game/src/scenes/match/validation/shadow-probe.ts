// The sink's sun-shadow guard (T-450 wave-B shadow fix): on a real map, the ground in the bot's own shadow must read
// clearly darker than the same ground with the bot hidden. The probe points come from the live sun and the bot: the shadow of a point
// `height` metres above the bot's feet lands `height / tan( elevation )` away from the sun; the lit point stands `side`
// metres across the shadow from it. Torque axes (z up). Pure: no three.js, so Bun tests run it.
// spec: docs/specs/game/scenes/validation.md#the-harness

/** A Torque point. */
export type TorquePoint = readonly [number, number, number];

/** How high above the feet the shadowed point's caster sits, metres (the bot is about 2 m tall; its shadow at 75 degrees lands 0.4 m off its feet). */
export const SHADOW_CASTER_HEIGHT = 1.5;
/** How far across the shadow the lit point sits, metres. */
export const SHADOW_SIDE = 2.5;
/**
 * The sun elevations the guard measures at, degrees (the darkest reading counts): the mission's own can be low (world_1: 25), and a low sun leaves
 * the slope the sink's bot stands on facing away from it or inside a ridge's shadow (world_1 at 60 degrees still put the
 * bot's shadow on terrain the ridge shades), unlit with or without a caster, so the guard sets the sun through the
 * `sky.elevationOffset` lever for its frames and puts it back.
 */
export const GUARD_SUN_ELEVATIONS_DEG = [45, 60, 75] as const;
/**
 * The turns of the sun's azimuth the guard tries at each elevation, degrees from the mission's: the bot's spot can sit in
 * a ridge's shadow from one side only.
 */
export const GUARD_SUN_TURNS_DEG = [0, 120, 240] as const;
/**
 * The ratio the guard accepts at most: the ground in the bot's shadow over the same ground with the bots hidden, luma
 * (set 2026-11-20 before the first run of this form of the measure).
 */
export const SHADOW_RATIO_MAX = 0.8;

/** The march step along the sun's ray toward the ground, metres, and its farthest reach. */
const LANDING_STEP = 0.25;
const LANDING_REACH = 80;

/**
 * Where the shadow of `point` lands on the ground for a sun toward which `toSun` points (Torque, unit): marched from the
 * point away from the sun in `LANDING_STEP` steps until under `groundAt`, then halved to under a micrometre. T-467 round 4: the
 * prediction no longer assumes the bot's feet rest on the ground (iceland's sink bot stands 1.1 m above the ground the
 * ray reads, so its shadow landed 1.3 m beyond the probe at 40 degrees). `undefined` when nothing is hit in reach.
 */
// spec: docs/specs/game/scenes/validation.md#the-harness
export const shadowLanding = (
  point: TorquePoint,
  toSun: TorquePoint,
  groundAt: (x: number, y: number) => number
): TorquePoint | undefined => {
  /** The point `t` metres along the ray away from the sun. */
  const along = (t: number): TorquePoint => [
    point[0] - toSun[0] * t,
    point[1] - toSun[1] * t,
    point[2] - toSun[2] * t
  ];
  /** Whether the ray's point at `t` is at or under the ground (no ground counts as not under). */
  const under = (t: number) => {
    const [x, y, z] = along(t);
    const ground = groundAt(x, y);

    return !Number.isNaN(ground) && z <= ground;
  };

  if (under(0)) return [point[0], point[1], groundAt(point[0], point[1])];

  let low = 0;

  for (let t = LANDING_STEP; t <= LANDING_REACH; t += LANDING_STEP) {
    if (under(t)) {
      let high = t;

      while (high - low > 1e-7) {
        const middle = (low + high) / 2;

        if (under(middle)) high = middle;
        else low = middle;
      }

      const [x, y] = along(high);

      return [x, y, groundAt(x, y)];
    }

    low = t;
  }

  return undefined;
};

/**
 * The two ground points of the guard for a sun toward which `toSun` points (Torque, unit) and a bot standing at `feet`
 * (its position, on the ground or not): where the shadow of the point `SHADOW_CASTER_HEIGHT` above the feet lands, and the
 * point `SHADOW_SIDE` across from it. `groundAt` gives the ground's height. `undefined` for a sun at or below 5 degrees
 * (no short shadow to read) or a shadow that lands nowhere in reach.
 */
// spec: docs/specs/game/scenes/validation.md#the-harness
export const shadowProbePoints = (
  feet: TorquePoint,
  toSun: TorquePoint,
  groundAt: (x: number, y: number) => number
): undefined | { lit: TorquePoint; shadowed: TorquePoint } => {
  if (toSun[2] <= Math.sin((5 * Math.PI) / 180)) return undefined;

  const shadowed = shadowLanding(
    [feet[0], feet[1], feet[2] + SHADOW_CASTER_HEIGHT],
    toSun,
    groundAt
  );

  if (shadowed === undefined) return undefined;

  const horizontal = Math.hypot(toSun[0], toSun[1]);
  // Across the sun's direction along the ground.
  const across =
    horizontal > 1e-6
      ? ([toSun[1] / horizontal, -toSun[0] / horizontal] as const)
      : ([0, 0] as const);
  const lx = shadowed[0] + across[0] * SHADOW_SIDE;
  const ly = shadowed[1] + across[1] * SHADOW_SIDE;

  return { lit: [lx, ly, groundAt(lx, ly)], shadowed };
};

/** A pixel rectangle, `x1` and `y1` exclusive. */
export type PixelBox = Readonly<{
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}>;

/**
 * The darkest the bot's shadow makes the ground (T-450 wave-B shadow fix): over a grid of points (every `step` pixels)
 * inside `window` and outside `exclude` (the bot's own pixels), the mean luma of a `2 x half + 1` square in the frame
 * with the bots over the same square without them; the smallest ratio and where. Ground the shadow does not reach keeps
 * 1, so the minimum is the shadow's core wherever the shadow falls, with no need to predict its place. RGBA frames.
 */
// spec: docs/specs/game/scenes/validation.md#the-harness
export const darkestRatio = (
  shown: Uint8Array,
  hidden: Uint8Array,
  width: number,
  height: number,
  window: PixelBox,
  exclude: PixelBox,
  step = 4,
  half = 4
) => {
  /** Mean Rec. 709 luma of the square around (x, y). */
  const mean = (pixels: Uint8Array, x: number, y: number) => {
    let sum = 0;
    let count = 0;

    for (let dy = -half; dy <= half; dy += 1) {
      for (let dx = -half; dx <= half; dx += 1) {
        const px = Math.min(width - 1, Math.max(0, x + dx));
        const py = Math.min(height - 1, Math.max(0, y + dy));
        const at = (py * width + px) * 4;

        sum +=
          0.2126 * (pixels[at] ?? 0) +
          0.7152 * (pixels[at + 1] ?? 0) +
          0.0722 * (pixels[at + 2] ?? 0);
        count += 1;
      }
    }

    return sum / count;
  };
  let best = { at: [-1, -1] as [number, number], ratio: 1 };

  for (
    let y = Math.max(0, window.y0);
    y < Math.min(height, window.y1);
    y += step
  ) {
    for (
      let x = Math.max(0, window.x0);
      x < Math.min(width, window.x1);
      x += step
    ) {
      // Keep the squares wholly off the bot.
      if (
        x + half >= exclude.x0 &&
        x - half < exclude.x1 &&
        y + half >= exclude.y0 &&
        y - half < exclude.y1
      ) {
        continue;
      }

      const without = mean(hidden, x, y);

      if (without < 8) continue;

      const ratio = mean(shown, x, y) / without;

      if (ratio < best.ratio) best = { at: [x, y], ratio };
    }
  }

  return best;
};
