// T-535: the leg solve of the ground drop's `ik` mode. Presentation only (INV-STRUCTURE-005): it bends the drawn legs so
// each sole meets the drawn ground under it, and the simulation reads none of it. Not in the original: the original draws
// a `Player` with its animation pose and no foot placement (`Player::setRenderPosition` `bin:0x4a5be0`,
// `docs/research/bot-animation.md` "Where the body is drawn"); the owner asked for planted feet (2026-12-01). The method
// is an analytic two-bone solve (hip, knee, ankle; closed form, no iteration) with the pole taken from the animated knee,
// as in ozz-animation's foot IK sample (T-535 Notes); the code is the port's own.
//
// Pure functions over typed arrays in one y-up frame (the scene's: x east, y up, z south): no three.js, no allocation per
// call. The driver (`scenes/match/ground-drop-driver.ts`) reads the bones, calls these and writes the bone matrices.

/**
 * Vector lengths as plain square roots: `Math.hypot` returns a boxed number in V8 even in optimised code (2e7 calls: 1230
 * minor GCs against 4, Node 24, T-535 attempt 2), which made the leg solve allocate about 10 KB per frame.
 */
export const length2 = (x: number, y: number) => Math.sqrt(x * x + y * y);

/** The length of (x, y, z) (see `length2`). */
export const length3 = (x: number, y: number, z: number) =>
  Math.sqrt(x * x + y * y + z * z);

/** The length of (x, y, z, w) (see `length2`). */
export const length4 = (x: number, y: number, z: number, w: number) =>
  Math.sqrt(x * x + y * y + z * z + w * w);

/** Slots of a {@link solveTwoBone} record: inputs (x y z each), then outputs. */
export const IK_HIP = 0;
export const IK_KNEE = 3;
export const IK_ANKLE = 6;
export const IK_TARGET = 9;
/** Bend direction used when the animated leg is straight (no knee direction to keep): the bot's forward. */
export const IK_POLE = 12;
/** 0 to 1: how far the ankle moves from its animated place to the target. */
export const IK_WEIGHT = 15;
/** The solved knee. */
export const IK_OUT_KNEE = 16;
/** The solved ankle (the target, or the nearest point the leg reaches towards it). */
export const IK_OUT_ANKLE = 19;
/** Cells of one record. */
export const IK_CELLS = 22;

/** The most a leg is stretched, as a part of its full length: a fully straight leg has no bend direction to keep. */
export const IK_REACH = 0.999;

/** Writes the record's 3-vector at `from` into `to`. */
const copy3 = (io: Float64Array, from: number, to: number) => {
  io[to] = io[from] ?? 0;
  io[to + 1] = io[from + 1] ?? 0;
  io[to + 2] = io[from + 2] ?? 0;
};

/**
 * Solves one leg in place: from the animated hip, knee and ankle (`IK_HIP`, `IK_KNEE`, `IK_ANKLE`) and the ankle's target
 * (`IK_TARGET`) weighted by `IK_WEIGHT`, writes the knee and ankle that keep the thigh and calf lengths of the pose
 * (`IK_OUT_KNEE`, `IK_OUT_ANKLE`). The knee bends on the side the animated knee bends to (its offset from the hip-ankle
 * line), or towards `IK_POLE` when the animated leg is straight, so it never turns backwards. A target past the leg's
 * reach (`IK_REACH` of thigh plus calf) or inside its fold (`|thigh - calf|`) is clamped to it along the hip-target line.
 * Returns `true` when the weighted target was reached, `false` when it was clamped. Weight 0 returns the pose unchanged.
 */
// spec: docs/specs/game/engine/animation.md#foot-ik
export const solveTwoBone = (io: Float64Array) => {
  const weight = io[IK_WEIGHT] ?? 0;

  if (!(weight > 0)) {
    copy3(io, IK_KNEE, IK_OUT_KNEE);
    copy3(io, IK_ANKLE, IK_OUT_ANKLE);

    return true;
  }

  const hx = io[IK_HIP] ?? 0;
  const hy = io[IK_HIP + 1] ?? 0;
  const hz = io[IK_HIP + 2] ?? 0;
  const kx = (io[IK_KNEE] ?? 0) - hx;
  const ky = (io[IK_KNEE + 1] ?? 0) - hy;
  const kz = (io[IK_KNEE + 2] ?? 0) - hz;
  const ax = (io[IK_ANKLE] ?? 0) - hx;
  const ay = (io[IK_ANKLE + 1] ?? 0) - hy;
  const az = (io[IK_ANKLE + 2] ?? 0) - hz;
  const thigh = length3(kx, ky, kz);
  const calf = length3(kx - ax, ky - ay, kz - az);
  // The weighted target, relative to the hip.
  const tx = ax + ((io[IK_TARGET] ?? 0) - hx - ax) * weight;
  const ty = ay + ((io[IK_TARGET + 1] ?? 0) - hy - ay) * weight;
  const tz = az + ((io[IK_TARGET + 2] ?? 0) - hz - az) * weight;
  const wanted = length3(tx, ty, tz);
  const far = (thigh + calf) * IK_REACH;
  const near = Math.abs(thigh - calf) + (thigh + calf) * (1 - IK_REACH);

  if (thigh <= 0 || calf <= 0 || wanted <= 0) {
    copy3(io, IK_KNEE, IK_OUT_KNEE);
    copy3(io, IK_ANKLE, IK_OUT_ANKLE);

    return false;
  }

  const reach = wanted > far ? far : wanted < near ? near : wanted;
  // Unit hip-to-target direction.
  const ux = tx / wanted;
  const uy = ty / wanted;
  const uz = tz / wanted;
  // The bend direction: the animated knee's offset from the hip-ankle line, else the pole; made normal to u.
  const alen = length3(ax, ay, az);
  let px = 0;
  let py = 0;
  let pz = 0;

  if (alen > 0) {
    const along = (kx * ax + ky * ay + kz * az) / (alen * alen);

    px = kx - ax * along;
    py = ky - ay * along;
    pz = kz - az * along;
  }

  if (length3(px, py, pz) <= thigh * 1e-4) {
    px = io[IK_POLE] ?? 0;
    py = io[IK_POLE + 1] ?? 0;
    pz = io[IK_POLE + 2] ?? 0;
  }

  const pu = px * ux + py * uy + pz * uz;

  px -= ux * pu;
  py -= uy * pu;
  pz -= uz * pu;

  const plen = length3(px, py, pz);

  if (plen > 0) {
    px /= plen;
    py /= plen;
    pz /= plen;
  }

  // The knee's distance along u (law of cosines) and off it.
  const a = (thigh * thigh - calf * calf + reach * reach) / (2 * reach);
  const h2 = thigh * thigh - a * a;
  const h = h2 > 0 ? Math.sqrt(h2) : 0;

  io[IK_OUT_KNEE] = hx + ux * a + px * h;
  io[IK_OUT_KNEE + 1] = hy + uy * a + py * h;
  io[IK_OUT_KNEE + 2] = hz + uz * a + pz * h;
  io[IK_OUT_ANKLE] = hx + ux * reach;
  io[IK_OUT_ANKLE + 1] = hy + uy * reach;
  io[IK_OUT_ANKLE + 2] = hz + uz * reach;

  return reach === wanted;
};

/**
 * Writes into `out[at..at+3]` the shortest-arc rotation quaternion `x y z w` that turns direction `a` (`v[aAt..]`) onto
 * direction `b` (`v[bAt..]`); neither needs to be unit. Opposite directions turn half a turn about an axis normal to `a`.
 */
// spec: docs/specs/game/engine/animation.md#foot-ik
export const rotationBetween = (
  v: Float64Array,
  aAt: number,
  bAt: number,
  out: Float64Array,
  at: number
) => {
  const ax = v[aAt] ?? 0;
  const ay = v[aAt + 1] ?? 0;
  const az = v[aAt + 2] ?? 0;
  const bx = v[bAt] ?? 0;
  const by = v[bAt + 1] ?? 0;
  const bz = v[bAt + 2] ?? 0;
  const la = length3(ax, ay, az);
  const lb = length3(bx, by, bz);

  if (la <= 0 || lb <= 0) {
    out[at] = 0;
    out[at + 1] = 0;
    out[at + 2] = 0;
    out[at + 3] = 1;

    return;
  }

  // q = (a x b, |a||b| + a.b), normalised (the half-angle form).
  let x = ay * bz - az * by;
  let y = az * bx - ax * bz;
  let z = ax * by - ay * bx;
  let w = la * lb + ax * bx + ay * by + az * bz;

  if (w <= la * lb * 1e-9) {
    // Opposite: any axis normal to a.
    w = 0;
    if (Math.abs(ax) > Math.abs(az)) {
      x = -ay;
      y = ax;
      z = 0;
    } else {
      x = 0;
      y = -az;
      z = ay;
    }
  }

  const len = length4(x, y, z, w);

  out[at] = x / len;
  out[at + 1] = y / len;
  out[at + 2] = z / len;
  out[at + 3] = w / len;
};

/**
 * Scales the rotation quaternion at `q[at..at+4]` (`x y z w`) to `weight` of its angle about the same axis, in place: 0 is
 * no turn, 1 the whole turn (a slerp from the identity).
 */
// spec: docs/specs/game/engine/animation.md#foot-ik
export const scaleRotation = (q: Float64Array, at: number, weight: number) => {
  const x = q[at] ?? 0;
  const y = q[at + 1] ?? 0;
  const z = q[at + 2] ?? 0;
  let w = q[at + 3] ?? 1;
  const sin = length3(x, y, z);

  if (w < 0) w = -w;

  if (sin <= 0 || weight >= 1) return;

  const half = Math.atan2(sin, w) * (weight > 0 ? weight : 0);
  const s = (Math.sin(half) / sin) * ((q[at + 3] ?? 1) < 0 ? -1 : 1);

  q[at] = x * s;
  q[at + 1] = y * s;
  q[at + 2] = z * s;
  q[at + 3] = Math.cos(half);
};

/**
 * The ground's unit normal under a sole from its four corner points (`points`, x y z each in the y-up frame: the corners'
 * x and z with the ground height under each as y, in rectangle order), tilted at most `maxTilt` radians from straight up
 * and only `weight` of the way from up; written into `out[at..at+3]`. The normal is the cross product of the diagonals, so
 * a planar ground gives its exact normal and a step under one corner a mean one.
 */
// spec: docs/specs/game/engine/animation.md#foot-ik
export const groundNormal = (
  points: Float64Array,
  maxTilt: number,
  weight: number,
  out: Float64Array,
  at: number
) => {
  // d1 = p2 - p0, d2 = p3 - p1.
  const d1x = (points[6] ?? 0) - (points[0] ?? 0);
  const d1y = (points[7] ?? 0) - (points[1] ?? 0);
  const d1z = (points[8] ?? 0) - (points[2] ?? 0);
  const d2x = (points[9] ?? 0) - (points[3] ?? 0);
  const d2y = (points[10] ?? 0) - (points[4] ?? 0);
  const d2z = (points[11] ?? 0) - (points[5] ?? 0);
  let nx = d1y * d2z - d1z * d2y;
  let ny = d1z * d2x - d1x * d2z;
  let nz = d1x * d2y - d1y * d2x;
  let len = length3(nx, ny, nz);

  if (!(len > 0)) {
    out[at] = 0;
    out[at + 1] = 1;
    out[at + 2] = 0;

    return;
  }

  if (ny < 0) len = -len;
  nx /= len;
  ny /= len;
  nz /= len;

  // Tilt from up, limited and weighted: the normal is (sin t * horizontal, cos t).
  const horizontal = length2(nx, nz);
  const tilt = Math.atan2(horizontal, ny);
  const limited = (tilt > maxTilt ? maxTilt : tilt) * weight;

  if (horizontal <= 0 || limited <= 0) {
    out[at] = 0;
    out[at + 1] = 1;
    out[at + 2] = 0;

    return;
  }

  const s = Math.sin(limited) / horizontal;

  out[at] = nx * s;
  out[at + 1] = Math.cos(limited);
  out[at + 2] = nz * s;
};

/**
 * How planted a foot is from its sole's height in the clip (body-local, over the origin, metres): 1 at or under `low`, 0
 * at or over `high`, linear between. The run and jump clips lift the swinging foot, so its weight falls and the solve
 * leaves its swing to the animation.
 */
// spec: docs/specs/game/engine/animation.md#foot-ik
export const plantWeight = (height: number, low: number, high: number) =>
  high <= low
    ? height <= low
      ? 1
      : 0
    : height <= low
      ? 1
      : height >= high
        ? 0
        : 1 - (height - low) / (high - low);

/**
 * The ankle height (y) that puts the sole's lowest corner at `clearance` over the ground under it: `rel` holds each
 * corner's offset from the ankle (x y z, after the foot's tilt), `grounds` the ground height under each corner (`NaN` for
 * none, skipped). Returns `NaN` when no corner has a ground.
 */
// spec: docs/specs/game/engine/animation.md#foot-ik
export const ankleHeight = (
  rel: Float64Array,
  grounds: Float64Array,
  groundsAt: number,
  count: number,
  clearance: number
) => {
  let most = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < count; i += 1) {
    const ground = grounds[groundsAt + i] ?? Number.NaN;

    if (Number.isNaN(ground)) continue;

    const need = ground + clearance - (rel[i * 3 + 1] ?? 0);

    if (need > most) most = need;
  }

  return most === Number.NEGATIVE_INFINITY ? Number.NaN : most;
};
