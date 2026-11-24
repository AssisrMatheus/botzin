// Which validation scene a debug page asked for (T-452). The page loads one scene by name, the match (`shell/Game.tsx`,
// outside the Modern milestone's scope), so the match's definition hands its body (and its composition, so nothing here imports the scene module back) over to this module when the params
// carry a `devScene` request; the match's `resolve`, assets and seam exposure are shared. When the page can load any
// registered scene, `sink` and `feature` become registry entries of their own (T-450, "Questions").
// spec: docs/specs/game/scenes/validation.md#routing
import type { EngineContext } from '../../../engine/engine.ts';
import type { SceneContext } from '../../../engine/scenes/scene-definition.ts';
import type { DevSceneRequest } from '../../params.ts';
import type { MatchData } from '../resolve.ts';
import type { CreateMatchBody, MatchComposition } from '../scene.ts';

/** Composes the requested validation scene; each kind's module is fetched only when asked for. */
// spec: docs/specs/game/scenes/validation.md#routing
export const composeValidationScene = async (
  context: SceneContext<EngineContext>,
  data: MatchData,
  request: DevSceneRequest,
  match: MatchComposition
): ReturnType<CreateMatchBody> =>
  request.kind === 'sink'
    ? (await import('./sink.ts')).composeSink(context, data, match)
    : (await import('./feature.ts')).composeFeature(
        context,
        data,
        request.name,
        match
      );
