// `Math.hypot(x, y, z)` without the varargs builtin call, which makes an arguments array and boxes its result on every call
// (T-328: `(native) hypot` leaves in the allocation gate). The same algorithm as V8's `MathHypot` (`src/builtins/math.tq`: the
// largest absolute value, each term divided by it, a Kahan sum of the squares, `sqrt(sum) * max`), so the result is the
// value `Math.hypot` returns in the browser (`hypot.test.ts` compares them).

/**
 * The length of the vector `v[0..2]`, equal to `Math.hypot(v[0], v[1], v[2])`, written to `out[0]`. A function that takes or
 * returns doubles boxes each of them when it is not inlined (V8 keeps tagged calling conventions, `work/t-329/exp/out/callbox.txt`),
 * so the hot callers pass the vector and read the result from a cell (T-328: `hypot3` was 240 B/frame in the gate).
 */
export const hypotInto = (v: ArrayLike<number>, out: Float64Array) => {
  const x = v[0] ?? 0;
  const y = v[1] ?? 0;
  const z = v[2] ?? 0;
  // `Math.abs` without the builtin call (a `(native) abs` leaf in the gate); `-0` stays `-0`, which no later step can tell from `0`.
  const ax = x < 0 ? -x : x;
  const ay = y < 0 ? -y : y;
  const az = z < 0 ? -z : z;
  let max = 0;

  if (ax > max) {
    max = ax;
  }
  if (ay > max) {
    max = ay;
  }
  if (az > max) {
    max = az;
  }
  if (max === Infinity) {
    out[0] = Infinity;
    return;
  }
  // `x !== x` is `Number.isNaN(x)` without boxing the argument (T-328: `Number.isNaN` call arguments are boxed, `work/t-329/exp/out/callbox.txt`).
  if (x !== x || y !== y || z !== z) {
    out[0] = Number.NaN;
    return;
  }
  if (max === 0) {
    out[0] = 0;
    return;
  }

  let sum = 0;
  let compensation = 0;
  let n = ax / max;
  let summand = n * n - compensation;
  let preliminary = sum + summand;

  compensation = preliminary - sum - summand;
  sum = preliminary;
  n = ay / max;
  summand = n * n - compensation;
  preliminary = sum + summand;
  compensation = preliminary - sum - summand;
  sum = preliminary;
  n = az / max;
  summand = n * n - compensation;
  preliminary = sum + summand;
  sum = preliminary;

  out[0] = Math.sqrt(sum) * max;
};

/** Scratch for {@link hypot3}. */
const probe = new Float64Array(3);
/** The result cell of {@link hypot3}. */
const length = new Float64Array(1);

/** The length of the vector `(x, y, z)`, equal to `Math.hypot(x, y, z)`; for callers that hold three loose numbers. */
export const hypot3 = (x: number, y: number, z: number) => {
  probe[0] = x;
  probe[1] = y;
  probe[2] = z;
  hypotInto(probe, length);

  return length[0] ?? 0;
};
