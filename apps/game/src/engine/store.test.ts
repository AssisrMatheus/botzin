import { describe, expect, test } from 'bun:test';

import { createStore, deepFreeze, foldActions, type Reducer } from './store.ts';

type Action =
  | { readonly by: number; readonly type: 'test/added' }
  | { readonly type: 'test/noop' }
  | { readonly type: 'test/pinged' };

type Effect = { readonly type: 'ping' };

type State = { readonly count: number; readonly tags: readonly string[] };

const INITIAL: State = { count: 0, tags: ['a'] };

/** A small reducer over the test union. */
const reducer: Reducer<State, Action, Effect> = (state, action, emit) => {
  switch (action.type) {
    case 'test/added': {
      return { ...state, count: state.count + action.by };
    }
    case 'test/noop': {
      return state;
    }
    case 'test/pinged': {
      emit({ type: 'ping' });

      return state;
    }
    default: {
      const unhandled: never = action;

      return unhandled;
    }
  }
};

// spec: docs/specs/game/engine/state.md#the-store
describe('createStore', () => {
  test('keeps the reference and notifies nobody when nothing changed', () => {
    const store = createStore(INITIAL, reducer, [], { freeze: false });
    let calls = 0;

    store.subscribe(() => {
      calls += 1;
    });
    store.dispatch({ type: 'test/noop' });

    expect(store.getState()).toBe(INITIAL);
    expect(calls).toBe(0);

    store.dispatch({ by: 2, type: 'test/added' });

    expect(store.getState().count).toBe(2);
    expect(calls).toBe(1);
  });

  test('pushes effects into the caller-owned queue', () => {
    const effects: Effect[] = [];
    const store = createStore(INITIAL, reducer, effects, { freeze: false });

    store.dispatch({ type: 'test/pinged' });
    store.dispatch({ type: 'test/pinged' });

    expect(effects).toEqual([{ type: 'ping' }, { type: 'ping' }]);
  });

  test('delivers from a stable snapshot of listeners', () => {
    const store = createStore(INITIAL, reducer, [], { freeze: false });
    const seen: string[] = [];
    /** Removes listener b; assigned once b subscribes. */
    let unsubscribeB: () => void = () => undefined;

    store.subscribe(() => {
      seen.push('a');
      unsubscribeB();
      store.subscribe(() => {
        seen.push('late');
      });
    });
    unsubscribeB = store.subscribe(() => {
      seen.push('b');
    });
    store.dispatch({ by: 1, type: 'test/added' });

    // `b` was removed and `late` added during the delivery: neither changes it.
    expect(seen).toEqual(['a', 'b']);
  });

  test('freezes accepted states when asked (development builds)', () => {
    const store = createStore({ count: 0, tags: ['a'] }, reducer, [], {
      freeze: true
    });

    expect(Object.isFrozen(store.getState())).toBe(true);
    expect(Object.isFrozen(store.getState().tags)).toBe(true);

    store.dispatch({ by: 1, type: 'test/added' });

    expect(Object.isFrozen(store.getState())).toBe(true);
  });

  test('does not freeze when freezing is off (production)', () => {
    const store = createStore({ count: 0, tags: [] }, reducer, [], {
      freeze: false
    });

    store.dispatch({ by: 1, type: 'test/added' });

    expect(Object.isFrozen(store.getState())).toBe(false);
  });

  test('is inert after dispose', () => {
    const effects: Effect[] = [];
    const store = createStore(INITIAL, reducer, effects, { freeze: false });
    let calls = 0;

    store.subscribe(() => {
      calls += 1;
    });
    store.dispose();
    store.dispatch({ by: 1, type: 'test/added' });
    store.dispatch({ type: 'test/pinged' });
    store.subscribe(() => {
      calls += 1;
    });
    store.dispose();

    expect(store.getState()).toBe(INITIAL);
    expect(effects).toEqual([]);
    expect(calls).toBe(0);
  });

  test('an unsubscribe called twice is harmless', () => {
    const store = createStore(INITIAL, reducer, [], { freeze: false });
    let calls = 0;
    const unsubscribe = store.subscribe(() => {
      calls += 1;
    });

    unsubscribe();
    unsubscribe();
    store.dispatch({ by: 1, type: 'test/added' });

    expect(calls).toBe(0);
  });
});

describe('deepFreeze', () => {
  test('freezes nested arrays and objects and leaves primitives alone', () => {
    const value = deepFreeze({ list: [{ x: 1 }], name: 'n' });

    expect(Object.isFrozen(value.list[0])).toBe(true);
    expect(deepFreeze(3)).toBe(3);
    expect(deepFreeze(null)).toBe(null);
  });
});

// spec: docs/specs/game/engine/state.md#tests
describe('foldActions', () => {
  test('folds actions and collects effects', () => {
    const { effects, state } = foldActions(reducer, INITIAL, [
      { by: 2, type: 'test/added' },
      { type: 'test/pinged' },
      { by: 3, type: 'test/added' }
    ]);

    expect(state.count).toBe(5);
    expect(effects).toEqual([{ type: 'ping' }]);
    expect(JSON.parse(JSON.stringify(state))).toEqual(state);
  });
});
