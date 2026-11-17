import { expect, test } from 'bun:test';

import { createSqrtSlots, sqrtSlot } from './sqrt-slot.ts';

/** A small deterministic generator, so the inputs are the same on every run. */
const random = (seed: number) => {
  let state = seed;

  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;

    return state / 4_294_967_296;
  };
};

/** The double `steps` units in the last place above `value` (below when negative). */
const nudge = (value: number, steps: number) => {
  const view = new DataView(new ArrayBuffer(8));

  view.setFloat64(0, value);
  view.setBigUint64(0, view.getBigUint64(0) + BigInt(steps));

  return view.getFloat64(0);
};

test('sqrtSlot equals Math.sqrt bit for bit on random, special, perfect-square and near-tie inputs', () => {
  const slots = createSqrtSlots();
  const next = random(11);
  let wrong = 0;

  /** Compares one input. */
  const check = (x: number) => {
    slots[0] = x;
    sqrtSlot(slots);

    if (!Object.is(slots[1], Math.sqrt(x))) {
      wrong += 1;
    }
  };

  for (const x of [
    0,
    -0,
    1,
    2,
    4,
    0.25,
    1e-300,
    1e300,
    5e-324,
    Number.MAX_VALUE,
    Number.POSITIVE_INFINITY,
    Number.NaN,
    -1,
    3,
    1e-290,
    1e290
  ]) {
    check(x);
  }

  // Perfect squares and the doubles beside them: the square root sits near a midpoint.
  for (let root = 1; root <= 3000; root += 1) {
    for (let steps = -6; steps <= 6; steps += 1) {
      check(nudge(root * root, steps));
      check(nudge(1 / (root * root), steps));
    }
  }

  for (let steps = -300; steps <= 300; steps += 1) {
    check(nudge(1, steps));
    check(nudge(2, steps));
    check(nudge(0.5, steps));
  }

  for (let index = 0; index < 1_000_000; index += 1) {
    check(next() * 10 ** (Math.floor(next() * 40) - 20));
    check(next() * 1000);
    check(Math.floor(next() * 1e6));
    check(nudge(next() ** 2, Math.floor(next() * 5) - 2));
  }

  expect(wrong).toBe(0);
});
