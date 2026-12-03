// Registers the release worker and fills the offline cache in the background.

import type {
  FillProgress,
  OfflineIo,
  ReleaseStatus
} from './offline-cache.ts';

import {
  fillRelease,
  offlineDownloadRequested,
  OfflineFileError,
  releaseStatus,
  requestOfflineDownload
} from './offline-cache.ts';
import {
  type OfflineManifest,
  parseOfflineManifest,
  releaseMaps,
  totalBytes
} from './offline-manifest.ts';
import { isWorkerMessage, OFFLINE_MESSAGE } from './protocol.ts';

/** Where offline play stands on this page. */
// spec: docs/specs/release/offline.md#readiness
export type OfflinePhase =
  /** The release's files are downloading. */
  | 'downloading'
  /** The download failed; `error` says why. It can be tried again. */
  | 'failed'
  /** The worker is installing or the release is being read. */
  | 'preparing'
  /** The whole release is cached: the game opens and a solo match plays offline. */
  | 'ready'
  /** The app shell is cached, the rest is not: the player may download it. */
  | 'shell'
  /** The site serves no offline worker, or it could not be registered. */
  | 'unavailable'
  /** A development build, or a browser without service workers or Cache Storage. */
  | 'unsupported';

/** The release the page's worker serves. */
export type OfflineRelease = {
  readonly assets: string;
  readonly client: string;
  readonly id: string;
  readonly maps: readonly string[];
  readonly sim: string;
  readonly totalBytes: number;
};

/** What the menu shows about offline play. */
export type OfflineState = {
  /** Why the last download failed. */
  readonly error?: string;
  readonly online: boolean;
  readonly phase: OfflinePhase;
  readonly progress?: FillProgress;
  readonly release?: OfflineRelease;
  /** A newer release's worker is installed and waits for the player to apply it. */
  readonly updateReady: boolean;
};

/** The phase a release's cache gives, outside a download. */
export const phaseOfStatus = (status: ReleaseStatus): OfflinePhase =>
  status.full ? 'ready' : status.shell ? 'shell' : 'preparing';

/** What the client reads and calls on the page; `browserPlatform` gives the real ones. */
export type OfflinePlatform = {
  /** Whether this build may cache itself: a release build, never `dev` (published versions never change). */
  readonly enabled: boolean;
  readonly io: OfflineIo;
  readonly locks?: Pick<LockManager, 'request'>;
  readonly online: () => boolean;
  readonly reload: () => void;
  readonly serviceWorker?: Pick<
    ServiceWorkerContainer,
    'addEventListener' | 'controller' | 'ready' | 'register' | 'startMessages'
  >;
  /** The URL path the site's root is served at (`/`): where `sw.js` and `offline.json` are. */
  readonly siteRoot: string;
  readonly storage?: Pick<StorageManager, 'estimate'>;
  /** The page's own events (`window`): online and offline. */
  readonly window: Pick<Window, 'addEventListener'>;
};

/** The part of a service worker registration the client uses. */
type Registration = {
  readonly addEventListener: (
    type: 'updatefound',
    listener: () => void
  ) => void;
  readonly installing: null | ServiceWorker;
  readonly update: () => Promise<unknown>;
  readonly waiting: null | ServiceWorker;
};

/** How many bytes the quota must leave free beyond the download, for the game's own storage. */
const QUOTA_MARGIN = 16 * 1024 * 1024;

/** The lock that keeps a second tab from filling the same cache. */
const LOCK = 'botzin-offline-download';

/** Creates the page's offline client; `start` registers the worker and reads the cache. */
// spec: docs/specs/release/offline.md#the-page
export const createOfflineClient = (platform: OfflinePlatform) => {
  let state: OfflineState = {
    online: platform.online(),
    phase: platform.enabled ? 'preparing' : 'unsupported',
    updateReady: false
  };
  const listeners = new Set<(next: OfflineState) => void>();
  let registration: Registration | undefined;
  let manifest: OfflineManifest | undefined;
  let started = false;
  let workerReady = false;
  let requested = false;
  let downloading: Promise<void> | undefined;

  /** Replaces the state and tells every listener. */
  const set = (patch: Partial<OfflineState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener(state);
  };

  /** Reads the worker's release manifest (the worker answers it from its own release). */
  const readManifest = async () => {
    const response = await platform.io.fetch(
      new URL(`${platform.siteRoot}offline.json`, platform.io.origin).href,
      { cache: 'no-cache' }
    );
    if (!response.ok)
      throw new Error(`offline.json: HTTP ${String(response.status)}`);
    const parsed = parseOfflineManifest(await response.json());
    if (parsed instanceof Error) throw parsed;
    return parsed;
  };

  /** Reads what the release's cache holds and sets the phase from it. */
  const refresh = async () => {
    if (manifest === undefined || downloading !== undefined) return;
    set({ phase: phaseOfStatus(await releaseStatus(platform.io, manifest)) });
  };

  /** Marks a waiting worker as an update the player may apply. */
  const watchWaiting = (current: Registration) => {
    if (current.waiting !== null && platform.serviceWorker?.controller)
      set({ updateReady: true });
    current.addEventListener('updatefound', () => {
      const installing = current.installing;
      installing?.addEventListener('statechange', () => {
        if (
          installing.state === 'installed' &&
          platform.serviceWorker?.controller
        )
          set({ updateReady: true });
      });
    });
  };

  /** Registers the worker, waits for the release's shell and reads the cache; idempotent. */
  const start = async () => {
    if (started || !platform.enabled) return;
    started = true;
    platform.window.addEventListener('online', () => {
      set({ online: true });
      if (workerReady && requested && state.phase !== 'ready') void download();
    });
    platform.window.addEventListener('offline', () => {
      set({ online: false });
    });
    const container = platform.serviceWorker;
    if (container === undefined) {
      set({ phase: 'unsupported' });
      return;
    }
    container.addEventListener('message', (event) => {
      const data: unknown = event.data;
      if (!isWorkerMessage(data)) return;
      if (data.type === OFFLINE_MESSAGE.releaseChanged)
        void registration?.update();
      else if (manifest !== undefined && data.id !== manifest.id)
        set({ updateReady: true });
      // This release's worker finished installing the shell: read the cache again.
      else void refresh();
    });
    container.addEventListener('controllerchange', () => {
      if (state.updateReady) platform.reload();
      else void refresh();
    });
    // Deliver the worker's messages now rather than when the document finishes loading.
    container.startMessages();
    try {
      registration = await container.register(`${platform.siteRoot}sw.js`, {
        scope: platform.siteRoot,
        updateViaCache: 'none'
      });
      watchWaiting(registration);
      manifest = await readManifest();
      set({
        release: {
          assets: manifest.assets,
          client: manifest.client,
          id: manifest.id,
          maps: releaseMaps(manifest),
          sim: manifest.sim,
          totalBytes: totalBytes(manifest.files)
        }
      });
      await refresh();
      // On a first visit the worker is still filling the shell: read the cache again once a worker is active.
      await container.ready;
      workerReady = true;
      await refresh();
      requested ||= await offlineDownloadRequested(platform.io, manifest.id);
      if (requested && state.online && state.phase !== 'ready')
        await download();
    } catch (error) {
      set({ error: String(error), phase: 'unavailable' });
    }
  };

  /** Checks that the storage quota leaves room for what is left to download. */
  const checkQuota = async (needed: number) => {
    const estimate = await platform.storage?.estimate();
    if (estimate?.quota === undefined) return undefined;
    const free = estimate.quota - (estimate.usage ?? 0);
    return free >= needed + QUOTA_MARGIN
      ? undefined
      : `the browser leaves ${String(Math.max(0, free))} bytes free, the release needs ${String(needed)}`;
  };

  /** Downloads every file of the release into its cache; one download per page, one per site through the lock. */
  const download = () => {
    const current = manifest;
    if (current === undefined || downloading !== undefined)
      return downloading ?? Promise.resolve();
    requested = true;
    /** The download itself, run under the lock. */
    const run = async () => {
      await requestOfflineDownload(platform.io, current.id);
      const status = await releaseStatus(platform.io, current);
      if (status.full) {
        set({ phase: 'ready' });
        return;
      }
      const shortage = await checkQuota(status.totalBytes - status.cachedBytes);
      if (shortage !== undefined) {
        set({ error: shortage, phase: 'failed' });
        return;
      }
      set({ error: undefined, phase: 'downloading' });
      const result = await fillRelease(platform.io, current, 'full', {
        /** Publishes the download's progress. */
        onProgress: (progress) => {
          set({ progress });
        }
      });
      if (result instanceof OfflineFileError) {
        set({ error: result.message, phase: 'failed', progress: undefined });
        if (result.reason === 'release') void registration?.update();
        return;
      }
      set({ phase: phaseOfStatus(result), progress: undefined });
    };
    downloading = (
      platform.locks === undefined
        ? run()
        : platform.locks.request(LOCK, run).then(() => undefined)
    )
      .catch((error: unknown) => {
        set({ error: String(error), phase: 'failed', progress: undefined });
      })
      .finally(() => {
        downloading = undefined;
      });
    return downloading;
  };

  /** Lets the waiting release's worker take over; the page reloads into it when it does. */
  const applyUpdate = () => {
    registration?.waiting?.postMessage({ type: OFFLINE_MESSAGE.activate });
  };

  return {
    applyUpdate,
    download,
    /** The release's manifest once read. */
    manifest: () => manifest,
    refresh,
    start,
    /** The current state. */
    state: () => state,
    /** Calls `listener` on every change until the returned function is called. */
    subscribe(listener: (next: OfflineState) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  };
};

/** An offline client. */
export type OfflineClient = ReturnType<typeof createOfflineClient>;
