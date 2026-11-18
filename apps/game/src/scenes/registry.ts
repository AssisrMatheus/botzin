// Scene name to a dynamic import of its module, so a scene's code is fetched only when a player goes there. The
// composition root (`shell/Game.tsx`) passes `loadSceneDefinition` to the engine; this file holds only dynamic imports,
// so importing it statically pulls no scene code or three.js into the first chunk.

import type { AnySceneDefinition } from '../engine/scenes/scene-definition.ts';
import type { SceneName } from './params.ts';

import { UnknownSceneError } from '../engine/scenes/scene-definition.ts';

/** A scene module: it exports one definition named `scene`. */
type SceneModule = { readonly scene: AnySceneDefinition<object> };

/**
 * Every scene, by name. Still empty, and `Partial`, until the match's definition has its `create` and is registered
 * (T-379): its params, `resolve` and `planAssets` exist (T-378), the scene does not run through the manager yet.
 */
// spec: docs/specs/game/engine/scene-management.md#the-registry
export const sceneModules: Partial<
  Record<SceneName, () => Promise<SceneModule>>
> = {};

/** Whether `name` is a registered scene (a name read from a URL is untrusted). */
const isSceneName = (name: string): name is SceneName =>
  Object.hasOwn(sceneModules, name);

/** Loads a scene's definition by name; an unknown name is a returned `UnknownSceneError`. */
// spec: docs/specs/game/engine/scene-management.md#the-registry
export const loadSceneDefinition = async (
  name: string
): Promise<AnySceneDefinition<object> | Error> => {
  if (!isSceneName(name)) {
    return new UnknownSceneError(name);
  }

  const load = sceneModules[name];

  return load === undefined
    ? new UnknownSceneError(name)
    : (await load()).scene;
};
