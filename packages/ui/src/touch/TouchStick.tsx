// spec: docs/specs/ui/touch.md#art-and-motion
// The floating stick: Kenney's lineLight ring with the four-dot knob. It is drawn only while a thumb holds it: opacity
// 0 at rest, and it fades in under the thumb (opacity and a scale from 0.95, `--game-touch-duration-in`) and out
// (`--game-touch-duration-out`). The container places it by writing `--touch-stick-x` and `--touch-stick-y` (the base's
// centre in the stage) on the press, and moves the knob by writing its `translate` while the thumb moves: neither is a
// prop, so a move re-renders nothing (owner rule: no signal write per `pointermove`).
import { createEffect, omit } from 'solid-js';

import type { ElementProps } from '../lib/props.ts';
import type { PresetThemeProps } from '../lib/variants.ts';

import { createTweens } from '../motion/tween.ts';
import { reducedMotion, TOUCH_MOTION } from './touch.motion.ts';
import { touchStickParts, touchStickRecipe } from './touch.recipe.ts';
import { TouchIcon } from './TouchIcon.tsx';

/** Props of `TouchStick`. */
export type TouchStickProps = Omit<ElementProps<'div'>, 'children'> &
  PresetThemeProps & {
    /** Receives the knob, whose `translate` the container writes. */
    readonly knobRef?: (element: HTMLElement) => void;
    /** Whether a thumb holds the stick. */
    readonly shown: boolean;
  };

/**
 * The floating stick.
 * @param props the stick's props
 * @returns the stick, hidden from assistive technology (it has no meaning without a thumb on it)
 */
export function TouchStick(props: TouchStickProps) {
  const rest = omit(props, 'class', 'knobRef', 'preset', 'shown', 'theme');
  const start = createTweens();
  let root: HTMLElement | undefined;
  createEffect(
    () => props.shown,
    (shown, previous) => {
      if (root === undefined || (previous === undefined && !shown)) return;
      start(root, {
        duration: shown ? TOUCH_MOTION.stickInMs : TOUCH_MOTION.stickOutMs,
        ease: TOUCH_MOTION.ease,
        from: shown ? 0 : 1,
        property: 'opacity',
        to: shown ? 1 : 0
      });
      if (shown && !reducedMotion())
        start(root, {
          duration: TOUCH_MOTION.stickInMs,
          ease: TOUCH_MOTION.ease,
          from: TOUCH_MOTION.stickFromScale,
          property: 'scale',
          to: 1
        });
    }
  );
  return (
    <div
      {...rest}
      aria-hidden="true"
      class={touchStickRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
      data-shown={props.shown ? '' : undefined}
      data-touch-stick=""
      ref={(element: HTMLElement) => {
        root = element;
      }}
    >
      <div class={touchStickParts.ring}>
        <TouchIcon class={touchStickParts.base} name="stickBase" />
        <div
          class={touchStickParts.knob}
          data-touch-knob=""
          ref={(element: HTMLElement) => {
            props.knobRef?.(element);
          }}
        >
          <TouchIcon class={touchStickParts.base} name="stickKnob" />
        </div>
      </div>
    </div>
  );
}
