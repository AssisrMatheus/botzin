// spec: docs/specs/ui/hud.md#layout
// One match HUD element anchored at its site of the Classic scale layer (`hud-layout.ts`, `@botzin/ui-behaviours`
// `anchorAttrs`, `anchor.css`): a max-content wrapper whose insets the placement's custom properties set.
import type { GameComponentName } from '@botzin/design-system/components';
import type { JSX } from '@solidjs/web';

import { anchorAttrs } from '@botzin/ui-behaviours/anchor';
import { createMemo, untrack } from 'solid-js';

import { hudPlacement } from './hud-layout.ts';

/**
 * Anchors one element where its component sits.
 * @param props the component whose placement it takes, and the element
 * @param props.barHidden whether the bottom bar is not drawn (a spectator in the free camera): the chat then drops by
 * the bar's height
 * @param props.children the element
 * @param props.name the component
 * @returns the anchored wrapper
 */
export const Anchored = (props: {
  readonly barHidden?: boolean | undefined;
  readonly children: JSX.Element;
  readonly name: GameComponentName;
}) => {
  const name = untrack(() => props.name);
  const attrs = createMemo(() =>
    anchorAttrs(hudPlacement(name, props.barHidden !== true))
  );

  return (
    <div
      data-anchored={attrs()['data-anchored']}
      data-hud-element={name}
      style={attrs().style}
    >
      {props.children}
    </div>
  );
};
