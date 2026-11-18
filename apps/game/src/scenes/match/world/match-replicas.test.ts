// T-264: the replicators of the content and the URL of their shapes' converted models.
import { describe, expect, test } from 'bun:test';

import { readReplicators, replicaModelUrl } from './match-replicas.ts';

describe('readReplicators', () => {
  test('reads the shapes, and none for a map without replicators', () => {
    const content = {
      maps: { a: { replicators: [{ shape: 'Rocks/Rock1/rock1.dts' }] }, b: {} }
    };

    expect(readReplicators(content, 'a')).toEqual([
      { shape: 'Rocks/Rock1/rock1.dts' }
    ]);
    expect(readReplicators(content, 'b')).toEqual([]);
  });

  test('refuses a shape that could leave the shapes folder', () => {
    expect(
      readReplicators(
        { maps: { a: { replicators: [{ shape: '../x.dts' }] } } },
        'a'
      )
    ).toBeInstanceOf(Error);
  });

  test('names the converted model of a shape', () => {
    expect(replicaModelUrl('Rocks/Rock1/rock1.dts')).toBe(
      '/__dev/Rocks/Rock1/rock1.ktx2.glb'
    );
  });
});
