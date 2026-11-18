// The files a match boots from: the map's content document, the simulation module, the terrain and the shapes. Each is
// fetched once, in the order the body fetched them, and each missing or wrong-typed part is its own named error, so a
// failed boot says which file was wrong. Nothing here starts a session or touches three.js.
import type { ContentKeys } from '@botzin/snapshot/snapshot';
import type { TerrainData } from '@botzin/terrain/terrain-wasm';

import { contentKeys } from '@botzin/snapshot/snapshot';
import { loadTerrainWasm } from '@botzin/terrain/terrain-wasm';

import type { MapEnvironment } from '../../../render-kit/world/map-environment.ts';

import {
  readMapEnvironment,
  terrainRoute
} from '../../../render-kit/world/map-environment.ts';
import { fetchDevBytes, fetchDevText } from '../../../renderer/dev-assets.ts';

/** What the fetches read through: the dev routes by default; a test swaps them for counted fakes. */
export type SimFileIo = {
  /** Fetches one route as bytes; the result is an `Error` for a route that was not served. */
  readonly fetchBytes: (route: string) => Promise<unknown>;
  /** Fetches one route as text; the result is an `Error` for a route that was not served. */
  readonly fetchText: (route: string) => Promise<unknown>;
  /** Instantiates the terrain module from its bytes. */
  readonly loadTerrainWasm: (
    bytes: Uint8Array<ArrayBuffer>
  ) => Promise<Error | TerrainModule>;
};

/** The files of a match, each named in a {@link SimFileError}. */
export type SimFilePart =
  | 'content'
  | 'shapes'
  | 'sim'
  | 'terrain'
  | 'terrain materials'
  | 'terrain module';

/** How a file was wrong: not served, or served as something else than the part needs. */
export type SimFileProblem = 'missing' | 'wrong-type';

/** Everything a match boots from, loaded and checked. */
export type SimFiles = Readonly<{
  /** The parsed content document. */
  content: unknown;
  /** The content document's text, which the simulation reads. */
  contentText: string;
  /** The sorted content keys the driver decodes ids with. */
  keys: ContentKeys;
  /** The map's environment and terrain placement read from the content. */
  mapEnvironment: MapEnvironment;
  /** The shapes blob the simulation reads. */
  shapeBlob: Uint8Array<ArrayBuffer>;
  /** The simulation module's bytes. */
  simBytes: Uint8Array<ArrayBuffer>;
  /** The map's terrain: the shape and height field of its own file, the alpha maps and materials of the environment's. */
  terrainData: TerrainData;
  /** The map's `.ter` bytes, which the simulation reads. */
  terrainFile: Uint8Array<ArrayBuffer>;
}>;

/** The terrain module's loader, as far as the boot uses it. */
export type TerrainModule = {
  readonly loadTerrain: (bytes: Uint8Array) => Error | TerrainData;
};

/** One file of the boot was missing or of the wrong type. */
export class SimFileError extends Error {
  override name = 'SimFileError';
  readonly part: SimFilePart;
  readonly problem: SimFileProblem;

  /** Builds the error for one part; `detail` says what the fetch or the check found. */
  constructor(part: SimFilePart, problem: SimFileProblem, detail: string) {
    super(`sim file ${part} ${problem}: ${detail}`);
    this.part = part;
    this.problem = problem;
  }
}

/** The dev server's routes. */
const DEV_IO: SimFileIo = {
  fetchBytes: fetchDevBytes,
  fetchText: fetchDevText,
  loadTerrainWasm
};

/** The terrain module's route. */
const TERRAIN_MODULE_ROUTE = '/terrain.wasm';

/** Whether `value` is bytes over a plain `ArrayBuffer`, which is what the dev fetch returns. */
const isBytes = (value: unknown): value is Uint8Array<ArrayBuffer> =>
  value instanceof Uint8Array && value.buffer instanceof ArrayBuffer;

/** A fetched part as bytes, or the error naming the part. */
const asBytes = (part: SimFilePart, value: unknown) => {
  if (value instanceof Error)
    return new SimFileError(part, 'missing', value.message);

  return isBytes(value)
    ? value
    : new SimFileError(part, 'wrong-type', 'expected bytes');
};

/**
 * Fetches the files of `map`'s match: the content document and the simulation module, then (once the environment is read
 * from the content) the terrain, the shapes, the terrain module and the environment's own terrain file. A route is
 * fetched once, and the terrain module is fetched once and instantiated for each terrain file.
 */
// spec: docs/specs/game/shell.md#simulation-loop
export const loadSimFiles = async (
  map: string,
  io: SimFileIo = DEV_IO
): Promise<Error | SimFiles> => {
  const simRoute = `/sim/dev/${encodeURIComponent(map)}`;
  const [contentText, simFetched] = await Promise.all([
    io.fetchText(`${simRoute}/content.json`),
    io.fetchBytes('/sim.wasm')
  ]);

  if (contentText instanceof Error)
    return new SimFileError('content', 'missing', contentText.message);
  if (typeof contentText !== 'string')
    return new SimFileError('content', 'wrong-type', 'expected text');

  let content: unknown;

  try {
    content = JSON.parse(contentText);
  } catch (error: unknown) {
    return new SimFileError('content', 'wrong-type', String(error));
  }

  // The map's environment and terrain placement from the content (T-193): `environments.<map>` and `maps.<map>`.
  const mapEnvironment = readMapEnvironment(content, map);

  if (mapEnvironment instanceof Error)
    return new SimFileError('content', 'wrong-type', mapEnvironment.message);

  const [terrainFetched, shapesFetched, moduleFetched, materialsFetched] =
    await Promise.all([
      io.fetchBytes(`${simRoute}/terrain.ter`),
      io.fetchBytes(`${simRoute}/shapes.blob`),
      io.fetchBytes(TERRAIN_MODULE_ROUTE),
      io.fetchBytes(terrainRoute(mapEnvironment))
    ]);
  const terrainFile = asBytes('terrain', terrainFetched);
  const shapeBlob = asBytes('shapes', shapesFetched);
  const simBytes = asBytes('sim', simFetched);
  const terrainModule = asBytes('terrain module', moduleFetched);
  const materialsFile = asBytes('terrain materials', materialsFetched);

  if (terrainFile instanceof Error) return terrainFile;
  if (shapeBlob instanceof Error) return shapeBlob;
  if (simBytes instanceof Error) return simBytes;
  if (terrainModule instanceof Error) return terrainModule;
  if (materialsFile instanceof Error) return materialsFile;

  // Each terrain file gets its own instance of the module: the map's own file carries the level-of-detail state.
  const [shapeModule, materialsModule] = await Promise.all([
    io.loadTerrainWasm(terrainModule),
    io.loadTerrainWasm(terrainModule)
  ]);

  if (shapeModule instanceof Error) return shapeModule;
  if (materialsModule instanceof Error) return materialsModule;

  const terrainShape = shapeModule.loadTerrain(terrainFile);

  if (terrainShape instanceof Error) return terrainShape;

  const terrainMaterials = materialsModule.loadTerrain(materialsFile);

  if (terrainMaterials instanceof Error) return terrainMaterials;

  let keys: ContentKeys;

  try {
    keys = contentKeys(
      content as {
        bots: object;
        fieldItems: { defs: object };
        weapons: object;
      }
    );
  } catch (error: unknown) {
    return new SimFileError('content', 'wrong-type', String(error));
  }

  return {
    content,
    contentText,
    keys,
    mapEnvironment,
    shapeBlob,
    simBytes,
    terrainData: {
      ...terrainShape,
      alphaMaps: terrainMaterials.alphaMaps,
      materials: terrainMaterials.materials
    },
    terrainFile
  };
};
