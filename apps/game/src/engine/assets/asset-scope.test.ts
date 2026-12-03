import { describe, expect, test } from 'bun:test';

import { createAssetRuntime } from './asset-runtime.ts';
import { createAssetScope } from './asset-scope.ts';

const BASE = 'https://cdn.test/assets/';

/** The sha256 field: shape only; the release tooling checks hashes. */
const HASH = 'a'.repeat(64);

/** A fake CDN holding one `dev` index and the given manifests and files; `gates` hold a URL until opened. */
const fakeCdn = (
  bundles: Readonly<
    Record<string, { deps?: readonly string[]; files: Record<string, string> }>
  >
) => {
  const documents = new Map<string, string>();
  const gates = new Map<string, Promise<void>>();
  const requests: string[] = [];
  const openers = new Map<string, () => void>();
  const index: Record<string, string> = {};

  for (const [name, bundle] of Object.entries(bundles)) {
    index[name] = `${name}/manifest.json`;

    const files: Record<
      string,
      { bytes: number; kind: 'json'; sha256: string }
    > = {};

    for (const [path, body] of Object.entries(bundle.files)) {
      files[path] = {
        bytes: new TextEncoder().encode(body).byteLength,
        kind: 'json',
        sha256: HASH
      };
      documents.set(`${BASE}dev/${name}/${path}`, body);
    }

    documents.set(
      `${BASE}dev/${name}/manifest.json`,
      JSON.stringify({
        bundle: name,
        dependencies: bundle.deps ?? [],
        files,
        roles: { data: Object.keys(files) }
      })
    );
  }

  documents.set(
    `${BASE}dev/index.json`,
    JSON.stringify({ assets: 'dev', bundles: index })
  );

  return {
    /** Holds `url` until `open(url)`. */
    close: (url: string) => {
      gates.set(
        url,
        new Promise((resolve) => {
          openers.set(url, resolve);
        })
      );
    },
    documents,
    /** The fake `fetch`. */
    fetch: async (url: string, init: { signal: AbortSignal }) => {
      requests.push(url);
      await gates.get(url);

      if (init.signal.aborted) throw new DOMException('aborted', 'AbortError');

      const body = documents.get(url);

      return body === undefined
        ? new Response('missing', { status: 404 })
        : new Response(body);
    },
    /** Releases a held URL. */
    open: (url: string) => {
      openers.get(url)?.();
    },
    requests
  };
};

/** A runtime over `cdn` with a manual grace clock. */
const runtimeOver = (cdn: ReturnType<typeof fakeCdn>) => {
  const timers: (() => void)[] = [];

  return {
    /** Runs every pending grace timer. */
    elapse: () => {
      for (const callback of timers.splice(0)) callback();
    },
    runtime: createAssetRuntime({
      base: BASE,
      fetch: cdn.fetch,
      /** Records a grace timer and returns its cancel. */
      schedule: (callback) => {
        timers.push(callback);

        return () => {
          const at = timers.indexOf(callback);

          if (at !== -1) timers.splice(at, 1);
        };
      },
      version: 'dev'
    })
  };
};

const BUNDLES = {
  'effects/common': { files: { 'fx.json': '{"fx":1}' } },
  'items/health': { files: { 'item.json': '{"item":1}' } },
  'maps/world_1': {
    deps: ['effects/common'],
    files: { 'map.json': '{"map":1}', 'sky.json': '{"sky":2}' }
  },
  'weapons/gun': { files: { 'gun.json': '{"gun":1}' } }
};

// spec: docs/specs/game/engine/asset-loading.md#the-scene-asset-scope
describe('createAssetScope', () => {
  test('only required bundles start before activation and lazy names stay unplanned', async () => {
    const cdn = fakeCdn(BUNDLES);
    const { runtime } = runtimeOver(cdn);
    const scope = createAssetScope({
      runtime,
      signal: new AbortController().signal
    });

    cdn.close(`${BASE}dev/items/health/item.json`);

    expect(
      await scope.load({
        blocking: ['maps/world_1'],
        prefetch: ['items/health']
      })
    ).toBe(undefined);

    const map = scope.get('maps/world_1');

    expect(
      map instanceof Error ? map.message : map.files.get('map.json')
    ).toEqual({ map: 1 });
    expect(scope.get('items/health')).toBeInstanceOf(Error);

    const deferred = scope.whenReady('items/health');

    expect(cdn.requests.some((url) => url.includes('items/health'))).toBe(
      false
    );
    expect((await scope.whenReady('unused')).status).toBe('unplanned');
    scope.startPrefetch();
    cdn.open(`${BASE}dev/items/health/item.json`);
    expect((await deferred).status).toBe('ready');
    expect(scope.get('items/health')).not.toBeInstanceOf(Error);
  });

  test('readiness answers for every ending, never by rejecting', async () => {
    const cdn = fakeCdn(BUNDLES);

    cdn.documents.set(
      `${BASE}dev/weapons/gun/manifest.json`,
      '{"bundle":"weapons/gun"}'
    );

    const { runtime } = runtimeOver(cdn);
    const controller = new AbortController();
    const scope = createAssetScope({ runtime, signal: controller.signal });

    cdn.close(`${BASE}dev/items/health/item.json`);
    await scope.load({
      blocking: ['maps/world_1'],
      prefetch: ['items/health', 'weapons/gun']
    });

    expect((await scope.whenReady('maps/world_1')).status).toBe('ready');
    scope.startPrefetch();
    expect((await scope.whenReady('weapons/gun')).status).toBe('failed');
    expect((await scope.whenReady('bots/never')).status).toBe('unplanned');

    const late = scope.whenReady('items/health');

    controller.abort();
    cdn.open(`${BASE}dev/items/health/item.json`);
    expect((await late).status).toBe('aborted');
  });

  test('a manifest that fails its schema fails the blocking lane', async () => {
    const cdn = fakeCdn(BUNDLES);

    cdn.documents.set(
      `${BASE}dev/maps/world_1/manifest.json`,
      JSON.stringify({ bundle: 'maps/world_1', files: {} })
    );

    const { runtime } = runtimeOver(cdn);
    const scope = createAssetScope({
      runtime,
      signal: new AbortController().signal
    });
    const outcome = await scope.load({
      blocking: ['maps/world_1'],
      prefetch: []
    });

    expect(outcome?.name).toBe('ManifestError');
  });

  test('acquireOne is released by dispose, a double releaseOne is ignored, nothing is leased after dispose', async () => {
    const cdn = fakeCdn(BUNDLES);
    const { elapse, runtime } = runtimeOver(cdn);
    const scope = createAssetScope({
      runtime,
      signal: new AbortController().signal
    });

    await scope.load({ blocking: ['maps/world_1'], prefetch: [] });
    expect((await scope.acquireOne('weapons/gun', 'high')).status).toBe(
      'ready'
    );
    expect((await scope.acquireOne('weapons/gun', 'high')).status).toBe(
      'ready'
    );
    expect(runtime.references('weapons/gun')).toBe(2);

    scope.releaseOne('weapons/gun');
    scope.releaseOne('weapons/gun');
    scope.releaseOne('weapons/gun');
    expect(runtime.references('weapons/gun')).toBe(0);
    // The planned lane's lease is not `releaseOne`'s to give back.
    scope.releaseOne('maps/world_1');
    expect(runtime.references('maps/world_1')).toBe(1);

    await scope.acquireOne('weapons/gun', 'low');
    scope.dispose();

    expect(runtime.references('maps/world_1')).toBe(0);
    expect(runtime.references('weapons/gun')).toBe(0);
    expect((await scope.acquireOne('weapons/gun', 'high')).status).toBe(
      'aborted'
    );
    expect(runtime.references('weapons/gun')).toBe(0);

    elapse();
    elapse();
    expect(runtime.cacheSize()).toBe(0);
  });

  test('the blocking lane publishes byte progress that only moves forward', async () => {
    const cdn = fakeCdn(BUNDLES);
    const { runtime } = runtimeOver(cdn);
    const progress: [number, number][] = [];
    const scope = createAssetScope({
      /** Records the published progress. */
      onProgress: (loaded, total) => progress.push([loaded, total]),
      runtime,
      signal: new AbortController().signal
    });

    await scope.load({
      blocking: ['maps/world_1', 'weapons/gun'],
      prefetch: ['items/health']
    });

    const last = progress.at(-1);

    expect(last?.[0]).toBe(last?.[1]);
    expect(last?.[1]).toBe(9 + 9 + 9);

    for (let index = 1; index < progress.length; index += 1) {
      expect(progress[index]?.[0] ?? 0).toBeGreaterThanOrEqual(
        progress[index - 1]?.[0] ?? 0
      );
    }
  });

  test('after the scope and the grace period, the bundle cache is back to its baseline', async () => {
    const cdn = fakeCdn(BUNDLES);
    const { elapse, runtime } = runtimeOver(cdn);
    const scope = createAssetScope({
      runtime,
      signal: new AbortController().signal
    });

    await scope.load({
      blocking: ['maps/world_1'],
      prefetch: ['items/health']
    });
    scope.startPrefetch();
    await scope.whenReady('items/health');
    expect(runtime.cacheSize()).toBe(3);

    scope.dispose();
    elapse();
    elapse();

    expect(runtime.cacheSize()).toBe(0);
  });

  test('an index naming another version fails every load', async () => {
    const cdn = fakeCdn(BUNDLES);

    cdn.documents.set(
      `${BASE}dev/index.json`,
      JSON.stringify({
        assets: '2026-11-17-22.4.9',
        bundles: { 'maps/x': 'm' }
      })
    );

    const { runtime } = runtimeOver(cdn);
    const scope = createAssetScope({
      runtime,
      signal: new AbortController().signal
    });

    expect(
      (await scope.load({ blocking: ['maps/world_1'], prefetch: [] }))?.message
    ).toContain('this client pins dev');
  });

  test('a lease that arrives after dispose is given straight back', async () => {
    /** Delivers the late lease; assigned when the fake runtime waits. */
    let deliver: () => void = () => undefined;
    const released: string[] = [];
    const scope = createAssetScope({
      runtime: {
        /** Ignores the abort and resolves late, as a load finishing in the same tick would. */
        acquire: async (name) => {
          await new Promise<void>((resolve) => {
            deliver = resolve;
          });

          return {
            files: new Map(),
            manifest: { bundle: name, dependencies: [], files: {}, roles: {} },
            name,
            url: name
          };
        },
        /** Records each release. */
        release: (name) => released.push(name)
      },
      signal: new AbortController().signal
    });
    const outcome = scope.acquireOne('weapons/gun', 'high');

    scope.dispose();
    deliver();

    expect((await outcome).status).toBe('aborted');
    expect(released).toEqual(['weapons/gun']);
    expect(scope.leases('weapons/gun')).toBe(0);
  });

  test('a blocking bundle whose earlier chunks went to another scope is topped up to its full size', async () => {
    const progress: [number, number][] = [];
    const scope = createAssetScope({
      /** Records the published progress. */
      onProgress: (loaded, total) => progress.push([loaded, total]),
      runtime: {
        /** Reports the manifest and only the last 3 of 9 bytes, as a load another scope started would. */
        acquire: (name, request) => {
          const manifest = {
            bundle: name,
            dependencies: [],
            files: {
              'a.json': { bytes: 9, kind: 'json' as const, sha256: HASH }
            },
            roles: { data: ['a.json'] }
          };

          request.onManifest?.(manifest);
          request.onProgress?.(3);

          return Promise.resolve({
            files: new Map(),
            manifest,
            name,
            url: name
          });
        },
        /** Nothing to record. */
        release: () => undefined
      },
      signal: new AbortController().signal
    });

    await scope.load({ blocking: ['maps/world_1'], prefetch: [] });

    expect(progress.at(-1)).toEqual([9, 9]);
  });
});
