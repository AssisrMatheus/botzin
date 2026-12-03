// The files a match boots from: the map's content document, the simulation module, the terrain and the shapes. Each is
// fetched once, in the order the body fetched them, and each missing or wrong-typed part is its own named error, so a
// failed boot says which file was wrong. A released sim (`?sim=<version>`) comes from the sim base instead: its
// `release.json` is read and parsed, the client and the sim must fit (the ABI check), and every file it lists is hashed
// before anything runs from it (versions.md, "Integrity"). Nothing here starts a session or touches three.js.
import type { ContentKeys } from '@botzin/snapshot/snapshot';
import type { TerrainData } from '@botzin/terrain/terrain-wasm';

import { contentKeys } from '@botzin/snapshot/snapshot';
import { loadTerrainWasm } from '@botzin/terrain/terrain-wasm';

import type { ClientRelease } from '../../../engine/versions/release-files.ts';
import type { MapEnvironment } from '../../../render-kit/world/map-environment.ts';

import {
  fetchDevBytes,
  fetchDevText
} from '../../../engine/assets/dev-assets.ts';
import {
  BUILD_RELEASE,
  SIM_BASE,
  SIM_PAYLOAD_BASE
} from '../../../engine/versions/build-versions.ts';
import { DEV, simFits } from '../../../engine/versions/compatibility.ts';
import {
  IntegrityError,
  verifySimFile
} from '../../../engine/versions/integrity.ts';
import {
  parseSimRelease,
  ReleaseFileError
} from '../../../engine/versions/release-files.ts';
import {
  readMapEnvironment,
  terrainRoute
} from '../../../render-kit/world/map-environment.ts';

/** What the fetches read through: the dev routes by default; a test swaps them for counted fakes. */
export type SimFileIo = {
  /** The client build the ABI check fits a released sim to (this page's `BUILD_RELEASE`). */
  readonly client: ClientRelease;
  /** Fetches one route as bytes; the result is an `Error` for a route that was not served. */
  readonly fetchBytes: (route: string) => Promise<unknown>;
  /** Fetches one URL of a released sim as bytes; the result is an `Error` for a URL that was not served. */
  readonly fetchSim: (url: string) => Promise<unknown>;
  /** Fetches one route as text; the result is an `Error` for a route that was not served. */
  readonly fetchText: (route: string) => Promise<unknown>;
  /** Instantiates the terrain module from its bytes. */
  readonly loadTerrainWasm: (
    bytes: Uint8Array<ArrayBuffer>
  ) => Promise<Error | TerrainModule>;
  /** The sim base released versions are served under (`<sim base>/<version>/release.json`). */
  readonly simBase: string;
  /** Optional origin for payloads named by the release. */
  readonly simPayloadBase?: string;
};

/** The files of a match, each named in a {@link SimFileError}. */
export type SimFilePart =
  | 'content'
  | 'release'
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
  /** The height field, alpha maps and materials of a map with terrain. */
  terrainData: TerrainData | undefined;
  /** The map's `.ter` bytes, or an empty document on an interior-only map. */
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

/** Fetches one URL as bytes with the page's `fetch`; the result is an `Error` for any answer but 200. */
const fetchSimBytes = async (url: string) => {
  try {
    const response = await fetch(url);

    return response.ok
      ? new Uint8Array(await response.arrayBuffer())
      : new Error(`${url}: HTTP ${String(response.status)}`);
  } catch (error: unknown) {
    return error instanceof Error ? error : new Error(String(error));
  }
};

/** The dev server's routes for the working tree's sim, the sim base for a released one. */
const DEV_IO: SimFileIo = {
  client: BUILD_RELEASE,
  fetchBytes: fetchDevBytes,
  fetchSim: fetchSimBytes,
  fetchText: fetchDevText,
  loadTerrainWasm,
  simBase: SIM_BASE,
  simPayloadBase: SIM_PAYLOAD_BASE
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

/** The four files of a released sim for one map, fetched and verified: nothing has run from them yet. */
type ReleasedFiles = {
  readonly content: Uint8Array<ArrayBuffer>;
  readonly shapes: Uint8Array<ArrayBuffer>;
  readonly sim: Uint8Array<ArrayBuffer>;
  readonly terrain: Uint8Array<ArrayBuffer>;
};

/**
 * Reads a released sim: its `release.json` from the sim base, parsed at the boundary; the ABI check (this client must
 * read the sim's frame layout and write its input block, and a released client must be in its list); then each file the
 * release lists for `map`, hashed against the release before any of them is used. A file the release does not list, or
 * lists and the server does not serve, or whose bytes differ, is an `IntegrityError` naming it. Resolves to the error
 * that stops the match, never partial files.
 */
// spec: docs/specs/release/versions.md#integrity
const loadReleased = async (
  map: string,
  sim: string,
  io: SimFileIo
): Promise<Error | ReleasedFiles> => {
  const base = `${io.simBase.replace(/\/+$/u, '')}/${encodeURIComponent(sim)}`;
  const releaseBytes = await io.fetchSim(`${base}/release.json`);

  if (releaseBytes instanceof Error)
    return new SimFileError('release', 'missing', releaseBytes.message);
  if (!isBytes(releaseBytes))
    return new SimFileError('release', 'wrong-type', 'expected bytes');

  let document: unknown;

  try {
    document = JSON.parse(new TextDecoder().decode(releaseBytes));
  } catch (error: unknown) {
    return new SimFileError('release', 'wrong-type', String(error));
  }

  const release = parseSimRelease(document);

  if (release instanceof ReleaseFileError) return release;
  if (release.sim !== sim)
    return new SimFileError(
      'release',
      'wrong-type',
      `release.json names sim ${release.sim}, the page asked for ${sim}`
    );

  // The ABI check, before a byte of the sim is fetched: a layout this client does not read is refused at load.
  const fit = simFits(release, io.client);

  if (fit !== undefined) return fit;

  const payload = `${(io.simPayloadBase ?? io.simBase).replace(/\/+$/u, '')}/${encodeURIComponent(release.payloadVersion ?? sim)}`;

  /** Fetches one listed file and hashes it against the release; the bytes, or the error that stops the match. */
  const checked = async (name: string) => {
    const bytes = await io.fetchSim(`${payload}/${name}`);

    if (!isBytes(bytes))
      return new IntegrityError(
        `IntegrityError: sim ${sim} ${name}: not served (${bytes instanceof Error ? bytes.message : 'expected bytes'})`
      );

    const refused = await verifySimFile(release, name, bytes);

    // The shell shows only an error's message, so the message names the class the oracle looks for (T-392).
    return refused === undefined
      ? bytes
      : new IntegrityError(`IntegrityError: ${refused.message}`);
  };
  const [simBytes, content, terrain, shapes] = await Promise.all([
    checked('botzin_sim.wasm'),
    checked('content.json'),
    checked(`maps/${map}/terrain.ter`),
    checked(`maps/${map}/shapes.blob`)
  ]);

  // Nothing is returned, so nothing runs, unless every listed file passed.
  for (const part of [simBytes, content, terrain, shapes]) {
    if (part instanceof Error) return part;
  }

  return { content, shapes, sim: simBytes, terrain } as ReleasedFiles;
};

/** Uses separate WASM instances for the height field's LOD state and the visual materials. */
const loadTerrainData = async (
  io: SimFileIo,
  terrainFile: Uint8Array<ArrayBuffer>,
  moduleFetched: unknown,
  materialsFetched: unknown
) => {
  const terrainModule = asBytes('terrain module', moduleFetched);
  const materialsFile = asBytes('terrain materials', materialsFetched);

  if (terrainModule instanceof Error) return terrainModule;
  if (materialsFile instanceof Error) return materialsFile;

  const [shapeModule, materialsModule] = await Promise.all([
    io.loadTerrainWasm(terrainModule),
    io.loadTerrainWasm(terrainModule)
  ]);

  if (shapeModule instanceof Error) return shapeModule;
  if (materialsModule instanceof Error) return materialsModule;

  const shape = shapeModule.loadTerrain(terrainFile);
  if (shape instanceof Error) return shape;

  const materials = materialsModule.loadTerrain(materialsFile);
  if (materials instanceof Error) return materials;

  return {
    ...shape,
    alphaMaps: materials.alphaMaps,
    materials: materials.materials
  };
};

/**
 * Fetches the files of `map`'s match: the content document and the simulation module, then (once the environment is read
 * from the content) the terrain, the shapes, the terrain module and the environment's own terrain file. A route is
 * fetched once, and the terrain module is fetched once and instantiated for each terrain file. `sim` is `dev` for the
 * working tree's files (the dev routes) or a released version (`loadReleased`: the sim base, every file hashed first).
 */
// spec: docs/specs/game/shell.md#simulation-loop
// spec: docs/specs/release/versions.md#integrity
export const loadSimFiles = async (
  map: string,
  sim: null | string,
  io: SimFileIo = DEV_IO
): Promise<Error | SimFiles> => {
  if (sim === null)
    return new SimFileError('release', 'missing', 'the match names no sim');

  const released = sim === DEV ? undefined : await loadReleased(map, sim, io);

  if (released instanceof Error) return released;

  const simRoute = `/sim/dev/${encodeURIComponent(map)}`;
  const [contentText, simFetched] =
    released === undefined
      ? await Promise.all([
          io.fetchText(`${simRoute}/content.json`),
          io.fetchBytes('/sim.wasm')
        ])
      : [new TextDecoder().decode(released.content), released.sim];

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

  const route = terrainRoute(mapEnvironment);
  const [
    terrainFetched,
    shapesFetched,
    terrainModuleFetched,
    materialsFetched
  ] = await Promise.all([
    released === undefined
      ? io.fetchBytes(`${simRoute}/terrain.ter`)
      : released.terrain,
    released === undefined
      ? io.fetchBytes(`${simRoute}/shapes.blob`)
      : released.shapes,
    route === undefined ? undefined : io.fetchBytes(TERRAIN_MODULE_ROUTE),
    route === undefined ? undefined : io.fetchBytes(route)
  ]);
  const terrainFile = asBytes('terrain', terrainFetched);
  const shapeBlob = asBytes('shapes', shapesFetched);
  const simBytes = asBytes('sim', simFetched);

  if (terrainFile instanceof Error) return terrainFile;
  if (shapeBlob instanceof Error) return shapeBlob;
  // An encoded empty map is valid; zero bytes would select the sim's legacy terrain-only path.
  if (shapeBlob.length === 0)
    return new SimFileError('shapes', 'wrong-type', 'empty collision document');
  if (simBytes instanceof Error) return simBytes;
  if (route === undefined && terrainFile.length !== 0)
    return new SimFileError(
      'terrain',
      'wrong-type',
      'expected an empty document for a map without terrain'
    );

  const terrainData =
    route === undefined
      ? undefined
      : await loadTerrainData(
          io,
          terrainFile,
          terrainModuleFetched,
          materialsFetched
        );

  if (terrainData instanceof Error) return terrainData;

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
    terrainData,
    terrainFile
  };
};
