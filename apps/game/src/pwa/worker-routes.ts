// How the offline worker answers a request, decided from the release's manifest alone. Pure: the worker
// (`sw.ts`) does the cache and network reads the route names.

import type { OfflineFile, OfflineManifest } from './offline-manifest.ts';

/** The release's files by URL path, and its pages by the paths a navigation may ask for. */
export type ReleaseIndex = {
  readonly files: ReadonlyMap<string, OfflineFile>;
  readonly manifestPath: string;
  readonly pages: ReadonlyMap<string, OfflineFile>;
};

/** How the worker answers one request. */
// spec: docs/specs/release/offline.md#serving
export type Route =
  /** A mutable file: the network first, the cached copy when it fails. */
  | { readonly file: OfflineFile; readonly kind: 'mutable' }
  /** A page of the release: its cached copy, else the network. */
  | { readonly file: OfflineFile; readonly kind: 'page' }
  /** An immutable file of the release: its cached copy, else the network, checked and cached. */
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
  return { files, manifestPath, pages };
};

/** The part of a request a route reads. */
export type RouteRequest = {
  readonly method: string;
  readonly mode: string;
  /** Whether the request asks for a byte range (media), which the worker leaves to the network. */
  readonly ranged: boolean;
  readonly url: string;
};

/**
 * Routes a request: only same-origin `GET`s without a range are the worker's. A navigation is a page when its path
 * (without the query and fragment) is one of the release's pages or files; the query (`?match&…`) is the page's own.
 */
// spec: docs/specs/release/offline.md#serving
export const routeRequest = (
  index: ReleaseIndex,
  request: RouteRequest,
  origin: string
): Route => {
  const url = new URL(request.url);
  if (request.method !== 'GET' || request.ranged || url.origin !== origin)
    return { kind: 'network' };
  if (url.pathname === index.manifestPath) return { kind: 'manifest' };
  if (request.mode === 'navigate') {
    const file = index.pages.get(url.pathname) ?? index.files.get(url.pathname);
    return file === undefined ? { kind: 'network' } : { file, kind: 'page' };
  }
  const file = index.files.get(url.pathname);
  if (file === undefined || url.search !== '') return { kind: 'network' };
  return file.mutable ? { file, kind: 'mutable' } : { file, kind: 'release' };
};
