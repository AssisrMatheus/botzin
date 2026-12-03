// Dev-only: the demo scene's terrain, built from world_1 through the Rust loader and `@botzin/terrain-view`'s
// renderer-free `createTerrainMesh`. The files come from `work/` through the dev server's `/__dev` routes;
// production builds never import this module (spec: docs/specs/release/versions.md#static-release-staging), because `engine.ts` reaches it only behind
// `import.meta.env.DEV`.
import { createTerrainMesh } from '@botzin/terrain-view/terrain-factory';

import {
  devManifest,
  loadTerrainData,
  terrainTextureUrl
} from '../engine/assets/dev-assets.ts';

/** `TerrainBlock.position` and grid spacing of world_1 (`world_1.mis`); the match reads them from the content. */
const BLOCK = { origin: [-1024, -1024], squareSize: 8 } as const;

/** Loads the terrain mesh, or `undefined` when `work/` has no assets, or an error when they are bad. */
export const loadDemoTerrain = async () => {
  if (!(await devManifest()).terrain) {
    return undefined;
  }

  const data = await loadTerrainData();

  return data instanceof Error
    ? data
    : createTerrainMesh({
        data,
        position: BLOCK.origin,
        squareSize: BLOCK.squareSize,
        textureUrl: terrainTextureUrl
      });
};
