// spec: docs/specs/release/offline.md#caches
import { describe, expect, test } from 'bun:test';

import {
  fakeCaches,
  fakeIo,
  fakeSite,
  manifestOf,
  ORIGIN
} from '../../test/offline-site.ts';
import {
  fillRelease,
  OfflineFileError,
  pruneReleases,
  releaseCacheName,
  releaseStatus
} from './offline-cache.ts';

const FILES = {
  '/client/c/index.html': '<html>',
  '/client/channels/stable.json': '{"client":"c"}',
  '/sim/s/botzin_sim.wasm': 'wasm-bytes',
  '/sim/s/release.json': '{"sim":"s"}'
};
const SHELL = [
  '/client/c/index.html',
  '/sim/s/release.json',
  '/client/channels/stable.json'
];
const MUTABLE = ['/client/channels/stable.json'];

describe('fillRelease', () => {
  test('puts the shell in the release cache and marks it complete, leaving the content for the download', async () => {
    const caches = fakeCaches();
    const site = fakeSite(FILES);
    const io = fakeIo(caches, site);
    const manifest = await manifestOf('aaaaaaaaaaaaaaaa', FILES, {
      mutable: MUTABLE,
      shell: SHELL
    });
    const status = await fillRelease(io, manifest, 'shell');
    expect(status).toEqual({
      cachedBytes: 31,
      full: false,
      shell: true,
      totalBytes: 41
    });
    expect(site.requested).not.toContain('/sim/s/botzin_sim.wasm');
    expect([...caches.caches.keys()]).toEqual([
      releaseCacheName('aaaaaaaaaaaaaaaa')
    ]);
    const full = await fillRelease(io, manifest, 'full');
    expect(full).toMatchObject({ cachedBytes: 41, full: true, shell: true });
    const cache = caches.caches.get(releaseCacheName(manifest.id));
    expect(
      await (await cache?.match(ORIGIN + '/sim/s/botzin_sim.wasm'))?.text()
    ).toBe('wasm-bytes');
  });

  test('refuses a file whose bytes differ from the release and never marks the cache complete', async () => {
    const caches = fakeCaches();
    const manifest = await manifestOf('bbbbbbbbbbbbbbbb', FILES, {
      shell: SHELL
    });
    const site = fakeSite({ ...FILES, '/sim/s/botzin_sim.wasm': 'wasm-bytez' });
    const result = await fillRelease(fakeIo(caches, site), manifest, 'full', {
      concurrency: 1
    });
    expect(result).toBeInstanceOf(OfflineFileError);
    expect((result as OfflineFileError).reason).toBe('release');
    expect(await releaseStatus(fakeIo(caches, site), manifest)).toMatchObject({
      full: false
    });
  });

  test('a network failure is a network error, and the next fill resumes with the missing files only', async () => {
    const caches = fakeCaches();
    const manifest = await manifestOf('cccccccccccccccc', FILES, {
      shell: SHELL
    });
    const site = fakeSite(FILES);
    site.fails.add('/sim/s/botzin_sim.wasm');
    const failed = await fillRelease(fakeIo(caches, site), manifest, 'full', {
      concurrency: 1
    });
    expect(failed).toBeInstanceOf(OfflineFileError);
    expect((failed as OfflineFileError).reason).toBe('network');
    site.fails.clear();
    site.requested.length = 0;
    const progress: number[] = [];
    const done = await fillRelease(fakeIo(caches, site), manifest, 'full', {
      /** The fake's `onProgress`. */
      onProgress: (step) => progress.push(step.doneBytes)
    });
    expect(done).toMatchObject({ full: true });
    // Only what the failed fill had not cached: the file that failed and the one queued after it.
    expect(site.requested.toSorted()).toEqual([
      '/sim/s/botzin_sim.wasm',
      '/sim/s/release.json'
    ]);
    expect(progress.at(-1)).toBe(41);
  });

  test('takes a mutable file as served, whatever its hash', async () => {
    const caches = fakeCaches();
    const manifest = await manifestOf('dddddddddddddddd', FILES, {
      mutable: MUTABLE,
      shell: SHELL
    });
    const site = fakeSite({
      ...FILES,
      '/client/channels/stable.json': '{"client":"newer"}'
    });
    expect(
      await fillRelease(fakeIo(caches, site), manifest, 'shell')
    ).toMatchObject({ shell: true });
  });

  test('copies unchanged files from an older release instead of downloading them', async () => {
    const caches = fakeCaches();
    const site = fakeSite(FILES);
    const old = await manifestOf('eeeeeeeeeeeeeeee', FILES, { shell: SHELL });
    await fillRelease(fakeIo(caches, site), old, 'full');
    const newer = await manifestOf(
      'ffffffffffffffff',
      { ...FILES, '/client/c2/index.html': '<html2>' },
      { shell: [...SHELL, '/client/c2/index.html'] }
    );
    site.files['/client/c2/index.html'] = '<html2>';
    site.requested.length = 0;
    expect(
      await fillRelease(fakeIo(caches, site), newer, 'full')
    ).toMatchObject({ full: true });
    expect(site.requested).toEqual(['/client/c2/index.html']);
  });
});

describe('releaseStatus', () => {
  test('a missing cache holds nothing, and an evicted file makes a complete cache incomplete', async () => {
    const caches = fakeCaches();
    const site = fakeSite(FILES);
    const io = fakeIo(caches, site);
    const manifest = await manifestOf('1111111111111111', FILES, {
      shell: SHELL
    });
    expect(await releaseStatus(io, manifest)).toEqual({
      cachedBytes: 0,
      full: false,
      shell: false,
      totalBytes: 41
    });
    await fillRelease(io, manifest, 'full');
    caches.caches
      .get(releaseCacheName(manifest.id))
      ?.entries.delete(ORIGIN + '/sim/s/botzin_sim.wasm');
    expect(await releaseStatus(io, manifest)).toMatchObject({
      full: false,
      shell: true
    });
  });
});

describe('pruneReleases', () => {
  test('deletes every other offline cache and nothing else', async () => {
    const caches = fakeCaches();
    await caches.open(releaseCacheName('1111111111111111'));
    await caches.open(releaseCacheName('2222222222222222'));
    await caches.open('someone-else');
    await pruneReleases({ caches }, '2222222222222222');
    expect([...caches.caches.keys()].sort()).toEqual([
      releaseCacheName('2222222222222222'),
      'someone-else'
    ]);
  });
});
