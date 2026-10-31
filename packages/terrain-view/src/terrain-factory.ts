// Renderer-free terrain mesh (T-059): the mesh and material of one Torque terrain block, built from the arrays the
// Rust loader returned. It owns no renderer, scene or camera, so an application that already has them (the game
// shell) adds the mesh to its own scene; `createTerrainView` is the stand-alone viewer built on the same parts.
import type { TerrainData } from '@botzin/terrain/terrain-wasm';

import { HEIGHT_SCALE } from '@botzin/terrain/terrain-wasm';
import {
  BufferAttribute,
  BufferGeometry,
  Mesh,
  type Texture,
  TextureLoader
} from 'three/webgpu';

import { createTerrainMaterial } from './terrain-material.ts';
import { buildTerrainGeometry } from './terrain-mesh.ts';

/** The terrain's mesh and the world height of its highest point. */
export type TerrainMesh = {
  /** World height of the highest sample, for placing things above the terrain. */
  heightMax: number;
  /** The block, positioned in three.js space (Torque `(x, y, z)` is `(x, z, -y)`). */
  mesh: Mesh;
};

/** What the factory needs: the parsed terrain and where its material textures live. */
export type TerrainMeshOptions = {
  /** Terrain data from the WebAssembly loader. */
  data: TerrainData;
  /** Loads one texture; defaults to three.js's `TextureLoader`. Tests and loaders with a cache pass their own. */
  loadTexture?: (url: string) => Promise<Texture>;
  /** `TerrainBlock.position` in Torque space, x and y only (`maps.<id>.terrain.position` in the content). */
  position?: readonly [number, number];
  /** Grid spacing in world units (`maps.<id>.terrain.squareSize` in the content). */
  squareSize?: number;
  /** Maps a material path (`base/data/terrains/stone`) to a texture URL. */
  textureUrl: (material: string) => string;
};

/**
 * Builds the terrain mesh. The block's south-west corner sits at `position` (default world_1's
 * `TerrainBlock`, `world_1.mis`); the geometry is `buildTerrainGeometry`'s, the material `createTerrainMaterial`'s.
 */
export const createTerrainMesh = async ({
  data,
  loadTexture = (url) => new TextureLoader().loadAsync(url),
  position = [-1024, -1024],
  squareSize = 8,
  textureUrl
}: TerrainMeshOptions): Promise<TerrainMesh> => {
  const textures = await Promise.all(
    data.materials.map((name) => loadTexture(textureUrl(name)))
  );
  const { indices, positions, uvs } = buildTerrainGeometry(
    data.heights,
    squareSize
  );
  const geometry = new BufferGeometry();

  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new BufferAttribute(uvs, 2));
  geometry.setIndex(new BufferAttribute(indices, 1));
  geometry.computeVertexNormals();

  const mesh = new Mesh(
    geometry,
    createTerrainMaterial(data.alphaMaps, textures)
  );
  const [originX, originY] = position;

  // Torque (x, y) -> three.js (x, -y): the block's corner is its south-west corner.
  mesh.position.set(originX, 0, -originY);

  return { heightMax: data.heightMax * HEIGHT_SCALE, mesh };
};
