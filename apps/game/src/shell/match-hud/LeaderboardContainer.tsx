// spec: docs/specs/ui/hud.md#gameleaderboard
// Container of `GameLeaderboard`: the client lines on the bus (`HudView.clients`) as the player list's rows, shown
// while the list is pushed (`togglePlayerList`, F2, `controls.view().playerList`, T-161).
import { GameLeaderboard } from '@botzin/ui/hud/game-leaderboard';
import { createMemo, Show, untrack } from 'solid-js';

import type { GameBus } from '../game-bus.ts';

import { createBusSignal, createBusSignalWhere } from '../bus-signals.ts';
import { clientsSame } from '../hud/player-list.ts';
import { leaderboardRows } from './hud-rules.ts';

/** No client line yet. */
const NO_CLIENTS: readonly never[] = [];

/**
 * Feeds the leaderboard from the bus.
 * @param props the bus
 * @param props.bus the shell's bus
 * @returns the leaderboard while the list is pushed
 */
export const LeaderboardContainer = (props: { readonly bus: GameBus }) => {
  const bus = untrack(() => props.bus);
  const shown = createBusSignal(
    bus,
    (state) => state.match?.playerList === true
  );
  const clients = createBusSignalWhere(
    bus,
    (state) => state.match?.clients ?? NO_CLIENTS,
    clientsSame
  );
  const rows = createMemo(() => leaderboardRows(clients()));

  return (
    <Show when={shown()}>
      <GameLeaderboard rows={rows()} />
    </Show>
  );
};
