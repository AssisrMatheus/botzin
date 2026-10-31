import {
  HEIGHT_SCALE,
  SIDE,
  type TerrainData
} from '@botzin/terrain/terrain-wasm';
import { describe, expect, test } from 'bun:test';
import { Texture } from 'three/webgpu';

import { createTerrainMesh } from './terrain-factory.ts';

/** A small synthetic terrain: a ramp of heights and two opacity maps. */
const data = (): TerrainData => ({
  alphaMaps: [
    new Uint8Array(SIDE * SIDE).fill(255),
    new Uint8Array(SIDE * SIDE)
  ],
  flags: new Uint8Array(SIDE * SIDE),
  heightMax: 1000,
  heightMin: 0,
  heights: new Uint16Array(SIDE * SIDE).map((_, index) => index % 1000),
  materials: ['base/data/terrains/stone', 'base/data/terrains/grass']
});

describe('createTerrainMesh', () => {
  test('builds the mesh without a renderer, loads one texture per material and places the block', async () => {
    const requested: string[] = [];
    /** Records the URL and answers with an empty texture. */
    const loadTexture = (url: string) => {
      requested.push(url);

      return Promise.resolve(new Texture());
    };
    /** Names a material's texture by its last path segment. */
    const textureUrl = (name: string) =>
      `/t/${name.split('/').pop() ?? name}.png`;
    const { heightMax, mesh } = await createTerrainMesh({
      data: data(),
      loadTexture,
      position: [-1024, -512],
      squareSize: 8,
      textureUrl
    });
    const positions = mesh.geometry.getAttribute('position');

    expect(requested).toEqual(['/t/stone.png', '/t/grass.png']);
    expect(heightMax).toBe(1000 * HEIGHT_SCALE);
    // Torque (x, y, z) is three.js (x, z, -y): the corner sits at (originX, 0, -originY).
    expect(mesh.position.toArray()).toEqual([-1024, 0, 512]);
    expect(positions.count).toBe((SIDE + 1) * (SIDE + 1));
    expect(positions.getX(1)).toBe(8);
  });
});
