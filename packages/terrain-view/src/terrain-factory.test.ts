import {
  HEIGHT_SCALE,
  loadTerrainWasm,
  SIDE,
  type TerrainData,
  type TerrainLod
} from '@botzin/terrain/terrain-wasm';
import { describe, expect, test } from 'bun:test';
import {
  DataArrayTexture,
  MeshStandardNodeMaterial,
  Raycaster,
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

  // spec: docs/specs/game/engine/animation.md#ground-drop
  test('drawnHeight equals a ray down onto the drawn level-of-detail triangles, near and far (T-534)', async () => {
    const api = await loadTerrainWasm(
      await Bun.file(
        new URL(import.meta.resolve('@botzin/terrain/botzin_terrain.wasm'))
      ).arrayBuffer()
    );

    if (!('ok' in api)) throw api;

    // Rolling hills with a ridge: every chunk level differs from the full grid somewhere.
    const heights = new Uint16Array(SIDE * SIDE).map((_, index) => {
      const x = index % SIDE;
      const y = Math.floor(index / SIDE);

      return Math.round(
        8000 + 3000 * Math.sin(x / 7) * Math.cos(y / 11) + 40 * ((x * y) % 13)
      );
    });
    // A v3 terrain file (the layout of `terrain-wasm.test.ts` `fixture`): heights, flags, one material, its opacity map.
    const name = new TextEncoder().encode('a');
    const file = new Uint8Array([
      3,
      ...new Uint8Array(heights.buffer),
      ...new Uint8Array(SIDE * SIDE).fill(0x81),
      name.length,
      ...name,
      ...new Array<number>(7).fill(0),
      ...new Uint8Array(SIDE * SIDE).fill(255),
      ...new Array<number>(8).fill(0)
    ]);
    const data = api.loadTerrain(file);

    if (data instanceof Error) throw data;
    const terrain = await createTerrainMesh({
      data,
      /** No image is needed: a blank texture stands in. */
      loadTexture: () => Promise.resolve(new Texture()),
      position: [-1024, -512],
      squareSize: 8,
      /** The material name as its own URL. */
      textureUrl: (name) => name
    });
    const raycaster = new Raycaster();
    const down = new Vector3(0, -1, 0);
    const { mesh } = terrain;

    for (const [ex, ey, ez] of [
      [-700, 300, -500],
      [-700, 900, -500]
    ] as const) {
      // Scene (x, y up, z south) for an eye over Torque (-700, 500).
      terrain.lod?.update(new Vector3(ex, ey, ez), 400);
      mesh.geometry.computeBoundingBox();
      mesh.geometry.computeBoundingSphere();
      mesh.updateMatrixWorld(true);

      let compared = 0;
      // T-535: the batched form gives each point's height bit for bit.
      const xy = new Float64Array(400);
      const heights = new Float64Array(200);

      for (let i = 0; i < 200; i += 1) {
        xy[i * 2] = -1024 + 40 + ((i * 97.31) % 1950);
        xy[i * 2 + 1] = -512 + 40 + ((i * 53.77) % 1950);
      }
      terrain.drawnHeights(xy, heights, 200);

      for (let i = 0; i < 200; i += 1) {
        // Torque points over the block, away from its outer edge.
        const x = -1024 + 40 + ((i * 97.31) % 1950);
        const y = -512 + 40 + ((i * 53.77) % 1950);

        expect(Object.is(heights[i], terrain.drawnHeight(x, y))).toBe(true);

        raycaster.set(new Vector3(x, 10_000, -y), down);

        const hit = raycaster.intersectObject(mesh, false)[0];
        const drawn = terrain.drawnHeight(x, y);

        if (hit === undefined) continue;

        expect(drawn).toBeCloseTo(hit.point.y, 3);
        compared += 1;
      }

      expect(compared).toBeGreaterThan(150);
    }

    expect(terrain.drawnHeight(-2000, 0)).toBeNaN();
    terrain.dispose();
  });
});
