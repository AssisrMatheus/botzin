// The scene asset scope's state: which names it planned in which lane, how each ended, and the blocking lane's byte
// progress, which only moves forward. Pure: no fetch, no clock. The leases themselves live in the impure scope.

/** The lane a name was planned in, or `acquired` for `acquireOne`. */
export type Lane = 'acquired' | 'blocking' | 'prefetch';

/** Every way the scope's state changes. */
export type ScopeAction =
  | { readonly bytes: number; readonly type: 'scope/blockingBytesArrived' }
  | { readonly bytes: number; readonly type: 'scope/blockingManifestArrived' }
  | {
      readonly lane: Lane;
      readonly name: string;
      readonly type: 'scope/planned';
    }
  | {
      readonly name: string;
      readonly status: Exclude<ScopeEntryStatus, 'loading'>;
      readonly type: 'scope/settled';
    }
  | { readonly type: 'scope/disposed' };

/** What the scope publishes: the blocking lane's progress, monotonic. */
export type ScopeEffect = {
  readonly loaded: number;
  readonly total: number;
  readonly type: 'progress';
};

/** How a name's load stands. */
export type ScopeEntryStatus = 'aborted' | 'failed' | 'loading' | 'ready';

/** The scope's state. */
// spec: docs/specs/game/engine/asset-loading.md#the-scene-asset-scope
export type ScopeState = {
  /** Bytes of the blocking lane's files that have arrived (never more than `blockingTotal`). */
  readonly blockingLoaded: number;
  /** Bytes of the blocking lane's files, summed as each manifest arrives. */
  readonly blockingTotal: number;
  readonly disposed: boolean;
  readonly entries: Readonly<
    Record<string, { readonly lane: Lane; readonly status: ScopeEntryStatus }>
  >;
};

/** A fresh scope. */
export const INITIAL_SCOPE_STATE: ScopeState = {
  blockingLoaded: 0,
  blockingTotal: 0,
  disposed: false,
  entries: {}
};

/** The progress effect for `state`. */
const progressOf = (state: ScopeState): ScopeEffect => ({
  loaded: state.blockingLoaded,
  total: state.blockingTotal,
  type: 'progress'
});

/** The scope's reducer. Planning a name twice keeps its first lane (blocking wins over a later deferred plan). */
// spec: docs/specs/game/engine/asset-loading.md#required-and-deferred
export const scopeReducer = (
  state: ScopeState,
  action: ScopeAction,
  emit: (effect: ScopeEffect) => void
): ScopeState => {
  if (state.disposed) return state;

  switch (action.type) {
    case 'scope/blockingBytesArrived': {
      // Clamped: a retried file, or a manifest that arrives after its bytes, can never move progress backwards.
      const loaded = Math.min(
        state.blockingTotal,
        state.blockingLoaded + action.bytes
      );

      if (loaded === state.blockingLoaded) return state;

      const next = { ...state, blockingLoaded: loaded };

      emit(progressOf(next));

      return next;
    }
    case 'scope/blockingManifestArrived': {
      if (action.bytes === 0) return state;

      const next = {
        ...state,
        blockingTotal: state.blockingTotal + action.bytes
      };

      emit(progressOf(next));

      return next;
    }
    case 'scope/disposed': {
      return { ...state, disposed: true };
    }
    case 'scope/planned': {
      if (action.name in state.entries) return state;

      return {
        ...state,
        entries: {
          ...state.entries,
          [action.name]: { lane: action.lane, status: 'loading' }
        }
      };
    }
    case 'scope/settled': {
      const entry = state.entries[action.name];

      if (entry?.status !== 'loading') return state;

      return {
        ...state,
        entries: {
          ...state.entries,
          [action.name]: { ...entry, status: action.status }
        }
      };
    }
    default: {
      const unhandled: never = action;

      return unhandled;
    }
  }
};

/** Whether the scope planned or acquired `name`. */
export const selectIsPlanned = (state: ScopeState, name: string): boolean =>
  name in state.entries;
