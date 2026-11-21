// spec: docs/modern-rendering/water.md#liquids-as-built-t-461
import { describe, expect, test } from 'bun:test';
import { DataUtils } from 'three/webgpu';

import { liquidLookValue } from './liquid-params.ts';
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
