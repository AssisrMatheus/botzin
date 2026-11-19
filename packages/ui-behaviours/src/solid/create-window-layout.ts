/**
 * The window layout as a Solid signal driven by the pure reducer, exposed as named transitions: odinlite's reducer
 * pattern (T-403 owner brief) in the form `docs/best-practices/solidjs.md` "A reducer, the Solid way" asks for, a
 * factory returning the state and one function per case instead of `dispatch` (T-407, T-408).
 */

import { type Accessor, createSignal } from 'solid-js';

import { type Placement } from '../anchor/model.ts';
import {
  type WindowAction,
  type WindowEntry,
  type WindowLayout,
  windowLayoutReducer
} from '../window/layout.ts';

/** One function per reducer case. */
export type WindowLayoutActions = {
  readonly close: (
    id: string,
    reifiedChildren: Readonly<Partial<Record<string, Placement>>>
  ) => void;
  readonly collapse: (id: string, placement: Placement) => void;
  readonly focus: (id: string) => void;
  readonly hydrate: (layout: WindowLayout) => void;
  readonly lock: (id: string, locked: boolean) => void;
  readonly open: (id: string, entry?: WindowEntry) => void;
  readonly place: (id: string, placement: Placement) => void;
};

// spec: docs/specs/ui/behaviours.md#the-solid-binding
/**
 * A window layout and its transitions. A refused or empty transition returns the same layout, so it notifies nobody.
 * Call it in a component or a context provider; it owns nothing that needs disposal.
 */
export const createWindowLayout = (
  initial: WindowLayout
): readonly [layout: Accessor<WindowLayout>, actions: WindowLayoutActions] => {
  const [layout, setLayout] = createSignal<WindowLayout>(initial);

  /** Applies one action through the reducer. */
  const apply = (action: WindowAction): void => {
    setLayout((current) => windowLayoutReducer(current, action));
  };

  return [
    layout,
    {
      /** Closes a window, applying its children's reified placements. */
      close: (id, reifiedChildren) => {
        apply({ id, reifiedChildren, type: 'close' });
      },
      /** Toggles collapse with the placement that keeps the handle still. */
      collapse: (id, placement) => {
        apply({ id, placement, type: 'collapse' });
      },
      /** Raises a window. */
      focus: (id) => {
        apply({ id, type: 'focus' });
      },
      /** Replaces the layout. */
      hydrate: (next) => {
        apply({ layout: next, type: 'hydrate' });
      },
      /** Locks or unlocks a window. */
      lock: (id, locked) => {
        apply({ id, locked, type: 'lock' });
      },
      /** Opens a window, creating it from the entry when it was never placed. */
      open: (id, entry) => {
        apply(
          entry === undefined
            ? { id, type: 'open' }
            : { entry, id, type: 'open' }
        );
      },
      /** Commits a placement. */
      place: (id, placement) => {
        apply({ id, placement, type: 'place' });
      }
    }
  ];
};
