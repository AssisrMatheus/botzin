/**
 * The window layout and its reducer: pure, deterministic and exhaustive over its actions (odinlite
 * `hudLayout/layout.ts` and `layoutReducer.ts`, T-407; INV-UI-001). It performs no geometry: anchor resolution runs at
 * the pointer boundary and hands `place` a decided placement, `close` arrives with its children already reified and
 * `collapse` with the placement that keeps the handle still. The rules it enforces itself are the lock and an acyclic
 * anchor tree.
 */

import { type Placement } from '../anchor/model.ts';
import { isAcyclicTarget } from '../anchor/tree.ts';
import { pushTop, raise, removeFromStack } from './z-order.ts';

/** Every transition the layout can make. */
export type WindowAction =
  | {
      /** The entry to create when `id` was never placed; without one, an unknown id stays closed. */
      readonly entry?: WindowEntry;
      readonly id: string;
      readonly type: 'open';
    }
  | {
      readonly id: string;
      /** Layer-anchored placements for the direct children, from `reifyChildren`. */
      readonly reifiedChildren: Readonly<Partial<Record<string, Placement>>>;
      readonly type: 'close';
    }
  | { readonly id: string; readonly locked: boolean; readonly type: 'lock' }
  | {
      readonly id: string;
      readonly placement: Placement;
      readonly type: 'collapse';
    }
  | {
      readonly id: string;
      readonly placement: Placement;
      readonly type: 'place';
    }
  | { readonly id: string; readonly type: 'focus' }
  | { readonly layout: WindowLayout; readonly type: 'hydrate' };

/** The committed state of one window, open or not. */
export type WindowEntry = {
  /** Minimized: still open and stacked, body hidden. */
  readonly collapsed: boolean;
  /** Pinned: `place` is refused. It still opens, closes, collapses and takes focus. */
  readonly locked: boolean;
  readonly placement: Placement;
};

/** The whole layout: which windows are open, in stacking order, and where every window sits. */
export type WindowLayout = {
  /** Open ids, bottom to top. Membership means open. */
  readonly stack: readonly string[];
  readonly windows: WindowRecord;
};

/** Every window ever placed, keyed by id. Partial, because ids arrive from saved documents and the DOM. */
export type WindowRecord = Readonly<Partial<Record<string, WindowEntry>>>;

/** A new window entry: unlocked and expanded. */
export const windowEntry = (placement: Placement): WindowEntry => ({
  collapsed: false,
  locked: false,
  placement
});

/** Replaces one entry. */
const withEntry = (
  layout: WindowLayout,
  id: string,
  entry: WindowEntry
): WindowLayout => ({
  ...layout,
  windows: { ...layout.windows, [id]: entry }
});

// spec: docs/specs/ui/behaviours.md#windows
/** Applies one committed transition. A refused or empty transition returns the same layout object. */
export const windowLayoutReducer = (
  layout: WindowLayout,
  action: WindowAction
): WindowLayout => {
  switch (action.type) {
    case 'close': {
      if (!layout.stack.includes(action.id)) {
        return layout;
      }

      const windows: Record<string, undefined | WindowEntry> = {
        ...layout.windows
      };

      for (const [id, placement] of Object.entries(action.reifiedChildren)) {
        const entry = windows[id];

        if (entry !== undefined && placement !== undefined) {
          windows[id] = { ...entry, placement };
        }
      }

      return { stack: removeFromStack(layout.stack, action.id), windows };
    }

    case 'collapse': {
      const entry = layout.windows[action.id];

      return entry === undefined
        ? layout
        : withEntry(layout, action.id, {
            ...entry,
            collapsed: !entry.collapsed,
            placement: action.placement
          });
    }

    case 'focus': {
      const stack = raise(layout.stack, action.id);

      return stack === layout.stack ? layout : { ...layout, stack };
    }

    case 'hydrate':
      return action.layout;

    case 'lock': {
      const entry = layout.windows[action.id];

      // Only the flag: a lock never moves, resizes, collapses or restacks a window.
      return entry === undefined || entry.locked === action.locked
        ? layout
        : withEntry(layout, action.id, { ...entry, locked: action.locked });
    }

    case 'open': {
      const remembered = layout.windows[action.id];
      const entry = remembered ?? action.entry;

      if (entry === undefined) {
        return layout;
      }

      const stack = pushTop(layout.stack, action.id);

      if (remembered === undefined) {
        return { stack, windows: { ...layout.windows, [action.id]: entry } };
      }

      return stack === layout.stack ? layout : { ...layout, stack };
    }

    case 'place': {
      const entry = layout.windows[action.id];
      const { target } = action.placement;

      // Enforced here, not at each caller: a drag and a key press both end at this one transition.
      if (entry === undefined || entry.locked) {
        return layout;
      }

      if (
        target.kind === 'element' &&
        (layout.windows[target.id] === undefined ||
          !isAcyclicTarget(layout.windows, action.id, target.id))
      ) {
        return layout;
      }

      return withEntry(layout, action.id, {
        ...entry,
        placement: action.placement
      });
    }
  }
};
