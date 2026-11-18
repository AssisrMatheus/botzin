// The match scene's module: the one definition the registry loads. `resolve` and `planAssets` are the scene's own
// (T-378); `create` builds the match's body on the engine's renderer. The body still lives in
// `renderer/match-engine.ts` and is cut into the scene's own modules by T-380 to T-393.

import type { EngineContext } from '../../engine/engine.ts';
import type {
  Scene,
  SceneContext,
  SceneDefinition
} from '../../engine/scenes/scene-definition.ts';

import { createMatchEngine } from '../../renderer/match-engine.ts';
import { bindMatchLevers } from './match-params.ts';
import { planMatchAssets } from './plan-assets.ts';
import { type MatchData, planMatchTransport, resolveMatch } from './resolve.ts';

/** Builds a match's body: its scene handle and its debug seams, or the failure that stopped the boot. */
export type CreateMatchBody = (
  context: SceneContext<EngineContext>,
  data: MatchData
) => Promise<Error | (MatchSeams & { readonly scene: Scene })>;

/** The seams a match's body hands to the debug capability record, by the name each is exposed under. */
export type MatchSeams = {
  readonly match: unknown;
  readonly net: unknown;
  readonly resources: unknown;
};

/**
 * The scene the loop drives, with its lever groups bound at `activate` and unbound by the scope's disposer, so the
 * registry holds them only while the match is the active scene. Without a lever binder (no debug session, or a
 * production build) the body's own scene is returned and nothing is bound.
 */
// spec: docs/specs/game/engine/scene-levers.md#rules
const withLevers = (
  context: SceneContext<EngineContext>,
  scene: Scene
): Scene => {
  const binder = context.debug?.levers;

  if (binder === undefined) {
    return scene;
  }

  return {
    ...scene,
    /** Binds the match's groups, then activates the body. */
    activate: () => {
      for (const unbind of bindMatchLevers(binder)) {
        context.disposer.add(unbind);
      }

      scene.activate();
    }
  };
};

/**
 * The match's definition over a body factory (the real one, or a fake in a test). The match is exclusive: the previous
 * scene is disposed before its assets load, because two heavy scenes alive at once would exceed the GPU memory budget
 * (ADR 0016).
 */
// spec: docs/specs/game/scenes/match.md#the-scene
export const matchSceneOf = (
  createBody: CreateMatchBody
): SceneDefinition<MatchData, EngineContext> => ({
  /** Builds the body, hands its seams to the debug record when there is one, and returns the scene the loop drives. */
  async create(context, data) {
    const body = await createBody(context, data);

    if (body instanceof Error) {
      return body;
    }

    context.debug?.expose('match', body.match);
    context.debug?.expose('net', body.net);
    context.debug?.expose('resources', body.resources);

    return withLevers(context, body.scene);
  },
  exclusive: true,
  planAssets: planMatchAssets,
  /** The scene's own `resolve`, with the page's transport plan as its capability. */
  resolve: (context, input) =>
    resolveMatch({ ...context, planTransport: planMatchTransport }, input)
});

/** The match scene. */
// spec: docs/specs/game/engine/scene-management.md#the-registry
export const scene = matchSceneOf(createMatchEngine);
