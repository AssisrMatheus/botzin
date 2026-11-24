// What the main menu's offline strip shows for an offline state: its words, tone, progress and actions. Pure; the
// container (`OfflineContainer.tsx`) supplies the messages and runs the actions.

import type { OfflineState } from '../../pwa/offline-client.ts';

/** An action's key: what the container runs when it is pressed. */
export type OfflineActionId =
  'download' | 'install' | 'retry' | 'solo' | 'update';

/** The strip's content, or undefined when it is hidden. */
export type OfflineView = {
  readonly actions: readonly OfflineActionId[];
  readonly progress?: {
    readonly done: number;
    readonly fraction: number;
    readonly total: number;
  };
  /** The release's size in whole megabytes. */
  readonly size: number;
  readonly status:
    | { readonly key: 'failed'; readonly reason: string }
    | { readonly key: 'ready'; readonly size: number }
    | {
        readonly key:
          | 'downloading'
          | 'no_connection'
          | 'preparing'
          | 'shell'
          | 'update_ready';
      };
  readonly tone: 'error' | 'normal';
};

/** Bytes as whole megabytes (MiB), at least 1 for a non-empty size. */
export const megabytes = (bytes: number) =>
  bytes <= 0 ? 0 : Math.max(1, Math.round(bytes / 1_048_576));

/**
 * The strip for a state. Hidden where offline play cannot run (a development build, an unsupported browser, a site
 * without the offline worker): the menu then looks as it always did.
 */
// spec: docs/specs/release/offline.md#readiness
export const offlineView = (state: OfflineState): OfflineView | undefined => {
  if (state.phase === 'unsupported' || state.phase === 'unavailable')
    return undefined;
  const size = megabytes(state.release?.totalBytes ?? 0);
  const actions: OfflineActionId[] = [];
  if (state.updateReady) actions.push('update');
  if (state.installable && !state.installed) actions.push('install');
  const base = { size, tone: 'normal' as const };
  switch (state.phase) {
    case 'downloading': {
      const progress = state.progress;
      return {
        ...base,
        actions,
        ...(progress === undefined || progress.totalBytes === 0
          ? {}
          : {
              progress: {
                done: megabytes(progress.doneBytes),
                fraction: Math.min(1, progress.doneBytes / progress.totalBytes),
                total: megabytes(progress.totalBytes)
              }
            }),
        status: { key: 'downloading' }
      };
    }
    case 'failed': {
      return {
        ...base,
        actions: [...actions, 'retry'],
        status: { key: 'failed', reason: state.error ?? '' },
        tone: 'error'
      };
    }
    case 'preparing': {
      return { ...base, actions, status: { key: 'preparing' } };
    }
    case 'ready': {
      const solo = (state.release?.maps.length ?? 0) > 0;
      return {
        ...base,
        actions: solo ? [...actions, 'solo'] : actions,
        status: state.online
          ? state.updateReady
            ? { key: 'update_ready' }
            : { key: 'ready', size }
          : { key: 'no_connection' }
      };
    }
    case 'shell': {
      return {
        ...base,
        actions: state.online ? [...actions, 'download'] : actions,
        status: state.updateReady ? { key: 'update_ready' } : { key: 'shell' }
      };
    }
  }
};

/** The map a solo match plays: `world_1` when the release has it (the default match map), else its first map. */
export const soloMap = (maps: readonly string[]) =>
  maps.includes('world_1') ? 'world_1' : maps[0];
