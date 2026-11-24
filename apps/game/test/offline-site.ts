// Fakes of the browser's Cache Storage and of a static site, for the offline tests.

import type {
  CacheLike,
  CacheStorageLike,
  OfflineIo
} from '../src/pwa/offline-cache.ts';
import type { OfflineManifest } from '../src/pwa/offline-manifest.ts';

import { sha256Hex } from '../src/pwa/offline-cache.ts';

/** One stored response. */
type Stored = { readonly body: ArrayBuffer; readonly type: null | string };

/** A cache in memory, keyed by absolute URL. */
export const fakeCache = () => {
  const entries = new Map<string, Stored>();
  const cache: CacheLike & { readonly entries: Map<string, Stored> } = {
    entries,
    /** The fake's `keys`. */
    keys: () =>
      Promise.resolve([...entries.keys()].map((url) => new Request(url))),
    /** The fake's `match`. */
    match: (request: RequestInfo | URL) => {
      const url = request instanceof Request ? request.url : String(request);
      const stored = entries.get(url);
      return Promise.resolve(
        stored === undefined
          ? undefined
          : new Response(stored.body.slice(0), {
              headers:
                stored.type === null ? {} : { 'content-type': stored.type }
            })
      );
    },
    /** The fake's `put`. */
    put: async (request: RequestInfo | URL, response: Response) => {
      const url = request instanceof Request ? request.url : String(request);
      entries.set(url, {
        body: await response.arrayBuffer(),
        type: response.headers.get('content-type')
      });
    }
  };
  return cache;
};

/** A fake cache as the fakes make it. */
export type FakeCache = ReturnType<typeof fakeCache>;

/** Cache Storage in memory. */
export const fakeCaches = () => {
  const caches = new Map<string, FakeCache>();
  const storage: CacheStorageLike & {
    readonly caches: Map<string, FakeCache>;
  } = {
    caches,
    /** The fake's `delete`. */
    delete: (name) => Promise.resolve(caches.delete(name)),
    /** The fake's `has`. */
    has: (name) => Promise.resolve(caches.has(name)),
    /** The fake's `keys`. */
    keys: () => Promise.resolve([...caches.keys()]),
    /** The fake's `open`. */
    open: (name) => {
      let cache = caches.get(name);
      if (cache === undefined) {
        cache = fakeCache();
        caches.set(name, cache);
      }
      return Promise.resolve(cache);
    }
  };
  return storage;
};

/** The site's origin in the tests. */
export const ORIGIN = 'https://botzin.test';

/** A static site: URL path to body; `fails` paths reject as a network error. */
export const fakeSite = (served: Record<string, string>) => {
  const files = { ...served };
  const requested: string[] = [];
  const fails = new Set<string>();
  /** The fake's `fetch`. */
  const fetch = (url: string) => {
    const path = new URL(url).pathname;
    requested.push(path);
    if (fails.has(path))
      return Promise.reject(new TypeError('Failed to fetch'));
    const body = files[path];
    return Promise.resolve(
      body === undefined
        ? new Response('not found', { status: 404 })
        : new Response(body, { headers: { 'content-type': 'text/plain' } })
    );
  };
  return { fails, fetch, files, requested };
};

/** The offline I/O over a fake storage and site. */
export const fakeIo = (
  caches: CacheStorageLike,
  site: ReturnType<typeof fakeSite>
): OfflineIo => ({
  caches,
  digest: sha256Hex,
  fetch: site.fetch,
  origin: ORIGIN
});

/** The SHA-256 of a text. */
const shaOf = (text: string) =>
  sha256Hex(new TextEncoder().encode(text).buffer);

/** A manifest listing `files` (path → body), the shell ones and the mutable ones as named. */
export const manifestOf = async (
  id: string,
  files: Record<string, string>,
  options: {
    readonly mutable?: readonly string[];
    readonly shell?: readonly string[];
  } = {}
): Promise<OfflineManifest> => ({
  assets: '2026-11-20-8.0.0',
  client: '2026-11-24-10.0.0',
  files: await Promise.all(
    Object.entries(files).map(async ([url, body]) => ({
      bytes: new TextEncoder().encode(body).byteLength,
      mutable: options.mutable?.includes(url) ?? false,
      sha256: await shaOf(body),
      shell: options.shell?.includes(url) ?? false,
      url
    }))
  ),
  id,
  navigation: {},
  sim: '2026-11-24-9.0.0',
  worker: '/client/2026-11-24-10.0.0/pwa-sw.js'
});
