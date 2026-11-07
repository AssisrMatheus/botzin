import { describe, expect, test } from 'bun:test';
import { StorageBufferAttribute, Texture } from 'three/webgpu';

import { createSmokeMesh } from './smoke-trail.ts';

describe('smoke trail storage upload', () => {
  test('copies complete records without repacking, clips capacity and reuses the buffer', () => {
    const trail = createSmokeMesh({
      capacity: 2,
      map: new Texture(),
      useInverseAlpha: false
    });
    const geometry = trail.mesh.geometry;
    const buffer = geometry.getAttribute('particleRecords');
    const array = buffer.array;
    const input = Float32Array.from({ length: 27 }, (_, index) => index + 1);

    expect(buffer).toBeInstanceOf(StorageBufferAttribute);
    expect(trail.upload(input)).toBe(2);
    expect(geometry.instanceCount).toBe(2);
    expect(Array.from(array)).toEqual(Array.from(input.slice(0, 18)));
    expect(trail.upload(input.subarray(0, 9))).toBe(1);
    expect(geometry.instanceCount).toBe(1);
    expect(buffer.array).toBe(array);
    expect(trail.upload(new Float32Array())).toBe(0);
    expect(geometry.instanceCount).toBe(0);
    trail.dispose();
  });
});
