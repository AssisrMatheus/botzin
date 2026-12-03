// The decal pool frees what it was given (T-390).
// spec: docs/specs/game/engine/asset-loading.md#gpu-content-caches
import { describe, expect, test } from 'bun:test';
import { Texture } from 'three/webgpu';

import { createDecals } from './decals.ts';

describe('createDecals', () => {
  test('dispose frees every texture it was given, so a match loaded again leaves none on the device', () => {
    const freed: string[] = [];
    const first = new Texture();
    const second = new Texture();

    first.addEventListener('dispose', () => freed.push('footprint'));
    second.addEventListener('dispose', () => freed.push('footprint_g2_01'));

    const decals = createDecals({
      footprint: first,
      footprint_g2_01: second
    });

    expect(freed).toEqual([]);
    decals.dispose();
    expect(freed.sort()).toEqual(['footprint', 'footprint_g2_01']);
  });

  test('footprints first draw when the background texture arrives', () => {
    const decals = createDecals();
    const corners = new Float32Array(12);
    decals.add('footprint', corners);
    expect(decals.stats().live).toBe(0);
    decals.attachTextures({ footprint: new Texture() });
    decals.add('footprint', corners);
    expect(decals.stats().live).toBe(1);
    decals.dispose();
  });

  // spec: docs/specs/game/engine/effects.md#the-trigger-queue-drained-once-per-frame
  test('T-400: advanceFrom ages the decals by clock.deltaMs like advance by its argument', () => {
    const corners = new Float32Array(12);
    /** One pool over a texture. */
    const make = () => createDecals({ footprint: new Texture() });
    const byArgument = make();
    const byClock = make();

    byArgument.add('footprint', corners);
    byClock.add('footprint', corners);
    byArgument.advance(5000);
    byClock.advanceFrom({ deltaMs: 5000 });
    expect(byClock.stats().live).toBe(1);
    expect(byArgument.stats().live).toBe(1);
    byArgument.advance(1);
    byClock.advanceFrom({ deltaMs: 1 });
    expect(byClock.stats().live).toBe(0);
    expect(byArgument.stats().live).toBe(0);
  });
});
