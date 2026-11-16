import { describe, expect, test } from 'bun:test';

import { diffuseMask, MIN_NORMAL_LENGTH } from './diffuse-mask.ts';

describe('diffuseMask', () => {
  test('a mesh with every stored normal zero masks every vertex (chunkobars.dts: 160 of 160)', () => {
    expect([...(diffuseMask(new Float32Array(9), 3) ?? [])]).toEqual([0, 0, 0]);
  });

  test('a partial mesh masks only the zero or denormal vertices (scene/tree.dts: 4 of 45)', () => {
    const normals = Float32Array.from([
      0,
      0,
      1,
      0,
      0,
      0,
      0,
      MIN_NORMAL_LENGTH / 2,
      0,
      1,
      0,
      0
    ]);

    expect([...(diffuseMask(normals, 4) ?? [])]).toEqual([1, 0, 0, 1]);
  });

  test('a mesh without zero normals has no mask', () => {
    expect(
      diffuseMask(Float32Array.from([0, 0, 1, 1, 0, 0]), 2)
    ).toBeUndefined();
  });

  test('only the first vertexCount normals count', () => {
    expect(
      diffuseMask(Float32Array.from([0, 0, 1, 0, 0, 0]), 1)
    ).toBeUndefined();
  });
});
