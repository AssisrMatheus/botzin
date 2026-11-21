// spec: docs/modern-rendering/water.md#liquids-as-built-t-461
import { describe, expect, test } from 'bun:test';

import { surfaceReadsWaves } from './liquids.ts';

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
