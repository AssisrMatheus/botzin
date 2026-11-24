// The page's one offline client over the browser's real service worker, Cache Storage, Web Crypto, storage manager
// and locks. A development build (`dev` versions change under the page) never registers a worker.

import { baseValue, BUILD_RELEASE } from '../engine/versions/build-versions.ts';
import { DEV } from '../engine/versions/compatibility.ts';
import { type OfflineIo, sha256Hex } from './offline-cache.ts';
import { createOfflineClient, type OfflineClient } from './offline-client.ts';

/**
 * The URL path the site's root is served at, ending in `/`: `PUBLIC_BOTZIN_SITE_ROOT`, else `/`. The root `sw.js` and
 * `offline.json` (`tooling/pwa-stage`) live there, and the installed app starts there.
 */
// spec: docs/specs/release/offline.md#the-page
export const siteRootOf = (value: unknown) => {
  const root = baseValue(value, '/');
  return root.endsWith('/') ? root : `${root}/`;
};

/** This build's site root. */
export const SITE_ROOT = siteRootOf(import.meta.env.PUBLIC_BOTZIN_SITE_ROOT);

/** Whether this build may cache itself: a release build only (INV-RELEASE-003: a published version never changes). */
// spec: docs/specs/release/offline.md#the-page
export const OFFLINE_BUILD = BUILD_RELEASE.client !== DEV;

let client: OfflineClient | undefined;

/** Whether this page can run offline play: a release build in a secure browser page with workers and Cache Storage. */
const browserSupports = () =>
  OFFLINE_BUILD &&
  typeof window !== 'undefined' &&
  window.isSecureContext &&
  'serviceWorker' in navigator &&
  'caches' in window;

/** Cache Storage that holds nothing, for a page that cannot use the real one (the client stays `unsupported`). */
const NO_CACHES: OfflineIo['caches'] = {
  /** Deletes nothing. */
  delete: () => Promise.resolve(false),
  /** Holds no cache. */
  has: () => Promise.resolve(false),
  /** Lists no cache. */
  keys: () => Promise.resolve([]),
  /** Refuses to open a cache. */
  open: () => Promise.reject(new Error('Cache Storage is unavailable'))
};

/** The page's offline client, made on first use; on the server or in an unsupported browser it stays inert. */
export const offlineClient = () => {
  if (client !== undefined) return client;
  if (!browserSupports()) {
    client = createOfflineClient({
      enabled: false,
      io: {
        caches: NO_CACHES,
        digest: sha256Hex,
        /** The page's fetch. */
        fetch: () => Promise.reject(new Error('offline play is unsupported')),
        origin: ''
      },
      /** The browser's connection state. */
      online: () => true,
      /** Reloads the page. */
      reload: () => undefined,
      siteRoot: SITE_ROOT,
      /** Whether the page runs as the installed app. */
      standalone: () => false,
      window: {
        /** Ignores every listener. */
        addEventListener: () => undefined
      }
    });
    return client;
  }
  client = createOfflineClient({
    enabled: true,
    io: {
      caches,
      digest: sha256Hex,
      /** The page's fetch. */
      fetch: (url, init) => fetch(url, init),
      origin: window.location.origin
    },
    locks: navigator.locks,
    /** The browser's connection state. */
    online: () => navigator.onLine,
    /** Reloads the page. */
    reload: () => {
      window.location.reload();
    },
    serviceWorker: navigator.serviceWorker,
    siteRoot: SITE_ROOT,
    /** Whether the page runs as the installed app. */
    standalone: () =>
      window.matchMedia('(display-mode: standalone)').matches ||
      window.matchMedia('(display-mode: fullscreen)').matches,
    storage: navigator.storage,
    window
  });
  return client;
};
