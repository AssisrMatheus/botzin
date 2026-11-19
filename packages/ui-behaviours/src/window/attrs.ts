/**
 * The attributes a window frame renders with: data attributes for state and custom properties for geometry, so the
 * component stays uncontrolled and styles itself with selectors (ui-sdk `kernel/attrs.ts` and slot `attrs`, odinlite
 * `placementStyle.ts`, T-407).
 */

import {
  anchorNameOf,
  type AnchorStyle,
  placementStyle
} from '../anchor/style.ts';
import { type WindowLayout } from './layout.ts';
import { isTop, zIndexOf } from './z-order.ts';

/** The attributes of one window frame, to spread on it. */
export type WindowAttrs = {
  readonly 'data-anchored': '';
  readonly 'data-collapsed': '' | undefined;
  readonly 'data-locked': '' | undefined;
  readonly 'data-top': '' | undefined;
  readonly 'data-window': string;
  readonly style: AnchorStyle & {
    readonly '--anchor-name': string;
    readonly '--window-z'?: string;
  };
};

// spec: docs/specs/ui/behaviours.md#output-attributes-and-custom-properties
/**
 * The attributes of window `id` in a layout: `data-window`, `data-anchored`, `data-top` (focused), `data-locked`,
 * `data-collapsed`, and its anchor insets, anchor name and `--window-z`. Null when the window was never placed.
 */
export const windowAttrs = (
  layout: WindowLayout,
  id: string
): null | WindowAttrs => {
  const entry = layout.windows[id];

  if (entry === undefined) {
    return null;
  }

  const z = zIndexOf(layout.stack, id);
  const anchor = {
    ...placementStyle(entry.placement),
    '--anchor-name': anchorNameOf(id)
  };

  return {
    'data-anchored': '',
    'data-collapsed': entry.collapsed ? '' : undefined,
    'data-locked': entry.locked ? '' : undefined,
    'data-top': isTop(layout.stack, id) ? '' : undefined,
    'data-window': id,
    style: z === undefined ? anchor : { ...anchor, '--window-z': String(z) }
  };
};
