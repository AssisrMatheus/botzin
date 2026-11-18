import { describe, expect, test } from 'bun:test';

import { BootCheckError, checkRelease } from './release-check.ts';

const DEV_BUILD = {
  ...{ abi: { frame: [2], input: [1] } },
  assets: 'dev',
  client: 'dev'
};
const DEV_INDEX_URL = '/__dev/assets/dev/index.json';

const BUILD = {
  abi: { frame: [2], input: [1] },
  assets: '2026-11-17-22.4.9',
  client: '2026-11-17-22.6.0'
};
const INDEX = {
  assets: '2026-11-17-22.4.9',
  bundles: { 'maps/world_1': 'maps/world_1/manifest.json' }
};

/** A check whose reads answer from `documents` by URL (a missing URL rejects). */
const check = (documents: Record<string, unknown>, build = BUILD) =>
  checkRelease(build, {
    assetsBase: '/assets/',
    clientJsonUrl: '/client/2026-11-17-22.6.0/client.json',
    /** Answers from `documents` by URL; a URL it lacks rejects as a 404 would. */
    fetchJson: (url) =>
      url in documents
        ? Promise.resolve(documents[url])
        : Promise.reject(new Error(`${url}: HTTP 404`))
  });

/** The documents of a well-formed release. */
const release = (overrides: Record<string, unknown> = {}) => ({
  '/assets/2026-11-17-22.4.9/index.json': INDEX,
  '/client/2026-11-17-22.6.0/client.json': BUILD,
  ...overrides
});

// spec: docs/specs/release/versions.md#when-versions-do-not-fit
describe('a released build at boot', () => {
  test('passes when its served client.json declares it and its pinned assets index exists', async () => {
    expect(await check(release())).toBeUndefined();
  });

  test('fails when the served client.json declares another client, assets pin or ABI', async () => {
    for (const declared of [
      { ...BUILD, client: '2026-11-17-22.5.0' },
      { ...BUILD, assets: '2026-11-17-22.4.10' },
      { ...BUILD, abi: { frame: [1], input: [1] } },
      { ...BUILD, abi: { frame: [2], input: [2] } }
    ]) {
      expect(
        await check(
          release({ '/client/2026-11-17-22.6.0/client.json': declared })
        )
      ).toBeInstanceOf(BootCheckError);
    }
  });

  test('a build reading several layouts needs the same list, in the same order, served', async () => {
    const wide = { ...BUILD, abi: { frame: [2, 3], input: [1] } };
    /** The release with `frame` as the served frame list. */
    const served = (frame: number[]) =>
      release({
        '/client/2026-11-17-22.6.0/client.json': {
          ...wide,
          abi: { frame, input: [1] }
        }
      });

    expect(await check(served([2, 3]), wide)).toBeUndefined();

    for (const frame of [[2], [3, 2], [2, 3, 4]]) {
      expect(await check(served(frame), wide)).toBeInstanceOf(BootCheckError);
    }
  });

  test('fails when client.json is not a valid declaration, or cannot be read', async () => {
    const invalid = await check(
      release({
        '/client/2026-11-17-22.6.0/client.json': { client: '2026-11-17-22.6.0' }
      })
    );

    expect(invalid).toBeInstanceOf(BootCheckError);
    expect(invalid?.message).toStartWith('client.json: ');
    expect(
      await check({ '/assets/2026-11-17-22.4.9/index.json': INDEX })
    ).toBeInstanceOf(BootCheckError);
  });

  test('fails when the pinned assets index is missing, invalid, or names another version', async () => {
    expect(
      await check({ '/client/2026-11-17-22.6.0/client.json': BUILD })
    ).toBeInstanceOf(BootCheckError);
    const invalid = await check(
      release({
        '/assets/2026-11-17-22.4.9/index.json': { assets: '2026-11-17-22.4.9' }
      })
    );

    expect(invalid).toBeInstanceOf(BootCheckError);
    expect(invalid?.message).toStartWith('assets 2026-11-17-22.4.9 index: ');
    expect(
      await check(
        release({
          '/assets/2026-11-17-22.4.9/index.json': {
            ...INDEX,
            assets: '2026-11-17-22.4.10'
          }
        })
      )
    ).toBeInstanceOf(BootCheckError);
  });

  test('a development build reads nothing: the dev server serves the working tree', async () => {
    expect(
      await check({}, { abi: BUILD.abi, assets: 'dev', client: 'dev' })
    ).toBeUndefined();
  });
});

// spec: docs/specs/release/versions.md#local-now-cdn-later
describe('a development server at boot', () => {
  /** A dev check whose reads answer from `documents` by URL; the dev assets base is given unless `base` is undefined. */
  const dev = (documents: Record<string, unknown>, base?: string) =>
    checkRelease(DEV_BUILD, {
      assetsBase: '/assets/',
      clientJsonUrl: '/client.json',
      devAssetsBase: base,
      /** Answers from `documents`; a URL it lacks rejects as a 404 would. */
      fetchJson: (url) =>
        url in documents
          ? Promise.resolve(documents[url])
          : Promise.reject(new Error(`${url}: HTTP 404`))
    });
  const INDEX_DEV = {
    assets: 'dev',
    bundles: { 'dev/match': '/__dev/sim.wasm' }
  };

  test('passes when the dev server serves a well-formed index naming dev', async () => {
    expect(
      await dev({ [DEV_INDEX_URL]: INDEX_DEV }, '/__dev/assets')
    ).toBeUndefined();
    // A trailing slash on the base joins the same URL.
    expect(
      await dev({ [DEV_INDEX_URL]: INDEX_DEV }, '/__dev/assets/')
    ).toBeUndefined();
  });

  test('stops when the index is not served, malformed, empty, or names another version', async () => {
    for (const documents of [
      {},
      { [DEV_INDEX_URL]: { assets: 'dev' } },
      { [DEV_INDEX_URL]: { assets: 'dev', bundles: {} } },
      { [DEV_INDEX_URL]: { ...INDEX_DEV, assets: '2026-11-17-22.4.9' } },
      { [DEV_INDEX_URL]: 'not an index' }
    ]) {
      const refused = await dev(documents, '/__dev/assets');

      expect(refused).toBeInstanceOf(BootCheckError);
      expect(refused?.message).toContain('dev');
    }
  });

  test('without a dev server (no dev assets base) a dev build has nothing to check', async () => {
    expect(await dev({}, undefined)).toBeUndefined();
  });
});
