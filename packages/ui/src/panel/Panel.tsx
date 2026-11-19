// spec: docs/specs/ui/design-system.md#shared-surfaces
import { omit } from 'solid-js';

import type { ElementProps } from '../lib/props.ts';
import type { PresetThemeProps } from '../lib/variants.ts';

import { panelRecipe } from './panel.recipe.ts';

/** Props of `Panel`. */
export type PanelProps = ElementProps<'div'> &
  PresetThemeProps & {
    /** `steel` (menu panel, default), `scrim` (leaderboard and chat) or `backdrop`. */
    readonly tone?: 'backdrop' | 'scrim' | 'steel';
  };

/**
 * A surface that holds other parts.
 * @param props the panel's props
 * @returns the panel element
 */
export function Panel(props: PanelProps) {
  const rest = omit(props, 'class', 'preset', 'theme', 'tone');
  return (
    <div
      {...rest}
      class={panelRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme,
        tone: props.tone
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
    />
  );
}
