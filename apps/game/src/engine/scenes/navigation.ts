// Navigation between scenes: the command runner a scene's effect runner calls, and the page URL the shell writes for
// the active scene, which never touches the `#` fragment (room secrets, INV-NET-003).

import type {
  HistoryMode,
  Navigate,
  SceneLifecycleAction
} from './scene-definition.ts';

/** The navigate command a scene's reducer emits after marking itself `leaving`. */
// spec: docs/specs/game/engine/scene-management.md#navigation
export type NavigateCommand = {
  readonly history?: HistoryMode;
  readonly name: string;
  readonly params: unknown;
  readonly type: 'navigate';
};

/**
 * Performs a navigate command: calls `navigate` and, when the transition failed, dispatches the shared
 * `scene/navigationFailed` action back into the scene that is still current. Action path only.
 */
// spec: docs/specs/game/engine/scene-management.md#navigation
export const runNavigateCommand = async (
  command: NavigateCommand,
  navigate: Navigate,
  dispatch: (action: SceneLifecycleAction) => void
): Promise<void> => {
  const failure = await navigate(command.name, command.params, command.history);

  if (failure !== undefined) {
    dispatch({
      cause: failure.message,
      scene: command.name,
      type: 'scene/navigationFailed'
    });
  }
};

/** The query parameter that names the active scene. */
export const SCENE_QUERY_KEY = 'scene';

/**
 * The page URL for the active scene: `href` with `scene=<name>` and the scene's URL-safe params set, every other
 * query parameter (debug flags) kept, and the `#` fragment kept byte for byte.
 */
// spec: docs/specs/game/engine/scene-management.md#navigation
export const sceneUrl = (
  href: string,
  name: string,
  query: Readonly<Record<string, string>>
): string => {
  const hashAt = href.indexOf('#');
  const fragment = hashAt === -1 ? '' : href.slice(hashAt);
  const url = new URL(hashAt === -1 ? href : href.slice(0, hashAt));

  url.searchParams.set(SCENE_QUERY_KEY, name);

  for (const [key, value] of Object.entries(query)) {
    url.searchParams.set(key, value);
  }

  return `${url.origin}${url.pathname}${url.search}${fragment}`;
};
