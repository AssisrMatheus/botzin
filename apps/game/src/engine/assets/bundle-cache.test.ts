import { describe, expect, test } from 'bun:test';

import type { BundleManifest } from './manifest.ts';

import {
  type BundleCacheOptions,
  createBundleCache,
  type LoadedBundle
} from './bundle-cache.ts';
import { isAbortError } from './fetch-queue.ts';

const HASH = '0'.repeat(64);

/** A manifest for `name` with one file and the given dependencies. */
const manifestOf = (
  name: string,
  dependencies: readonly string[] = []
): BundleManifest => ({
  bundle: name,
  dependencies,
  files: { 'a.json': { bytes: 2, kind: 'json', sha256: HASH } },
  roles: { data: ['a.json'] }
});

/** A manual clock for the grace period. */
const manualTimers = () => {
  const timers: { callback: () => void; live: boolean; ms: number }[] = [];

  return {
    /** Runs every live timer. */
    elapse: () => {
      for (const timer of timers.splice(0)) {
        if (timer.live) timer.callback();
      }
    },
    /** Live timers. */
    pending: () => timers.filter((timer) => timer.live).length,
    /** The injected scheduler. */
    schedule: (callback: () => void, ms: number) => {
      const timer = { callback, live: true, ms };

      timers.push(timer);

      return () => {
        timer.live = false;
      };
    }
  };
};

/** A cache over fake loaders; `dependencies` and `failures` script the bundles. */
const cacheBed = (
  dependencies: Readonly<Record<string, readonly string[]>> = {},
  failures: ReadonlySet<string> = new Set()
) => {
  const loads: string[] = [];
  const disposed: string[] = [];
  const timers = manualTimers();
  const options: BundleCacheOptions = {
    /** Records the disposed bundle. */
    dispose: (bundle) => disposed.push(bundle.name),
    /** Loads nothing: a bundle with no files, or a scripted failure. */
    loadFiles: (url, manifest): Promise<LoadedBundle> => {
      if (failures.has(manifest.bundle))
        return Promise.reject(new Error(`broken ${manifest.bundle}`));

      return Promise.resolve({
        files: new Map(),
        manifest,
        name: manifest.bundle,
        url
      });
    },
    /** Returns the scripted manifest and logs the load. */
    loadManifest: (url, name) => {
      loads.push(name);

      return Promise.resolve(manifestOf(name, dependencies[name] ?? []));
    },
    /** A manifest URL per name; one name is unknown. */
    resolve: (name) =>
      name === 'nope/none'
        ? new Error('unknown')
        : `https://cdn.test/${name}/manifest.json`,
    schedule: timers.schedule
  };

  return { cache: createBundleCache(options), disposed, loads, timers };
};

/** Lets every pending promise callback run. */
const settle = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

/** The error a promise rejects with, or undefined when it resolves. */
const failureOf = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => undefined,
    (error: unknown) => error
  );

// spec: docs/specs/game/engine/asset-loading.md#the-asset-runtime
describe('createBundleCache', () => {
  test('loads once and counts references', async () => {
    const { cache, loads } = cacheBed();

    await cache.acquire('maps/one', { priority: 'high' });
    await cache.acquire('maps/one', { priority: 'low' });

    expect(loads).toEqual(['maps/one']);
    expect(cache.references('maps/one')).toBe(2);
  });

  test('a bundle holds one reference on each dependency and releases them with it', async () => {
    const { cache, disposed, timers } = cacheBed({
      'weapons/gun': ['effects/common']
    });

    await cache.acquire('weapons/gun', { priority: 'high' });

    expect(cache.references('effects/common')).toBe(1);
    expect(cache.size()).toBe(2);

    cache.release('weapons/gun');
    timers.elapse();

    expect(disposed).toContain('weapons/gun');
    expect(cache.references('effects/common')).toBe(0);
    timers.elapse();
    expect(cache.size()).toBe(0);
  });

  test('evicts after the grace period, and a new acquire during it cancels the eviction', async () => {
    const { cache, loads, timers } = cacheBed();

    await cache.acquire('maps/one', { priority: 'high' });
    cache.release('maps/one');

    expect(timers.pending()).toBe(1);
    expect(cache.size()).toBe(1);

    await cache.acquire('maps/one', { priority: 'high' });

    expect(timers.pending()).toBe(0);
    timers.elapse();
    expect(cache.size()).toBe(1);
    expect(loads).toEqual(['maps/one']);

    cache.release('maps/one');
    timers.elapse();

    expect(cache.size()).toBe(0);
  });

  test('a failed load leaves no entry and releases the dependencies it acquired', async () => {
    const { cache, timers } = cacheBed(
      { 'weapons/gun': ['effects/common'] },
      new Set(['weapons/gun'])
    );

    expect(
      String(
        await failureOf(cache.acquire('weapons/gun', { priority: 'high' }))
      )
    ).toContain('broken weapons/gun');

    expect(cache.references('weapons/gun')).toBe(0);
    expect(cache.references('effects/common')).toBe(0);
    timers.elapse();
    expect(cache.size()).toBe(0);
  });

  test('an unknown name is an error and leaves nothing', async () => {
    const { cache } = cacheBed();

    expect(
      String(await failureOf(cache.acquire('nope/none', { priority: 'high' })))
    ).toContain('unknown');
    expect(cache.size()).toBe(0);
  });

  test('the last caller aborting a load aborts it and leaves no entry', async () => {
    const { cache } = cacheBed();
    const controller = new AbortController();
    const pending = cache.acquire('maps/one', {
      priority: 'high',
      signal: controller.signal
    });

    controller.abort();

    expect(await pending.catch((error: unknown) => isAbortError(error))).toBe(
      true
    );
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(cache.size()).toBe(0);
  });

  test('reports the manifest to a caller at once when it is already known', async () => {
    const { cache } = cacheBed();
    const seen: string[] = [];

    await cache.acquire('maps/one', {
      /** Records the manifest name it was told about. */ onManifest: (
        manifest
      ) => seen.push(manifest.bundle),
      priority: 'high'
    });
    await cache.acquire('maps/one', {
      /** Records the manifest name it was told about. */ onManifest: (
        manifest
      ) => seen.push(manifest.bundle),
      priority: 'high'
    });

    expect(seen).toEqual(['maps/one', 'maps/one']);
  });

  test('dispose releases everything and refuses later acquisitions', async () => {
    const { cache, disposed } = cacheBed();

    await cache.acquire('maps/one', { priority: 'high' });
    cache.dispose();

    expect(cache.size()).toBe(0);
    expect(disposed).toEqual(['maps/one']);
    expect(
      await cache
        .acquire('maps/one', { priority: 'high' })
        .catch((error: unknown) => isAbortError(error))
    ).toBe(true);
  });

  test('an acquisition after the last caller aborted starts a fresh load, even mid-decode', async () => {
    /** Lets the first load's files finish; assigned when it waits. */
    let releaseFiles: () => void = () => undefined;
    let loadsStarted = 0;
    const freed: string[] = [];
    const cache = createBundleCache({
      /** Records a bundle freed after nobody wanted it. */
      dispose: (bundle) => freed.push(bundle.name),
      /** The first load waits (a decode still running); later ones finish at once. */
      loadFiles: async (url, manifest) => {
        loadsStarted += 1;

        if (loadsStarted === 1) {
          await new Promise<void>((resolve) => {
            releaseFiles = resolve;
          });
        }

        return { files: new Map(), manifest, name: manifest.bundle, url };
      },
      /** One manifest per name. */
      loadManifest: (_url, name) => Promise.resolve(manifestOf(name)),
      /** A manifest URL per name. */
      resolve: (name) => `https://cdn.test/${name}/manifest.json`,
      schedule: manualTimers().schedule
    });
    const first = new AbortController();
    const aborted = cache.acquire('maps/one', {
      priority: 'high',
      signal: first.signal
    });

    await settle();
    first.abort();

    const rejoined = cache.acquire('maps/one', { priority: 'high' });

    releaseFiles();

    expect(await aborted.catch((error: unknown) => isAbortError(error))).toBe(
      true
    );
    expect((await rejoined).name).toBe('maps/one');
    expect(cache.references('maps/one')).toBe(1);
    expect(loadsStarted).toBe(2);
    await settle();
    expect(freed).toEqual(['maps/one']);
  });

  test('a dependency that settles after its dependant failed is given back', async () => {
    /** Lets the slow dependency finish; assigned when it waits. */
    let releaseSlow: () => void = () => undefined;
    const timers = manualTimers();
    const cache = createBundleCache({
      /** The slow dependency's files wait; the broken one fails. */
      loadFiles: async (url, manifest) => {
        if (manifest.bundle === 'effects/broken')
          throw new Error('broken effects/broken');

        if (manifest.bundle === 'effects/slow') {
          await new Promise<void>((resolve) => {
            releaseSlow = resolve;
          });
        }

        return { files: new Map(), manifest, name: manifest.bundle, url };
      },
      /** The gun depends on a slow and a broken bundle. */
      loadManifest: (_url, name) =>
        Promise.resolve(
          manifestOf(
            name,
            name === 'weapons/gun' ? ['effects/slow', 'effects/broken'] : []
          )
        ),
      /** A manifest URL per name. */
      resolve: (name) => `https://cdn.test/${name}/manifest.json`,
      schedule: timers.schedule
    });

    expect(
      String(
        await failureOf(cache.acquire('weapons/gun', { priority: 'high' }))
      )
    ).toContain('broken');

    releaseSlow();
    await settle();

    expect(cache.references('effects/slow')).toBe(0);
    timers.elapse();
    expect(cache.size()).toBe(0);
  });
});
