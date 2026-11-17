// A square root that allocates nothing in V8's baseline optimising tier. In Maglev `Math.sqrt` is a builtin call that boxes
// its argument and result (32 B per call; `work/t-327/bench/mm.mjs`), and a number passed to or returned from a function
// that is not inlined is boxed too, so the number goes in and out through a two-slot typed array. The result is the same
// IEEE double `Math.sqrt` gives (round to nearest, ties to even): a Newton estimate, an exact residual (Dekker's
// two-product), and an exact test of the estimate against the midpoints on both sides, which is what correct rounding of a
// square root needs without a fused multiply-add. The test matters for inputs near a perfect square (`1 - 2^-53` has a
// square root a hair under a midpoint). Verified against `Math.sqrt` in `sqrt-slot.test.ts`; inputs outside the normal
// range fall back to `Math.sqrt`.

const SPLIT = 134_217_729;
const bits = new Float64Array(1);
const halves = new Uint32Array(bits.buffer);
/** Scratch of the exact sign test: the expansion, four terms plus the carry of each addition. */
const terms = new Float64Array(12);

/** The slots: `slots[0]` the argument on entry, `slots[1]` the square root on return. */
export type SqrtSlots = Float64Array;

/** Creates the slots for one caller to reuse. */
export const createSqrtSlots = (): SqrtSlots => new Float64Array(2);

/**
 * The sign of `terms[0] + terms[1] + terms[2] + terms[3]` computed exactly: each term is added to a growing expansion with
 * the error-free `TwoSum`, so no rounding is lost and the sign is the sign of the largest nonzero component.
 */
const exactSign = () => {
  let count = 0;

  for (let term = 0; term < 4; term += 1) {
    let carry = terms[term] ?? 0;
    let kept = 0;

    for (let part = 0; part < count; part += 1) {
      const part0 = terms[4 + part] ?? 0;
      const sum = carry + part0;
      const virtual = sum - carry;
      const error = carry - (sum - virtual) + (part0 - virtual);

      carry = sum;

      if (error !== 0) {
        terms[4 + kept] = error;
        kept += 1;
      }
    }

    terms[4 + kept] = carry;
    count = kept + 1;
  }

  // Components rise in magnitude: the last nonzero one decides.
  for (let part = count - 1; part >= 0; part -= 1) {
    const value = terms[4 + part] ?? 0;

    if (value > 0) {
      return 1;
    }

    if (value < 0) {
      return -1;
    }
  }

  return 0;
};

/** `slots[1] = Math.sqrt(slots[0])`, bit for bit. */
export const sqrtSlot = (slots: SqrtSlots) => {
  const x = slots[0] ?? 0;

  if (!(x > 1e-290 && x < 1e290)) {
    slots[1] = Math.sqrt(x);

    return;
  }

  // The exponent halved plus a magic constant: about 4 percent off, then four Newton steps reach the last bits.
  bits[0] = x;
  halves[1] = (halves[1] ?? 0) / 2 + 0x1f_f8_00_00;
  halves[0] = 0;

  let y = bits[0];

  y = 0.5 * (y + x / y);
  y = 0.5 * (y + x / y);
  y = 0.5 * (y + x / y);
  y = 0.5 * (y + x / y);

  // One correction by the exact residual `x - y * y` (a product and its rounding error); `y` is now within an ulp.
  let p = y * y;
  let cy = SPLIT * y;
  let yh = cy - (cy - y);
  let yl = y - yh;
  let error = yh * yh - p + 2 * yh * yl + yl * yl;

  y += (x - p - error) / (2 * y);

  // The last step: move `y` to the neighbour while the true root lies beyond the midpoint toward it.
  for (let round = 0; round < 3; round += 1) {
    p = y * y;
    cy = SPLIT * y;
    yh = cy - (cy - y);
    yl = y - yh;
    error = yh * yh - p + 2 * yh * yl + yl * yl;
    bits[0] = y;
    halves[0] = 0;
    halves[1] = halves[1] & 0xff_f0_00_00;

    const power = bits[0];
    const above = power * 2.220_446_049_250_313e-16;
    const below = y === power ? above / 2 : above;

    // Up when `x - y^2 - y * above - above^2 / 4 >= 0`, that is `x` at or past the midpoint above.
    terms[0] = x - p;
    terms[1] = -error;
    terms[2] = -(y * above);
    terms[3] = -(above * above * 0.25);

    if (exactSign() >= 0) {
      y += above;

      continue;
    }

    // Down when `y^2 - y * below + below^2 / 4 - x > 0`, that is `x` before the midpoint below.
    terms[0] = p - x;
    terms[1] = error;
    terms[2] = -(y * below);
    terms[3] = below * below * 0.25;

    if (exactSign() > 0) {
      y -= below;

      continue;
    }

    break;
  }

  slots[1] = y;
};
