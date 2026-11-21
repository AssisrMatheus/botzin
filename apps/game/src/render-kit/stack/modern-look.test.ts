import { expect, test } from 'bun:test';

import { modernLookLevers, realtimeSunColourInto } from './modern-look.ts';

// spec: docs/modern-rendering/reference-frame.md#look-calibration
test('at gain 1 and saturation 1 the real-time sun is the mission sun exactly', () => {
  const out: [number, number, number] = [0, 0, 0];

  expect(
    realtimeSunColourInto(out, [0.7, 0.7, 0.6], {
      sunGain: 1,
      sunSaturation: 1
    })
  ).toEqual([0.7, 0.7, 0.6]);
});

// spec: docs/modern-rendering/reference-frame.md#look-calibration
test("saturation keeps the mission's luminance and hue and pushes the channels apart; gain scales the result", () => {
  const out: [number, number, number] = [0, 0, 0];
  const mission = [0.7, 0.7, 0.6] as const;
  const grey = 0.2126 * 0.7 + 0.7152 * 0.7 + 0.0722 * 0.6;

  realtimeSunColourInto(out, mission, { sunGain: 2, sunSaturation: 2 });

  expect(out[0]).toBeCloseTo((grey + (0.7 - grey) * 2) * 2, 12);
  expect(out[2]).toBeCloseTo((grey + (0.6 - grey) * 2) * 2, 12);
  // Warmer than the mission's: blue falls further below red than before.
  expect(out[2] / out[0]).toBeLessThan(0.6 / 0.7);
});

// spec: docs/modern-rendering/reference-frame.md#look-calibration
test('a channel pushed below zero is held at zero', () => {
  const out: [number, number, number] = [0, 0, 0];

  realtimeSunColourInto(out, [1, 0.1, 0.1], { sunGain: 1, sunSaturation: 4 });

  expect(out[1]).toBe(0);
  expect(out[2]).toBe(0);
});

// spec: docs/modern-rendering/reference-frame.md#look-calibration
test('the shipped look values are the T-467 calibration', () => {
  expect(modernLookLevers.defaults).toEqual({
    ambient: 0.3,
    sunGain: 2.2,
    sunSaturation: 1.8
  });
});
