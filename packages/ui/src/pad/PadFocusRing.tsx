// spec: docs/specs/ui/gamepad.md#focus-ring-and-press-feedback
// The menus' gamepad focus ring: one fixed element, hidden from the accessibility tree, that the pad navigation moves
// onto the focused control by writing its `translate`, `width` and `height` on a focus change, a scroll or a stage
// resize (never per frame). It exists only in gamepad mode; the container mounts it then.
import { omit } from 'solid-js';

import type { ElementProps } from '../lib/props.ts';
import type { PresetThemeProps } from '../lib/variants.ts';

import { padFocusRingRecipe } from './pad.recipe.ts';

/** Props of `PadFocusRing`. */
export type PadFocusRingProps = Omit<
  ElementProps<'div'>,
  'children' | 'style'
> &
  PresetThemeProps & {
    /** Whether a pad button is held on the focused control: the ring shrinks with it. */
    readonly pressed?: boolean;
    /** Whether the ring shows (default true): false while nothing holds focus. */
    readonly shown?: boolean;
    /** The menu frame's scale, so the ring's band is 2 frame units wide (default 1). */
    readonly zoom?: number;
  };

/**
 * The gamepad focus ring.
 * @param props the ring's props
 * @returns the ring element
 */
export function PadFocusRing(props: PadFocusRingProps) {
  const rest = omit(
    props,
    'class',
    'preset',
    'pressed',
    'shown',
    'theme',
    'zoom'
  );
  return (
    <div
      {...rest}
      aria-hidden="true"
      class={padFocusRingRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
      data-hidden={props.shown === false ? '' : undefined}
      data-pad-ring=""
      data-pressed={props.pressed ? '' : undefined}
      style={{ '--pad-ring-zoom': String(props.zoom ?? 1) }}
    />
  );
}
