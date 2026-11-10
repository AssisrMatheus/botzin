// Dev only: the files the dev server serves from `work/` and `packages/` under `/__dev/` (see `astro.config.mjs`).
// Production builds never import this module (INV-ORIGINALS-002): `engine.ts` and `Game.tsx` reach it only behind
// `import.meta.env.DEV`, so the original and converted files, and the paths that name them, stay out of the build.
import type { TerrainData } from '@botzin/terrain/terrain-wasm';

import { loadTerrainWasm } from '@botzin/terrain/terrain-wasm';

/** Which groups of dev assets the dev server found on disk. */
export type DevManifest = {
  /** The sky's and water's converted textures are on disk (T-087): `sky_day.json`, `sky_01..05.webp`, `water2.webp`. */
  readonly environment: boolean;
  /**
   * The maps whose baked terrain light the pack holds (`<map>_light.webp`, `asset-pack lighting`: world_1 T-093,
   * iceland T-195); a map without one draws the neutral lumel (`neutralLightmap`, `match-engine.ts`).
   */
  readonly lightmaps: readonly string[];
  readonly match: boolean;
  readonly terrain: boolean;
  /** The dev server serves `/__dev/weapons/<name>/weapon.glb` (T-065); a server that does not leaves the image unmounted. */
  readonly weapons: boolean;
};

/** Indicates that a dev asset could not be fetched. */
export class DevAssetError extends Error {
  readonly code = 'dev-asset' as const;
  readonly name = 'DevAssetError';

  /** Creates the failure for one dev route. */
  constructor(
    readonly route: string,
    readonly status: number
  ) {
    super(`dev asset ${route} answered ${String(status)}`);
  }
}

/** Reads the manifest; a checkout without `work/assets` reports both groups missing. */
export const devManifest = async (): Promise<DevManifest> => {
  const response = await fetch('/__dev/manifest.json');
  const manifest: unknown = await response.json();

  return {
    environment:
      typeof manifest === 'object' &&
      manifest !== null &&
      'environment' in manifest &&
      manifest.environment === true,
    lightmaps:
      typeof manifest === 'object' &&
      manifest !== null &&
      'lightmaps' in manifest &&
      Array.isArray(manifest.lightmaps)
        ? manifest.lightmaps.filter(
            (entry: unknown): entry is string => typeof entry === 'string'
          )
        : [],
    match:
      typeof manifest === 'object' &&
      manifest !== null &&
      'match' in manifest &&
      manifest.match === true,
    terrain:
      typeof manifest === 'object' &&
      manifest !== null &&
      'terrain' in manifest &&
      manifest.terrain === true,
    weapons:
      typeof manifest === 'object' &&
      manifest !== null &&
      'weapons' in manifest &&
      manifest.weapons === true
  };
};

/** Fetches one dev route as bytes. */
export const fetchDevBytes = async (route: string) => {
  const response = await fetch(`/__dev${route}`);

  if (!response.ok) {
    return new DevAssetError(route, response.status);
  }

  return new Uint8Array(await response.arrayBuffer());
};

/** Fetches one dev route as text. */
export const fetchDevText = async (route: string) => {
  const response = await fetch(`/__dev${route}`);

  if (!response.ok) {
    return new DevAssetError(route, response.status);
  }

  return response.text();
};

/** The URL of a terrain material's texture (`base/data/terrains/stone` is served as `/textures/stone.png`). */
export const terrainTextureUrl = (material: string) =>
  `/__dev/textures/${material.split('/').pop() ?? material}.png`;

/** Loads a map's terrain (world_1's by default) through the Rust loader, or the error that stopped it. */
export const loadTerrainData = async (
  route = '/world_1.ter'
): Promise<Error | TerrainData> => {
  const wasmBytes = await fetchDevBytes('/terrain.wasm');

  if (wasmBytes instanceof Error) {
    return wasmBytes;
  }

  const wasm = await loadTerrainWasm(wasmBytes);

  if (wasm instanceof Error) {
    return wasm;
  }

  const terrain = await fetchDevBytes(route);

  return terrain instanceof Error ? terrain : wasm.loadTerrain(terrain);
};
