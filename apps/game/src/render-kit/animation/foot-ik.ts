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
 * Vector lengths as `** 0.5`. `Math.hypot` returns a boxed number in V8 even in optimised code (2e7 calls: 1230 minor GCs
 * against 4, Node 24, T-535 attempt 2), and in V8's mid tier (Maglev, where the browser's frame path sits for thousands of
 * frames) `Math.sqrt`, `Math.atan2`, `Math.min`, `Math.max` and `Number.isNaN` call a builtin with boxed numbers, 16-32 B a
 * call; `**`, `Math.atan`, `Math.sin`, `Math.cos`, `Math.exp` and `Math.abs` do not (Node 24.22, V8 13.6, `--no-turbofan`,
 * T-535 attempt 3, `work/t-531/after-ik/a3/`). The frame path's code here and in the driver keeps to the second list, and
 * passes numbers through `Float64Array` cells, never as arguments or return values a non-inlined call would box.
 */
export const length2 = (x: number, y: number) => (x * x + y * y) ** 0.5;

/** The length of (x, y, z) (see `length2`). */
export const length3 = (x: number, y: number, z: number) =>
  (x * x + y * y + z * z) ** 0.5;

/** The length of (x, y, z, w) (see `length2`). */
export const length4 = (x: number, y: number, z: number, w: number) =>
  (x * x + y * y + z * z + w * w) ** 0.5;

/** `atan2(y, x)` for `y >= 0` and `x >= 0` with `Math.atan` (see `length2`): the angle of a first-quadrant vector. */
const angleOf = (y: number, x: number) =>
  x > 0 ? Math.atan(y / x) : y > 0 ? Math.PI / 2 : 0;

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
  const h = h2 > 0 ? h2 ** 0.5 : 0;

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
 * Scales the rotation quaternion at `q[at..at+4]` (`x y z w`) to `weights[weightAt]` of its angle about the same axis, in
 * place: 0 is no turn, 1 the whole turn (a slerp from the identity). The weight is read from a cell (see `length2`).
 */
// spec: docs/specs/game/engine/animation.md#foot-ik
export const scaleRotation = (
  q: Float64Array,
  at: number,
  weights: Float64Array,
  weightAt: number
) => {
  const weight = weights[weightAt] ?? 1;
  const x = q[at] ?? 0;
  const y = q[at + 1] ?? 0;
  const z = q[at + 2] ?? 0;
  let w = q[at + 3] ?? 1;
  const sin = length3(x, y, z);

  if (w < 0) w = -w;

  if (sin <= 0 || weight >= 1) return;

  const half = angleOf(sin, w) * (weight > 0 ? weight : 0);
  const s = (Math.sin(half) / sin) * ((q[at + 3] ?? 1) < 0 ? -1 : 1);

  q[at] = x * s;
  q[at + 1] = y * s;
  q[at + 2] = z * s;
  q[at + 3] = Math.cos(half);
};

/** Slots of a {@link groundNormal} input after the four corners (x y z each, cells 0-11). */
export const NORMAL_MAX_TILT = 12;
export const NORMAL_WEIGHT = 13;
/** Cells of a {@link groundNormal} input. */
export const NORMAL_CELLS = 14;

/**
 * The ground's unit normal under a sole from its four corner points (`points` 0-11, x y z each in the y-up frame: the
 * corners' x and z with the ground height under each as y, in rectangle order), tilted at most `points[NORMAL_MAX_TILT]`
 * radians from straight up and only `points[NORMAL_WEIGHT]` of the way from up; written into `out[at..at+3]`. The normal
 * is the cross product of the diagonals, so a planar ground gives its exact normal and a step under one corner a mean one.
 */
// spec: docs/specs/game/engine/animation.md#foot-ik
export const groundNormal = (
  points: Float64Array,
  out: Float64Array,
  at: number
) => {
  const maxTilt = points[NORMAL_MAX_TILT] ?? 0;
  const weight = points[NORMAL_WEIGHT] ?? 0;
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
  const tilt = angleOf(horizontal, ny);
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

/** Slots of a {@link soleTiltTarget} record: inputs (x y z each), then the outputs. */
export const TILT_SOLE_UP = 0;
/** The body's up (the clip's vertical). */
export const TILT_BODY_UP = 3;
/** The limited ground normal the sole is tilted to (`groundNormal`). */
export const TILT_NORMAL = 6;
/** Below this many radians between the sole's up and the body's up the sole is flat in the clip. */
export const TILT_FLAT_LOW = 9;
/** At or past this many radians the sole is pitched in the clip and keeps its pitch on the ground. */
export const TILT_FLAT_HIGH = 10;
/** 1 to turn a pitched sole flat like a level one (the weight is then 1 whatever the pitch), else 0. */
export const TILT_FLATTEN = 11;
/** The direction the sole's up is turned onto (unit). */
export const TILT_OUT = 12;
/** 0 to 1: how flat the sole is in the clip (1 flat, 0 pitched). */
export const TILT_OUT_FLAT = 15;
/** Cells of one record. */
export const TILT_CELLS = 16;

/**
 * Where a planted sole's up direction is turned to (`TILT_OUT`). A sole flat in the clip (its up within `TILT_FLAT_LOW`
 * of the body's up) is turned onto the ground normal, as T-535 lays every planted sole. A sole the clip pitches (at or
 * past `TILT_FLAT_HIGH`: a heel lifted off a planted toe in an idle, Bot01's foot knock) keeps that pitch on the ground:
 * its up is carried by the turn from the body's up to the ground normal, so the animation plays on the slope as on flat
 * ground. Linear between, blended on the unit sphere. `TILT_FLATTEN` 1 turns every sole flat (T-535's rule, kept
 * outside the idle). Owner, 2026-12-04: Bot01's idle foot knock plays with foot IK on.
 */
// spec: docs/specs/game/engine/animation.md#foot-ik
export const soleTiltTarget = (io: Float64Array) => {
  const sx = io[TILT_SOLE_UP] ?? 0;
  const sy = io[TILT_SOLE_UP + 1] ?? 1;
  const sz = io[TILT_SOLE_UP + 2] ?? 0;
  const bx = io[TILT_BODY_UP] ?? 0;
  const by = io[TILT_BODY_UP + 1] ?? 1;
  const bz = io[TILT_BODY_UP + 2] ?? 0;
  const nx = io[TILT_NORMAL] ?? 0;
  const ny = io[TILT_NORMAL + 1] ?? 1;
  const nz = io[TILT_NORMAL + 2] ?? 0;
  const ls = length3(sx, sy, sz);
  const lb = length3(bx, by, bz);
  const low = io[TILT_FLAT_LOW] ?? 0;
  const high = io[TILT_FLAT_HIGH] ?? 0;
  let flat = 1;

  if (io[TILT_FLATTEN] !== 1 && ls > 0 && lb > 0) {
    // The sole's pitch in the clip: the angle between its up and the body's up.
    const dot = (sx * bx + sy * by + sz * bz) / (ls * lb);
    const cross =
      length3(sy * bz - sz * by, sz * bx - sx * bz, sx * by - sy * bx) /
      (ls * lb);
    const pitch = dot > 0 ? angleOf(cross, dot) : Math.PI / 2;

    flat =
      high <= low
        ? pitch <= low
          ? 1
          : 0
        : pitch <= low
          ? 1
          : pitch >= high
            ? 0
            : 1 - (pitch - low) / (high - low);
  }

  let tx = nx * flat;
  let ty = ny * flat;
  let tz = nz * flat;

  if (flat < 1 && ls > 0) {
    // The sole's up carried by the turn from the body's up to the normal: v + 2w (q x v) + 2 q x (q x v).
    rotationBetween(io, TILT_BODY_UP, TILT_NORMAL, io, TILT_OUT);

    const qx = io[TILT_OUT] ?? 0;
    const qy = io[TILT_OUT + 1] ?? 0;
    const qz = io[TILT_OUT + 2] ?? 0;
    const qw = io[TILT_OUT + 3] ?? 1;
    const ux = sx / ls;
    const uy = sy / ls;
    const uz = sz / ls;
    const cx = 2 * (qy * uz - qz * uy);
    const cy = 2 * (qz * ux - qx * uz);
    const cz = 2 * (qx * uy - qy * ux);
    const keep = 1 - flat;

    tx += (ux + qw * cx + (qy * cz - qz * cy)) * keep;
    ty += (uy + qw * cy + (qz * cx - qx * cz)) * keep;
    tz += (uz + qw * cz + (qx * cy - qy * cx)) * keep;
  }

  const lt = length3(tx, ty, tz);

  io[TILT_OUT] = lt > 0 ? tx / lt : nx;
  io[TILT_OUT + 1] = lt > 0 ? ty / lt : ny;
  io[TILT_OUT + 2] = lt > 0 ? tz / lt : nz;
  // Written last: `rotationBetween` used this cell as scratch.
  io[TILT_OUT_FLAT] = flat;
};

/** What {@link plantWeight} and {@link ankleHeight} read of the drop's levers. */
export type FootLimits = Readonly<{
  /** Clearance the sole's lowest corner keeps over the ground, metres. */
  clearance: number;
  /** A sole this high over the origin in the clip is swinging, metres. */
  plantHigh: number;
  /** A sole at or under this height over the origin in the clip is planted, metres. */
  plantLow: number;
}>;

/**
 * How planted a foot is from its sole's height in the clip (body-local, over the origin, metres, read from
 * `cells[at]`), written into `cells[at + 1]`: 1 at or under `plantLow`, 0 at or over `plantHigh`, linear between. The run
 * and jump clips lift the swinging foot, so its weight falls and the solve leaves its swing to the animation.
 */
// spec: docs/specs/game/engine/animation.md#foot-ik
export const plantWeight = (
  cells: Float64Array,
  at: number,
  limits: FootLimits
) => {
  const height = cells[at] ?? 0;
  const low = limits.plantLow;
  const high = limits.plantHigh;

  cells[at + 1] =
    high <= low
      ? height <= low
        ? 1
        : 0
      : height <= low
        ? 1
        : height >= high
          ? 0
          : 1 - (height - low) / (high - low);
};

/**
 * The ankle height (y) that puts the sole's lowest corner at `limits.clearance` over the ground under it, written into
 * `out[outAt]`: `rel` holds each corner's offset from the ankle (x y z, after the foot's tilt), `grounds` the ground
 * height under each corner (`NaN` for none, skipped). Writes `NaN` when no corner has a ground.
 */
// spec: docs/specs/game/engine/animation.md#foot-ik
export const ankleHeight = (
  rel: Float64Array,
  grounds: Float64Array,
  groundsAt: number,
  count: number,
  limits: FootLimits,
  out: Float64Array,
  outAt: number
) => {
  let most = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < count; i += 1) {
    const ground = grounds[groundsAt + i] ?? Number.NaN;

    // `ground <= Infinity` is false only for NaN (see `length2`: `Number.isNaN` boxes in Maglev).
    if (!(ground <= Number.POSITIVE_INFINITY)) continue;

    const need = ground + limits.clearance - (rel[i * 3 + 1] ?? 0);

    if (need > most) most = need;
  }

  out[outAt] = most === Number.NEGATIVE_INFINITY ? Number.NaN : most;
};
