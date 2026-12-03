import { describe, expect, test } from 'bun:test';
import {
  CustomBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  SrcAlphaFactor,
  Texture,
  ZeroFactor
} from 'three/webgpu';

import {
  aidVisible,
  createTrajectoryAid,
  effectiveCeiling,
  END_FLOATS,
  MAX_SAMPLES,
  SAMPLE_FLOATS,
  SPOT_HALF_SIZE,
  SPOT_NORMAL_OFFSET,
  spotDrawn,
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

describe('the end marker (bin:0x4e845c, 0x4e8273..0x4e82f4)', () => {
  test('is drawn for maxpercent 1.0 and above, not below (JP after TEST AH,0x41 skips only 1.0 > maxpercent or NaN)', () => {
    expect(spotDrawn(1)).toBe(true);
    expect(spotDrawn(1.5)).toBe(true);
    expect(spotDrawn(0.5)).toBe(false);
    expect(spotDrawn(0)).toBe(false);
    expect(spotDrawn(Number.NaN)).toBe(false);
  });

  test('is a 4 x 4 quad lifted 0.05 along the normal', () => {
    expect(SPOT_HALF_SIZE).toBe(2);
    expect(SPOT_NORMAL_OFFSET).toBeCloseTo(0.05, 9);
    expect(END_FLOATS).toBe(8);
  });
});

describe('when the aid shows (default.bind.cs:344-360, bin:0x4e7830)', () => {
  test('T mode 0 and 2 show the control, mode 1 hides it', () => {
    expect(aidVisible(0)).toBe(true);
    expect(aidVisible(1)).toBe(false);
    expect(aidVisible(2)).toBe(true);
  });

  test('the dots need a ceiling above 0 and the end marker needs a ceiling of 1 or more', () => {
    expect(visibleSamples(path([0.2, 0.9]), 2, 0)).toBe(0);
    expect(spotDrawn(0.5)).toBe(false);
    expect(spotDrawn(1)).toBe(true);
  });
});

// CreatePixelFormat, bin:0x5c9f30: cAlphaBits = 0 (T-200).
test('the aid keeps frame alpha while preserving its colour blend', () => {
  const aid = createTrajectoryAid({ map: new Texture() });
  const material = aid.mesh.material;
  expect(material.blending).toBe(CustomBlending);
  expect(material.blendSrc).toBe(SrcAlphaFactor);
  expect(material.blendDst).toBe(OneMinusSrcAlphaFactor);
  expect(material.blendSrcAlpha).toBe(ZeroFactor);
  expect(material.blendDstAlpha).toBe(OneFactor);
  aid.dispose();
});

// spec: docs/specs/game/engine/asset-loading.md#gpu-content-caches
test('the aid frees the two textures it was given with itself, so a match loaded again leaves none on the device (T-390)', () => {
  const map = new Texture();
  const spotMap = new Texture();
  const freed: string[] = [];

  map.addEventListener('dispose', () => freed.push('map'));
  spotMap.addEventListener('dispose', () => freed.push('spot'));

  const aid = createTrajectoryAid({ map, spotMap });

  expect(freed).toEqual([]);
  aid.dispose();
  expect(freed.sort()).toEqual(['map', 'spot']);
});

// spec: docs/modern-rendering/quality-tiers.md#texture-quality
test('a hidden path needs no images and a partial preview needs only the dot', () => {
  const requests: string[] = [];
  /** Records the first use of each sprite. */
  const load = (name: string) => () => {
    requests.push(name);
    return Promise.resolve(new Texture());
  };
  const aid = createTrajectoryAid({ map: load('dot'), spotMap: load('end') });
  const hit = new Float32Array([1, 0, 0, 0, 0, 0, 1, 0]);
  const samples = path([0.2, 0.9]);
  aid.upload(samples, 2, 0, hit);
  aid.update(true);
  aid.upload(samples, 2, 0.5, hit);
  aid.update(false);
  expect(requests).toEqual([]);
  aid.update(true);
  expect(requests).toEqual(['dot']);
  aid.upload(samples, 2, 1, hit);
  aid.update(true);
  expect(requests).toEqual(['dot', 'end']);
  aid.dispose();
});
