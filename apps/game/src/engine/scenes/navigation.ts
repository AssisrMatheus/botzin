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
