// How the offline worker answers a request, decided from the release's manifest alone. Pure: the worker
// (`sw.ts`) does the cache and network reads the route names.

import type { OfflineFile, OfflineManifest } from './offline-manifest.ts';

/** The release's files by URL path, and its pages by the paths a navigation may ask for. */
export type ReleaseIndex = {
  readonly client: string;
  readonly files: ReadonlyMap<string, OfflineFile>;
  readonly gameCatalog?: OfflineFile;
  readonly manifestPath: string;
  readonly pages: ReadonlyMap<string, OfflineFile>;
};

/** How the worker answers one request. */
// spec: docs/specs/release/offline.md#serving
export type Route =
  /** A generated channel resolved against the verified game bundle only when requested. */
  | {
      readonly catalog: OfflineFile;
      readonly key: string;
      readonly kind: 'material';
      readonly url: string;
    }
  /** Read the live stable entry first, with the installed entry available offline. */
  | {
      readonly file: OfflineFile;
      readonly kind: 'entry';
      readonly offlineUrl?: string;
    }
  /** A mutable file: the network first, the cached copy when it fails. */
  | { readonly file: OfflineFile; readonly kind: 'mutable' }
  /** A release page: the cached copy, else the network. */
  | { readonly file: OfflineFile; readonly kind: 'page' }
  /** One media range of a cached release file. */
  | { readonly file: OfflineFile; readonly kind: 'range' }
  /** An immutable file of the release: the verified cached copy, else the network. */
  | { readonly file: OfflineFile; readonly kind: 'release' }
  /** The worker's own release manifest, for the page. */
  | { readonly kind: 'manifest' }
  /** Not the release's: the network answers, as without a worker. */
  | { readonly kind: 'network' };

/** Indexes a release for routing; `manifestPath` is where the page asks for the worker's manifest. */
export const indexRelease = (
  manifest: OfflineManifest,
  manifestPath: string
): ReleaseIndex => {
  const files = new Map(manifest.files.map((file) => [file.url, file]));
  const pages = new Map<string, OfflineFile>();
  for (const [page, target] of Object.entries(manifest.navigation)) {
    const file = files.get(target);
    if (file !== undefined) pages.set(page, file);
  }
  const gameCatalog = files.get(
    `${manifest.contentBase ?? ''}/assets/${manifest.assets}/game/manifest.json`
  );
  return {
    client: manifest.client,
    files,
    ...(gameCatalog && { gameCatalog }),
    manifestPath,
    pages
  };
};

/** The part of a request a route reads. */
export type RouteRequest = {
  readonly method: string;
  readonly mode: string;
  /** Whether the request asks for a byte range (media), which can use a fully cached file. */
  readonly ranged: boolean;
  readonly url: string;
};

/** The folder of a locale's game page: `/en/game/` (the page's build folder). */
const GAME_FOLDER = 'game/';

/**
 * Routes a request: only same-origin pages and exact pinned content paths are the worker's. A navigation is a page when its path
 * (without the query and fragment) is one of the release's pages or files; the query (`?match&…`) is the page's own.
 */
// spec: docs/specs/release/offline.md#serving
export const routeRequest = (
  index: ReleaseIndex,
  request: RouteRequest,
  origin: string
): Route => {
  const url = new URL(request.url);
  if (request.method !== 'GET') return { kind: 'network' };
  const key = url.origin === origin ? url.pathname : url.href;
  if (request.ranged) {
    const file = index.files.get(key);
    return file && !file.mutable && !url.search && request.mode !== 'navigate'
      ? { file, kind: 'range' }
      : { kind: 'network' };
  }
  const catalog = index.gameCatalog;
  if (catalog && !url.search && request.mode !== 'navigate') {
    const base = catalog.url.slice(0, -'manifest.json'.length);
    if (key.startsWith(base)) {
      const relative = key.slice(base.length);
      if (
        relative === 'files/material-maps.json' ||
        (relative.startsWith('files/material-maps/') &&
          relative.endsWith('.ktx2'))
      )
        return { catalog, key: relative, kind: 'material', url: key };
    }
  }
  if (url.origin !== origin) {
    const file = index.files.get(url.href);
    if (!file || request.mode === 'navigate') return { kind: 'network' };
    return { file, kind: file.mutable ? 'mutable' : 'release' };
  }
  if (url.pathname === index.manifestPath) return { kind: 'manifest' };
  if (request.mode === 'navigate') {
    const entry = index.pages.get(url.pathname);
    if (url.pathname === '/' && entry) return { file: entry, kind: 'entry' };
    // The game route (`/en/game`) is the whole game; `/en` and `/en/` lead to it. A client from before the route has its
    // game at the locale's folder, which is then the page.
    const locale = /^\/(br|en)(?:\/game)?\/?$/u.exec(url.pathname)?.[1];
    if (locale) {
      const version = url.searchParams.get('version');
      if (version !== null && version !== index.client)
        return { kind: 'network' };
      const file =
        index.pages.get(`/client/${index.client}/${locale}/${GAME_FOLDER}`) ??
        index.pages.get(`/client/${index.client}/${locale}/`);
      if (version === null && file) {
        url.pathname = `/${locale}/game`;
        url.searchParams.set('version', index.client);
        return { file, kind: 'entry', offlineUrl: url.href };
      }
      return file ? { file, kind: 'entry' } : { kind: 'network' };
    }
    const file = index.pages.get(url.pathname) ?? index.files.get(url.pathname);
    if (file === undefined) return { kind: 'network' };
    const datedLocale =
      url.pathname.startsWith('/client/' + index.client + '/') &&
      /\/(en|br)(?:\/game)?(?:\/index\.html|\/)?$/u.test(url.pathname);
    return { file, kind: datedLocale ? 'entry' : 'page' };
  }
  const file = index.files.get(url.pathname);
  if (file === undefined || url.search !== '') return { kind: 'network' };
  return file.mutable ? { file, kind: 'mutable' } : { file, kind: 'release' };
};
