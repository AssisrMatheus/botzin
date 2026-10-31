import { describe, expect, test } from 'bun:test';

import { type Mesh, NO_MATERIAL, triangulate } from './mesh.ts';

const STRIP = 1 << 30;
const NO_MATERIAL_BIT = 1 << 28;

/** Builds the primitive fields of a mesh; the rest of `Mesh` is irrelevant to triangulation. */
const meshOf = (
  indices: number[],
  primitives: { count: number; matIndex: number; start: number }[]
) =>
  ({
    indices: Int16Array.from(indices),
    primitiveMaterials: Int32Array.from(primitives.map((p) => p.matIndex)),
    primitiveWords: Int16Array.from(
      primitives.flatMap((p) => [p.start, p.count])
    )
  }) as unknown as Mesh; // only the three fields triangulate reads

describe('triangulate', () => {
  test('keeps triangle lists in order, grouped by material', () => {
    const groups = triangulate(
      meshOf(
        [0, 1, 2, 3, 4, 5],
        [
          { count: 3, matIndex: 2, start: 0 },
          { count: 3, matIndex: 5, start: 3 }
        ]
      )
    );

    expect(groups.get(2)).toEqual([0, 1, 2]);
    expect(groups.get(5)).toEqual([3, 4, 5]);
  });

  test('unwinds strips with alternating order, as stock convertToTris does', () => {
    const groups = triangulate(
      meshOf([0, 1, 2, 3, 4], [{ count: 5, matIndex: STRIP | 1, start: 0 }])
    );

    expect(groups.get(1)).toEqual([0, 1, 2, 2, 1, 3, 2, 3, 4]);
  });

  test('drops degenerate strip triangles and marks material-less primitives', () => {
    const groups = triangulate(
      meshOf(
        [0, 1, 1, 2],
        [{ count: 4, matIndex: STRIP | NO_MATERIAL_BIT, start: 0 }]
      )
    );

    expect(groups.get(NO_MATERIAL)).toEqual([]);
  });
});
