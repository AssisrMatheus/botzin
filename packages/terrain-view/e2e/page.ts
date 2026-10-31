// Browser page for the T-014 oracle: the TypeScript shell loads the Rust module, feeds world_1's `.ter` through
// it and renders the terrain with three.js WebGPURenderer. It publishes what it did on `window.botzin`.
import { loadTerrainWasm } from '@botzin/terrain/terrain-wasm';

import { createTerrainView } from '../src/terrain-view.ts';

/** What the runner reads back: counts from the WebAssembly data and statistics of the rendered frame. */
export type PageState = {
  backend?: string;
  error?: string;
  frame?: {
    distinctColours: number;
    height: number;
    terrainPixels: number;
    width: number;
  };
  heightMax?: number;
  heightMin?: number;
  materials?: string[];
  state: 'done' | 'error' | 'running';
};

declare global {
  // eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- augmenting the DOM's Window needs declaration merging
  interface Window {
    botzin?: PageState;
  }
}

window.botzin = { state: 'running' };

/** Counts non-sky pixels and distinct (5-bit quantised) colours, from the top-left pixel as the sky reference. */
const frameStats = (pixels: Uint8Array, width: number, height: number) => {
  const [r = 0, g = 0, b = 0] = pixels;
  const colours = new Set<number>();
  let terrainPixels = 0;

  for (let offset = 0; offset < pixels.length; offset += 4) {
    const pr = pixels[offset] ?? 0;
    const pg = pixels[offset + 1] ?? 0;
    const pb = pixels[offset + 2] ?? 0;

    if (Math.abs(pr - r) > 8 || Math.abs(pg - g) > 8 || Math.abs(pb - b) > 8) {
      terrainPixels += 1;
      colours.add(((pr >> 3) << 10) | ((pg >> 3) << 5) | (pb >> 3));
    }
  }

  return { distinctColours: colours.size, height, terrainPixels, width };
};

/** Maps a material path to the PNG the runner serves. */
const textureUrl = (material: string) =>
  `/textures/${material.split('/').pop() ?? material}.png`;

/** Fetches the module and the file, parses through Rust, renders, and publishes the results. */
const run = async () => {
  const wasm = await loadTerrainWasm(
    await (await fetch('/botzin_terrain.wasm')).arrayBuffer()
  );

  if (wasm instanceof Error) {
    throw wasm;
  }

  const data = wasm.loadTerrain(
    new Uint8Array(await (await fetch('/world_1.ter')).arrayBuffer())
  );

  if (data instanceof Error) {
    throw data;
  }

  const view = await createTerrainView({
    container: document.body,
    data,
    textureUrl: textureUrl
  });

  if (view instanceof Error) {
    throw view;
  }

  const { height, pixels, width } = await view.readPixels();

  window.botzin = {
    backend: view.backend,
    frame: frameStats(pixels, width, height),
    heightMax: data.heightMax,
    heightMin: data.heightMin,
    materials: data.materials,
    state: 'done'
  };
};

run().catch((error: unknown) => {
  window.botzin = {
    error: error instanceof Error ? error.message : String(error),
    state: 'error'
  };
});
