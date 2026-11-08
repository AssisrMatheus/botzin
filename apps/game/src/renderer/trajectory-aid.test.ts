import { describe, expect, test } from 'bun:test';

import {
  effectiveCeiling,
  MAX_SAMPLES,
  SAMPLE_FLOATS,
  visibleSamples
} from './trajectory-aid.ts';

/** Samples with the given fractions, other floats zero. */
const path = (fractions: readonly number[]) => {
  const samples = new Float32Array(MAX_SAMPLES * SAMPLE_FLOATS);

  fractions.forEach((fraction, index) => {
    samples[index * SAMPLE_FLOATS + 3] = fraction;
  });

  return samples;
};

describe('visibleSamples (the break of `bin:0x4e83d3..0x4e83e0`)', () => {
  const fractions = [0.1, 0.3, 0.5, 0.7, 0.9, 1];

  test('NOVICE (1.0) draws every sample, the last included', () => {
    expect(visibleSamples(path(fractions), fractions.length, 1)).toBe(6);
  });

  test('ADVANCED (0.5) stops at the first sample past half, keeping one at exactly 0.5', () => {
    expect(visibleSamples(path(fractions), fractions.length, 0.5)).toBe(3);
  });

  test('PRO (0.0) draws nothing: the first sample is already past 0', () => {
    expect(visibleSamples(path(fractions), fractions.length, 0)).toBe(0);
  });

  test('a path that ends on a hit (last fraction under 1) is drawn whole in NOVICE', () => {
    expect(visibleSamples(path([0.2, 0.6, 0.93]), 3, 1)).toBe(3);
  });

  test('never reads past the count', () => {
    expect(visibleSamples(path([0.1, 0.2]), 1, 1)).toBe(1);
    expect(visibleSamples(path([]), 0, 1)).toBe(0);
  });
});

describe('effectiveCeiling', () => {
  test('keeps the room ceiling unless the lever sweeps a value from 0 up', () => {
    expect(effectiveCeiling(0.5, -1)).toBe(0.5);
    expect(effectiveCeiling(0.5, 0)).toBe(0);
    expect(effectiveCeiling(0, 0.75)).toBe(0.75);
  });
});
