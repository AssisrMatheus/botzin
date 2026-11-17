// The reducer store of the cold path: plain-data state changed only by typed actions folded through a pure reducer,
// with effects pushed into a queue the caller owns. Action path only; the frame path never dispatches per frame.

/** Pushes one effect into the caller-owned queue. */
// spec: docs/specs/game/engine/state.md#the-reducer
export type Emit<Effect> = (effect: Effect) => void;

/** A pure reducer: returns the next state (the same reference when nothing changed) and emits effects as data. */
// spec: docs/specs/game/engine/state.md#the-reducer
export type Reducer<State, Action, Effect> = (
  state: State,
  action: Action,
  emit: Emit<Effect>
) => State;

/** The store's handle: read, dispatch, subscribe, dispose. */
// spec: docs/specs/game/engine/state.md#the-store
export type Store<State, Action> = {
  /** Runs the reducer; notifies subscribers only when the state reference changed. Does nothing after `dispose`. */
  readonly dispatch: (action: Action) => void;
  /** Drops every subscriber; later dispatches do nothing. Idempotent. */
  readonly dispose: () => void;
  /** The current state; replaced on change, so identity is a valid change check. */
  readonly getState: () => State;
  /** Adds a listener for state changes; returns its unsubscribe function. */
  readonly subscribe: (listener: () => void) => () => void;
};

/** Options of `createStore`; tests set `freeze` explicitly. */
export type StoreOptions = {
  /** Freeze every accepted state deeply (action path only). Defaults to development builds. */
  readonly freeze?: boolean;
};

/**
 * Freezes a plain-data value and everything it holds. Only the store calls it, and only on the action path, where
 * frozen objects cost nothing that matters; the frame path never reads a value frozen this way per frame.
 */
// spec: docs/specs/game/engine/state.md#the-store
export const deepFreeze = <Value>(value: Value): Value => {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) {
    return value;
  }

  Object.freeze(value);

  for (const key of Object.keys(value)) {
    deepFreeze((value as Record<string, unknown>)[key]);
  }

  return value;
};

/** Whether this build freezes state: development builds (Vite's `DEV`), never production. */
const isDevelopmentBuild = (): boolean =>
  (import.meta as { env?: { DEV?: boolean } }).env?.DEV === true;

/**
 * Creates a store over `reducer`, starting at `initialState`. Effects the reducer emits are pushed into `effects`, the
 * queue its owner holds: the owner runs them right after `dispatch` returns and clears the queue by length.
 */
// spec: docs/specs/game/engine/state.md#the-store
export const createStore = <State, Action, Effect>(
  initialState: State,
  reducer: Reducer<State, Action, Effect>,
  effects: Effect[],
  options: StoreOptions = {}
): Store<State, Action> => {
  const freeze = options.freeze ?? isDevelopmentBuild();
  let state = freeze ? deepFreeze(initialState) : initialState;
  let disposed = false;
  const listeners = new Set<() => void>();
  // Delivery runs over a snapshot made when the set changes, not per dispatch: a listener added or removed during a
  // delivery does not change that delivery.
  let order: (() => void)[] | undefined;
  /** Pushes an effect into the queue. */
  const emit: Emit<Effect> = (effect) => {
    effects.push(effect);
  };

  /** Runs the reducer and notifies on a changed reference. */
  const dispatch = (action: Action) => {
    if (disposed) {
      return;
    }

    const next = reducer(state, action, emit);

    if (next === state) {
      return;
    }

    state = freeze ? deepFreeze(next) : next;
    order ??= [...listeners];

    const snapshot = order;

    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- an indexed loop makes no iterator
    for (let index = 0; index < snapshot.length; index += 1) {
      snapshot[index]?.();
    }
  };

  /** Adds a state listener; returns its unsubscribe. */
  const subscribe = (listener: () => void) => {
    if (disposed) {
      return () => undefined;
    }

    listeners.add(listener);
    order = undefined;

    return () => {
      if (listeners.delete(listener)) {
        order = undefined;
      }
    };
  };

  /** Drops every listener; the store is inert after. */
  const dispose = () => {
    disposed = true;
    listeners.clear();
    order = undefined;
  };

  /** The current state. */
  const getState = () => state;

  return { dispatch, dispose, getState, subscribe };
};

/**
 * Folds `actions` through `reducer` from `initialState` with its own effect collector: the body of most reducer
 * tests. Pure; usable anywhere a reducer is tested.
 */
// spec: docs/specs/game/engine/state.md#tests
export const foldActions = <State, Action, Effect>(
  reducer: Reducer<State, Action, Effect>,
  initialState: State,
  actions: readonly Action[]
): { effects: Effect[]; state: State } => {
  const effects: Effect[] = [];
  /** Pushes an effect into the queue. */
  const emit: Emit<Effect> = (effect) => {
    effects.push(effect);
  };
  let state = initialState;

  for (const action of actions) {
    state = reducer(state, action, emit);
  }

  return { effects, state };
};
