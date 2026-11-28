// spec: docs/specs/ui/touch.md#art-and-motion
// FIRE, CANCEL and MENU, the touch layer's buttons (design section 3: a release ends the turn, so FIRE must be
// deliberate; CANCEL shows only while FIRE is held; Escape has no on-screen element). Kenney's lineLight bullseye ring and three-bar square at idle opacity;
// the container marks the button `data-pressed` while a finger holds it (active opacity and the press scale, in CSS).
// `shown` fades the wrapper in (`--game-touch-duration-fade-in`) and out (`--game-touch-duration-fade-out`); a hidden
// button is out of the accessibility tree and takes no pointer at once, while its fade finishes.
import type { JSX } from '@solidjs/web';

import { createEffect, omit, useContext } from 'solid-js';

import type { ElementProps } from '../lib/props.ts';
import type { PresetThemeProps } from '../lib/variants.ts';

import { MessagesContext, resolveText } from '../lib/messages.ts';
import { createTweens } from '../motion/tween.ts';
import { TOUCH_MOTION } from './touch.motion.ts';
import { touchButtonParts, touchButtonRecipe } from './touch.recipe.ts';
import { TouchIcon } from './TouchIcon.tsx';

/** Each kind's accessible name. */
const LABELS = {
  cancel: 'touch_cancel_label',
  fire: 'touch_fire_label',
  menu: 'touch_menu_label'
} as const;

/** Props of `TouchButton`. */
export type TouchButtonProps = Omit<
  ElementProps<'div'>,
  'children' | 'onClick'
> &
  PresetThemeProps & {
    /** Receives the native button, which the container marks `data-pressed`. */
    readonly buttonRef?: (element: HTMLButtonElement) => void;
    /** Which button: its art, size and name. */
    readonly kind: 'cancel' | 'fire' | 'menu';
    /** The accessible name; `touch_cancel_label`, `touch_fire_label` or `touch_menu_label` when left out. */
    readonly label?: string;
    /** The click (MENU acts on it; FIRE is held through the layer's pointers). */
    readonly onClick?: JSX.EventHandler<HTMLButtonElement, MouseEvent>;
    /** Whether the button shows (default true). */
    readonly shown?: boolean;
  };

/**
 * One touch button.
 * @param props the button's props
 * @returns the wrapper and its native button
 */
export function TouchButton(props: TouchButtonProps) {
  const messages = useContext(MessagesContext);
  const rest = omit(
    props,
    'buttonRef',
    'class',
    'kind',
    'label',
    'onClick',
    'preset',
    'shown',
    'theme'
  );
  const start = createTweens();
  let root: HTMLElement | undefined;
  /**
   * Whether the button shows.
   * @returns true unless `shown` is false
   */
  const shown = () => props.shown !== false;
  createEffect(shown, (visible, previous) => {
    if (root === undefined || (previous === undefined && !visible)) return;
    start(root, {
      duration: visible ? TOUCH_MOTION.fadeInMs : TOUCH_MOTION.fadeOutMs,
      ease: TOUCH_MOTION.ease,
      from: visible ? 0 : 1,
      property: 'opacity',
      to: visible ? 1 : 0
    });
  });
  return (
    <div
      {...rest}
      aria-hidden={shown() ? undefined : 'true'}
      class={touchButtonRecipe({
        class: props.class,
        kind: props.kind,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
      data-hidden={shown() ? undefined : ''}
      data-touch-button={props.kind}
      inert={!shown()}
      ref={(element: HTMLElement) => {
        root = element;
      }}
    >
      <button
        aria-label={resolveText(messages, LABELS[props.kind], {}, props.label)}
        class={touchButtonParts.button}
        onClick={(event) => props.onClick?.(event)}
        ref={(element: HTMLButtonElement) => {
          props.buttonRef?.(element);
        }}
        type="button"
      >
        <TouchIcon class={touchButtonParts.icon} name={props.kind} />
      </button>
    </div>
  );
}
