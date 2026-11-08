// The React side of the bus: one subscription per selected value, through `useSyncExternalStore`, which is the
// only way state reaches components (docs/specs/game/shell.md, "One bus").
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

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

/**
 * Like `useGameState`, but keeps the previous value while `same` says the new one shows the same thing. A value the bus
 * rebuilds every tick would otherwise re-render the component every tick (T-158). `same` must be pure.
 */
export const useGameStateWhere = <T>(
  bus: GameBus,
  select: (state: GameState) => T,
  same: (previous: T, next: T) => boolean
) => {
  const held = useRef<undefined | { readonly value: T }>(undefined);

  return useSyncExternalStore(bus.subscribe, () => {
    const next = select(bus.getState());

    if (held.current !== undefined && same(held.current.value, next)) {
      return held.current.value;
    }

    held.current = { value: next };

    return next;
  });
};
