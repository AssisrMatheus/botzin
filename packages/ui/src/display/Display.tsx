// spec: docs/specs/ui/design-system.md#shared-surfaces
import { omit } from 'solid-js';

import type { ElementProps } from '../lib/props.ts';
import type { PresetThemeProps } from '../lib/variants.ts';

import { displayRecipe } from './display.recipe.ts';

/** A display face of the design system. */
export type DisplayFace =
  | 'active'
  | 'bright'
  | 'deep'
  | 'default'
  | 'input'
  | 'light'
  | 'lobby'
  | 'meter'
  | 'meter-light'
  | 'soft'
  | 'tab';

/** Props of `Display`. */
export type DisplayProps = ElementProps<'div'> &
  PresetThemeProps & {
    /** The face colour; `active` also swaps the rings for the lime ones. Override with `--gui-display-face`. */
    readonly face?: DisplayFace;
  };

/**
 * A blue display set into the metal.
 * @param props the display's props
 * @returns the display element
 */
export function Display(props: DisplayProps) {
  const rest = omit(props, 'class', 'face', 'preset', 'theme');
  return (
    <div
      {...rest}
      class={displayRecipe({
        class: props.class,
        face: props.face,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
    />
  );
}
