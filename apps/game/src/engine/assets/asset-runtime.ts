// The asset runtime: one per engine. It knows the pinned assets version and its base, and nothing about scenes. It
// wires the fetch queue, the decode pool and the bundle cache: a logical name resolves through the version's index to
// a manifest URL, the manifest is validated, then the files are fetched (size-checked) and decoded.

import {
  type AcquireRequest,
  createBundleCache,
  type LoadedBundle
} from './bundle-cache.ts';
import { createDecodePool, decodeLimit } from './decode-pool.ts';
import { createFetchQueue, type FetchQueueOptions } from './fetch-queue.ts';
import {
  type AssetsIndex,
  type FileKind,
  ManifestError,
  type ManifestFile,
  parseAssetsIndex,
  parseBundleManifest
} from './manifest.ts';

/** The runtime's handle. */
// spec: docs/specs/game/engine/asset-loading.md#the-asset-runtime
export type AssetRuntime = {
  /** Loads a bundle by logical name and adds one reference. */
  readonly acquire: (
    name: string,
    request: AcquireRequest
  ) => Promise<LoadedBundle>;
  /** Bundles cached or loading (the memory rule: back to baseline after a scene and the grace period). */
  readonly cacheSize: () => number;
  /** Releases every cached bundle and the decoders. */
  readonly dispose: () => void;
  /** The pinned version's index, fetched and validated once. */
  readonly index: () => Promise<AssetsIndex | Error>;
  /** References held on a bundle (for tests). */
  readonly references: (name: string) => number;
  /** Removes one reference. */
  readonly release: (name: string) => void;
};

/** What the runtime is built from: injected, so tests run with a fake fetch and no GPU. */
export type AssetRuntimeOptions = {
  /** The assets base URL: the folder holding one folder per assets version. */
  readonly base: string;
  readonly concurrency?: number;
  /** Decoders by file kind; a kind without one keeps its raw bytes, and `json` parses by default. */
  readonly decoders?: Partial<Readonly<Record<FileKind, Decoder>>>;
  readonly dispose?: (bundle: LoadedBundle) => void;
  readonly fetch: FetchQueueOptions['fetch'];
  readonly graceMs?: number;
  readonly hardwareConcurrency?: number;
  readonly schedule?: (callback: () => void, ms: number) => () => void;
  /** The assets version this client pins. */
  readonly version: string;
};

/** Decodes one file's bytes into what the scene uses (an ImageBitmap, a KTX2 texture, a glTF, an AudioBuffer). */
export type Decoder = (
  bytes: Uint8Array,
  file: ManifestFile,
  path: string,
  signal: AbortSignal
) => Promise<unknown>;

/** A logical name the index does not list. */
export class UnknownBundleError extends Error {
  override name = 'UnknownBundleError';
}

/** Parses JSON bytes. */
const parseJson = (bytes: Uint8Array): unknown =>
  JSON.parse(new TextDecoder().decode(bytes));

/** The default `json` decoder. */
const decodeJson: Decoder = (bytes) => Promise.resolve(parseJson(bytes));

/** Creates the runtime. */
// spec: docs/specs/game/engine/asset-loading.md#the-asset-runtime
export const createAssetRuntime = (
  options: AssetRuntimeOptions
): AssetRuntime => {
  const queue = createFetchQueue({
    concurrency: options.concurrency,
    fetch: options.fetch
  });
  const decodes = createDecodePool(decodeLimit(options.hardwareConcurrency));
  const decoders: Partial<Readonly<Record<FileKind, Decoder>>> = {
    json: decodeJson,
    ...options.decoders
  };
  const base = options.base.endsWith('/') ? options.base : `${options.base}/`;
  const indexUrl = new URL(`${options.version}/index.json`, base).href;
  let indexPromise: Promise<AssetsIndex | Error> | undefined;

  /** Fetches and validates the index once; it must name the pinned version. */
  const index = (): Promise<AssetsIndex | Error> => {
    indexPromise ??= queue
      .fetchBytes(indexUrl, { priority: 'high' })
      .then((bytes) => {
        const parsed = parseAssetsIndex(parseJson(bytes));

        if (parsed instanceof Error) return parsed;

        return parsed.assets === options.version
          ? parsed
          : new ManifestError(
              `index names assets ${parsed.assets}, this client pins ${options.version}`
            );
      })
      .catch((error: unknown) =>
        error instanceof Error ? error : new Error(String(error))
      );

    return indexPromise;
  };

  const cache = createBundleCache({
    dispose: options.dispose,
    graceMs: options.graceMs,
    /** Fetches every file of the manifest, size-checked, and decodes it in the pool. */
    loadFiles: async (url, manifest, request) => {
      const entries = await Promise.all(
        Object.entries(manifest.files).map(async ([path, file]) => {
          const bytes = await queue.fetchBytes(new URL(path, url).href, {
            expectedBytes: file.bytes,
            onProgress: request.onProgress,
            priority: request.priority,
            signal: request.signal
          });
          const decoder = decoders[file.kind];
          const value =
            decoder === undefined
              ? bytes
              : await decodes.run(
                  () => decoder(bytes, file, path, request.signal),
                  request.signal
                );

          return [path, value] as const;
        })
      );

      return { files: new Map(entries), manifest, name: manifest.bundle, url };
    },
    /** Fetches a manifest and validates it against its schema. */
    loadManifest: async (url, name, request) => {
      const bytes = await queue.fetchBytes(url, {
        priority: request.priority,
        signal: request.signal
      });
      const manifest = parseBundleManifest(parseJson(bytes), name);

      if (manifest instanceof Error) throw manifest;

      return manifest;
    },
    /** Resolves a logical name to its manifest URL through the version's index. */
    resolve: async (name) => {
      const loaded = await index();

      if (loaded instanceof Error) return loaded;

      const relative = loaded.bundles[name];

      return relative === undefined
        ? new UnknownBundleError(
            `assets ${options.version} has no bundle ${name}`
          )
        : new URL(relative, indexUrl).href;
    },
    schedule: options.schedule
  });

  return {
    acquire: cache.acquire,
    cacheSize: cache.size,
    /** Releases everything this owner holds; it is inert after. */
    dispose: () => {
      cache.dispose();
      queue.dispose();
      decodes.dispose();
    },
    index,
    references: cache.references,
    release: cache.release
  };
};
