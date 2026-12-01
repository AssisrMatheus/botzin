// The scene manager: loads a scene by name through the fixed lifecycle (Template Method), supersedes an older pending
// transition, disposes the previous scene only after the new one activates (or first, for an exclusive scene),
// cleans up then reports failures, and answers a version mismatch with a reload. Built from injected dependencies, so
// every rule is tested with fake scenes and no GPU.

import type { Disposer } from '../disposer.ts';
import type { FrameFunction } from '../loop.ts';

import { createStore } from '../store.ts';
import { VersionMismatchError, type Versions } from '../versions/versions.ts';
import {
  type AnySceneDefinition,
  type HistoryMode,
  type Navigate,
  type Scene,
  type SceneContext
} from './scene-definition.ts';
import {
  createTransitionScope,
  type SceneAssets,
  type TransitionScope
} from './scope.ts';
import {
  INITIAL_MANAGER_STATE,
  type ManagerEffect,
  managerReducer,
  type ManagerState,
  type TransitionStep
} from './state.ts';

/** The manager's handle. */
export type SceneManager = {
  /** Disposes the active scene and any pending transition; later loads do nothing. */
  readonly dispose: () => void;
  /** Loads `name` with untrusted `input`; resolves with how the transition ended, never rejects. */
  readonly loadScene: (
    name: string,
    input: unknown,
    history?: HistoryMode
  ) => Promise<TransitionOutcome>;
  /** The manager's state, for the debug log and tests. */
  readonly state: () => ManagerState;
};

/** What the manager is built from. */
// spec: docs/specs/game/engine/scene-management.md#tests
export type SceneManagerOptions<Engine> = {
  /** The asset scope of one transition (T-364's scene asset scope in the engine). */
  readonly createAssets: (signal: AbortSignal) => SceneAssets;
  /** One transition's scope; `createTransitionScope` by default. */
  readonly createScope?: (
    createAssets: (signal: AbortSignal) => SceneAssets
  ) => TransitionScope;
  /** The engine's shared capabilities, spread into every scene's context. */
  readonly engine: Engine;
  /** The scene loaded after an exclusive load fails, with the same versions; none when absent. */
  readonly fallback?: string;
  /** Loads a definition by name: the registry's dynamic import, or a fake in tests. */
  readonly loadDefinition: (
    name: string
  ) => Promise<AnySceneDefinition<Engine> | Error>;
  /** Called after the ready event, with the live scene scope. */
  readonly onReady?: (disposer: Disposer) => void;
  /** Publishes status, scene name and versions to the shell bus. */
  readonly publishStatus: (effect: ManagerEffect) => void;
  /** Receives an error thrown after a scene activated (disposing the previous scene, writing the URL, a ready listener). */
  readonly reportError?: (error: Error) => void;
  /** Reloads the page into the client the input requires (versions.md, "When versions do not fit"). */
  readonly requestReload: (error: VersionMismatchError) => void;
  /** Makes `frame` the loop's one function, or nothing with `null`. */
  readonly setFrame: (frame: FrameFunction | null) => void;
  /** The engine's own versions, filled into input that has none. */
  readonly versions: Pick<Versions, 'assets' | 'client'>;
  /** Compiles a created scene's pipelines before its first visible frame; nothing by default. */
  readonly warmUp?: (
    scene: Scene,
    signal: AbortSignal,
    input: unknown
  ) => Promise<void>;
  /** Writes the active scene into the page URL, keeping the `#` fragment; nothing by default. */
  readonly writeUrl?: (
    name: string,
    query: Readonly<Record<string, string>>,
    history: HistoryMode
  ) => void;
};

/** How a `loadScene` ended. A superseded transition is `aborted`, never `failed`. */
export type TransitionOutcome =
  | { readonly error: Error; readonly kind: 'failed' }
  | { readonly kind: 'aborted' }
  | { readonly kind: 'ready' }
  | { readonly kind: 'reloading' };

type Live = { readonly scene: Scene; readonly scope: TransitionScope };

/** Narrows to a plain object. */
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Fills the engine's `client` and `assets` into input that has none (a scene navigating within this page). Input
 * from outside the page keeps its own values, so `resolve` can see a mismatch. Action path; returns a new object.
 */
// spec: docs/specs/game/engine/scene-management.md#versions-on-every-transition
export const fillVersions = (
  input: unknown,
  engine: Pick<Versions, 'assets' | 'client'>
): unknown => {
  if (!isRecord(input)) {
    return input;
  }

  const given = isRecord(input.versions) ? input.versions : {};

  return {
    ...input,
    versions: {
      ...given,
      assets: typeof given.assets === 'string' ? given.assets : engine.assets,
      client: typeof given.client === 'string' ? given.client : engine.client,
      sim: typeof given.sim === 'string' ? given.sim : null
    }
  };
};

/** The versions in resolved data, when it carries them. */
const versionsOf = (data: unknown): null | Versions =>
  isRecord(data) && isRecord(data.versions)
    ? (data.versions as Versions)
    : null;

/** An error from anything a hook threw. */
const asError = (cause: unknown): Error =>
  cause instanceof Error ? cause : new Error(String(cause));

/** Runs every cleanup in ownership order and preserves each failure. */
const cleanUp = (...steps: (() => void)[]): void => {
  const errors: unknown[] = [];
  for (const step of steps) {
    try {
      step();
    } catch (cause) {
      errors.push(cause);
    }
  }
  if (errors.length > 0)
    throw new AggregateError(errors, 'Scene cleanup failed');
};

/** Creates the scene manager. */
// spec: docs/specs/game/engine/scene-management.md#the-scene-lifecycle
export const createSceneManager = <Engine extends object>(
  options: SceneManagerOptions<Engine>
): SceneManager => {
  const { engine, versions } = options;
  const createScope = options.createScope ?? createTransitionScope;
  const effects: ManagerEffect[] = [];
  const store = createStore(INITIAL_MANAGER_STATE, managerReducer, effects);
  let active: Live | null = null;
  let pendingScope: null | TransitionScope = null;
  let disposed = false;

  /** Dispatches a manager action and runs the effects it emitted (the effect runner). */
  const dispatch = (action: Parameters<typeof managerReducer>[1]) => {
    store.dispatch(action);

    for (const effect of effects) {
      options.publishStatus(effect);
    }

    effects.length = 0;
  };

  /** Reports an error thrown after a scene activated; by default rethrown from a microtask so it is seen. */
  const report =
    options.reportError ??
    ((error: Error) => {
      queueMicrotask(() => {
        throw error;
      });
    });

  /** Runs one post-activation step; an error it throws is reported, never a transition failure. */
  const guard = (step: () => void) => {
    try {
      step();
    } catch (cause) {
      report(asError(cause));
    }
  };

  /** Disposes the active scene and its scope. */
  const disposeActive = () => {
    const live = active;

    if (live === null) {
      return;
    }

    active = null;
    cleanUp(
      () => {
        options.setFrame(null);
      },
      () => {
        live.scene.dispose();
      },
      () => {
        live.scope.dispose();
      }
    );
  };

  /** Runs one transition; `generation` identifies it. */
  const run = async (
    name: string,
    input: unknown,
    history: HistoryMode,
    generation: number,
    scope: TransitionScope
  ): Promise<TransitionOutcome> => {
    let created: null | Scene = null;
    let exclusive = false;

    /** Whether this transition is still the current one and not aborted. */
    const isCurrent = () =>
      !disposed &&
      !scope.signal.aborted &&
      store.getState().generation === generation;

    /** Records the step this transition reached. */
    const reach = (step: TransitionStep) => {
      dispatch({ generation, step, type: 'manager/stepReached' });
    };

    /** Releases partial resources once, even if a disposer throws. */
    const release = () => {
      const scene = created;
      created = null;
      cleanUp(() => scene?.dispose(), scope.dispose);
    };

    /** Stops a superseded or disposed transition: its half-created scene and its scope go; nothing is reported. */
    const abort = (): TransitionOutcome => {
      try {
        release();
      } catch (cause) {
        dispatch({ generation, type: 'manager/transitionAborted' });
        return { error: asError(cause), kind: 'failed' };
      }
      dispatch({ generation, type: 'manager/transitionAborted' });

      return { kind: 'aborted' };
    };

    /** Cleans up a failed transition, then reports it, only if it is still the current one. */
    const fail = (error: Error): TransitionOutcome => {
      if (!isCurrent()) {
        return abort();
      }

      try {
        release();
      } catch (cause) {
        error = new AggregateError([error, cause], error.message);
      }
      dispatch({
        generation,
        message: error.message,
        type: 'manager/transitionFailed'
      });

      if (active === null) {
        // An exclusive load disposed the previous scene: nothing is left to draw. The fallback keeps the versions.
        if (
          exclusive &&
          options.fallback !== undefined &&
          options.fallback !== name
        ) {
          const kept = isRecord(input) ? input.versions : undefined;

          void loadScene(options.fallback, { versions: kept });
        }
      } else {
        active.scope.events.emit({ cause: error, type: 'scene:error' });
      }

      return { error, kind: 'failed' };
    };

    try {
      const definition = await options.loadDefinition(name);

      if (!isCurrent()) return abort();
      if (definition instanceof Error) return fail(definition);

      exclusive = definition.exclusive === true;

      const data = await definition.resolve(
        { ...engine, signal: scope.signal, versions },
        fillVersions(input, versions)
      );

      if (!isCurrent()) return abort();

      if (data instanceof VersionMismatchError) {
        scope.dispose();
        dispatch({ generation, type: 'manager/transitionAborted' });
        options.requestReload(data);

        return { kind: 'reloading' };
      }

      if (data instanceof Error) return fail(data);

      const plan = definition.planAssets(data);

      if (exclusive) {
        try {
          disposeActive();
        } finally {
          dispatch({ type: 'manager/previousDisposed' });
        }
      }

      reach('loading');
      scope.events.emit({ type: 'scene:loading' });

      const loaded = await scope.assets.load(plan);

      if (!isCurrent()) return abort();
      if (loaded !== undefined) return fail(loaded);

      reach('creating');

      /** The scene's `navigate`: a transition whose failure is the outcome. */
      const navigate: Navigate = async (next, params, mode) => {
        const outcome = await loadScene(next, params, mode);

        return outcome.kind === 'failed' ? outcome.error : undefined;
      };
      const context: SceneContext<Engine> = {
        ...engine,
        assets: scope.assets,
        disposer: scope.disposer,
        events: scope.events,
        navigate,
        signal: scope.signal
      };
      const scene = await definition.create(context, data);

      if (scene instanceof Error) {
        return isCurrent() ? fail(scene) : abort();
      }

      created = scene;

      if (!isCurrent()) return abort();

      reach('warming');
      await options.warmUp?.(scene, scope.signal, input);

      if (!isCurrent()) return abort();

      reach('activating');
      scene.activate();
      options.setFrame(scene.frame);

      const previous = active;

      active = { scene, scope };
      // `activate` may have navigated synchronously: then the newer transition's scope is the pending one.
      if (pendingScope === scope) pendingScope = null;
      created = null;
      dispatch({
        generation,
        type: 'manager/transitionActivated',
        versions: versionsOf(data)
      });

      // The new scene is live from here: a throw no longer fails the transition (that would dispose the scope of the
      // scene now drawing). Each remaining step is guarded and its error reported.
      if (previous !== null) {
        guard(previous.scene.dispose);
        guard(previous.scope.dispose);
      }

      guard(() => {
        options.writeUrl?.(name, definition.urlQuery?.(data) ?? {}, history);
      });
      guard(() => {
        scope.events.emit({ type: 'scene:ready' });
      });
      guard(() => {
        options.onReady?.(scope.disposer);
      });

      return { kind: 'ready' };
    } catch (cause) {
      return fail(asError(cause));
    }
  };

  /** Starts a transition; a newer call supersedes this one. */
  const loadScene = (
    name: string,
    input: unknown,
    history: HistoryMode = 'replace'
  ): Promise<TransitionOutcome> => {
    if (disposed) {
      return Promise.resolve({ kind: 'aborted' });
    }

    pendingScope?.abort();
    dispatch({ name, type: 'manager/transitionStarted' });

    const scope = createScope(options.createAssets);

    pendingScope = scope;

    return run(name, input, history, store.getState().generation, scope);
  };

  /** Disposes everything; the manager is inert after. */
  const dispose = () => {
    if (disposed) {
      return;
    }

    disposed = true;
    pendingScope?.abort();
    pendingScope = null;
    cleanUp(disposeActive, store.dispose);
  };

  return { dispose, loadScene, state: store.getState };
};
