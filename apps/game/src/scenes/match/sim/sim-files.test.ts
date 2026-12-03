// The match's boot files (`sim-files.ts`): what is fetched and how often, and the named error of each missing or
// wrong-typed part. The io is a counted fake; the content is the committed fixture.
import { describe, expect, test } from 'bun:test';

import type { ClientRelease } from '../../../engine/versions/release-files.ts';
import type { SimFileIo, SimFilePart } from './sim-files.ts';

import fixture from '../../../../../../packages/game-schema/fixtures/content.mvp.json';
import { IntegrityError } from '../../../engine/versions/integrity.ts';
import { ReleaseFileError } from '../../../engine/versions/release-files.ts';
import { loadSimFiles, SimFileError } from './sim-files.ts';

/** A development client reading frame layout 2 and input block 1. */
const DEV_CLIENT: ClientRelease = {
  abi: { frame: [2], input: [1] },
  assets: 'dev',
  client: 'dev'
};

const CONTENT = JSON.stringify(fixture);

/** The routes `loadSimFiles('world_1')` reads, by the part each carries. */
const ROUTES: Record<Exclude<SimFilePart, 'release'>, string> = {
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
    client: DEV_CLIENT,
    /** Answers a bytes route and counts it. */
    fetchBytes: (route) => {
      fetched.push(route);

      return Promise.resolve(
        route in override ? override[route] : new Uint8Array([route.length])
      );
    },
    /** Never reached by a dev sim. */
    fetchSim: () => Promise.reject(new Error('a dev sim reads no sim base')),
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
    },
    simBase: '/sim'
  };

  /** The number of module instantiations so far. */
  const count = () => instantiated;

  return { fetched, instantiated: count, io, loads };
};

const PARTS = Object.keys(ROUTES) as Exclude<SimFilePart, 'release'>[];

describe('the boot files of a match', () => {
  test('fetch the content, the sim, the terrain, the shapes and the materials once each, the terrain module once', async () => {
    const { fetched, io } = fakeIo();
    const files = await loadSimFiles('world_1', 'dev', io);

    if (files instanceof Error) throw files;
    expect(fetched.toSorted()).toEqual(Object.values(ROUTES).toSorted());
    expect(new Set(fetched).size).toBe(fetched.length);
    expect(files.contentText).toBe(CONTENT);
    expect(files.mapEnvironment.terrain?.terrainFile).toBe('world_1.ter');
    expect(files.keys.bots.length).toBeGreaterThan(0);
  });

  // spec: docs/specs/game/scenes/match.md#world-and-boot
  test('reject an empty collision document instead of silently omitting scenery collision', async () => {
    const { io } = fakeIo({ [ROUTES.shapes]: new Uint8Array() });
    const files = await loadSimFiles('world_1', 'dev', io);

    expect(files).toBeInstanceOf(SimFileError);
    expect(files).toMatchObject({ part: 'shapes', problem: 'wrong-type' });
  });

  // spec: docs/specs/game/scenes/match.md#world-and-boot
  test('accept an encoded empty collision map for simulation validation', async () => {
    const { io } = fakeIo({ [ROUTES.shapes]: new Uint8Array([0x80]) });
    const files = await loadSimFiles('world_1', 'dev', io);

    if (files instanceof Error) throw files;
    expect(files.shapeBlob).toEqual(new Uint8Array([0x80]));
  });

  test('read the terrain module once per terrain file and merge the materials of the environment file', async () => {
    const { instantiated, io } = fakeIo();
    const files = await loadSimFiles('world_1', 'dev', io);

    if (files instanceof Error) throw files;
    expect(instantiated()).toBe(2);
    // The first instance read the map's own file (the shape), the second the environment's (alpha maps, materials).
    expect(files.terrainData?.materials).toEqual(['material2']);
    expect(files.terrainData?.alphaMaps).toEqual([new Uint8Array([2])]);
    expect(files.terrainData?.flags).toEqual(files.terrainFile);
    expect(files.terrainFile).toEqual(new Uint8Array([ROUTES.terrain.length]));
    expect(files.simBytes).toEqual(new Uint8Array([ROUTES.sim.length]));
    expect(files.shapeBlob).toEqual(new Uint8Array([ROUTES.shapes.length]));
  });

  test('each terrain file is read by its own module instance, the map terrain by the first', async () => {
    const { io, loads } = fakeIo();
    const files = await loadSimFiles('world_1', 'dev', io);

    if (files instanceof Error) throw files;
    expect(loads).toEqual([
      { bytes: ROUTES.terrain.length, instance: 1 },
      { bytes: ROUTES['terrain materials'].length, instance: 2 }
    ]);
  });

  test('an interior-only map requires an empty terrain document and skips the terrain module and materials', async () => {
    const map = {
      missionArea: { area: [0, 0, 32, 32] },
      statics: [],
      water: []
    };
    const source = fixture.environments.world_1;
    const environment = {
      objects: source.objects.filter(
        (object) => object.class === 'Sky' || object.class === 'Sun'
      )
    };
    const contentText = JSON.stringify({
      ...fixture,
      environments: { interior: environment },
      maps: { interior: map }
    });
    const route = '/sim/dev/interior';
    const { fetched, instantiated, io } = fakeIo({
      [route + '/content.json']: contentText,
      [route + '/terrain.ter']: new Uint8Array()
    });
    const files = await loadSimFiles('interior', 'dev', io);

    if (files instanceof Error) throw files;
    expect(files.mapEnvironment.terrain).toBeUndefined();
    expect(files.terrainData).toBeUndefined();
    expect(files.terrainFile).toHaveLength(0);
    expect(instantiated()).toBe(0);
    expect(fetched.toSorted()).toEqual(
      [
        '/sim.wasm',
        route + '/content.json',
        route + '/shapes.blob',
        route + '/terrain.ter'
      ].toSorted()
    );
    const unexpectedTerrain = fakeIo({
      [route + '/content.json']: contentText
    });
    expect(
      await loadSimFiles('interior', 'dev', unexpectedTerrain.io)
    ).toMatchObject({
      name: 'SimFileError',
      part: 'terrain',
      problem: 'wrong-type'
    });
  });

  for (const part of PARTS) {
    test(
      'a missing ' + part + ' is its own error, saying missing',
      async () => {
        const { io } = fakeIo({ [ROUTES[part]]: new Error('answered 404') });
        const result = await loadSimFiles('world_1', 'dev', io);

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
        const result = await loadSimFiles('world_1', 'dev', io);

        expect(result).toBeInstanceOf(SimFileError);
        expect(result).toMatchObject({ part, problem: 'wrong-type' });
      }
    );
  }

  test('a content that is not JSON, or has no such map, is a content error', async () => {
    const notJson = await loadSimFiles(
      'world_1',
      'dev',
      fakeIo({ [ROUTES.content]: '{' }).io
    );
    const noMap = await loadSimFiles('no_such_map', 'dev', fakeIo().io);

    expect(notJson).toMatchObject({ part: 'content', problem: 'wrong-type' });
    expect(noMap).toMatchObject({ part: 'content', problem: 'wrong-type' });
  });

  test('a failed content fetch stops before the terrain is fetched', async () => {
    const { fetched, io } = fakeIo({ [ROUTES.content]: new Error('no') });

    await loadSimFiles('world_1', 'dev', io);
    expect(fetched.toSorted()).toEqual([ROUTES.content, ROUTES.sim].toSorted());
  });

  test('a terrain the module rejects is returned as the module reported it', async () => {
    const { io } = fakeIo();
    const rejected = new Error('terrain file rejected by the parser (code 7)');
    /** The terrain loader that rejects every terrain with the same error. */
    const reject = () => rejected;
    /** A module that rejects every terrain with the same error. */
    const rejecting = () => Promise.resolve({ loadTerrain: reject });
    const result = await loadSimFiles('world_1', 'dev', {
      ...io,
      loadTerrainWasm: rejecting
    });

    expect(result).toBe(rejected);
  });

  test('a rejected map terrain stops the boot, though the materials file reads fine', async () => {
    const { io } = fakeIo();
    const rejected = new Error('map terrain rejected');
    const result = await loadSimFiles('world_1', 'dev', {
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

/** The sim a released fake serves, and the map it was derived for. */
const SIM = '2026-11-18-15.31.43';
const BASE = '/sim/' + SIM;
const NAMES = [
  'botzin_sim.wasm',
  'content.json',
  'maps/world_1/terrain.ter',
  'maps/world_1/shapes.blob'
] as const;

/** The SHA-256 of `bytes`, as the release lists it. */
const sha = async (bytes: Uint8Array<ArrayBuffer>) =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    (byte) => byte.toString(16).padStart(2, '0')
  ).join('');

/**
 * A released fake: `release.json` lists the four files with the right hashes of the bytes below (the content is the
 * fixture); `serve` replaces what a URL answers, `edit` changes the release document before it is served.
 */
const released = async (
  serve: Record<string, unknown> = {},
  edit: (release: Record<string, unknown>) => void = () => undefined,
  client: ClientRelease = DEV_CLIENT
) => {
  const bodies: Record<string, Uint8Array<ArrayBuffer>> = {
    'botzin_sim.wasm': new Uint8Array([1, 2, 3]),
    'content.json': new TextEncoder().encode(CONTENT),
    'maps/world_1/shapes.blob': new Uint8Array([7, 8]),
    'maps/world_1/terrain.ter': new Uint8Array([4, 5, 6])
  };
  const files: Record<string, { bytes: number; sha256: string }> = {};

  for (const name of NAMES) {
    const body = bodies[name] ?? new Uint8Array();

    files[name] = { bytes: body.byteLength, sha256: await sha(body) };
  }

  const document: Record<string, unknown> = {
    abi: { frame: 2, input: 1 },
    clients: ['2026-11-18-8.10.24'],
    contentVersion: 'mvp-1',
    files,
    sim: SIM
  };

  edit(document);

  const { fetched, io: base } = fakeIo();
  const asked: string[] = [];
  const io: SimFileIo = {
    ...base,
    client,
    /** Answers the release document and each file by URL, and records the order. */
    fetchSim: (url) => {
      asked.push(url);

      if (url in serve) return Promise.resolve(serve[url]);
      if (url === BASE + '/release.json')
        return Promise.resolve(
          new TextEncoder().encode(JSON.stringify(document))
        );

      const body = bodies[url.slice(BASE.length + 1)];

      return Promise.resolve(body ?? new Error(url + ': HTTP 404'));
    }
  };

  return { asked, fetched, io };
};

// spec: docs/specs/release/versions.md#integrity
describe('the boot files of a released sim', () => {
  test('are read from the sim base, never the dev routes of the sim, and every listed file is fetched once', async () => {
    const { asked, fetched, io } = await released();
    const files = await loadSimFiles('world_1', SIM, io);

    if (files instanceof Error) throw files;
    expect(asked.toSorted()).toEqual(
      [
        BASE + '/release.json',
        ...NAMES.map((name) => BASE + '/' + name)
      ].toSorted()
    );
    // Only the client's terrain module and the environment's file come from the dev routes.
    expect(fetched.toSorted()).toEqual(
      [ROUTES['terrain materials'], ROUTES['terrain module']].toSorted()
    );
    expect(files.contentText).toBe(CONTENT);
    expect(files.simBytes).toEqual(new Uint8Array([1, 2, 3]));
    expect(files.terrainFile).toEqual(new Uint8Array([4, 5, 6]));
    expect(files.shapeBlob).toEqual(new Uint8Array([7, 8]));
  });

  // T-392: a trailing slash on the sim base does not change release or file URLs.
  test('trims the sim base trailing slash for the release and every file', async () => {
    const { asked, io } = await released();
    const files = await loadSimFiles('world_1', SIM, {
      ...io,
      simBase: '/sim/'
    });

    if (files instanceof Error) throw files;
    expect(asked.toSorted()).toEqual(
      [
        BASE + '/release.json',
        ...NAMES.map((name) => BASE + '/' + name)
      ].toSorted()
    );
  });

  test('a byte changed in any listed file is an IntegrityError naming the file, and nothing is parsed or instantiated', async () => {
    for (const name of NAMES) {
      const { io } = await released({
        [BASE + '/' + name]: new Uint8Array(
          name === 'content.json'
            ? new TextEncoder().encode(CONTENT.replace('{', '{ '))
            : [9, 9, 9]
        )
      });
      let instantiated = 0;
      const result = await loadSimFiles('world_1', SIM, {
        ...io,
        /** Counts an instantiation: it must not happen. */
        loadTerrainWasm: () => {
          instantiated += 1;

          return Promise.reject(new Error('must not run'));
        }
      });

      expect(result).toBeInstanceOf(IntegrityError);
      expect((result as Error).name).toBe('IntegrityError');
      expect((result as Error).message).toContain(name);
      expect(instantiated).toBe(0);
    }
  });

  test('a listed file the server does not serve is an IntegrityError naming it', async () => {
    const { io } = await released({
      [BASE + '/content.json']: new Error('HTTP 404')
    });
    const result = await loadSimFiles('world_1', SIM, io);

    expect(result).toBeInstanceOf(IntegrityError);
    expect((result as Error).message).toContain('content.json');
  });

  test('a map the release does not list is an IntegrityError, and an unserved release.json a missing release', async () => {
    const { io } = await released();

    const other = await loadSimFiles('iceland', SIM, io);

    expect(other).toBeInstanceOf(IntegrityError);
    // The terrain is the first of the map's two files, so it is named, not world_1's.
    expect((other as Error).message).toContain('maps/iceland/terrain.ter');
    expect(
      await loadSimFiles(
        'world_1',
        SIM,
        (await released({ [BASE + '/release.json']: new Error('HTTP 404') })).io
      )
    ).toMatchObject({ part: 'release', problem: 'missing' });
  });

  test('a release.json that is not JSON, or fails its schema, or names another sim is refused before any file is fetched', async () => {
    const notJson = await released({
      [BASE + '/release.json']: new TextEncoder().encode('{')
    });
    const badSchema = await released({}, (release) => {
      delete release.abi;
    });
    const otherSim = await released({}, (release) => {
      release.sim = '2026-11-18-15.31.44';
    });

    expect(await loadSimFiles('world_1', SIM, notJson.io)).toMatchObject({
      part: 'release',
      problem: 'wrong-type'
    });
    expect(await loadSimFiles('world_1', SIM, badSchema.io)).toBeInstanceOf(
      ReleaseFileError
    );
    expect(await loadSimFiles('world_1', SIM, otherSim.io)).toMatchObject({
      part: 'release'
    });

    for (const run of [notJson, badSchema, otherSim]) {
      expect(run.asked).toEqual([BASE + '/release.json']);
    }
  });

  test('the ABI check refuses a frame layout or input block this client does not know, even when the release lists the client', async () => {
    const frame = await released({}, (release) => {
      release.abi = { frame: 3, input: 1 };
    });
    const input = await released({}, (release) => {
      release.abi = { frame: 2, input: 2 };
    });

    for (const run of [frame, input]) {
      const result = await loadSimFiles('world_1', SIM, run.io);

      expect(result).toBeInstanceOf(Error);
      expect((result as Error).name).toBe('VersionFitError');
      // Refused at load: no sim file was fetched.
      expect(run.asked).toEqual([BASE + '/release.json']);
    }
  });

  test('a released client must be in the release list; a development client skips the list', async () => {
    const released_client: ClientRelease = {
      abi: { frame: [2], input: [1] },
      assets: '2026-11-18-8.10.13',
      client: '2026-11-18-9.0.0'
    };
    const refused = await released({}, () => undefined, released_client);
    const skipped = await released(
      {},
      (release) => {
        release.clients = ['2026-11-18-9.0.0'];
      },
      DEV_CLIENT
    );

    expect(await loadSimFiles('world_1', SIM, refused.io)).toMatchObject({
      name: 'VersionFitError'
    });
    expect(await loadSimFiles('world_1', SIM, skipped.io)).not.toBeInstanceOf(
      Error
    );
    // A dev client with a list that omits it still passes: Q2 skips the range in a development build only.
    const omitted = await released();

    expect(await loadSimFiles('world_1', SIM, omitted.io)).not.toBeInstanceOf(
      Error
    );
  });

  test('a match that names no sim is refused', async () => {
    expect(await loadSimFiles('world_1', null, fakeIo().io)).toMatchObject({
      part: 'release'
    });
  });
});
