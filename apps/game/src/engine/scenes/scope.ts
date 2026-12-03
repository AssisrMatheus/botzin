// One transition's scope: its abort signal, its disposer, its asset scope and its event bus. Created by the scene
// manager for each `loadScene`, disposed with the scene it built or when the transition is superseded or fails.

import type { SceneEvent } from './scene-definition.ts';

import { createDisposer, type Disposer } from '../disposer.ts';
import { createEventBus, type EventBus } from '../event-bus.ts';

/** Which bundles block a scene's creation and which load in the background (asset-loading.md). */
// spec: docs/specs/game/engine/asset-loading.md#the-scene-asset-scope
export type AssetPlan = {
  readonly blocking: readonly string[];
  readonly prefetch: readonly string[];
};

/**
 * The part of a scene asset scope the manager drives: start both lanes and wait for the blocking one, then release
 * every lease. T-364 builds the full scope (`get`, `whenReady`, `acquireOne`) on this shape.
 */
export type SceneAssets = {
  /** Releases every lease this scope holds. */
  readonly dispose: () => void;
  /** Plans both lanes; resolves when the blocking lane is ready, or to the error that stopped it. */
  readonly load: (plan: AssetPlan) => Promise<Error | undefined>;
  /** Starts registered background requests after activation. */
  readonly startPrefetch?: () => void;
};

/** One transition's scope. */
// spec: docs/specs/game/engine/scene-management.md#transitions
export type TransitionScope = {
  /** Aborts the signal (supersession); does not dispose. */
  readonly abort: () => void;
  readonly assets: SceneAssets;
  /** Aborts the signal, then runs the disposer: the asset scope and the event bus are on it. Idempotent. */
  readonly dispose: () => void;
  readonly disposer: Disposer;
  readonly events: EventBus<SceneEvent>;
  readonly signal: AbortSignal;
};

/** Creates a scope whose asset scope comes from `createAssets`. */
// spec: docs/specs/game/engine/scene-management.md#transitions
export const createTransitionScope = (
  createAssets: (signal: AbortSignal) => SceneAssets
): TransitionScope => {
  const controller = new AbortController();
  const disposer = createDisposer();
  const events = createEventBus<SceneEvent>();
  const assets = createAssets(controller.signal);
  if (assets.startPrefetch) events.on('scene:ready', assets.startPrefetch);

  disposer.add(() => {
    events.dispose();
  });
  disposer.add(() => {
    assets.dispose();
  });

  return {
    /** Aborts the signal. */
    abort: () => {
      controller.abort();
    },
    assets,
    /** Aborts the signal and runs the disposer. */
    dispose: () => {
      controller.abort();
      disposer.dispose();
    },
    disposer,
    events,
    signal: controller.signal
  };
};
