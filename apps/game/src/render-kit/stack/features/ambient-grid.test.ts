import {
  BLOCK_SIZE,
  buildTerrainGeometry
} from '@botzin/terrain-view/terrain-mesh';
// The ambient bakes' CPU references on known geometry: the ray sets, the grid on the drawn surface, sky visibility in
// the open, under an overhang and in a crease, and the static sun shadow of a wall (lighting-shadows.md oracle 3's wall
// case: the shadow is the wall's height over tan(elevation) long). The traces go through three-mesh-bvh's CPU
// `raycastFirst` on the same merged geometry the GPU bake packs (`static-bvh.ts`).
// spec: docs/modern-rendering/global-illumination.md#2-terrain-sky-visibility
import { describe, expect, test } from 'bun:test';
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Ray,
  Vector3
} from 'three';
import { MeshBVH } from 'three-mesh-bvh';

import {
  type AnyHit,
  cosineHemisphereInto,
  createAmbientGrid,
  skyVisibilityTexelInto,
  staticSunTexel,
  sunDiscInto,
  type TerrainBlock
} from './ambient-grid.ts';
import { mergeTriangles } from './bake-geometry.ts';

/** A height field from a function of the grid corner (raw units: metres / 0.03125). */
const heightsOf = (height: (x: number, y: number) => number) => {
  const heights = new Uint16Array(BLOCK_SIZE * BLOCK_SIZE);

  for (let y = 0; y < BLOCK_SIZE; y += 1) {
    for (let x = 0; x < BLOCK_SIZE; x += 1) {
      heights[y * BLOCK_SIZE + x] = Math.round(height(x, y) / 0.031_25);
    }
  }

  return heights;
};

/** The CPU any-hit of a BVH built over terrain plus extra world-space geometry. */
const anyHitOver = (
  block: TerrainBlock,
  extra: readonly BufferGeometry[]
): AnyHit => {
  const terrain = buildTerrainGeometry(block.heights, block.squareSize);
  const positions = terrain.positions.slice();

  for (let index = 0; index < positions.length; index += 3) {
    positions[index] = (positions[index] ?? 0) + block.origin[0];
    positions[index + 2] = (positions[index + 2] ?? 0) - block.origin[1];
  }

  const terrainGeometry = new BufferGeometry();

  terrainGeometry.setAttribute('position', new BufferAttribute(positions, 3));
  terrainGeometry.setIndex(new BufferAttribute(terrain.indices, 1));

  const merged = mergeTriangles([terrainGeometry, ...extra]);
  const bvh = new MeshBVH(merged, { indirect: true });
  const ray = new Ray();

  return (ox, oy, oz, dx, dy, dz, maxDist) => {
    ray.origin.set(ox, oy, oz);
    ray.direction.set(dx, dy, dz);

    return (
      bvh.raycastFirst(ray, DoubleSide, 0, maxDist > 0 ? maxDist : Infinity) !==
      null
    );
  };
};

/** A box as world-space geometry. */
const box = (
  size: [number, number, number],
  centre: [number, number, number]
) => {
  const geometry = new BoxGeometry(...size);

  geometry.translate(...centre);

  return geometry.toNonIndexed();
};

const values = { bias: 0.05, liftRange: 2, range: 64, rays: 64 };

describe('ray sets', () => {
  test('cosine hemisphere: unit rays above the normal, mean cosine 2/3', () => {
    const out = new Float64Array(3);
    let sum = 0;

    for (let index = 0; index < 512; index += 1) {
      cosineHemisphereInto(out, 0, 1, 0, index, 512, 0.37);
      expect(Math.hypot(out[0] ?? 0, out[1] ?? 0, out[2] ?? 0)).toBeCloseTo(
        1,
        6
      );
      expect(out[1] ?? 0).toBeGreaterThan(0);
      sum += out[1] ?? 0;
    }

    expect(sum / 512).toBeCloseTo(2 / 3, 2);
  });

  test('sun disc: every point within the disc radius of the sun', () => {
    const out = new Float64Array(3);
    const toSun = new Vector3(0.3, 0.8, -0.2).normalize();

    for (let index = 0; index < 8; index += 1) {
      sunDiscInto(
        out,
        toSun.x,
        toSun.y,
        toSun.z,
        index,
        8,
        Math.tan(0.01),
        0.5
      );
      const cosine =
        (out[0] ?? 0) * toSun.x +
        (out[1] ?? 0) * toSun.y +
        (out[2] ?? 0) * toSun.z;

      expect(Math.acos(Math.min(1, cosine))).toBeLessThanOrEqual(0.0101);
    }
  });
});

describe('ambient grid', () => {
  test('a flat block: ground at its height, normals up, texel centres in scene axes', () => {
    const block = {
      heights: heightsOf(() => 10),
      origin: [-1024, -1024] as const,
      squareSize: 8
    };
    const grid = createAmbientGrid(block, 1);

    expect(grid.side).toBe(256);
    expect([...grid.ground.slice(0, 3)]).toEqual([-1020, 10, 1020]);
    expect([...grid.normals.slice(0, 3)]).toEqual([-0, 1, 0]);
  });

  test('a slope rising east: the normal leans west', () => {
    const block = {
      heights: heightsOf((x) => x),
      origin: [0, 0] as const,
      squareSize: 8
    };
    const grid = createAmbientGrid(block, 2);
    const at = (10 * grid.side + 10) * 4;

    expect(grid.normals[at] ?? 0).toBeCloseTo(-1 / Math.hypot(1, 8), 5);
    expect(grid.ground[at + 1] ?? 0).toBeCloseTo((10.5 * 4) / 8, 5);
  });
});

describe('sky visibility, CPU reference', () => {
  const flat = {
    heights: heightsOf(() => 0),
    origin: [0, 0] as const,
    squareSize: 8
  };
  const out = new Float64Array(4);

  test('open flat ground sees the whole sky, bent normal up', () => {
    const grid = createAmbientGrid(flat, 1);

    skyVisibilityTexelInto(
      out,
      grid,
      128 * 256 + 128,
      values,
      anyHitOver(flat, [])
    );
    expect(out[2]).toBe(1);
    expect(out[3]).toBe(1);
    expect(out[0] ?? 0).toBeCloseTo(0.5, 1);
  });

  test('under a deck: the ground is dark, and so is head height below it', () => {
    const grid = createAmbientGrid(flat, 1);
    // A 40 m deck 3 m over texel (128, 128): scene centre x = 1028, z = -1028.
    const deck = box([40, 0.5, 40], [1028, 3, -1028]);

    skyVisibilityTexelInto(
      out,
      grid,
      128 * 256 + 128,
      values,
      anyHitOver(flat, [deck])
    );
    expect(out[2] ?? 1).toBeLessThan(0.15);
    expect(out[3] ?? 1).toBeLessThan(0.15);
  });

  test('a crease sees less sky than open ground', () => {
    // A V trench along y, 40 m deep at x = 128, walls rising 6 m per 8 m square.
    const trench = {
      heights: heightsOf((x) => Math.min(40, 6 * Math.abs(x - 128))),
      origin: [0, 0] as const,
      squareSize: 8
    };
    const grid = createAmbientGrid(trench, 2);
    const anyHit = anyHitOver(trench, []);

    skyVisibilityTexelInto(out, grid, 256 * 512 + 256, values, anyHit);

    const bottom = out[2] ?? 1;

    skyVisibilityTexelInto(out, grid, 256 * 512 + 100, values, anyHit);
    expect(out[2]).toBe(1);
    expect(bottom).toBeLessThan(0.8);
  });
});

describe('static sun shadow, CPU reference (lighting-shadows.md oracle 3)', () => {
  const flat = {
    heights: heightsOf(() => 0),
    origin: [0, 0] as const,
    squareSize: 8
  };
  const sunValues = {
    bias: 0.05,
    rays: 8,
    tanRadius: Math.tan((0.5 * Math.PI) / 180)
  };

  test('flat ground: no shadow', () => {
    const grid = createAmbientGrid(flat, 2);

    expect(
      staticSunTexel(
        grid,
        256 * 512 + 256,
        [0, 1, 0],
        sunValues,
        anyHitOver(flat, [])
      )
    ).toBe(1);
  });

  test('a wall: the shadow is its height over tan(elevation) long', () => {
    const grid = createAmbientGrid(flat, 2);
    // A 10 m wall along z at scene x = 1024; the sun to the west (-x) at 45 degrees: shadow from x 1024 to 1034.
    const wall = box([1, 10, 400], [1024, 5, -1024]);
    const anyHit = anyHitOver(flat, [wall]);
    const toSun: [number, number, number] = [-Math.SQRT1_2, Math.SQRT1_2, 0];
    const row = 256;
    /** The texel whose centre is nearest scene x. */
    const at = (x: number) => row * 512 + Math.round(x / 4 - 0.5);

    expect(staticSunTexel(grid, at(1027), toSun, sunValues, anyHit)).toBe(0);
    expect(staticSunTexel(grid, at(1032), toSun, sunValues, anyHit)).toBe(0);
    expect(staticSunTexel(grid, at(1038), toSun, sunValues, anyHit)).toBe(1);
    expect(staticSunTexel(grid, at(1018), toSun, sunValues, anyHit)).toBe(1);
  });
});
