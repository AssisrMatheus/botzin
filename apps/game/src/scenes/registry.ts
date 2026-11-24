// Scene name to a dynamic import of its module, so a scene's code is fetched only when a player goes there. The
// composition root (`shell/Game.tsx`) passes `loadSceneDefinition` to the engine; this file holds only dynamic imports,
// so importing it statically pulls no scene code or three.js into the first chunk.

import type { EngineContext } from '../engine/engine.ts';
import type { AnySceneDefinition } from '../engine/scenes/scene-definition.ts';
import type { mountLobbyScene } from './lobby/scene.ts';
import type { SceneName } from './params.ts';

import { UnknownSceneError } from '../engine/scenes/scene-definition.ts';

/** A scene module: it exports one definition named `scene`. */
type SceneModule = { readonly scene: AnySceneDefinition<EngineContext> };

/** Every scene, by name: a scene's code is fetched only when a player goes there. */
// spec: docs/specs/game/engine/scene-management.md#the-registry
export const sceneModules = {
  /** The match (every build has it; what it can load depends on the build's assets). */
  match: () => import('./match/scene.ts')
} satisfies Record<SceneName, () => Promise<SceneModule>>;

/** Loads the menu's transient WebGPU view independently of the match engine. */
export const loadMenuPreviewRenderer = () =>
  import('./menu-preview/renderer.ts');

/** Whether `name` is a registered scene (a name read from a URL is untrusted). */
const isSceneName = (name: string): name is SceneName =>
  Object.hasOwn(sceneModules, name);

/** Loads a scene's definition by name; an unknown name is a returned `UnknownSceneError`. */
// spec: docs/specs/game/engine/scene-management.md#the-registry
export const loadSceneDefinition = async (
  name: string
): Promise<AnySceneDefinition<EngineContext> | Error> => {
  if (!isSceneName(name)) {
    return new UnknownSceneError(name);
  }

  const load: () => Promise<SceneModule> = sceneModules[name];

  return (await load()).scene;
};

export type { LobbyChoices } from './lobby/scene.ts';
/** A presentation-only mount with its own asynchronous lifetime. */
export type LobbyMount = typeof mountLobbyScene;
/** Loads the background after the shell is interactive. */
// spec: docs/specs/game/pre-match.md#landing
export const loadLobbyScene = () => import('./lobby/scene.ts');
