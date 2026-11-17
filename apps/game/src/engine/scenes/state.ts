// The scene manager's state: the active scene, the pending transition and the generation counter that decides which
// transition is current. Pure: no three.js, no clock, no I/O. The manager's effect runner publishes the effects.

import type { Versions } from '../versions/versions.ts';

/** Every way the manager's state changes. */
export type ManagerAction =
  | {
      readonly generation: number;
      readonly message: string;
      readonly type: 'manager/transitionFailed';
    }
  | {
      readonly generation: number;
      readonly step: TransitionStep;
      readonly type: 'manager/stepReached';
    }
  | { readonly generation: number; readonly type: 'manager/transitionAborted' }
  | {
      readonly generation: number;
      readonly type: 'manager/transitionActivated';
      readonly versions: null | Versions;
    }
  | { readonly name: string; readonly type: 'manager/transitionStarted' }
  | { readonly type: 'manager/previousDisposed' };

/** What the manager publishes to the shell bus: status, scene name, versions. */
export type ManagerEffect = {
  readonly message: null | string;
  readonly name: string;
  readonly status: 'error' | 'loading' | 'ready';
  readonly type: 'publishStatus';
  readonly versions: null | Versions;
};

/** The manager's state. */
// spec: docs/specs/game/engine/scene-management.md#transitions
export type ManagerState = {
  /** The scene drawing now, or null (before the first scene, or after an exclusive dispose). */
  readonly active: null | {
    readonly generation: number;
    readonly name: string;
  };
  /** The generation of the newest `loadScene`; a transition is current only while its generation equals this. */
  readonly generation: number;
  /** The transition in progress, or null. */
  readonly pending: null | {
    readonly generation: number;
    readonly name: string;
    readonly step: TransitionStep;
  };
};

/** The step a pending transition has reached. */
export type TransitionStep =
  'activating' | 'creating' | 'loading' | 'resolving' | 'warming';

/** The manager before any scene. */
export const INITIAL_MANAGER_STATE: ManagerState = {
  active: null,
  generation: 0,
  pending: null
};

/** A new `loadScene`: the next generation becomes current; the shell shows loading. */
export const transitionStarted = (
  state: ManagerState,
  name: string,
  emit: (effect: ManagerEffect) => void
): ManagerState => {
  const generation = state.generation + 1;

  emit({
    message: null,
    name,
    status: 'loading',
    type: 'publishStatus',
    versions: null
  });

  return {
    ...state,
    generation,
    pending: { generation, name, step: 'resolving' }
  };
};

/** The current transition reached `step`; an older one changes nothing. */
export const stepReached = (
  state: ManagerState,
  generation: number,
  step: TransitionStep
): ManagerState =>
  state.pending?.generation === generation && state.pending.step !== step
    ? { ...state, pending: { ...state.pending, step } }
    : state;

/** The current transition's scene activated: it becomes the active scene, and the shell shows it ready. */
export const transitionActivated = (
  state: ManagerState,
  generation: number,
  versions: null | Versions,
  emit: (effect: ManagerEffect) => void
): ManagerState => {
  if (state.pending?.generation !== generation) {
    return state;
  }

  const { name } = state.pending;

  emit({
    message: null,
    name,
    status: 'ready',
    type: 'publishStatus',
    versions
  });

  return { ...state, active: { generation, name }, pending: null };
};

/** The current transition failed: the shell shows the error. A superseded one changes nothing. */
export const transitionFailed = (
  state: ManagerState,
  generation: number,
  message: string,
  emit: (effect: ManagerEffect) => void
): ManagerState => {
  if (state.pending?.generation !== generation) {
    return state;
  }

  emit({
    message,
    name: state.pending.name,
    status: 'error',
    type: 'publishStatus',
    versions: null
  });

  return { ...state, pending: null };
};

/** A transition stopped without failing (superseded, or a version reload): no status change. */
export const transitionAborted = (
  state: ManagerState,
  generation: number
): ManagerState =>
  state.pending?.generation === generation
    ? { ...state, pending: null }
    : state;

/** The manager's reducer. */
// spec: docs/specs/game/engine/state.md#the-reducer
export const managerReducer = (
  state: ManagerState,
  action: ManagerAction,
  emit: (effect: ManagerEffect) => void
): ManagerState => {
  switch (action.type) {
    case 'manager/previousDisposed': {
      return state.active === null ? state : { ...state, active: null };
    }
    case 'manager/stepReached': {
      return stepReached(state, action.generation, action.step);
    }
    case 'manager/transitionAborted': {
      return transitionAborted(state, action.generation);
    }
    case 'manager/transitionActivated': {
      return transitionActivated(
        state,
        action.generation,
        action.versions,
        emit
      );
    }
    case 'manager/transitionFailed': {
      return transitionFailed(state, action.generation, action.message, emit);
    }
    case 'manager/transitionStarted': {
      return transitionStarted(state, action.name, emit);
    }
    default: {
      const unhandled: never = action;

      return unhandled;
    }
  }
};

/** Whether the transition of `generation` is still the current one. */
export const selectIsCurrent = (
  state: ManagerState,
  generation: number
): boolean => state.generation === generation;
