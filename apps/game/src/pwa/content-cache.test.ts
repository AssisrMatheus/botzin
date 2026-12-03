// spec: docs/specs/release/offline.md#caches
import { expect, test } from 'bun:test';

import {
  fakeCaches,
  fakeIo,
  fakeSite,
  manifestOf,
  ORIGIN
} from '../../test/offline-site.ts';
import {
  activateRelease,
  cachedFile,
  contentCacheName,
  fileStore,
  fillRelease,
  migrateLegacyContent,
  offlineDownloadRequested,
  releaseCacheName,
  releaseStatus,
  requestOfflineDownload,
  sha256Hex
} from './offline-cache.ts';
import {
  type OfflineFile,
  serializeOfflineManifest
} from './offline-manifest.ts';

const base = 'https://cdn.test';
const path = '/assets/v1/game/';
const png = path + 'files/font.png';
const mesh = path + 'files/model.glb';
const optional = path + 'files/material-maps/xyz/n.ktx2';
const shell = '/client/start.html';
const files = {
  [mesh]: 'mesh',
  [path + 'manifest.json']: '{}',
  [png]: 'pixels',
  [shell]: 'html'
};
/** The local release manifest and the CORS CDN share the original absolute key. */
const snapshot = async (id: string) => {
  const parsed = await manifestOf(id, files, {
    shell: [shell, path + 'manifest.json']
  });
  return {
    ...parsed,
    assets: 'v1',
    contentBase: base,
    files: parsed.files.map((f) => ({
      ...f,
      url: f.url === shell ? shell : base + f.url
    }))
  };
};
/** Computes the same material descriptor as the pinned game catalog. */
const normalFile = async (): Promise<OfflineFile> => ({
  bytes: 6,
  mutable: false,
  sha256: await sha256Hex(new TextEncoder().encode('normal').buffer),
  shell: false,
  url: base + optional
});

test('a partial legacy install and a previously requested normal survive an upgrade without contacting the CDN', async () => {
  const io = fakeIo(fakeCaches(), fakeSite(files));
  const a = await snapshot('aaaaaaaaaaaaaaaa');
  const b = await snapshot('bbbbbbbbbbbbbbbb');
  const old = await io.caches.open(releaseCacheName(a.id));
  await old.put(
    ORIGIN + '/__botzin-offline/manifest.json',
    new Response(serializeOfflineManifest(a))
  );
  await old.put(base + png, new Response('pixels'));
  await old.put(base + mesh, new Response('bad!'));
  await old.put(base + optional, new Response('normal'));
  const site = fakeSite(files);
  const next = fakeIo(io.caches, site);
  await fillRelease(next, b, 'shell');
  site.requested.length = 0;
  await activateRelease(next, b);
  const migrated = await fileStore(next, b, await normalFile());
  expect(await (await migrated.cache.match(migrated.key))?.text()).toBe(
    'normal'
  );
  for (const file of b.files.filter(
    (f) => f.url === base + png || f.url === base + mesh
  )) {
    const { cache, key } = await fileStore(next, b, file);
    const hit = await cache.match(key);
    expect(await hit?.text()).toBe(
      file.url === base + png ? 'pixels' : undefined
    );
  }
  expect(site.requested).toEqual([]);
  expect(await releaseStatus(next, b)).toMatchObject({
    full: false,
    shell: true
  });
  expect(await offlineDownloadRequested(next, b.id)).toBe(false);
  expect(await next.caches.has(releaseCacheName(a.id))).toBe(false);
});

test('successive clients remain fully installed offline with the same shared files and hashes', async () => {
  const site = fakeSite(files),
    io = fakeIo(fakeCaches(), site);
  const a = await snapshot('aaaaaaaaaaaaaaaa'),
    b = await snapshot('bbbbbbbbbbbbbbbb');
  await requestOfflineDownload(io, a.id);
  await fillRelease(io, a, 'full');
  const n = await normalFile();
  const stored = await fileStore(io, a, n);
  await stored.cache.put(stored.key, new Response('normal'));
  site.requested.length = 0;
  for (const path of Object.keys(files)) site.fails.add(path);
  await fillRelease(io, b, 'shell');
  await activateRelease(io, b);
  expect(await offlineDownloadRequested(io, b.id)).toBe(true);
  expect(await releaseStatus(io, b)).toMatchObject({ full: true, shell: true });
  expect(await fillRelease(io, b, 'full')).toMatchObject({ full: true });
  const shared = await fileStore(io, b, n);
  expect(await (await shared.cache.match(shared.key))?.text()).toBe('normal');
  const changed = await fileStore(io, b, { ...n, sha256: '0'.repeat(64) });
  expect(await changed.cache.match(changed.key)).toBeUndefined();
  expect(site.requested).toEqual([]);
});

test('another version or CDN origin cannot serve a previous version’s cached bytes', async () => {
  const io = fakeIo(fakeCaches(), fakeSite(files));
  const a = await snapshot('aaaaaaaaaaaaaaaa');
  await requestOfflineDownload(io, a.id);
  await fillRelease(io, a, 'full');
  const n = await normalFile();
  const old = await fileStore(io, a, n);
  await old.cache.put(old.key, new Response('normal'));
  for (const [assets, contentBase] of [
    ['v2', base],
    ['v1', 'https://other.test']
  ] as const) {
    const b = { ...a, assets, contentBase, id: 'bbbbbbbbbbbbbbbb' };
    const now = await fileStore(io, b, {
      ...n,
      url: contentBase + optional.replace('v1', assets)
    });
    expect(await now.cache.match(now.key)).toBeUndefined();
  }
  const b = { ...a, assets: 'v2', id: 'bbbbbbbbbbbbbbbb' };
  await activateRelease(io, b);
  expect(await io.caches.has(contentCacheName(io, a))).toBe(false);
  expect(await offlineDownloadRequested(io, b.id)).toBe(true);
});

test('an old tab that loads a map after installation supplies its verified bytes before activation', async () => {
  const site = fakeSite(files);
  const io = fakeIo(fakeCaches(), site);
  const next = await snapshot('bbbbbbbbbbbbbbbb'),
    prior = await snapshot('aaaaaaaaaaaaaaaa');
  const legacy = await io.caches.open(releaseCacheName(prior.id));
  await legacy.put(
    ORIGIN + '/__botzin-offline/manifest.json',
    new Response(serializeOfflineManifest(prior))
  );
  await migrateLegacyContent(io, next);
  await fillRelease(io, next, 'shell');
  const map = await normalFile();
  await legacy.put(map.url, new Response('damage'));
  expect(await cachedFile(io, next, map)).toBeUndefined();
  await legacy.put(map.url, new Response('normal'));
  site.requested.length = 0;
  expect(await (await cachedFile(io, next, map))?.text()).toBe('normal');
  await activateRelease(io, next);
  expect(await (await cachedFile(io, next, map))?.text()).toBe('normal');
  expect(site.requested).toEqual([]);
});
