import { describe, expect, test } from 'bun:test';

import {
  parseChannel,
  parseClientRelease,
  parseClientReleases,
  parseSimRelease,
  ReleaseFileError
} from './release-files.ts';

const HASH = 'a'.repeat(64);
const CLIENT = {
  abi: { frame: [2], input: [1] },
  assets: '2026-11-10-8.0.0',
  client: '2026-11-17-22.6.0'
};
const SIM = {
  abi: { frame: 2, input: 1 },
  clients: ['2026-11-17-22.5.0', '2026-11-17-22.6.0'],
  contentVersion: 'mvp-1',
  files: Object.fromEntries(
    [
      'botzin_sim.wasm',
      'content.json',
      'maps/world_1/terrain.ter',
      'maps/world_1/shapes.blob'
    ].map((name) => [name, { bytes: 10, sha256: HASH }])
  ),
  sim: '2026-11-17-22.4.9'
};

/** The document with one field replaced (or removed, with `undefined`). */
const withField = (
  document: object,
  path: string[],
  value: unknown
): unknown => {
  const copy = structuredClone(document) as Record<string, unknown>;
  let node = copy;

  for (const key of path.slice(0, -1)) {
    node = node[key] as Record<string, unknown>;
  }

  const last = path.at(-1) ?? '';

  if (value === undefined) {
    Reflect.deleteProperty(node, last);
  } else {
    node[last] = value;
  }

  return copy;
};

// spec: docs/specs/release/versions.md#release-files
describe('client.json', () => {
  test('a valid declaration parses unchanged, `dev` included', () => {
    expect(parseClientRelease(CLIENT)).toEqual(CLIENT);
    expect(
      parseClientRelease({ ...CLIENT, assets: 'dev', client: 'dev' })
    ).toEqual({
      ...CLIENT,
      assets: 'dev',
      client: 'dev'
    });
  });

  test('every rule of its schema refuses', () => {
    for (const bad of [
      null,
      [],
      withField(CLIENT, ['extra'], 1),
      withField(CLIENT, ['client'], undefined),
      withField(CLIENT, ['client'], ''),
      withField(CLIENT, ['client'], '0.4.2'),
      withField(CLIENT, ['client'], '2026-11-17-22.06.0'),
      withField(CLIENT, ['client'], '2026-2-30-0.0.0'),
      withField(CLIENT, ['assets'], '2026-11-10'),
      withField(CLIENT, ['assets'], '2026.11.10.1'),
      withField(CLIENT, ['assets'], '2026-11-10-08.0.0'),
      withField(CLIENT, ['abi'], undefined),
      withField(CLIENT, ['abi', 'frame'], []),
      withField(CLIENT, ['abi', 'frame'], [0]),
      withField(CLIENT, ['abi', 'frame'], [2, 2]),
      withField(CLIENT, ['abi', 'input'], ['1']),
      withField(CLIENT, ['abi', 'extra'], [1])
    ]) {
      expect(parseClientRelease(bad)).toBeInstanceOf(ReleaseFileError);
    }
  });

  test('a missing field is refused by name', () => {
    for (const key of ['abi', 'assets', 'client']) {
      const missing = Object.fromEntries(
        Object.entries(CLIENT).filter(([name]) => name !== key)
      );

      expect(parseClientRelease(missing)).toBeInstanceOf(ReleaseFileError);
      expect((parseClientRelease(missing) as Error).message).toContain(
        `missing ${key}`
      );
    }
  });
});

// spec: docs/specs/release/versions.md#release-files
describe('release.json', () => {
  test('a valid sim release parses unchanged', () => {
    expect(parseSimRelease(SIM)).toEqual(SIM);
    const pinned = { ...SIM, assets: CLIENT.assets };
    expect(parseSimRelease(pinned)).toEqual(pinned);
  });

  test('every rule of its schema refuses', () => {
    const [first] = Object.keys(SIM.files);

    for (const bad of [
      withField(SIM, ['extra'], 1),
      withField(SIM, ['sim'], '0.4.2'),
      withField(SIM, ['assets'], 'dev'),
      withField(SIM, ['sim'], '2026-11-17-22.04.9'),
      withField(SIM, ['sim'], '2026.11.17.1'),
      withField(SIM, ['client'], '>=0.4.0 <0.5.0'),
      withField(SIM, ['clients'], undefined),
      withField(SIM, ['clients'], []),
      withField(SIM, ['clients'], '2026-11-17-22.6.0'),
      withField(SIM, ['clients'], ['2026-11-17-22.6.0', '2026-11-17-22.6.0']),
      withField(SIM, ['clients'], ['0.4.2']),
      withField(SIM, ['clients'], ['>=0.4.0 <0.5.0']),
      withField(SIM, ['clients'], ['2026-11-17-22.06.0']),
      withField(SIM, ['clients'], ['2026-2-30-0.0.0']),
      withField(SIM, ['clients'], ['2026-11-17-22.6.0', '']),
      withField(SIM, ['contentVersion'], ''),
      withField(SIM, ['abi', 'frame'], 0),
      withField(SIM, ['abi', 'input'], 1.5),
      withField(SIM, ['files', first ?? ''], undefined),
      withField(SIM, ['files', first ?? '', 'sha256'], 'A'.repeat(64)),
      withField(SIM, ['files', first ?? '', 'bytes'], -1),
      withField(SIM, ['files', first ?? '', 'extra'], 1)
    ]) {
      expect(parseSimRelease(bad)).toBeInstanceOf(ReleaseFileError);
    }
  });
});

// spec: docs/specs/release/versions.md#serving
describe('releases.json and channels', () => {
  test('the published list: format 1, distinct names', () => {
    expect(
      parseClientReleases({
        clients: ['2026-11-17-22.5.0', '2026-11-17-22.6.0'],
        format: 1
      })
    ).toEqual({
      clients: ['2026-11-17-22.5.0', '2026-11-17-22.6.0'],
      format: 1
    });

    for (const bad of [
      { clients: ['2026-11-17-22.5.0'], format: 2 },
      { clients: ['2026-11-17-22.5.0', '2026-11-17-22.5.0'], format: 1 },
      { clients: [''], format: 1 },
      { clients: ['0.4.2'], format: 1 },
      { clients: ['dev'], format: 1 },
      { clients: ['2026-11-17-22.05.0'], format: 1 },
      { clients: ['2026-11-17-22.5.0'] },
      { clients: ['2026-11-17-22.5.0'], extra: 1, format: 1 }
    ]) {
      expect(parseClientReleases(bad)).toBeInstanceOf(ReleaseFileError);
    }
  });

  test('a channel names exactly one client or one released sim', () => {
    expect(parseChannel({ client: '2026-11-17-22.6.0' })).toEqual({
      client: '2026-11-17-22.6.0'
    });
    expect(parseChannel({ sim: '2026-11-17-22.4.9' })).toEqual({
      sim: '2026-11-17-22.4.9'
    });

    for (const bad of [
      {},
      { client: '' },
      { client: 'dev' },
      { client: '0.4.2' },
      { sim: '2026-11-17-22.04.9' },
      { sim: 'dev' },
      { client: '2026-11-17-22.6.0', sim: '2026-11-17-22.4.9' },
      { other: 1 }
    ]) {
      expect(parseChannel(bad)).toBeInstanceOf(ReleaseFileError);
    }
  });

  test('a null where an object belongs is a ReleaseFileError, never a TypeError', () => {
    const [first] = Object.keys(SIM.files);

    expect(parseSimRelease(withField(SIM, ['abi'], null))).toBeInstanceOf(
      ReleaseFileError
    );
    expect(
      parseSimRelease(withField(SIM, ['files', first ?? ''], null))
    ).toBeInstanceOf(ReleaseFileError);
    expect(parseClientRelease(withField(CLIENT, ['abi'], null))).toBeInstanceOf(
      ReleaseFileError
    );
  });

  test('a document that is not an object, or a list that is not an array, is a ReleaseFileError, never a TypeError', () => {
    for (const value of [null, 5, 'x', []]) {
      expect(parseSimRelease(value)).toBeInstanceOf(ReleaseFileError);
      expect(parseClientRelease(value)).toBeInstanceOf(ReleaseFileError);
      expect(parseClientReleases(value)).toBeInstanceOf(ReleaseFileError);
      expect(parseChannel(value)).toBeInstanceOf(ReleaseFileError);
    }

    expect(parseClientReleases({ clients: 'x', format: 1 })).toBeInstanceOf(
      ReleaseFileError
    );
  });
});
