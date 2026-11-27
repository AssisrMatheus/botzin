// spec: docs/specs/ui/touch.md#the-rotate-hint
// The rotate hint: a phone held upright is too narrow for the 4:3 frame (390x844 gives 5 px text), so a touch-only
// portrait stage narrower than 480 px is covered by this hint, in a match and in the menu. A match keeps running under it,
// and the line says so. It is not a dialog: it takes no focus and nothing under it is reachable until the device turns.
import { omit, useContext } from 'solid-js';

import type { ElementProps } from '../lib/props.ts';
import type { PresetThemeProps } from '../lib/variants.ts';

import { MessagesContext, resolveText } from '../lib/messages.ts';
import { rotateHintParts, rotateHintRecipe } from './touch.recipe.ts';
import { TouchIcon } from './TouchIcon.tsx';

/** Props of `RotateHint`. */
export type RotateHintProps = Omit<ElementProps<'div'>, 'children'> &
  PresetThemeProps & {
    /** The line under the title; `touch_rotate_body` when left out. */
    readonly body?: string;
    /** The title; `touch_rotate_title` when left out. */
    readonly title?: string;
  };

/**
 * Covers its positioned parent with the rotate icon, a title and a line.
 * @param props the hint's props
 * @returns the hint
 */
export function RotateHint(props: RotateHintProps) {
  const messages = useContext(MessagesContext);
  const rest = omit(props, 'body', 'class', 'preset', 'theme', 'title');
  return (
    <div
      {...rest}
      aria-live="polite"
      class={rotateHintRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
      data-touch-rotate-hint=""
      role="status"
    >
      <TouchIcon class={rotateHintParts.icon} name="rotate" />
      <p class={rotateHintParts.title}>
        {resolveText(messages, 'touch_rotate_title', {}, props.title)}
      </p>
      <p class={rotateHintParts.body}>
        {resolveText(messages, 'touch_rotate_body', {}, props.body)}
      </p>
    </div>
  );
}
