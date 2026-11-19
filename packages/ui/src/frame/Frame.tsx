// spec: docs/specs/ui/design-system.md#shared-surfaces
import { omit } from 'solid-js';

import type { ElementProps } from '../lib/props.ts';
import type { PresetThemeProps } from '../lib/variants.ts';

import { frameRecipe } from './frame.recipe.ts';

/** Props of `Frame`. */
export type FrameProps = ElementProps<'div'> &
  PresetThemeProps & {
    /** Cut the bottom-right corner at 45 degrees (default true). */
    readonly chamfer?: boolean;
    /** Draw the dark 8-unit foot along the bottom edge (default true). */
    readonly foot?: boolean;
  };

/**
 * A light hairline frame with a dark foot and a chamfered corner, like the leaderboard's.
 * @param props the frame's props
 * @returns the frame element
 */
export function Frame(props: FrameProps) {
  const rest = omit(props, 'chamfer', 'class', 'foot', 'preset', 'theme');
  return (
    <div
      {...rest}
      class={frameRecipe({
        chamfer: props.chamfer,
        class: props.class,
        foot: props.foot,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
    />
  );
}
