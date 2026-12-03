// The offline service worker. The site's root `sw.js` (written by `tooling/pwa-stage` for each release) sets
// `self.BOTZIN_OFFLINE` to the release id and the manifest's URL, then loads this file from the client build. It
// precaches the release's shell at install, serves the release from its cache, deletes other releases' caches when it
// activates, and waits for the page's word before replacing a running release. Bundled by `build/integration.ts`
// into `<client base>/<client>/pwa-sw.js`.

import type { OfflineManifest } from './offline-manifest.ts';

import {
  fetchVerified,
  fillRelease,
  OfflineFileError,
  type OfflineIo,
  pruneReleases,
  releaseCacheName,
  sha256Hex,
  storedManifest
} from './offline-cache.ts';
import {
  parseOfflineManifest,
  serializeOfflineManifest
} from './offline-manifest.ts';
import { OFFLINE_MESSAGE, type WorkerMessage } from './protocol.ts';
import {
  indexRelease,
  type ReleaseIndex,
  routeRequest
} from './worker-routes.ts';

/** An event the worker may keep alive with a promise. */
type ExtendableEvent = Event & {
  readonly waitUntil: (promise: Promise<unknown>) => void;
};

/** A fetch the worker may answer. */
type FetchEvent = ExtendableEvent & {
  readonly request: Request;
  readonly respondWith: (response: Promise<Response> | Response) => void;
};

/** A message from a page. */
type MessageEvent = ExtendableEvent & { readonly data: unknown };

/** The part of the worker's global scope this file uses (the DOM library has no worker types). */
type WorkerScope = {
  readonly addEventListener: {
    (
      type: 'activate' | 'install',
      listener: (event: ExtendableEvent) => void
    ): void;
    (type: 'fetch', listener: (event: FetchEvent) => void): void;
    (type: 'message', listener: (event: MessageEvent) => void): void;
  };
  readonly BOTZIN_OFFLINE?: {
    readonly contentBase?: unknown;
    readonly id?: unknown;
    readonly manifest?: unknown;
  };
  readonly clients: {
    readonly claim: () => Promise<void>;
    readonly matchAll: (options: {
      readonly includeUncontrolled: boolean;
      readonly type: 'window';
    }) => Promise<
      readonly { readonly postMessage: (message: WorkerMessage) => void }[]
    >;
  };
  readonly location: Location;
  readonly skipWaiting: () => Promise<void>;
};

const scope = globalThis as unknown as WorkerScope;
const config = scope.BOTZIN_OFFLINE;
const releaseId = typeof config?.id === 'string' ? config.id : '';
const manifestUrl = new URL(
  typeof config?.manifest === 'string' ? config.manifest : '/offline.json',
  scope.location.href
);
const io: OfflineIo = {
  caches,
  digest: sha256Hex,
  /** The page's fetch. */
  fetch: (url, init) => fetch(url, init),
  origin: scope.location.origin
};

/** Tells every page of the site something happened. */
const tell = async (message: WorkerMessage) => {
  const pages = await scope.clients.matchAll({
    includeUncontrolled: true,
    type: 'window'
  });
  for (const page of pages) page.postMessage(message);
};

/**
 * The release this worker serves: the copy in its cache when there is one (so the worker restarts offline), else the
 * network's, which must be the release the root `sw.js` named.
 */
const loadManifest = async (): Promise<OfflineManifest> => {
  const name = releaseCacheName(releaseId);
  if (await caches.has(name)) {
    const stored = await storedManifest(io, await caches.open(name));
    if (stored?.id === releaseId) return stored;
  }
  const response = await fetch(manifestUrl, { cache: 'no-cache' });
  if (!response.ok)
    throw new Error(`${manifestUrl.pathname}: HTTP ${String(response.status)}`);
  const manifest = parseOfflineManifest(await response.json());
  if (manifest instanceof Error) throw manifest;
  if (manifest.id !== releaseId)
    throw new Error(
      `${manifestUrl.pathname} names release ${manifest.id}, the worker ${releaseId}`
    );
  return manifest;
};

let release:
  Promise<{ index: ReleaseIndex; manifest: OfflineManifest }> | undefined;

/** The release and its routing index, loaded once per worker start (again after a failure). */
const current = () => {
  release ??= loadManifest().then(
    (manifest) => ({
      index: indexRelease(manifest, manifestUrl.pathname),
      manifest
    }),
    (error: unknown) => {
      release = undefined;
      throw error;
    }
  );
  return release;
};

// spec: docs/specs/release/offline.md#the-worker
scope.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const { manifest } = await current();
      const filled = await fillRelease(io, manifest, 'shell');
      // A failed shell keeps the old release's worker and caches: nothing half-installed is served.
      if (filled instanceof OfflineFileError) throw filled;
    })()
  );
});

scope.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      await pruneReleases(io, releaseId);
      await scope.clients.claim();
      await tell({ id: releaseId, type: OFFLINE_MESSAGE.activated });
    })()
  );
});

scope.addEventListener('message', (event) => {
  const data = event.data;
  if (
    typeof data === 'object' &&
    data !== null &&
    'type' in data &&
    data.type === OFFLINE_MESSAGE.activate
  )
    event.waitUntil(scope.skipWaiting());
});

/** The cached copy of a release file, or undefined. */
const cached = async (url: string) =>
  (await caches.open(releaseCacheName(releaseId))).match(url);

/** Answers a request the route gave to the release. */
const answer = async (event: FetchEvent): Promise<Response> => {
  const { index, manifest } = await current();
  const route = routeRequest(
    index,
    {
      method: event.request.method,
      mode: event.request.mode,
      ranged: event.request.headers.has('range'),
      url: event.request.url
    },
    io.origin
  );
  switch (route.kind) {
    case 'entry': {
      try {
        return await fetch(event.request, { cache: 'no-store' });
      } catch {
        if (route.offlineUrl) return Response.redirect(route.offlineUrl);
        return (
          (await cached(new URL(route.file.url, io.origin).href)) ??
          Response.error()
        );
      }
    }
    case 'page': {
      return (
        (await cached(new URL(route.file.url, io.origin).href)) ??
        fetch(event.request)
      );
    }
    case 'manifest': {
      return new Response(serializeOfflineManifest(manifest), {
        headers: {
          'cache-control': 'no-store',
          'content-type': 'application/json'
        }
      });
    }
    case 'mutable': {
      try {
        const response = await fetch(event.request);
        if (response.ok) {
          const cache = await caches.open(releaseCacheName(releaseId));
          await cache.put(
            new URL(route.file.url, io.origin).href,
            response.clone()
          );
        }
        return response;
      } catch (error) {
        const copy = await cached(new URL(route.file.url, io.origin).href);
        if (copy === undefined) throw error;
        return copy;
      }
    }
    case 'network': {
      return fetch(event.request);
    }
    case 'release': {
      const url = new URL(route.file.url, io.origin).href;
      const copy = await cached(url);
      if (copy !== undefined) return copy;
      const response = await fetchVerified(io, route.file);
      if (response instanceof OfflineFileError) {
        if (response.reason === 'network') return Response.error();
        // The site serves another release than this worker's: say so, never hand the page a file of another release.
        await tell({
          id: releaseId,
          reason: response.message,
          type: OFFLINE_MESSAGE.releaseChanged
        });
        return new Response(response.message, {
          status: 503,
          statusText: 'Release changed'
        });
      }
      const cache = await caches.open(releaseCacheName(releaseId));
      await cache.put(url, response.clone());
      return response;
    }
  }
};

scope.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (
    new URL(request.url).origin !== io.origin &&
    !(
      typeof config?.contentBase === 'string' &&
      request.url.startsWith(config.contentBase + '/')
    )
  )
    return;
  event.respondWith(answer(event).catch(() => fetch(request)));
});
