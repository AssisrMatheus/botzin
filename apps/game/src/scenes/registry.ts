// Scene name to a dynamic import of its module, so a scene's code is fetched only when a player goes there. The
// composition root (`shell/Game.tsx`) passes `loadSceneDefinition` to the engine; this file holds only dynamic imports,
// so importing it statically pulls no scene code or three.js into the first chunk.

import type { AnySceneDefinition } from '../engine/scenes/scene-definition.ts';
import type { SceneName } from './params.ts';

import { UnknownSceneError } from '../engine/scenes/scene-definition.ts';

/** A scene module: it exports one definition named `scene`. */
type SceneModule = { readonly scene: AnySceneDefinition<object> };

/** Every scene, by name. Empty until the first scene lands (the match, T-370). */
// spec: docs/specs/game/engine/scene-management.md#the-registry
// eslint-disable-next-line @typescript-eslint/no-generated-empty-object-type -- empty until the first scene lands (T-370)
export const sceneModules = {} satisfies Record<
  SceneName,
  () => Promise<SceneModule>
>;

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

  const load: () => Promise<SceneModule> = sceneModules[name];

  return (await load()).scene;
};
