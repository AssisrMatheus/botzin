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
});
