// spec: docs/specs/game/shell.md#one-bus
// The Solid side of the bus: one signal per selected value, fed by one bus subscription, which is the only way state
// reaches components (docs/specs/game/shell.md, "One bus"). Each primitive subscribes when the component that calls it
// is created and unsubscribes when its owner is disposed.
import { type Accessor, createSignal, onCleanup } from 'solid-js';

import type { GameBus, GameEvent, GameState } from './game-bus.ts';

/**
 * Reads one value of the bus state as a signal; `select` must return a primitive or an object the state already holds,
 * so an unchanged value is the same value (`===`) and changes nothing.
 */
export const createBusSignal = <T>(
  bus: GameBus,
  select: (state: GameState) => T
): Accessor<T> => createBusSignalWhere(bus, select, Object.is);

/** Counts the events of one type since the calling component was created. */
export const createEventCount = (bus: GameBus, type: GameEvent['type']) => {
  const [count, setCount] = createSignal(0);

  onCleanup(
    bus.onEvent((event) => {
      if (event.type === type) {
        setCount((previous) => previous + 1);
      }
    })
  );

  return count;
};

/**
 * Like `createBusSignal`, but keeps the previous value while `same` says the new one shows the same thing: a value the
 * bus rebuilds every tick would otherwise update every binding that reads it every tick (T-158). `same` must be pure.
 */
export const createBusSignalWhere = <T>(
  bus: GameBus,
  select: (state: GameState) => T,
  same: (previous: T, next: T) => boolean
): Accessor<T> => {
  // The value is boxed: a function value would otherwise be taken for a derived signal's compute or a setter's updater.
  // `last` is the value shown; a bus change that `same` calls equal writes nothing, so a tick makes no box.
  let last = select(bus.getState());
  const [held, setHeld] = createSignal({ value: last }, { equals: false });

  onCleanup(
    bus.subscribe(() => {
      const next = select(bus.getState());

      if (!same(last, next)) {
        last = next;
        setHeld({ value: next });
      }
    })
  );

  return () => held().value;
};
