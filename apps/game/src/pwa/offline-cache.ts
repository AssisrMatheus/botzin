// The offline caches: one Cache Storage cache per release (`botzin-offline-<id>`), filled with files checked against
// the offline manifest's size and SHA-256, and marked complete only after its last file is in. The same code runs in
// the service worker (the shell, at install) and on the page (the full download), with the browser's storage, fetch
// and digest passed in so a test can supply its own.

import type { OfflineFile, OfflineManifest } from './offline-manifest.ts';

import {
  parseOfflineManifest,
  serializeOfflineManifest,
  totalBytes
} from './offline-manifest.ts';
import { indexRelease, routeRequest } from './worker-routes.ts';

/** The part of the Cache API a cache needs. */
export type CacheLike = Pick<Cache, 'keys' | 'match' | 'put'>;

/** The part of `CacheStorage` the offline caches need. */
export type CacheStorageLike = {
  readonly delete: (name: string) => Promise<boolean>;
  readonly has: (name: string) => Promise<boolean>;
  readonly keys: () => Promise<string[]>;
  readonly open: (name: string) => Promise<CacheLike>;
};

/** Which files a fill puts in: the shell, or every file of the release. */
export type FillPart = 'full' | 'shell';

/** How far a fill is. */
export type FillProgress = {
  readonly doneBytes: number;
  readonly totalBytes: number;
};

/** What the cache code reads and writes through. */
export type OfflineIo = {
  readonly caches: CacheStorageLike;
  /** SHA-256 of the bytes, lowercase hexadecimal. */
  readonly digest: (bytes: ArrayBuffer) => Promise<string>;
  readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
  /** The site's origin for resolving the manifest's URL paths. */
  readonly origin: string;
};

/** What a cached release holds. */
// spec: docs/specs/release/offline.md#readiness
export type ReleaseStatus = {
  readonly cachedBytes: number;
  /** Every file is in and the fill that put them in finished. */
  readonly full: boolean;
  /** Every shell file is in and the fill that put them in finished. */
  readonly shell: boolean;
  readonly totalBytes: number;
};

/** A file that could not be cached: an HTTP error, or bytes that differ from the manifest. */
export class OfflineFileError extends Error {
  override name = 'OfflineFileError';

  /**
   * Makes the error.
   * @param message what failed, naming the file
   * @param reason `network` when the request failed (offline), `release` when the site answered with something other
   * than the release's file (an HTTP error, another size or hash)
   */
  constructor(
    message: string,
    readonly reason: 'network' | 'release'
  ) {
    super(message);
  }
}

/** Every offline cache's name starts with this. */
export const CACHE_PREFIX = 'botzin-offline-';

/** Where a cache keeps the copy of its manifest and its completion markers, under the site origin. */
const MARKER_ROOT = '/__botzin-offline/';

/** The cache of a release. */
// spec: docs/specs/release/offline.md#caches
export const releaseCacheName = (id: string) => `${CACHE_PREFIX}${id}`;

/** A manifest URL path as the absolute URL a cache key holds. */
export const absoluteUrl = (io: Pick<OfflineIo, 'origin'>, path: string) =>
  new URL(path, io.origin).href;

/** One immutable asset export shared by every client that pins this CDN base and version. */
export const contentCacheName = (
  io: Pick<OfflineIo, 'origin'>,
  manifest: OfflineManifest
) =>
  'botzin-content-' +
  absoluteUrl(
    io,
    (manifest.contentBase ?? '') + '/assets/' + manifest.assets + '/'
  );

/** The cache key includes the exact URL and verified digest. Only versioned content is shared. */
export const fileCacheKey = (
  io: Pick<OfflineIo, 'origin'>,
  manifest: OfflineManifest,
  file: OfflineFile
) => {
  const url = absoluteUrl(io, file.url);
  const base = manifest.contentBase ?? io.origin;
  if (
    !file.mutable &&
    (url.startsWith(base + '/assets/' + manifest.assets + '/') ||
      (manifest.contentBase !== undefined && url.startsWith(base + '/sim/')))
  )
    return url + '?sha256=' + file.sha256;
  return url;
};

/** Opens the store that owns one release file and resolves its verified key. */
export const fileStore = async (
  io: OfflineIo,
  manifest: OfflineManifest,
  file: OfflineFile
) => {
  const key = fileCacheKey(io, manifest, file);
  const name =
    key === absoluteUrl(io, file.url)
      ? releaseCacheName(manifest.id)
      : contentCacheName(io, manifest);
  return { cache: await io.caches.open(name), key };
};

/** The key of a cache's manifest copy or one of its markers. */
const markerUrl = (io: Pick<OfflineIo, 'origin'>, name: string) =>
  absoluteUrl(io, `${MARKER_ROOT}${name}`);

/** Records the player's request so an interrupted offline download can resume for this release. */
export const requestOfflineDownload = async (io: OfflineIo, id: string) => {
  const cache = await io.caches.open(releaseCacheName(id));
  await cache.put(markerUrl(io, 'requested'), new Response(id));
};

/** Whether the player requested a full download of this release. */
export const offlineDownloadRequested = async (io: OfflineIo, id: string) => {
  const cache = await io.caches.open(releaseCacheName(id));
  return (await cache.match(markerUrl(io, 'requested'))) !== undefined;
};

/** The SHA-256 of bytes through Web Crypto, lowercase hexadecimal. */
export const sha256Hex = async (bytes: ArrayBuffer) =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    (byte) => byte.toString(16).padStart(2, '0')
  ).join('');

/**
 * Fetches one file and checks it against the manifest. An immutable file must have the listed size and hash; a mutable
 * one (a channel, the client list) is taken as served, since it may have moved on since the release was staged.
 */
// spec: docs/specs/release/offline.md#integrity
export const fetchVerified = async (
  io: OfflineIo,
  file: OfflineFile,
  signal?: AbortSignal
): Promise<OfflineFileError | Response> => {
  const url = absoluteUrl(io, file.url);
  let response: Response;
  try {
    response = await io.fetch(url, {
      cache: file.mutable ? 'no-cache' : 'default',
      credentials: 'same-origin',
      ...(signal === undefined ? {} : { signal })
    });
  } catch (error) {
    if (signal?.aborted === true) throw error;
    return new OfflineFileError(`${file.url}: ${String(error)}`, 'network');
  }
  if (!response.ok)
    return new OfflineFileError(
      `${file.url}: HTTP ${String(response.status)}`,
      'release'
    );
  const body = await response.arrayBuffer();
  if (!file.mutable) {
    if (body.byteLength !== file.bytes)
      return new OfflineFileError(
        `${file.url}: ${String(body.byteLength)} bytes, the release lists ${String(file.bytes)}`,
        'release'
      );
    if ((await io.digest(body)) !== file.sha256)
      return new OfflineFileError(
        `${file.url}: its SHA-256 differs from the release's`,
        'release'
      );
  }
  const type = response.headers.get('content-type');
  return new Response(body, {
    headers: type === null ? {} : { 'content-type': type },
    status: 200
  });
};

/** The files of a part. */
const partFiles = (manifest: OfflineManifest, part: FillPart) =>
  part === 'full' ? manifest.files : manifest.files.filter((f) => f.shell);

/** The absolute URLs a cache holds. */
const cachedUrls = async (cache: CacheLike) =>
  new Set((await cache.keys()).map((request) => request.url));

/** Includes shared snapshot entries when checking a release for missing files. */
const heldKeys = async (
  io: OfflineIo,
  manifest: OfflineManifest,
  releaseCache: CacheLike
) => {
  const present = await cachedUrls(releaseCache);
  const name = contentCacheName(io, manifest);
  if (await io.caches.has(name)) {
    const shared = await io.caches.open(name);
    for (const entry of await shared.keys()) present.add(entry.url);
  }
  return present;
};

/** The manifest a cache was filled for, from its copy (written by the fill that made the cache), or undefined. */
export const storedManifest = async (
  io: OfflineIo,
  cache: CacheLike
): Promise<OfflineManifest | undefined> => {
  const copy = await cache.match(markerUrl(io, 'manifest.json'));
  if (copy === undefined) return undefined;
  try {
    const parsed = parseOfflineManifest(await copy.json());
    return parsed instanceof Error ? undefined : parsed;
  } catch {
    return undefined;
  }
};

/**
 * Files other releases' caches already hold with the same URL and hash: versioned files that did not change between
 * releases are copied, not downloaded again.
 */
const donors = async (io: OfflineIo, keep: string) => {
  const found = new Map<string, { cache: CacheLike; sha256: string }>();
  for (const name of await io.caches.keys()) {
    if (!name.startsWith(CACHE_PREFIX) || name === keep) continue;
    const cache = await io.caches.open(name);
    const manifest = await storedManifest(io, cache);
    for (const file of manifest?.files ?? []) {
      if (!file.mutable)
        found.set(absoluteUrl(io, file.url), { cache, sha256: file.sha256 });
    }
  }
  return found;
};

/** Options of a fill. */
export type FillOptions = {
  /** How many files download at once. */
  readonly concurrency?: number;
  readonly onProgress?: (progress: FillProgress) => void;
  readonly signal?: AbortSignal;
};

/**
 * Puts a part of the release in its cache: what the cache lacks is copied from an older release's cache when the same
 * file is there, else downloaded and checked. The completion marker is written last, so a cache whose fill failed or
 * was interrupted is never taken as complete; the next fill resumes it.
 */
// spec: docs/specs/release/offline.md#caches
export const fillRelease = async (
  io: OfflineIo,
  manifest: OfflineManifest,
  part: FillPart,
  options: FillOptions = {}
): Promise<OfflineFileError | ReleaseStatus> => {
  const name = releaseCacheName(manifest.id);
  const cache = await io.caches.open(name);
  await cache.put(
    markerUrl(io, 'manifest.json'),
    new Response(serializeOfflineManifest(manifest), {
      headers: { 'content-type': 'application/json' }
    })
  );
  const wanted = partFiles(manifest, part);
  const present = await heldKeys(io, manifest, cache);
  const missing = wanted.filter(
    (file) => !present.has(fileCacheKey(io, manifest, file))
  );
  const total = totalBytes(wanted);
  let done = total - totalBytes(missing);
  options.onProgress?.({ doneBytes: done, totalBytes: total });
  const reusable: Awaited<ReturnType<typeof donors>> =
    missing.length === 0
      ? new Map<string, { cache: CacheLike; sha256: string }>()
      : await donors(io, name);
  const queue = [...missing];
  let failure: OfflineFileError | undefined;

  /** Takes files off the queue until it is empty or a file fails. */
  const worker = async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      if (failure !== undefined) return;
      options.signal?.throwIfAborted();
      const url = absoluteUrl(io, file.url);
      const donor = reusable.get(url);
      const copied =
        donor?.sha256 === file.sha256
          ? await donor.cache.match(url)
          : undefined;
      const response =
        copied ?? (await fetchVerified(io, file, options.signal));
      if (response instanceof OfflineFileError) {
        failure = response;
        return;
      }
      const store = await fileStore(io, manifest, file);
      await store.cache.put(store.key, response);
      done += file.bytes;
      options.onProgress?.({ doneBytes: done, totalBytes: total });
    }
  };

  await Promise.all(
    Array.from({ length: Math.max(1, options.concurrency ?? 4) }, worker)
  );
  if (failure !== undefined) return failure;
  await cache.put(markerUrl(io, 'shell'), new Response(manifest.id));
  if (part === 'full')
    await cache.put(markerUrl(io, 'full'), new Response(manifest.id));
  return releaseStatus(io, manifest);
};

/**
 * What a release's cache holds. A part counts as complete only when its marker is there and every one of its files
 * is still in the cache (a browser may have evicted entries).
 */
// spec: docs/specs/release/offline.md#readiness
export const releaseStatus = async (
  io: OfflineIo,
  manifest: OfflineManifest
): Promise<ReleaseStatus> => {
  const name = releaseCacheName(manifest.id);
  const total = totalBytes(manifest.files);
  if (!(await io.caches.has(name)))
    return { cachedBytes: 0, full: false, shell: false, totalBytes: total };
  const cache = await io.caches.open(name);
  const present = await heldKeys(io, manifest, cache);
  /** Whether the cache holds a file. */
  const holds = (file: OfflineFile) =>
    present.has(fileCacheKey(io, manifest, file));
  /** Whether a part is marked complete and every one of its files is still cached. */
  const complete = (part: FillPart) =>
    present.has(markerUrl(io, part)) && partFiles(manifest, part).every(holds);
  return {
    cachedBytes: totalBytes(manifest.files.filter(holds)),
    full: complete('full'),
    shell: complete('shell'),
    totalBytes: total
  };
};

/** Deletes every offline cache but the release's: the caches hold the current release only. */
// spec: docs/specs/release/offline.md#caches
export const pruneReleases = async (
  io: Pick<OfflineIo, 'caches'>,
  keepId: string
) => {
  const keep = releaseCacheName(keepId);
  const names = await io.caches.keys();
  await Promise.all(
    names
      .filter((name) => name.startsWith(CACHE_PREFIX) && name !== keep)
      .map((name) => io.caches.delete(name))
  );
};

/** Promotes bytes written by older workers before retiring their client caches. No migration request uses the network. */
// spec: docs/specs/release/offline.md#caches
export const migrateLegacyContent = async (
  io: OfflineIo,
  manifest: OfflineManifest
) => {
  const index = indexRelease(manifest, '/offline.json');
  const sharedName = contentCacheName(io, manifest);
  const keep = releaseCacheName(manifest.id);
  for (const name of await io.caches.keys()) {
    if (!name.startsWith(CACHE_PREFIX) || name === keep) continue;
    const old = await io.caches.open(name);
    const prior = await storedManifest(io, old);
    if (!prior) continue;
    if (
      (await old.match(markerUrl(io, 'requested'))) ||
      (await old.match(markerUrl(io, 'full')))
    )
      await requestOfflineDownload(io, manifest.id);
    if (contentCacheName(io, prior) !== sharedName) continue;
    for (const request of await old.keys()) {
      const url = request.url;
      const route = routeRequest(
        index,
        { method: 'GET', mode: 'cors', ranged: false, url },
        io.origin
      );
      if (
        route.kind !== 'material' &&
        (route.kind !== 'release' ||
          fileCacheKey(io, manifest, route.file) === url)
      )
        continue;
      const shared = await io.caches.open(sharedName);
      if (
        route.kind === 'release' &&
        (await shared.match(fileCacheKey(io, manifest, route.file)))
      )
        continue;
      const bytes = await old.match(url);
      if (!bytes) continue;
      // Legacy caches use plain URLs. Computing the digest also gives optional maps their verified key without opening their index.
      const buffer = await bytes.arrayBuffer();
      const sha = await io.digest(buffer);
      if (
        route.kind === 'release' &&
        (sha !== route.file.sha256 || buffer.byteLength !== route.file.bytes)
      )
        continue;
      await shared.put(
        url + '?sha256=' + sha,
        new Response(buffer, { headers: bytes.headers })
      );
    }
  }
};

/** Finishes migration for files loaded in the old client after install and retires its cache. */
// spec: docs/specs/release/offline.md#caches
export const activateRelease = async (
  io: OfflineIo,
  manifest: OfflineManifest
) => {
  await migrateLegacyContent(io, manifest);
  const keep = releaseCacheName(manifest.id);
  const sharedName = contentCacheName(io, manifest);
  if (await offlineDownloadRequested(io, manifest.id)) {
    const active = await io.caches.open(keep);
    const present = await heldKeys(io, manifest, active);
    if (
      manifest.files.every((file) =>
        present.has(fileCacheKey(io, manifest, file))
      )
    )
      await active.put(markerUrl(io, 'full'), new Response(manifest.id));
  }
  await pruneReleases(io, manifest.id);
  // The exact versioned key prevents the new release from reading another snapshot even before cleanup finishes.
  for (const name of await io.caches.keys())
    if (name.startsWith('botzin-content-') && name !== sharedName)
      await io.caches.delete(name);
};

/** Reads the verified store, then checks legacy URL-only entries written while the new worker was waiting. */
export const cachedFile = async (
  io: OfflineIo,
  manifest: OfflineManifest,
  file: OfflineFile
) => {
  const { cache, key } = await fileStore(io, manifest, file);
  const hit = await cache.match(key);
  const url = absoluteUrl(io, file.url);
  if (hit || key === url) return hit;
  for (const name of await io.caches.keys()) {
    if (!name.startsWith(CACHE_PREFIX)) continue;
    const candidate = await (await io.caches.open(name)).match(url);
    if (!candidate) continue;
    const body = await candidate.arrayBuffer();
    if (
      body.byteLength !== file.bytes ||
      (await io.digest(body)) !== file.sha256
    )
      continue;
    const verified = new Response(body, { headers: candidate.headers });
    await cache.put(key, verified.clone());
    return verified;
  }
  return undefined;
};
