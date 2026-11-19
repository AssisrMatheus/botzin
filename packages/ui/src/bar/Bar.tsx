// spec: docs/specs/ui/design-system.md#shared-surfaces
import { omit } from 'solid-js';

import type { ElementProps } from '../lib/props.ts';
import type { PresetThemeProps } from '../lib/variants.ts';

import { barRecipe } from './bar.recipe.ts';

/** Props of `Bar`. */
export type BarProps = ElementProps<'div'> &
  PresetThemeProps & {
    /** `top` (the 40-unit bar, default) or `bottom` (the darker 72-unit bar). Override the paint with `--gui-bar-bg`. */
    readonly level?: 'bottom' | 'top';
  };

/**
 * A section of a brushed-steel HUD bar.
 * @param props the bar's props
 * @returns the bar element
 */
export function Bar(props: BarProps) {
  const rest = omit(props, 'class', 'level', 'preset', 'theme');
  return (
    <div
      {...rest}
      class={barRecipe({
        class: props.class,
        level: props.level,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
    />
  );
}
