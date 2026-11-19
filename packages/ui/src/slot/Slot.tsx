// spec: docs/specs/ui/design-system.md#shared-surfaces
import { omit } from 'solid-js';

import type { ElementProps } from '../lib/props.ts';
import type { PresetThemeProps } from '../lib/variants.ts';

import { slotRecipe } from './slot.recipe.ts';

/** Props of `Slot`. */
export type SlotProps = ElementProps<'div'> &
  PresetThemeProps & {
    /** Show the mounted (lime) face; written as `data-mounted`. */
    readonly mounted?: boolean;
  };

/**
 * A tray field that holds one picture, idle or mounted.
 * @param props the slot's props
 * @returns the slot element
 */
export function Slot(props: SlotProps) {
  const rest = omit(props, 'class', 'mounted', 'preset', 'theme');
  return (
    <div
      {...rest}
      class={slotRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
      data-mounted={props.mounted === true ? '' : undefined}
    />
  );
}
