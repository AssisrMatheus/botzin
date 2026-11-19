// spec: docs/specs/ui/design-system.md#shared-surfaces
import { omit } from 'solid-js';

import type { ElementProps } from '../lib/props.ts';
import type { PresetThemeProps } from '../lib/variants.ts';

import { troughRecipe } from './trough.recipe.ts';

/** Props of `Trough`. */
export type TroughProps = ElementProps<'div'> & PresetThemeProps;

/**
 * The recessed grey strip of the chat input.
 * @param props the trough's props
 * @returns the trough element
 */
export function Trough(props: TroughProps) {
  const rest = omit(props, 'class', 'preset', 'theme');
  return (
    <div
      {...rest}
      class={troughRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
    />
  );
}
