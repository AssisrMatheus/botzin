import type { OfflineState } from '../../pwa/offline-client.ts';

/** Menu actions that need a player gesture. Preparation runs in the background. */
// spec: docs/specs/release/offline.md#readiness
export const offlineActions = (state: OfflineState) => {
  const actions: ('download' | 'retry' | 'solo' | 'update')[] = [];
  if (state.updateReady) actions.push('update');
  if (state.phase === 'shell' && state.online) actions.push('download');
  if (state.phase === 'failed' && state.online) actions.push('retry');
  if (state.phase === 'ready' && state.release?.maps.length)
    actions.push('solo');
  return actions;
};

/** The map a solo match plays: `world_1` when the release has it (the default match map), else its first map. */
export const soloMap = (maps: readonly string[]) =>
  maps.includes('world_1') ? 'world_1' : maps[0];
