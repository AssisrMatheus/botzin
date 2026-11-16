import { expect, test } from 'bun:test';
import {
  BufferAttribute,
  BufferGeometry,
  Mesh,
  MeshBasicMaterial,
  Vector3
} from 'three/webgpu';

import {
  AMBIENT_RAY_LENGTH,
  castDown,
  createInteriorProbe,
  type GroundHit,
  interpolateVertexColor,
  terrainHeightAt
} from './interior-ambient.ts';

/** A floor triangle at scene height `y` with the corners (0,0), (10,0), (0,10) in x/z, windings 4, 5, 6. */
const floor = (y: number) => {
  const geometry = new BufferGeometry();

  geometry.setAttribute(
    'position',
    new BufferAttribute(new Float32Array([0, y, 0, 10, y, 0, 0, y, 10]), 3)
  );
  geometry.setAttribute(
    '_winding',
    new BufferAttribute(new Float32Array([4, 5, 6]), 1)
  );
  geometry.setIndex([0, 1, 2]);

  return new Mesh(geometry, new MeshBasicMaterial());
};

/** Winding entries 0..6; 4 is red, 5 green, 6 blue at full level. */
const colors = new Uint8Array(7 * 3);

colors.set([255, 0, 0], 12);
colors.set([0, 255, 0], 15);
colors.set([0, 0, 255], 18);

/**
 *
 */
/** Returns an empty hit record for a cast to fill. */
const hit = (): GroundHit => ({ b: 0, g: 0, height: 0, r: 0 });

test('a triangle gives the linear mix of its three vertex colours, a missing entry white', () => {
  const out: [number, number, number] = [0, 0, 0];

  expect(interpolateVertexColor(colors, [4, 5, 6], 0, 0, out)).toEqual([
    1, 0, 0
  ]);
  expect(interpolateVertexColor(colors, [4, 5, 6], 0.25, 0.25, out)).toEqual([
    0.5, 0.25, 0.25
  ]);
  expect(interpolateVertexColor(colors, [4, 5, 99], 0, 1, out)).toEqual([
    1, 1, 1
  ]);
});

test('a ray down from above the floor reads the colour under it and its height', () => {
  const result = hit();

  expect(
    castDown(
      { colors, meshes: [floor(5)] },
      new Vector3(2.5, 9, 2.5),
      AMBIENT_RAY_LENGTH,
      result
    )
  ).toBe(true);
  expect(result.height).toBeCloseTo(5, 6);
  expect([result.r, result.g, result.b]).toEqual([0.5, 0.25, 0.25]);
});

test('a ray reaches 100 units and no further, and misses beside the triangle', () => {
  const result = hit();
  const ground = { colors, meshes: [floor(0)] };

  expect(
    castDown(ground, new Vector3(2, 100, 2), AMBIENT_RAY_LENGTH, result)
  ).toBe(true);
  expect(
    castDown(ground, new Vector3(2, 100.5, 2), AMBIENT_RAY_LENGTH, result)
  ).toBe(false);
  expect(
    castDown(ground, new Vector3(9, 5, 9), AMBIENT_RAY_LENGTH, result)
  ).toBe(false);
});

test('a scaled and moved holder still gives the hit height in world units', () => {
  const mesh = floor(1);
  const result = hit();

  mesh.scale.set(2, 2, 2);
  mesh.position.set(100, 10, 0);
  mesh.updateMatrixWorld(true);

  // The corner (0,0) lands at (100, 12), the triangle covers x 100..120, z 0..20.
  expect(
    castDown(
      { colors, meshes: [mesh] },
      new Vector3(105, 40, 5),
      AMBIENT_RAY_LENGTH,
      result
    )
  ).toBe(true);
  expect(result.height).toBeCloseTo(12, 5);
});

test('the probe reports an interior only when it is above the terrain under the shape', () => {
  const ground = { colors, meshes: [floor(5)] };
  const above = createInteriorProbe([ground], () => 3);
  const below = createInteriorProbe([ground], () => 8);
  const from = new Vector3(2, 9, 2);

  // The probe reads the terrain at Torque (x, y) = (scene x, -scene z).
  expect(above(from)?.height).toBeCloseTo(5, 6);
  expect(below(from)).toBeUndefined();
});

test('a terrain surface above the ray start is no hit, so the interior under it is', () => {
  // stock `TerrainBlock::castRayBlock` takes a plane crossing inside the segment: a shape under an overhang does not cross it.
  const ground = { colors, meshes: [floor(5)] };
  const from = new Vector3(2, 9, 2);

  expect(createInteriorProbe([ground], () => 12)(from)?.height).toBeCloseTo(
    5,
    6
  );
  // A terrain more than the ray's length below the start is not crossed either.
  expect(createInteriorProbe([ground], () => -200)(from)?.height).toBeCloseTo(
    5,
    6
  );
});

test('the terrain height follows the collision diagonal of each square', () => {
  const heights = new Uint16Array(256 * 256);

  // Raw 32 is one unit (11.5 fixed point). Grid corners of square (0, 0): h00 = 0, h10 = 1, h01 = 2, h11 = 4 units.
  heights[0] = 0;
  heights[1] = 32;
  heights[256] = 64;
  heights[257] = 128;

  const origin = [0, 0, 10] as const;

  // Square (0, 0) is split (0, 0)-(1, 1): the point (0.75, 0.25) of its first triangle: 0 + 1 * 0.75 + (4 - 1) * 0.25.
  expect(terrainHeightAt(heights, 1, origin, 0.75, 0.25)).toBeCloseTo(
    10 + 1.5,
    6
  );
  // (0.25, 0.75) is in the other triangle: 0 + (4 - 2) * 0.25 + (2 - 0) * 0.75.
  expect(terrainHeightAt(heights, 1, origin, 0.25, 0.75)).toBeCloseTo(
    10 + 2,
    6
  );
  // The grid wraps at 256 squares.
  expect(terrainHeightAt(heights, 1, origin, 256, 0)).toBeCloseTo(10, 6);
});
