// The scene asset scope: one per transition, tied to its abort signal, the scene's only way to reach assets. It holds
// the leases (a Proxy over the runtime's bundles) and gives them all back on dispose. Readiness is a value per name.

import type { AssetPlan } from '../scenes/scope.ts';
import type { AssetRuntime } from './asset-runtime.ts';
import type { LoadedBundle } from './bundle-cache.ts';
import type { Priority } from './fetch-queue.ts';
import type { Readiness } from './readiness.ts';

import { createStore } from '../store.ts';
import { abortError, isAbortError } from './fetch-queue.ts';
import { manifestBytes } from './manifest.ts';
import {
  INITIAL_SCOPE_STATE,
  type Lane,
  type ScopeEffect,
  scopeReducer
} from './scope.state.ts';

/** The scope's handle. */
// spec: docs/specs/game/engine/asset-loading.md#the-scene-asset-scope
export type AssetScope = {
  /** A lease decided while the scene runs, outside the plan; recorded with the lanes' leases. */
  readonly acquireOne: (name: string, priority: Priority) => Promise<Readiness>;
  /** Aborts what is pending and releases every lease, planned or not. Idempotent. */
  readonly dispose: () => void;
  /** A loaded bundle, synchronously; a returned error when it is not loaded (yet). */
  readonly get: (name: string) => Error | LoadedBundle;
  /** Leases this scope holds on `name` (for tests). */
  readonly leases: (name: string) => number;
  /** Plans both lanes; resolves when the blocking lane is ready, or with the error that stopped it. */
  readonly load: (plan: AssetPlan) => Promise<Error | undefined>;
  /** Gives one `acquireOne` lease back; a release with none held is ignored. */
  readonly releaseOne: (name: string) => void;
  /** Releases all registered low-priority requests after activation. */
  readonly startPrefetch: () => void;
  /** The readiness of a planned or acquired name; `unplanned` otherwise. Never rejects, never acquires. */
  readonly whenReady: (name: string) => Promise<Readiness>;
};

/** What the scope is built from. */
export type AssetScopeOptions = {
  /** Publishes the blocking lane's byte progress (monotonic) towards the shell bus. */
  readonly onProgress?: (loaded: number, total: number) => void;
  readonly runtime: Pick<AssetRuntime, 'acquire' | 'release'>;
  /** The transition's signal: aborting it aborts the scope's pending loads. */
  readonly signal: AbortSignal;
};

/** Creates a scope over `runtime`. */
// spec: docs/specs/game/engine/asset-loading.md#the-scene-asset-scope
export const createAssetScope = (options: AssetScopeOptions): AssetScope => {
  const { runtime } = options;
  const controller = new AbortController();
  const activation = Promise.withResolvers<undefined>();
  const effects: ScopeEffect[] = [];
  const store = createStore(INITIAL_SCOPE_STATE, scopeReducer, effects);
  // Every lease this scope holds on the runtime, by name: the one table lanes and `acquireOne` share.
  const leases = new Map<string, number>();
  // How many of those leases `acquireOne` took, so `releaseOne` can give back only those, once each.
  const oneLeases = new Map<string, number>();
  const outcomes = new Map<string, Promise<Readiness>>();
  const loaded = new Map<string, LoadedBundle>();
  let disposed = false;

  /** Dispatches and publishes the progress effects. */
  const dispatch = (action: Parameters<typeof scopeReducer>[1]) => {
    store.dispatch(action);

    for (const effect of effects)
      options.onProgress?.(effect.loaded, effect.total);

    effects.length = 0;
  };

  /** Adds `delta` leases on `name` to the table. */
  const count = (table: Map<string, number>, name: string, delta: number) => {
    const next = (table.get(name) ?? 0) + delta;

    if (next === 0) table.delete(name);
    else table.set(name, next);
  };

  /** One lease on `name` from the runtime, as a readiness value. */
  const acquireLease = async (
    name: string,
    lane: Lane,
    priority: Priority
  ): Promise<Readiness> => {
    const blocking = lane === 'blocking';
    let ownBytes = 0;
    let arrived = 0;

    try {
      const bundle = await runtime.acquire(name, {
        onManifest: blocking
          ? (manifest) => {
              ownBytes = manifestBytes(manifest);
              dispatch({
                bytes: ownBytes,
                type: 'scope/blockingManifestArrived'
              });
            }
          : undefined,
        onProgress: blocking
          ? (deltaBytes) => {
              arrived += deltaBytes;
              dispatch({
                bytes: deltaBytes,
                type: 'scope/blockingBytesArrived'
              });
            }
          : undefined,
        priority,
        signal: controller.signal
      });

      if (disposed) {
        // The scene went while the lease was on its way: give it straight back.
        runtime.release(name);

        return { status: 'aborted' };
      }

      count(leases, name, 1);
      loaded.set(name, bundle);

      // A bundle another scope was already loading reported its earlier chunks there: top up to its full size.
      if (blocking && arrived < ownBytes) {
        dispatch({
          bytes: ownBytes - arrived,
          type: 'scope/blockingBytesArrived'
        });
      }

      dispatch({ name, status: 'ready', type: 'scope/settled' });

      return { bundle, status: 'ready' };
    } catch (cause) {
      if (disposed || isAbortError(cause)) {
        dispatch({ name, status: 'aborted', type: 'scope/settled' });

        return { status: 'aborted' };
      }

      const error = cause instanceof Error ? cause : new Error(String(cause));

      dispatch({ name, status: 'failed', type: 'scope/settled' });

      return { error, status: 'failed' };
    }
  };

  /** Registers `name` in `lane` and starts its lease, once per name for the lanes. */
  const plan = (
    name: string,
    lane: Exclude<Lane, 'acquired'>,
    priority: Priority
  ): Promise<Readiness> => {
    const existing = outcomes.get(name);

    if (existing !== undefined) return existing;

    dispatch({ lane, name, type: 'scope/planned' });

    const outcome =
      lane === 'prefetch'
        ? activation.promise.then(() =>
            disposed
              ? { status: 'aborted' as const }
              : acquireLease(name, lane, priority)
          )
        : acquireLease(name, lane, priority);

    outcomes.set(name, outcome);

    return outcome;
  };

  /** Registers both lanes and waits for the blocking downloads. */
  const load = async (assetPlan: AssetPlan): Promise<Error | undefined> => {
    if (disposed) return abortError();

    // Every name is registered before any is awaited, so `whenReady` answers for a prefetch name at once.
    const blocking = assetPlan.blocking.map((name) =>
      plan(name, 'blocking', 'high')
    );

    for (const name of assetPlan.prefetch) void plan(name, 'prefetch', 'low');

    for (const outcome of await Promise.all(blocking)) {
      if (outcome.status === 'failed') return outcome.error;
      if (outcome.status === 'aborted') return abortError();
    }

    return undefined;
  };

  /** Takes one lease decided while the scene runs. */
  const acquireOne = async (
    name: string,
    priority: Priority
  ): Promise<Readiness> => {
    if (disposed) return { status: 'aborted' };

    if (!outcomes.has(name))
      dispatch({ lane: 'acquired', name, type: 'scope/planned' });

    const outcome = acquireLease(name, 'acquired', priority);

    outcomes.set(name, outcome);

    const readiness = await outcome;

    if (readiness.status === 'ready') count(oneLeases, name, 1);

    return readiness;
  };

  /** Gives one `acquireOne` lease back. */
  const releaseOne = (name: string) => {
    if (disposed || (oneLeases.get(name) ?? 0) === 0) return;

    count(oneLeases, name, -1);
    count(leases, name, -1);

    if (!leases.has(name)) loaded.delete(name);

    runtime.release(name);
  };

  /** Releases everything this owner holds; it is inert after. */
  const dispose = () => {
    if (disposed) return;

    disposed = true;
    controller.abort();
    activation.resolve(undefined);

    for (const [name, held] of leases) {
      for (let index = 0; index < held; index += 1) runtime.release(name);
    }

    leases.clear();
    oneLeases.clear();
    loaded.clear();
    dispatch({ type: 'scope/disposed' });
    store.dispose();
  };

  if (options.signal.aborted) dispose();
  else options.signal.addEventListener('abort', dispose, { once: true });

  return {
    acquireOne,
    dispose,
    /** A loaded bundle, or an error when it is not loaded. */
    get: (name) =>
      loaded.get(name) ??
      new Error(
        `bundle ${name} is not loaded in this scope (deferred, failed or unplanned)`
      ),
    /** Leases held on a name or id. */
    leases: (name) => leases.get(name) ?? 0,
    load,
    releaseOne,
    /** Starts background downloads once the scene is ready. */
    startPrefetch: () => {
      activation.resolve(undefined);
    },
    /** The readiness of a planned or acquired name. */
    whenReady: (name) =>
      outcomes.get(name) ?? Promise.resolve({ status: 'unplanned' })
  };
};
