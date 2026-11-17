// The bundle cache: keyed by the bundle's resolved manifest URL, with reference counts, dependencies held by their
// dependants, a grace period before eviction at zero references, and failed loads leaving no entry. It knows nothing
// about fetching or decoding: the runtime injects those as `loadManifest` and `loadFiles`.

import type { Priority } from './fetch-queue.ts';
import type { BundleManifest } from './manifest.ts';

import { abortError, isAbortError } from './fetch-queue.ts';

/** One acquisition's options. */
export type AcquireRequest = {
  /** Called once with the manifest, as soon as it is known (at once when it already is). */
  readonly onManifest?: (manifest: BundleManifest) => void;
  /** Called with each file chunk's byte count while this bundle's own files arrive. */
  readonly onProgress?: (deltaBytes: number) => void;
  readonly priority: Priority;
  /** Aborting it releases this caller's reference and rejects its promise. */
  readonly signal?: AbortSignal;
};

/** The cache's handle. */
// spec: docs/specs/game/engine/asset-loading.md#the-asset-runtime
export type BundleCache = {
  /** Loads `name` (and its dependencies) once and adds one reference; resolves with the loaded bundle. */
  readonly acquire: (
    name: string,
    request: AcquireRequest
  ) => Promise<LoadedBundle>;
  /** Releases every cached bundle; later acquisitions reject. */
  readonly dispose: () => void;
  /** References held on `name`'s entry, 0 when it has none (for tests). */
  readonly references: (name: string) => number;
  /** Removes one reference; at zero, the bundle is evicted after the grace period, or its load aborted. */
  readonly release: (name: string) => void;
  /** Entries cached or loading (for tests and the memory rule). */
  readonly size: () => number;
};

/** The cache's dependencies. */
export type BundleCacheOptions = {
  /** Disposes what a bundle's decoded files hold (GPU-independent decodes: image bitmaps). */
  readonly dispose?: (bundle: LoadedBundle) => void;
  /** Milliseconds a bundle stays cached at zero references; 5 s in the engine. */
  readonly graceMs?: number;
  /** Loads and decodes the files of a validated manifest. */
  readonly loadFiles: (
    url: string,
    manifest: BundleManifest,
    request: LoadRequest
  ) => Promise<LoadedBundle>;
  /** Fetches and validates a manifest (it must name `name`). */
  readonly loadManifest: (
    url: string,
    name: string,
    request: LoadRequest
  ) => Promise<BundleManifest>;
  /** Resolves a logical name to its manifest URL through the index; an unknown name is an error. */
  readonly resolve: (name: string) => Error | Promise<Error | string> | string;
  /** Runs `callback` after `ms`; returns its cancel. `setTimeout` in the engine; a manual clock in tests. */
  readonly schedule?: (callback: () => void, ms: number) => () => void;
};

/** A loaded bundle: its manifest and every file decoded, by path. Immutable once loaded. */
// spec: docs/specs/game/engine/asset-loading.md#the-asset-runtime
export type LoadedBundle = {
  readonly files: ReadonlyMap<string, unknown>;
  readonly manifest: BundleManifest;
  /** The logical name it was loaded under. */
  readonly name: string;
  /** The resolved manifest URL: the cache key. */
  readonly url: string;
};

/** What a load step receives. */
export type LoadRequest = {
  readonly onProgress: (deltaBytes: number) => void;
  readonly priority: Priority;
  readonly signal: AbortSignal;
};

type Entry = {
  bundle: LoadedBundle | undefined;
  cancelEviction: (() => void) | undefined;
  readonly controller: AbortController;
  /** Dependency names this entry holds one reference on. */
  readonly dependencies: string[];
  manifest: BundleManifest | undefined;
  readonly manifestListeners: Set<(manifest: BundleManifest) => void>;
  readonly progress: Set<(deltaBytes: number) => void>;
  promise: Promise<LoadedBundle>;
  references: number;
};

/** The default grace period before an unreferenced bundle is evicted. */
export const GRACE_MS = 5000;

/** The default scheduler: `setTimeout` (the cache is impure engine code, never a pure file). */
const scheduleWithTimer = (callback: () => void, ms: number) => {
  const timer = setTimeout(callback, ms);

  return () => {
    clearTimeout(timer);
  };
};

/** Creates the cache. */
// spec: docs/specs/game/engine/asset-loading.md#the-asset-runtime
export const createBundleCache = (options: BundleCacheOptions): BundleCache => {
  const graceMs = options.graceMs ?? GRACE_MS;
  const schedule = options.schedule ?? scheduleWithTimer;
  const entries = new Map<string, Entry>();
  // Which key each name resolved to, so `release(name)` finds its entry without resolving again.
  const keys = new Map<string, string>();
  let disposed = false;

  /** Removes an entry: releases its dependencies and disposes what it loaded. */
  const evict = (key: string, entry: Entry) => {
    if (entries.get(key) !== entry) return;

    entries.delete(key);
    entry.cancelEviction?.();
    entry.cancelEviction = undefined;

    for (const dependency of entry.dependencies.splice(0)) release(dependency);

    if (entry.bundle !== undefined) options.dispose?.(entry.bundle);
  };

  /** Loads one entry: manifest, then dependencies, then files. A failure leaves no entry and releases the dependencies. */
  const load = async (
    key: string,
    name: string,
    entry: Entry,
    priority: Priority
  ) => {
    const request: LoadRequest = {
      /** Forwards a chunk size to every listener. */
      onProgress: (deltaBytes) => {
        for (const listener of entry.progress) listener(deltaBytes);
      },
      priority,
      signal: entry.controller.signal
    };

    try {
      const manifest = await options.loadManifest(key, name, request);

      entry.manifest = manifest;

      for (const listener of entry.manifestListeners) listener(manifest);

      entry.manifestListeners.clear();

      await Promise.all(
        manifest.dependencies.map(async (dependency) => {
          await acquire(dependency, {
            priority,
            signal: entry.controller.signal
          });

          // A sibling dependency failed meanwhile and the entry is gone: give this one back at once.
          if (entries.get(key) === entry) entry.dependencies.push(dependency);
          else release(dependency);
        })
      );

      const bundle = await options.loadFiles(key, manifest, request);

      if (entry.controller.signal.aborted) {
        // Decoded after nobody wanted it: free it, it never reaches the cache.
        options.dispose?.(bundle);
        throw abortError();
      }

      entry.bundle = bundle;

      return bundle;
    } catch (error) {
      evict(key, entry);
      throw error;
    }
  };

  /** Removes one reference from the entry at `key`. */
  const releaseKey = (key: string) => {
    const entry = entries.get(key);

    if (entry === undefined || entry.references === 0) return;

    entry.references -= 1;

    if (entry.references > 0) return;

    if (entry.bundle === undefined) {
      // Still loading and nobody wants it: abort the load and evict at once, so a new acquisition starts a fresh load
      // instead of joining an aborted one.
      entry.controller.abort();
      evict(key, entry);

      return;
    }

    entry.cancelEviction = schedule(() => {
      entry.cancelEviction = undefined;

      if (entry.references === 0) evict(key, entry);
    }, graceMs);
  };

  /** Releases one reference on `name`. */
  const release = (name: string) => {
    const key = keys.get(name);

    if (key !== undefined) releaseKey(key);
  };

  /** Takes one lease, loading or building the first time. */
  const acquire = async (
    name: string,
    request: AcquireRequest
  ): Promise<LoadedBundle> => {
    /** Whether the cache or this caller stopped (re-read after every await). */
    const stopped = () => disposed || request.signal?.aborted === true;

    if (stopped()) throw abortError();

    const resolved = await options.resolve(name);

    if (resolved instanceof Error) throw resolved;
    if (stopped()) throw abortError();

    keys.set(name, resolved);

    let entry = entries.get(resolved);

    if (entry === undefined) {
      const created: Entry = {
        bundle: undefined,
        cancelEviction: undefined,
        controller: new AbortController(),
        dependencies: [],
        manifest: undefined,
        manifestListeners: new Set(),
        progress: new Set(),
        promise: Promise.resolve(undefined as never),
        references: 0
      };

      entries.set(resolved, created);
      created.promise = load(resolved, name, created, request.priority);
      created.promise.catch(() => undefined);
      entry = created;
    }

    const live = entry;

    live.references += 1;
    live.cancelEviction?.();
    live.cancelEviction = undefined;

    const { onManifest, onProgress, signal } = request;

    if (onManifest !== undefined) {
      if (live.manifest === undefined) live.manifestListeners.add(onManifest);
      else onManifest(live.manifest);
    }

    if (onProgress !== undefined && live.bundle === undefined)
      live.progress.add(onProgress);

    /** Stops listening for this caller. */
    const detach = () => {
      if (onManifest !== undefined) live.manifestListeners.delete(onManifest);
      if (onProgress !== undefined) live.progress.delete(onProgress);
    };

    if (signal === undefined) {
      try {
        return await live.promise;
      } finally {
        detach();
      }
    }

    return new Promise<LoadedBundle>((resolve, reject) => {
      let settled = false;

      /** This caller aborted: it gives its reference back and rejects at once. */
      const onAbort = () => {
        if (settled) return;
        settled = true;
        detach();
        releaseKey(resolved);
        reject(abortError());
      };

      signal.addEventListener('abort', onAbort, { once: true });
      live.promise.then(
        (bundle) => {
          if (settled) return;
          settled = true;
          detach();
          signal.removeEventListener('abort', onAbort);
          resolve(bundle);
        },
        (error: unknown) => {
          if (settled) return;
          settled = true;
          detach();
          signal.removeEventListener('abort', onAbort);
          reject(
            isAbortError(error) || error instanceof Error
              ? error
              : new Error(String(error))
          );
        }
      );
    });
  };

  /** Releases everything this owner holds; it is inert after. */
  const dispose = () => {
    disposed = true;

    for (const [key, entry] of [...entries]) {
      entry.controller.abort();
      evict(key, entry);
    }

    keys.clear();
  };

  return {
    acquire,
    dispose,
    /** References held on a name. */
    references: (name) => {
      const key = keys.get(name);

      return key === undefined ? 0 : (entries.get(key)?.references ?? 0);
    },
    release,
    /** Entries cached or loading. */
    size: () => entries.size
  };
};
