import { describe, expect, test } from 'bun:test';

import { foldActions } from '../store.ts';
import { INITIAL_MANAGER_STATE, managerReducer } from './state.ts';

// spec: docs/specs/game/engine/scene-management.md#transitions
describe('managerReducer', () => {
  test('a started transition becomes active when it activates', () => {
    const { effects, state } = foldActions(
      managerReducer,
      INITIAL_MANAGER_STATE,
      [
        { name: 'menu', type: 'manager/transitionStarted' },
        { generation: 1, step: 'loading', type: 'manager/stepReached' },
        { generation: 1, type: 'manager/transitionActivated', versions: null }
      ]
    );

    expect(state).toEqual({
      active: { generation: 1, name: 'menu' },
      generation: 1,
      pending: null
    });
    expect(effects.map((effect) => effect.status)).toEqual([
      'loading',
      'ready'
    ]);
    expect(JSON.parse(JSON.stringify(state))).toEqual(state);
  });

  test('a superseded transition can neither activate nor report a failure', () => {
    const { effects, state } = foldActions(
      managerReducer,
      INITIAL_MANAGER_STATE,
      [
        { name: 'slow', type: 'manager/transitionStarted' },
        { name: 'menu', type: 'manager/transitionStarted' },
        { generation: 1, message: 'late', type: 'manager/transitionFailed' },
        { generation: 1, type: 'manager/transitionActivated', versions: null },
        { generation: 1, type: 'manager/transitionAborted' }
      ]
    );

    expect(state.pending).toEqual({
      generation: 2,
      name: 'menu',
      step: 'resolving'
    });
    expect(state.active).toBe(null);
    expect(effects.map((effect) => effect.status)).toEqual([
      'loading',
      'loading'
    ]);
  });

  test('a current failure reports once and clears the pending transition', () => {
    const { effects, state } = foldActions(
      managerReducer,
      INITIAL_MANAGER_STATE,
      [
        { name: 'match', type: 'manager/transitionStarted' },
        { generation: 1, message: 'boom', type: 'manager/transitionFailed' }
      ]
    );

    expect(state.pending).toBe(null);
    expect(effects.at(-1)).toEqual({
      message: 'boom',
      name: 'match',
      status: 'error',
      type: 'publishStatus',
      versions: null
    });
  });

  test('unchanged actions keep the reference', () => {
    const started = foldActions(managerReducer, INITIAL_MANAGER_STATE, [
      { name: 'menu', type: 'manager/transitionStarted' }
    ]).state;

    expect(
      managerReducer(
        started,
        { generation: 1, step: 'resolving', type: 'manager/stepReached' },
        () => undefined
      )
    ).toBe(started);
    expect(
      managerReducer(
        started,
        { type: 'manager/previousDisposed' },
        () => undefined
      )
    ).toBe(started);
  });
});
