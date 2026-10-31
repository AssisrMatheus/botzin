// The React side of the bus: one subscription per selected value, through `useSyncExternalStore`, which is the
// only way state reaches components (docs/specs/game/shell.md, "One bus").
import { useEffect, useState, useSyncExternalStore } from 'react';

import type { GameBus, GameEvent, GameState } from './game-bus.ts';

/** Reads one value of the bus state; `select` must return a primitive or an object the state already holds. */
export const useGameState = <T>(
  bus: GameBus,
  select: (state: GameState) => T
) => useSyncExternalStore(bus.subscribe, () => select(bus.getState()));

/** Counts the events of one type since mount. */
export const useEventCount = (bus: GameBus, type: GameEvent['type']) => {
  const [count, setCount] = useState(0);

  useEffect(
    () =>
      bus.onEvent((event) => {
        if (event.type === type) {
          setCount((previous) => previous + 1);
        }
      }),
    [bus, type]
  );

  return count;
};
