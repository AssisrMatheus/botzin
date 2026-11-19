import { describe, expect, test } from 'bun:test';

import {
  assetsSource,
  createFileHashLookup,
  fileHashesFromIndex
} from './file-hashes.ts';

const HASH = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
const INDEX = 'https://cdn.test/assets/2026-11-18-8.10.13/index.json';
const MANIFEST =
  'https://cdn.test/assets/2026-11-18-8.10.13/bots/manifest.json';

/** A one-file manifest. */
const manifest = (hash: string) => ({
  bundle: 'bots/one',
  dependencies: [],
  files: { 'bot.glb': { bytes: 5, kind: 'gltf', sha256: hash } },
  roles: { model: ['bot.glb'] }
});

// spec: docs/specs/game/engine/asset-loading.md#gpu-content-caches
describe('fileHashesFromIndex', () => {
  test('resolves the manifest and its file against their respective URLs', async () => {
    const urls: string[] = [];
    const hashes = await fileHashesFromIndex(
      INDEX,
      '2026-11-18-8.10.13',
      (url) => {
        urls.push(url);
        return Promise.resolve(
          url === INDEX
            ? {
                assets: '2026-11-18-8.10.13',
                bundles: { 'bots/one': 'bots/manifest.json' }
              }
            : manifest(HASH)
        );
      }
    );
    expect(urls).toEqual([INDEX, MANIFEST]);
    expect(
      hashes.get('https://cdn.test/assets/2026-11-18-8.10.13/bots/bot.glb')
    ).toBe(HASH);
    expect(hashes.get('https://cdn.test/missing.glb')).toBeUndefined();
  });

  test('a new manifest supplies the new hash', async () => {
    let hash = HASH;
    /** Reads a changing manifest. */
    const fetchJson = (url: string) =>
      Promise.resolve(
        url === INDEX
          ? {
              assets: '2026-11-18-8.10.13',
              bundles: { 'bots/one': 'bots/manifest.json' }
            }
          : manifest(hash)
      );
    const first = await fileHashesFromIndex(
      INDEX,
      '2026-11-18-8.10.13',
      fetchJson
    );
    hash = OTHER;
    const second = await fileHashesFromIndex(
      INDEX,
      '2026-11-18-8.10.13',
      fetchJson
    );
    const url = 'https://cdn.test/assets/2026-11-18-8.10.13/bots/bot.glb';
    expect(first.get(url)).toBe(HASH);
    expect(second.get(url)).toBe(OTHER);
  });

  test('different manifest URLs with the same hash resolve to the same content key', async () => {
    const hashes = await fileHashesFromIndex(
      INDEX,
      '2026-11-18-8.10.13',
      (url) => {
        if (url === INDEX)
          return Promise.resolve({
            assets: '2026-11-18-8.10.13',
            bundles: {
              'bots/one': 'bots/manifest.json',
              'bots/two': 'other/manifest.json'
            }
          });
        return Promise.resolve({
          ...manifest(HASH),
          bundle: url === MANIFEST ? 'bots/one' : 'bots/two'
        });
      }
    );
    expect(
      hashes.get('https://cdn.test/assets/2026-11-18-8.10.13/bots/bot.glb')
    ).toBe(HASH);
    expect(
      hashes.get('https://cdn.test/assets/2026-11-18-8.10.13/other/bot.glb')
    ).toBe(HASH);
  });

  test('refuses an index for a different pinned version', async () => {
    const result = fileHashesFromIndex(INDEX, 'dev', () =>
      Promise.resolve({
        assets: '2026-11-18-8.10.13',
        bundles: { 'bots/one': 'bots/manifest.json' }
      })
    );
    const error = await result.catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain('expected dev');
  });
});

// spec: docs/specs/game/engine/asset-loading.md#gpu-content-caches
describe('createFileHashLookup', () => {
  test('dev routes use the dev manifest and missing entries have no hash', async () => {
    let hash = HASH;
    const requests: string[] = [];
    const lookup = createFileHashLookup({
      base: '/__dev/assets',
      dev: true,
      /** Reads a dev index and its changing manifest. */
      fetchJson: (url) => {
        requests.push(url);
        return Promise.resolve(
          url.endsWith('/index.json')
            ? {
                assets: 'dev',
                bundles: {
                  'dev/other': '/not-a-manifest',
                  'dev/shapes': '/__dev/shapes.json'
                }
              }
            : {
                bundle: 'dev/shapes',
                dependencies: [],
                files: {
                  '/__dev/bot.glb': { bytes: 5, kind: 'gltf', sha256: hash }
                },
                roles: { shapes: ['/__dev/bot.glb'] }
              }
        );
      },
      /** Selects the shape bundle. */
      select: (name) => name === 'dev/shapes',
      version: 'dev'
    });
    expect(await lookup('/__dev/bot.glb')).toBe(HASH);
    hash = OTHER;
    expect(await lookup('/__dev/bot.glb')).toBe(OTHER);
    expect(await lookup('/__dev/missing.glb')).toBeUndefined();
    expect(requests).not.toContain('/not-a-manifest');
    expect(requests[0]).toBe('/__dev/assets/dev/index.json');
    expect(requests[1]).toBe('/__dev/shapes.json');
  });

  test('a released asset missing from its pinned manifests fails', async () => {
    const lookup = createFileHashLookup({
      base: '/assets',
      dev: false,
      /** Reads a release index and its manifest. */
      fetchJson: (url) =>
        Promise.resolve(
          url.endsWith('/index.json')
            ? {
                assets: '2026-11-18-8.10.13',
                bundles: { 'bots/one': 'bots/manifest.json' }
              }
            : manifest(HASH)
        ),
      version: '2026-11-18-8.10.13'
    });
    const error = await lookup('/missing.glb').catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain(
      'absent from the pinned manifests'
    );
  });
});

// spec: docs/specs/game/engine/asset-loading.md#gpu-content-caches
describe('assetsSource', () => {
  test('only the dev version with a dev base reads the dev index', () => {
    expect(assetsSource('dev', '/__dev/assets', '/assets')).toEqual({
      base: '/__dev/assets',
      dev: true
    });
    expect(assetsSource('dev', undefined, '/assets')).toEqual({
      base: '/assets',
      dev: false
    });
  });

  test('a released build reads the pinned base even when a dev base exists', () => {
    expect(
      assetsSource('2026-11-18-8.10.13', '/__dev/assets', '/assets')
    ).toEqual({ base: '/assets', dev: false });
    expect(assetsSource('2026-11-18-8.10.13', undefined, '/assets')).toEqual({
      base: '/assets',
      dev: false
    });
  });
});

// spec: docs/specs/game/engine/asset-loading.md#gpu-content-caches
describe('a released lookup', () => {
  test('fetches the index and each manifest once across lookups', async () => {
    const requests: string[] = [];
    const lookup = createFileHashLookup({
      base: '/assets',
      dev: false,
      /** Counts every fetch. */
      fetchJson: (url) => {
        requests.push(url);
        return Promise.resolve(
          url.endsWith('/index.json')
            ? {
                assets: '2026-11-18-8.10.13',
                bundles: { 'bots/one': 'bots/manifest.json' }
              }
            : manifest(HASH)
        );
      },
      version: '2026-11-18-8.10.13'
    });
    const url = '/assets/2026-11-18-8.10.13/bots/bot.glb';

    expect(await lookup(url)).toBe(HASH);
    expect(await lookup(url)).toBe(HASH);
    expect(requests).toHaveLength(2);
  });

  test('a dev lookup reads every bundle unless the caller selects', async () => {
    const requests: string[] = [];
    const lookup = createFileHashLookup({
      base: '/__dev/assets',
      dev: true,
      /** Records each fetch. */
      fetchJson: (url) => {
        requests.push(url);
        return Promise.resolve(
          url.endsWith('/index.json')
            ? { assets: 'dev', bundles: { 'bots/one': '/__dev/s.json' } }
            : manifest(HASH)
        );
      },
      version: 'dev'
    });

    await lookup('/__dev/x.glb');
    expect(requests).toContain('/__dev/s.json');
  });
});
