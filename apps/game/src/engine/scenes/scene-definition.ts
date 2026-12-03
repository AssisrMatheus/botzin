// The contract between the scene manager and every scene module: the definition's hooks, the scene it creates, the
// contexts it receives, the shared lifecycle events and actions, and the unknown-scene error.

import type { Disposer } from '../disposer.ts';
import type { EventBus } from '../event-bus.ts';
import type { FrameInfo } from '../loop.ts';
import type { Versions } from '../versions/versions.ts';
import type { AssetPlan, SceneAssets } from './scope.ts';

/** Any definition, as the registry and the manager hold it. */
export type AnySceneDefinition<Engine> = SceneDefinition<unknown, Engine>;

/** How a navigation writes the page URL. */
export type HistoryMode = 'push' | 'replace';

/** `context.navigate`: the only way one scene affects another. */
// spec: docs/specs/game/engine/scene-management.md#navigation
export type Navigate = (
  name: string,
  params: unknown,
  history?: HistoryMode
) => Promise<Error | undefined>;

/** What `resolve` receives: the engine's capabilities, its versions and the transition's signal. */
export type ResolveContext<Engine> = Engine & {
  /** Aborted when the transition is superseded. */
  readonly signal: AbortSignal;
  /** The engine's `client` and `assets` versions, to compare the input's against. */
  readonly versions: Pick<Versions, 'assets' | 'client'>;
};

/** A created scene: draws nothing until `activate`; the manager disposes it. */
// spec: docs/specs/game/engine/scene-management.md#the-scene-lifecycle
export type Scene = {
  /** Attaches input and publishes the first UI state; the manager then makes `frame` the loop's one function. */
  readonly activate: () => void;
  /** Releases everything the scene created that is not on its scope's disposer. */
  readonly dispose: () => void;
  /** The scene's per-frame function: sim step, drivers, animation, camera, effects, audio, render. */
  readonly frame: (info: FrameInfo) => void;
  /**
   * Compiles the scene's GPU pipelines before its first visible frame (shader-warm-up.md): the manager awaits it between
   * `create` and `activate` and stops waiting when `signal` aborts. Draws nothing the player sees.
   */
  readonly warmUp?: (signal: AbortSignal) => Promise<void>;
};

/** What `create` receives: the engine's shared capabilities plus the transition's scope. */
// spec: docs/specs/game/engine/engine-and-scene.md#the-engine
export type SceneContext<
  Engine,
  Event extends SceneEvent = SceneEvent
> = Engine & {
  /** The scene's asset scope. */
  readonly assets: SceneAssets;
  /** The scope's disposer: every resource the scene creates is registered here. */
  readonly disposer: Disposer;
  /** The scene's own event bus. */
  readonly events: EventBus<Event>;
  /** Sends the player to another scene; resolves to the failure, if the transition failed (a command's outcome). */
  readonly navigate: Navigate;
  /** Aborted when the transition is superseded or the scene disposed. */
  readonly signal: AbortSignal;
};

/**
 * One scene module's definition. The manager runs the hooks in a fixed order (Template Method): `resolve`,
 * `planAssets`, the asset load, `create`, warm-up, `activate`. Hooks use method syntax so a definition over its own
 * `Data` fits the registry's `SceneDefinition<unknown, …>`.
 */
// spec: docs/specs/game/engine/scene-management.md#the-scene-lifecycle
export type SceneDefinition<
  Data,
  Engine,
  Event extends SceneEvent = SceneEvent
> = {
  /** Builds the graph, views, drivers and store from the resolved data; draws nothing yet. */
  create(
    context: SceneContext<Engine, Event>,
    data: Data
  ): Promise<Error | Scene>;
  /** Dispose the previous scene before loading assets (two heavy scenes would exceed the GPU memory budget). */
  readonly exclusive?: boolean;
  /** Pure: which bundles block creation and which load in the background. */
  planAssets(data: Data): AssetPlan;
  /** Narrows untrusted input into the scene's data, checks versions, fetches what planning needs. */
  resolve(
    context: ResolveContext<Engine>,
    input: unknown
  ): Promise<Data | Error>;
  /** The URL-safe params the shell writes into the address bar for this scene; none by default. */
  urlQuery?(data: Data): Readonly<Record<string, string>>;
};

/** The events every scene's bus carries; a scene adds its own members to its own union. */
// spec: docs/specs/game/engine/scene-management.md#the-scene-event-bus
export type SceneEvent =
  | {
      readonly cause: Error;
      readonly name: string;
      readonly type: 'asset:failed';
    }
  | { readonly cause: Error; readonly type: 'scene:error' }
  | { readonly handle: number; readonly type: 'pointer:click' }
  | { readonly handle: number; readonly type: 'pointer:enter' }
  | { readonly handle: number; readonly type: 'pointer:leave' }
  | {
      readonly lane: 'deferred' | 'prefetch' | 'required';
      readonly name: string;
      readonly type: 'asset:request';
    }
  | { readonly name: string; readonly type: 'asset:prefetch' }
  | { readonly name: string; readonly type: 'asset:ready' }
  | { readonly type: 'scene:loading' }
  | { readonly type: 'scene:ready' };

/** The shared lifecycle actions every scene's action union includes. */
// spec: docs/specs/game/engine/state.md#actions
export type SceneLifecycleAction =
  | {
      readonly cause: string;
      readonly name: string;
      readonly type: 'scene/bundleFailed';
    }
  | {
      readonly cause: string;
      readonly scene: string;
      readonly type: 'scene/navigationFailed';
    }
  | { readonly name: string; readonly type: 'scene/bundleArrived' }
  | { readonly type: 'scene/leaveRequested' }
  | { readonly type: 'scene/ready' };

/** Returned for a scene name the registry does not know (a name read from a URL). */
// spec: docs/specs/game/engine/scene-management.md#the-registry
export class UnknownSceneError extends Error {
  override name = 'UnknownSceneError';

  /** Builds the error for `scene`. */
  constructor(scene: string) {
    super(`no scene named ${JSON.stringify(scene)}`);
  }
}
