// Resolves a file's content hash from the pinned assets index and its bundle manifests.
import {
  ASSETS_BASE,
  BUILD_RELEASE,
  DEV_ASSETS_BASE
} from '../versions/build-versions.ts';
import { parseAssetsIndex, parseBundleManifest } from './manifest.ts';

const LOCAL_BASE = 'file:///';

/** Fetches a JSON document from an assets URL. */
export type FetchAssetJson = (url: string) => Promise<unknown>;

/**
 * Resolves each file URL against its manifest URL. Call on the loading path, never on the frame path.
 * The caller supplies an absolute index URL so relative index and manifest paths have one unambiguous base.
 */
// spec: docs/specs/game/engine/asset-loading.md#gpu-content-caches
export const fileHashesFromIndex = async (
  indexUrl: string,
  version: string,
  fetchJson: FetchAssetJson,
  select: (name: string) => boolean = () => true
): Promise<ReadonlyMap<string, string>> => {
  const index = parseAssetsIndex(await fetchJson(indexUrl));

  if (index instanceof Error) throw index;
  if (index.assets !== version)
    throw new Error(`assets index names ${index.assets}, expected ${version}`);

  const hashes = new Map<string, string>();

  for (const [name, relative] of Object.entries(index.bundles)) {
    if (!select(name)) continue;
    const manifestUrl = new URL(relative, indexUrl).href;
    const manifest = parseBundleManifest(await fetchJson(manifestUrl), name);

    if (manifest instanceof Error) throw manifest;

    for (const [path, file] of Object.entries(manifest.files)) {
      const url = new URL(path, manifestUrl).href;
      const existing = hashes.get(url);

      if (existing !== undefined && existing !== file.sha256) {
        throw new Error(`conflicting hashes for ${url}`);
      }
      hashes.set(url, file.sha256);
    }
  }

  return hashes;
};

/** Options for a pinned manifest lookup. */
export type FileHashLookupOptions = {
  readonly base: string;
  readonly dev: boolean;
  readonly fetchJson: FetchAssetJson;
  /** The dev index's bundles to read, by name; the caller names what it needs. A released index reads every bundle. */
  readonly select: (name: string) => boolean;
  readonly version: string;
};

/**
 * Whether this build reads the dev assets index (the dev version with a dev base), and the base it reads from.
 * A released build reads the pinned CDN base and fails on a file its manifests do not list (rule 3).
 */
// spec: docs/specs/game/engine/asset-loading.md#gpu-content-caches
export const assetsSource = (
  release: string,
  devBase: string | undefined,
  releasedBase: string
) => {
  const dev = release === 'dev' && devBase !== undefined;

  return { base: dev ? devBase : releasedBase, dev };
};

/** Fetches a validated index or manifest. */
const fetchJson: FetchAssetJson = async (url) => {
  const response = await fetch(url);
  if (!response.ok)
    throw new Error(`asset manifest ${url}: ${String(response.status)}`);
  return response.json() as Promise<unknown>;
};

/** Resolves a URL against the pinned index. A file URL resolves relative paths without reading the page URL. */
// spec: docs/specs/game/engine/asset-loading.md#gpu-content-caches
export const createFileHashLookup = (
  options?: Partial<FileHashLookupOptions>
) => {
  const pending = new Map<string, Promise<ReadonlyMap<string, string>>>();
  const source = assetsSource(
    BUILD_RELEASE.assets,
    DEV_ASSETS_BASE,
    ASSETS_BASE
  );
  const dev = options?.dev ?? source.dev;
  const base = options?.base ?? source.base;
  const select = options?.select ?? (() => true);
  const version = options?.version ?? BUILD_RELEASE.assets;
  const read = options?.fetchJson ?? fetchJson;
  /** Converts a synthetic file URL to a same-origin request. */
  const readJson: FetchAssetJson = (url) =>
    read(url.startsWith(LOCAL_BASE) ? `/${url.slice(LOCAL_BASE.length)}` : url);
  return async (url: string) => {
    const source = new URL(url, LOCAL_BASE);
    const index = new URL(
      `${base.replace(/\/+$/u, '')}/${version}/index.json`,
      source.protocol === 'file:' ? LOCAL_BASE : source.origin
    ).href;
    let current = pending.get(index);
    if (current === undefined) {
      current = fileHashesFromIndex(
        index,
        version,
        readJson,
        (name) => !dev || select(name)
      );
      pending.set(index, current);
    }
    try {
      const indexBase = index.startsWith(LOCAL_BASE)
        ? LOCAL_BASE
        : new URL(index).origin;
      const hash = (await current).get(new URL(url, indexBase).href);
      if (hash === undefined && !dev)
        throw new Error(`asset ${url} is absent from the pinned manifests`);
      return hash;
    } finally {
      // A dev index changes between loads, so only its in-flight fetch is shared; a released manifest never does.
      if (dev && pending.get(index) === current) pending.delete(index);
    }
  };
};
