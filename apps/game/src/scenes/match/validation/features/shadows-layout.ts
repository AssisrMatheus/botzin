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
