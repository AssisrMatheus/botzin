import {
  HEIGHT_SCALE,
  SIDE,
  type TerrainData,
  type TerrainLod
} from '@botzin/terrain/terrain-wasm';
import { describe, expect, test } from 'bun:test';
import {
  DataArrayTexture,
  MeshStandardNodeMaterial,
  Texture,
  Vector3
} from 'three/webgpu';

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

  // spec: docs/specs/game/engine/render-kit.md#shape-templates-and-views
  test('binds five terrain weights as one texture and disposes it after a material swap', async () => {
    const alphaMaps = Array.from({ length: 5 }, (_, layer) =>
      new Uint8Array(SIDE * SIDE).fill(layer + 1)
    );
    const terrain = await createTerrainMesh({
      data: {
        ...data(),
        alphaMaps,
        materials: alphaMaps.map((_, layer) => `terrain-${String(layer)}`)
      },
      /** Supplies an albedo placeholder for each layer. */
      loadTexture: () => Promise.resolve(new Texture()),
      /** Uses the synthetic material names as URLs. */
      textureUrl: (name) => name
    });
    const { material } = terrain.mesh;
    const weightTextures = new Set<DataArrayTexture>();

    if (!(material instanceof MeshStandardNodeMaterial)) {
      throw new Error('missing terrain material');
    }

    material.colorNode?.traverse((node) => {
      if ('value' in node && node.value instanceof DataArrayTexture) {
        weightTextures.add(node.value);
      }
    });
    expect(weightTextures.size).toBe(1);
    const [weights] = weightTextures;

    const pixels = weights?.image.data;

    if (weights === undefined || pixels == null) {
      throw new Error('missing weight texture data');
    }
    expect(weights.image.depth).toBe(alphaMaps.length);
    for (const [layer, alpha] of alphaMaps.entries()) {
      const offset = layer * alpha.length;

      expect(pixels.slice(offset, offset + alpha.length)).toEqual(alpha);
    }

    let released = false;
    weights.addEventListener('dispose', () => {
      released = true;
    });
    terrain.mesh.material = new MeshStandardNodeMaterial();
    terrain.dispose();
    expect(released).toBe(true);
  });

  test('drives the level-of-detail mesh from the camera and skips an unchanged one (T-112)', async () => {
    const updates: number[][] = [];
    /** Fills the destination arrays with one triangle. */
    const copyTo: TerrainLod['copyTo'] = (positions, uvs, normals, indices) => {
      positions.set([1, 2, 3, 4, 5, 6, 7, 8, 9]);
      uvs.set([0, 0, 1, 0, 0, 1]);
      normals.set([0, 1, 0, 0, 1, 0, 0, 1, 0]);
      indices.set([0, 1, 2]);
    };
    /** Records the call and reports the triangle. */
    const update: TerrainLod['update'] = (x, y, z, pixelError) => {
      updates.push([x, y, z, pixelError]);

      return { indexCount: 3, vertexCount: 3 };
    };
    /** Releases nothing. */
    const dispose = () => undefined;
    /** The rule's pixel error without Rust. */
    const pixelError: TerrainLod['pixelError'] = (screenError, worldToScreen) =>
      screenError / worldToScreen;
    /** The block form of the update: records the same call. */
    const updateBlock: TerrainLod['updateBlock'] = (args) =>
      update(
        args.x,
        args.y,
        args.z,
        pixelError(args.screenError, args.worldToScreen)
      );
    /** A stub of the Rust state: one triangle per update. */
    const lod: TerrainLod = {
      capacity: { indices: 6, vertices: 4 },
      copyTo,
      dispose,
      pixelError,
      update,
      updateBlock
    };
    /** Hands out the stub. */
    const createLod = () => lod;
    /** An empty texture. */
    const loadTexture = () => Promise.resolve(new Texture());
    /** The material path as the URL. */
    const textureUrl = (name: string) => name;
    const { lod: driver, mesh } = await createTerrainMesh({
      data: { ...data(), createLod },
      loadTexture,
      position: [-1024, -512],
      squareSize: 8,
      textureUrl
    });

    expect(driver).toBeDefined();
    // The construction pass drew once; a camera above the block's centre.
    expect(updates).toHaveLength(1);
    expect(mesh.geometry.drawRange).toEqual({ count: 3, start: 0 });
    expect(mesh.geometry.getAttribute('position').getX(0)).toBe(1);

    // Scene (x, y, z) is Torque (x, -z, y); the block's corner is (-1024, -512) in Torque.
    driver?.update(new Vector3(-1000, 90, -400), 512);
    expect(updates[1]).toEqual([24, 912, 90, 4 / 512]);
    driver?.update(new Vector3(-1000, 90, -400), 512);
    expect(updates).toHaveLength(2);
  });
});
