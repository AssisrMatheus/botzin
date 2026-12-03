// spec: docs/specs/release/offline.md#the-page
import { describe, expect, test } from 'bun:test';

import type { OfflineManifest } from './offline-manifest.ts';

import {
  fakeCaches,
  fakeIo,
  fakeSite,
  manifestOf
} from '../../test/offline-site.ts';
import { fillRelease, type OfflineIo } from './offline-cache.ts';
import {
  createOfflineClient,
  type OfflinePlatform,
  phaseOfStatus
} from './offline-client.ts';
import { OFFLINE_MESSAGE } from './protocol.ts';

const FILES = {
  '/client/c/index.html': '<html>',
  '/sim/2026-11-24-9.0.0/maps/world_1/terrain.ter': 'terrain'
};

/** A page with a fake worker container, events and storage, over a site that serves `offline.json`. */
const page = async (
  options: {
    online?: boolean;
    quota?: number;
    /** What the worker does before it is ready (a first visit fills the shell then). */
    ready?: (io: OfflineIo, manifest: OfflineManifest) => Promise<unknown>;
    register?: () => Promise<unknown>;
  } = {}
) => {
  const manifest: OfflineManifest = {
    ...(await manifestOf('0123456789abcdef', FILES, {
      shell: ['/client/c/index.html']
    })),
    navigation: { '/': '/client/c/index.html' }
  };
  const site = fakeSite({
    ...FILES,
    '/offline.json': JSON.stringify({
      ...manifest,
      files: manifest.files.map(({ mutable, shell, ...file }) => ({
        ...file,
        ...(mutable ? { mutable } : {}),
        ...(shell ? { shell } : {})
      })),
      format: 1
    })
  });
  const caches = fakeCaches();
  const io = fakeIo(caches, site);
  const handlers = new Map<string, ((event: Event) => void)[]>();
  /** The fake's `on`. */
  const on = (type: string, listener: (event: Event) => void) => {
    handlers.set(type, [...(handlers.get(type) ?? []), listener]);
  };
  /** The fake's `emit`. */
  const emit = (type: string, event: Event) => {
    for (const listener of handlers.get(type) ?? []) listener(event);
  };
  const posted: unknown[] = [];
  const registered: { scope?: string; url: string }[] = [];
  let reloaded = 0;
  const registration = {
    /** The fake's `addEventListener`. */
    addEventListener: () => undefined,
    installing: null,
    /** The fake's `update`. */
    update: () => Promise.resolve(),
    waiting: {
      /** Records what the page posts. */
      postMessage: (message: unknown) => posted.push(message)
    }
  };
  const platform: OfflinePlatform = {
    enabled: true,
    io,
    /** The fake's `online`. */
    online: () => options.online ?? true,
    /** The fake's `reload`. */
    reload: () => {
      reloaded += 1;
    },
    serviceWorker: {
      addEventListener: ((type: string, listener: (event: Event) => void) => {
        on(`sw:${type}`, listener);
      }) as ServiceWorkerContainer['addEventListener'],
      controller: {} as ServiceWorker,
      /** Resolves once the worker is active. */
      get ready() {
        return (options.ready?.(io, manifest) ?? Promise.resolve()).then(
          () => ({}) as ServiceWorkerRegistration
        );
      },
      register: ((url: string, init?: RegistrationOptions) => {
        registered.push({ scope: init?.scope, url });
        return (options.register?.() ?? Promise.resolve()).then(
          () => registration
        );
      }) as unknown as ServiceWorkerContainer['register'],
      /** Starts nothing. */
      startMessages: () => undefined
    },
    siteRoot: '/',
    storage: {
      /** The fake's `estimate`. */
      estimate: () => Promise.resolve({ quota: options.quota ?? 1e9, usage: 0 })
    },
    window: {
      addEventListener: ((type: string, listener: (event: Event) => void) => {
        on(type, listener);
      }) as Window['addEventListener']
    }
  };
  return {
    caches,
    client: createOfflineClient(platform),
    emit,
    io,
    manifest,
    platform,
    posted,
    registered,
    /** The fake's `reloads`. */
    reloads: () => reloaded,
    site
  };
};

describe('createOfflineClient', () => {
  test('a development build stays unsupported and registers nothing', async () => {
    const { client, registered } = await page();
    const dev = createOfflineClient({
      ...({} as OfflinePlatform),
      enabled: false,
      /** The fake's `online`. */
      online: () => true
    });
    await dev.start();
    expect(dev.state().phase).toBe('unsupported');
    expect(registered).toEqual([]);
    expect(client.state().phase).toBe('preparing');
  });

  test('registers the root worker over the whole site and reads its release', async () => {
    const { caches, client, io, manifest, registered } = await page();
    await fillRelease(io, manifest, 'shell');
    await client.start();
    expect(registered).toEqual([{ scope: '/', url: '/sw.js' }]);
    expect(client.state()).toMatchObject({
      phase: 'shell',
      release: {
        id: manifest.id,
        maps: ['world_1'],
        sim: manifest.sim,
        totalBytes: 13
      }
    });
    expect(caches.caches.size).toBe(1);
  });

  test('a first visit reads the cache again once the worker has filled the shell', async () => {
    const { client } = await page({
      /** Part of the test. */
      ready: (io, manifest) => fillRelease(io, manifest, 'shell')
    });
    await client.start();
    expect(client.state().phase).toBe('shell');
  });

  test('a site without the worker is unavailable', async () => {
    const { client } = await page({
      /** The fake's `register`. */
      register: () => Promise.reject(new Error('404'))
    });
    await client.start();
    expect(client.state().phase).toBe('unavailable');
  });

  test('downloads the release with progress, then is ready', async () => {
    const { client, io, manifest } = await page();
    await fillRelease(io, manifest, 'shell');
    const seen: number[] = [];
    client.subscribe((state) => {
      if (state.progress) seen.push(state.progress.doneBytes);
    });
    await client.start();
    await client.download();
    expect(client.state().phase).toBe('ready');
    expect(seen.at(-1)).toBe(13);
  });

  test('refuses a download the storage quota cannot hold', async () => {
    const { client } = await page({ quota: 1000 });
    await client.start();
    await client.download();
    expect(client.state().phase).toBe('failed');
    expect(client.state().error).toContain('needs 13');
  });

  test('a fresh online visit and reconnect leave every non-shell file on demand', async () => {
    const { client, emit, io, manifest, site } = await page();
    await fillRelease(io, manifest, 'shell');
    await client.start();
    emit('online', new Event('online'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(client.state().phase).toBe('shell');
    expect(site.requested).toEqual(['/client/c/index.html', '/offline.json']);
  });

  test('a requested download resumes across a page reload and reconnect', async () => {
    const { client, emit, io, manifest, platform, site } = await page();
    await fillRelease(io, manifest, 'shell');
    await client.start();
    const terrain = '/sim/2026-11-24-9.0.0/maps/world_1/terrain.ter';
    site.fails.add(terrain);
    await client.download();
    expect(client.state().phase).toBe('failed');
    const reopened = createOfflineClient({
      ...platform,
      /** The new page opens while disconnected. */
      online: () => false
    });
    await reopened.start();
    const ready = Promise.withResolvers<boolean>();
    reopened.subscribe((state) => {
      if (state.phase === 'ready') ready.resolve(true);
    });
    site.fails.clear();
    emit('online', new Event('online'));
    await ready.promise;
  });

  test('a fully cached release skips the download even when space is tight', async () => {
    const { client, io, manifest } = await page({ quota: 1 });
    await fillRelease(io, manifest, 'full');
    await client.start();
    expect(client.state().phase).toBe('ready');
  });

  test('a newer release takes over only when the player applies it, then the page reloads', async () => {
    const { client, emit, posted, reloads } = await page();
    await client.start();
    expect(client.state().updateReady).toBe(true);
    client.applyUpdate();
    expect(posted).toEqual([{ type: OFFLINE_MESSAGE.activate }]);
    emit('sw:controllerchange', new Event('controllerchange'));
    expect(reloads()).toBe(1);
  });
});

test('the phase follows what the cache holds', () => {
  const base = { cachedBytes: 0, totalBytes: 1 };
  expect(phaseOfStatus({ ...base, full: true, shell: true })).toBe('ready');
  expect(phaseOfStatus({ ...base, full: false, shell: true })).toBe('shell');
  expect(phaseOfStatus({ ...base, full: false, shell: false })).toBe(
    'preparing'
  );
});
