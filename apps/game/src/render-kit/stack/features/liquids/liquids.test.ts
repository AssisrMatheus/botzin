// spec: docs/modern-rendering/water.md#liquids-as-built-t-461
import { describe, expect, test } from 'bun:test';
import { DataUtils } from 'three/webgpu';

import {
  liquidLevers,
  liquidLookValue,
  liquidSetupOf
} from './liquid-params.ts';
import {
  createWaterGridGeometry,
  isMurkySurface,
  missionWavelengthScale,
  waterGridCentreSpacing
} from './liquid-surface-nodes.ts';
import { buildBedDepth, surfaceReadsWaves } from './liquids.ts';

// T-461 fix: a map whose blocks are all lava builds no FFT cascades and no ripple field.
describe('which blocks read the wave compute', () => {
  test('water always, acid with the Modern acid and lava model, lava never', () => {
    const modern = { modernAcidLava: true };
    const classicAcid = { modernAcidLava: false };

    expect(surfaceReadsWaves({ kind: 'water' }, classicAcid)).toBe(true);
    expect(surfaceReadsWaves({ kind: 'acid' }, modern)).toBe(true);
    expect(surfaceReadsWaves({ kind: 'acid' }, classicAcid)).toBe(false);
    expect(surfaceReadsWaves({ kind: 'lava' }, modern)).toBe(false);
  });
});

// spec: docs/modern-rendering/water.md#liquids-as-built-t-461
test('a bank retains its dry elevation, wet depth and hole fallback across the still waterline', () => {
  const bed = buildBedDepth({
    /** Dry and wet texel centres followed by a terrain hole. */
    bedHeight: (x) => (x < 2 ? 10.75 - x : undefined),
    region: { sizeX: 512, sizeY: 512, x0: 0, y0: 0 },
    shoreDepth: 8,
    surfaceY: 10,
    wrapsPeriod: false
  });

  try {
    const values = bed.image.data as Uint16Array;

    expect(
      Array.from(values.subarray(0, 3), (raw) => DataUtils.fromHalfFloat(raw))
    ).toEqual([-0.25, 0.75, 8]);
  } finally {
    bed.dispose();
  }
});

// spec: docs/modern-rendering/water.md#liquids-as-built-t-461
test('map selection, explicit zero and enabling a sheltered map use distinct lever values', () => {
  expect(liquidLookValue(-1, 1.2)).toBe(1.2);
  expect(liquidLookValue(0, 1.2)).toBe(0);
  expect(liquidLookValue(0.8, 0)).toBe(0.8);
});

// T-517 Part E: murky brown swamp water keeps sun glint off; wave surface levers stay subtle.
test('murky swamp water disables sun glint and T-517 wave surface levers default subtly', () => {
  expect(isMurkySurface('swamp_water')).toBe(true);
  expect(isMurkySurface('River')).toBe(false);
  expect(isMurkySurface('Water')).toBe(false);
  expect(liquidLevers.defaults.waveSlopeShade).toBeCloseTo(0.08, 6);
  expect(liquidLevers.defaults.waveGlint).toBeGreaterThan(0);
  expect(liquidLevers.defaults.waveGlint).toBeLessThanOrEqual(0.2);
  expect(liquidLevers.defaults.lavaWaveScale).toBeCloseTo(0.25, 6);
});

// T-517 Part F: finer camera-following water grid from medium to ultra and mission-driven wave wavelength scaling.
test('water grid geometry builds the requested quad resolution and mission wavelength follows distortGridScale', () => {
  expect(
    liquidSetupOf({
      'liquids.acidLava': 'modern',
      'water.fftSize': 128,
      'water.gridQuads': 128,
      'water.level': 'medium',
      'water.rippleWindow': 256,
      'water.waveCascades': 3
    }).gridQuads
  ).toBe(128);
  expect(waterGridCentreSpacing(128)).toBeGreaterThan(
    waterGridCentreSpacing(256)
  );
  expect(waterGridCentreSpacing(256)).toBeGreaterThan(
    waterGridCentreSpacing(384)
  );
  expect(missionWavelengthScale(0.2, 1)).toBeGreaterThan(
    missionWavelengthScale(0.1, 0.5)
  );

  const grid = createWaterGridGeometry(8);

  try {
    expect(grid.getAttribute('position').count).toBe(9 * 9);
    expect(grid.index?.count).toBe(8 * 8 * 6);
  } finally {
    grid.dispose();
  }
});
