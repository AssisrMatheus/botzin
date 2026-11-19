// spec: docs/specs/ui/components.md#gameroot
import { omit } from 'solid-js';

import type { ElementProps } from '../lib/props.ts';

import {
  DEFAULT_PRESET,
  DEFAULT_THEME,
  type PresetThemeProps
} from '../lib/variants.ts';
import { rootRecipe } from './root.recipe.ts';

/** Props of `GameRoot`. */
export type GameRootProps = ElementProps<'div'> & PresetThemeProps;

/**
 * The root of a screen of game components: the design system's token root (theme and preset always written here),
 * the scope of the app's Tailwind and ui-sdk styles (`data-game-ui`) and the one-unit spacing grid.
 * @param props the root's props
 * @returns the root element
 */
export function GameRoot(props: GameRootProps) {
  const rest = omit(props, 'class', 'preset', 'theme');
  return (
    <div
      {...rest}
      class={rootRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset ?? DEFAULT_PRESET}
      data-game-theme={props.theme ?? DEFAULT_THEME}
      data-game-ui=""
    />
  );
}
