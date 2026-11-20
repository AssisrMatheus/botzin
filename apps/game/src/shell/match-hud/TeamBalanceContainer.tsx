// spec: docs/specs/ui/hud.md#teambalance
// Container of `TeamBalance`: team 1's share of the totals on the bus (`hud-rules.ts` `teamBalance`, the original
// server's rule). The original's progress control swaps to a new value, so no tween.
import { TeamBalance } from '@botzin/ui/hud/team-balance';
import { untrack } from 'solid-js';

import type { GameBus } from '../game-bus.ts';

import { createBusSignal } from '../bus-signals.ts';
import { teamBalance } from './hud-rules.ts';

/**
 * Feeds the balance from the bus.
 * @param props the bus
 * @param props.bus the shell's bus
 * @returns the balance
 */
export const TeamBalanceContainer = (props: { readonly bus: GameBus }) => {
  const bus = untrack(() => props.bus);
  const balance = createBusSignal(bus, (state) =>
    teamBalance(
      state.match?.teamScores[0] ?? 0,
      state.match?.teamScores[1] ?? 0
    )
  );

  return <TeamBalance balance={balance()} />;
};
