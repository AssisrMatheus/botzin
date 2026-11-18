// The match's boot files (`sim-files.ts`): what is fetched and how often, and the named error of each missing or
// wrong-typed part. The io is a counted fake; the content is the committed fixture.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { SimFileIo, SimFilePart } from './sim-files.ts';

import { loadSimFiles, SimFileError } from './sim-files.ts';

const ROOT = join(import.meta.dir, '../../../../../..');
const CONTENT = readFileSync(
  join(ROOT, 'packages/game-schema/fixtures/content.mvp.json'),
  'utf8'
);

/** The routes `loadSimFiles('world_1')` reads, by the part each carries. */
const ROUTES: Record<SimFilePart, string> = {
  content: '/sim/dev/world_1/content.json',
  shapes: '/sim/dev/world_1/shapes.blob',
  sim: '/sim.wasm',
  terrain: '/sim/dev/world_1/terrain.ter',
  'terrain materials': '/world_1.ter',
  'terrain module': '/terrain.wasm'
};

/**
 * A fake io: every route answers with a few bytes (the content route with the fixture), `override` replaces one route's
 * answer, and each fetch and each module instantiation is counted.
 */
const fakeIo = (override: Record<string, unknown> = {}) => {
  const fetched: string[] = [];
  /** Which module instance read which file (the file's first byte, its route length). */
  const loads: { readonly bytes: number; readonly instance: number }[] = [];
  let instantiated = 0;
  const io: SimFileIo = {
    /** Answers a bytes route and counts it. */
    fetchBytes: (route) => {
      fetched.push(route);

      return Promise.resolve(
        route in override ? override[route] : new Uint8Array([route.length])
      );
    },
    /** Answers the text route and counts it. */
    fetchText: (route) => {
      fetched.push(route);

      return Promise.resolve(route in override ? override[route] : CONTENT);
    },
    /** Counts the instantiation and returns a loader that tags its data with the instance number. */
    loadTerrainWasm: () => {
      instantiated += 1;

      const id = instantiated;

      return Promise.resolve({
        /** Reads the bytes as the terrain, tagged with the instance that read them. */
        loadTerrain: (bytes: Uint8Array) => {
          loads.push({ bytes: bytes[0] ?? -1, instance: id });

          return {
            alphaMaps: [new Uint8Array([id])],
            flags: bytes,
            heightMax: 1,
            heightMin: 0,
            heights: new Uint16Array(1),
            materials: ['material' + String(id)]
          };
        }
      });
    }
  };

  /** The number of module instantiations so far. */
  const count = () => instantiated;

  return { fetched, instantiated: count, io, loads };
};

const PARTS = Object.keys(ROUTES) as SimFilePart[];

describe('the boot files of a match', () => {
  test('fetch the content, the sim, the terrain, the shapes and the materials once each, the terrain module once', async () => {
    const { fetched, io } = fakeIo();
    const files = await loadSimFiles('world_1', io);

    if (files instanceof Error) throw files;
    expect(fetched.toSorted()).toEqual(Object.values(ROUTES).toSorted());
    expect(new Set(fetched).size).toBe(fetched.length);
    expect(files.contentText).toBe(CONTENT);
    expect(files.mapEnvironment.terrain.terrainFile).toBe('world_1.ter');
    expect(files.keys.bots.length).toBeGreaterThan(0);
  });

  test('read the terrain module once per terrain file and merge the materials of the environment file', async () => {
    const { instantiated, io } = fakeIo();
    const files = await loadSimFiles('world_1', io);

    if (files instanceof Error) throw files;
    expect(instantiated()).toBe(2);
    // The first instance read the map's own file (the shape), the second the environment's (alpha maps, materials).
    expect(files.terrainData.materials).toEqual(['material2']);
    expect(files.terrainData.alphaMaps).toEqual([new Uint8Array([2])]);
    expect(files.terrainData.flags).toEqual(files.terrainFile);
    expect(files.terrainFile).toEqual(new Uint8Array([ROUTES.terrain.length]));
    expect(files.simBytes).toEqual(new Uint8Array([ROUTES.sim.length]));
    expect(files.shapeBlob).toEqual(new Uint8Array([ROUTES.shapes.length]));
  });

  test('each terrain file is read by its own module instance, the map terrain by the first', async () => {
    const { io, loads } = fakeIo();
    const files = await loadSimFiles('world_1', io);

    if (files instanceof Error) throw files;
    expect(loads).toEqual([
      { bytes: ROUTES.terrain.length, instance: 1 },
      { bytes: ROUTES['terrain materials'].length, instance: 2 }
    ]);
  });

  for (const part of PARTS) {
    test(
      'a missing ' + part + ' is its own error, saying missing',
      async () => {
        const { io } = fakeIo({ [ROUTES[part]]: new Error('answered 404') });
        const result = await loadSimFiles('world_1', io);

        expect(result).toBeInstanceOf(SimFileError);
        expect(result).toMatchObject({
          message: 'sim file ' + part + ' missing: answered 404',
          name: 'SimFileError',
          part,
          problem: 'missing'
        });
      }
    );

    test(
      'a ' + part + ' of the wrong type is its own error, saying wrong-type',
      async () => {
        const { io } = fakeIo({ [ROUTES[part]]: 42 });
        const result = await loadSimFiles('world_1', io);

        expect(result).toBeInstanceOf(SimFileError);
        expect(result).toMatchObject({ part, problem: 'wrong-type' });
      }
    );
  }

  test('a content that is not JSON, or has no such map, is a content error', async () => {
    const notJson = await loadSimFiles(
      'world_1',
      fakeIo({ [ROUTES.content]: '{' }).io
    );
    const noMap = await loadSimFiles('no_such_map', fakeIo().io);

    expect(notJson).toMatchObject({ part: 'content', problem: 'wrong-type' });
    expect(noMap).toMatchObject({ part: 'content', problem: 'wrong-type' });
  });

  test('a failed content fetch stops before the terrain is fetched', async () => {
    const { fetched, io } = fakeIo({ [ROUTES.content]: new Error('no') });

    await loadSimFiles('world_1', io);
    expect(fetched.toSorted()).toEqual([ROUTES.content, ROUTES.sim].toSorted());
  });

  test('a terrain the module rejects is returned as the module reported it', async () => {
    const { io } = fakeIo();
    const rejected = new Error('terrain file rejected by the parser (code 7)');
    /** The terrain loader that rejects every terrain with the same error. */
    const reject = () => rejected;
    /** A module that rejects every terrain with the same error. */
    const rejecting = () => Promise.resolve({ loadTerrain: reject });
    const result = await loadSimFiles('world_1', {
      ...io,
      loadTerrainWasm: rejecting
    });

    expect(result).toBe(rejected);
  });

  test('a rejected map terrain stops the boot, though the materials file reads fine', async () => {
    const { io } = fakeIo();
    const rejected = new Error('map terrain rejected');
    const result = await loadSimFiles('world_1', {
      ...io,
      /** A module that rejects only the map's own terrain file. */
      loadTerrainWasm: () =>
        Promise.resolve({
          /** Rejects the map terrain's bytes, reads the others. */
          loadTerrain: (bytes: Uint8Array) =>
            bytes[0] === ROUTES.terrain.length
              ? rejected
              : {
                  alphaMaps: [],
                  flags: bytes,
                  heightMax: 1,
                  heightMin: 0,
                  heights: new Uint16Array(1),
                  materials: []
                }
        })
    });

    expect(result).toBe(rejected);
  });
});
