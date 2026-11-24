import { expect, test } from 'bun:test';

import { createOrbit } from './orbit.ts';

/** Reads the orbit's unit offset. */
const read = (orbit: ReturnType<typeof createOrbit>) => {
  const out = { x: 0, y: 0, z: 0 };
  orbit.offset(out);
  return out;
};

test('the orbit starts at the framed front view', () => {
  expect(read(createOrbit())).toEqual({ x: 0, y: 0, z: 1 });
});

test('dragging turns the camera around the body and ignores a second pointer', () => {
  const orbit = createOrbit();
  expect(orbit.begin(1, 100, 100)).toBe(true);
  expect(orbit.begin(2, 0, 0)).toBe(false);
  expect(orbit.move(2, 500, 500)).toBe(false);
  expect(orbit.move(1, 100 - Math.PI * 50, 100)).toBe(true);
  const turned = read(orbit);
  expect(turned.z).toBeCloseTo(0, 5);
  expect(turned.x).toBeCloseTo(1, 5);
  expect(orbit.end(2)).toBe(false);
  expect(orbit.end(1)).toBe(true);
  expect(orbit.move(1, 0, 0)).toBe(false);
});

test('pitch is clamped and reset restores the front view', () => {
  const orbit = createOrbit();
  orbit.begin(1, 0, 0);
  orbit.move(1, 0, 100000);
  const high = read(orbit);
  expect(Math.abs(high.y)).toBeLessThan(1);
  expect(high.y).toBeCloseTo(Math.sin(1.1), 5);
  orbit.reset();
  expect(read(orbit)).toEqual({ x: 0, y: 0, z: 1 });
});
