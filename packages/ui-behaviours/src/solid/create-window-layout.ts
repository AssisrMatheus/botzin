/**
 * The window layout as a Solid signal driven by the pure reducer: the reducer-like pattern of odinlite's HUD (T-403
 * owner brief), expressed with a Solid primitive (T-407).
 */

import { type Accessor, createSignal } from 'solid-js';

import {
  type WindowAction,
  type WindowLayout,
  windowLayoutReducer
} from '../window/layout.ts';

// spec: docs/specs/ui/behaviours.md#the-solid-binding
/**
 * A window layout signal and its dispatch. A refused or empty action returns the same layout, so it notifies nobody.
 * Call it in a component or root; it owns nothing that needs disposal.
 */
export const createWindowLayout = (
  initial: WindowLayout
): readonly [
  layout: Accessor<WindowLayout>,
  dispatch: (action: WindowAction) => void
] => {
  const [layout, setLayout] = createSignal<WindowLayout>(initial);

  /** Applies one action through the reducer. */
  const dispatch = (action: WindowAction): void => {
    setLayout((current) => windowLayoutReducer(current, action));
  };

  return [layout, dispatch];
};
