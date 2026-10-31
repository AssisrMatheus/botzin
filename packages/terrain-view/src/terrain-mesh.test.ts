import { describe, expect, test } from 'bun:test';

import {
  BLOCK_SIZE,
  buildTerrainGeometry,
  HEIGHT_SCALE
} from './terrain-mesh.ts';

describe('buildTerrainGeometry', () => {
  const heights = new Uint16Array(BLOCK_SIZE * BLOCK_SIZE).map(
    (_, index) => (index * 7) % 3000
  );
  const { indices, positions, uvs } = buildTerrainGeometry(heights, 8);
  const side = BLOCK_SIZE + 1;

  test('has one vertex per grid point plus the wrapped edge', () => {
    expect(positions.length).toBe(side * side * 3);
    expect(uvs.length).toBe(side * side * 2);
    expect(indices.length).toBe(BLOCK_SIZE * BLOCK_SIZE * 6);
    expect(Math.max(...indices)).toBe(side * side - 1);
  });

  test('scales fixed-point heights and maps Torque (x, y, z) to three.js (x, z, -y)', () => {
    // Vertex (x=3, y=2): raw height heights[2 * 256 + 3].
    const vertex = 2 * side + 3;

    expect(positions[vertex * 3]).toBe(24);
    expect(positions[vertex * 3 + 1]).toBe(
      Math.fround((heights[2 * BLOCK_SIZE + 3] ?? 0) * HEIGHT_SCALE)
    );
    expect(positions[vertex * 3 + 2]).toBe(-16);
  });

  test('wraps the last row and column onto the first', () => {
    const corner = (side * side - 1) * 3 + 1;

    expect(positions[corner]).toBe(positions[1]);
  });

  test('winds every triangle counter-clockwise seen from above (+Y normal)', () => {
    for (let triangle = 0; triangle < indices.length; triangle += 3 * 997) {
      const [a, b, c] = [0, 1, 2].map((corner) => {
        const index = (indices[triangle + corner] ?? 0) * 3;

        return [
          positions[index] ?? 0,
          positions[index + 1] ?? 0,
          positions[index + 2] ?? 0
        ] as const;
      }) as [
        readonly [number, number, number],
        readonly [number, number, number],
        readonly [number, number, number]
      ];
      // Normal's Y component of (b - a) x (c - a) is dz1*dx2 ... computed on the XZ plane only.
      const normalY =
        (c[0] - a[0]) * (b[2] - a[2]) - (b[0] - a[0]) * (c[2] - a[2]);

      expect(normalY).toBeGreaterThan(0);
    }
  });
});

describe('the diagonal of each square', () => {
  const flat = new Uint16Array(BLOCK_SIZE * BLOCK_SIZE);
  const { indices } = buildTerrainGeometry(flat, 8);
  const side = BLOCK_SIZE + 1;

  /** The six indices of square `(x, y)`. */
  const square = (x: number, y: number) =>
    Array.from(
      indices.slice((y * BLOCK_SIZE + x) * 6, (y * BLOCK_SIZE + x) * 6 + 6)
    );

  test('a Split45 square ((x ^ y) & 1 == 0) is cut from its (x, y) corner to (x + 1, y + 1)', () => {
    const a = 3 * side + 3;
    const d = 4 * side + 4;

    expect(square(3, 3)).toContain(a);
    expect(square(3, 3).filter((index) => index === a)).toHaveLength(2);
    expect(square(3, 3).filter((index) => index === d)).toHaveLength(2);
  });

  test('the neighbouring square is cut the other way, from (x + 1, y) to (x, y + 1)', () => {
    const b = 3 * side + 5;
    const c = 4 * side + 4;

    expect(square(4, 3).filter((index) => index === b)).toHaveLength(2);
    expect(square(4, 3).filter((index) => index === c)).toHaveLength(2);
  });
});
