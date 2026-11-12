// T-270: the interior fog texture is the original's `SceneGraph::buildFogTexture` (`bin:0x5cd890`), and the interior's per-vertex
// coordinates read it as `bin:0x579220` does. Values are worked by hand from the code's formulas (metalworld_2's sky:
// `visibleDistance` 1200, `fogDistance` 1000, volumes `100 0 20`, `200 20 40`, `100 40 60`).
import { describe, expect, test } from 'bun:test';

import {
  buildFogTexels,
  FOG_TEXTURE_SIZE,
  terrainHeightRange
} from './interior-fog.ts';
import { createWorldFogModel } from './world-fog.ts';

const sky = {
  fogColor: [0.4, 0.7, 0.4] as const,
  fogDistance: 1000,
  fogVolumes: [
    { maxHeight: 20, minHeight: 0, percentage: 1, visibleDistance: 100 },
    { maxHeight: 40, minHeight: 20, percentage: 1, visibleDistance: 200 },
    { maxHeight: 60, minHeight: 40, percentage: 1, visibleDistance: 100 }
  ],
  visibleDistance: 1200
};

describe('buildFogTexels', () => {
  const model = createWorldFogModel(sky);
  const bytes = new Uint8Array(FOG_TEXTURE_SIZE * FOG_TEXTURE_SIZE);

  buildFogTexels(bytes, model, {
    cameraZ: 52.7396,
    heightOffset: 0,
    heightRange: 18.25
  });

  test('the far column of every row is the ramp saturated (distance 1196.1 is past the ramp)', () => {
    expect(bytes[0]).toBe(255);
    expect(bytes[63 * 64]).toBe(255);
  });

  test('the nearest column of the last row is the volume term scaled to the column distance', () => {
    // Row 63 is 34.72 m below the camera (0 + 18.25/64/2 + 63 * 18.25/64 - 52.7396). The first negative band is 12.7396 m
    // at 0.01 per metre, the second 20 m at 0.005; the ray at distance 1196.09 keeps 1196.09 * 12.7396/34.72 in the first,
    // 767.6 * 20/21.98 in the second, the rest (69.9) in the third at 0.01. Scaled by 9.375/1196.09 for column 63.
    const first = (1196.09375 * 12.7396) / 34.7208;
    const second = ((1196.09375 - first) * 20) / (34.7208 - 12.7396);
    const rest = 1196.09375 - first - second;
    const fog = first * 0.01 + second * 0.005 + rest * 0.01;
    const expected = Math.trunc(fog * (9.375 / 1196.09375) * 255);

    expect(bytes[63 * 64 + 63]).toBe(expected);
    expect(expected).toBeGreaterThan(15);
    expect(expected).toBeLessThan(25);
  });

  test('a row inside the first band rises by 0.01 per metre of column distance', () => {
    const inside = new Uint8Array(FOG_TEXTURE_SIZE * FOG_TEXTURE_SIZE);

    buildFogTexels(inside, createWorldFogModel({ ...sky, fogDistance: 1190 }), {
      cameraZ: 10,
      heightOffset: 0,
      heightRange: 64
    });

    // Row 10 is at height 10.5 (0.5 above the camera): inside every volume's first positive band, 0.01 per metre. Column 63
    // is 9.375 m from the camera: 0.09375, byte 23 (the camera height 10 is in the first volume, 0..20).
    expect(inside[10 * 64 + 63]).toBe(Math.trunc(0.09375 * 255));
  });
});

describe('terrainHeightRange', () => {
  test('is the raw minimum and range in world units, at least 5', () => {
    expect(terrainHeightRange(new Uint16Array([32, 64, 640]))).toEqual({
      heightOffset: 1,
      heightRange: 19
    });
    expect(terrainHeightRange(new Uint16Array([32, 64]))).toEqual({
      heightOffset: 1,
      heightRange: 5
    });
  });
});
