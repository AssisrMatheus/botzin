// spec: docs/specs/ui/design-system.md#shared-surfaces
import type { ComponentProps } from '@solidjs/web';

import { Separator } from '@ui-sdk/solid/separator';
import { omit } from 'solid-js';

import type { ClassValue } from '../lib/cva.ts';
import type { PresetThemeProps } from '../lib/variants.ts';

import { dividerRecipe } from './divider.recipe.ts';

/** Props of `Divider`: ui-sdk Separator's, with the recipe's variants. */
export type DividerProps = Omit<ComponentProps<typeof Separator>, 'class'> &
  PresetThemeProps & {
    /** Extra classes; a utility here wins over the recipe's for the same property. */
    readonly class?: ClassValue;
    /** `divider` (dark grey, top bar; default) or `rule` (black, bottom bar). */
    readonly tone?: 'divider' | 'rule';
  };

/**
 * The 1-unit line between sections. Decorative by default (the bars' lines separate nothing a screen reader reads as
 * separate); pass `decorative={false}` where it divides content.
 * @param props the divider's props
 * @returns ui-sdk's Separator
 */
export function Divider(props: DividerProps) {
  const rest = omit(props, 'class', 'decorative', 'preset', 'theme', 'tone');
  return (
    <Separator
      {...rest}
      class={dividerRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme,
        tone: props.tone
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
      decorative={props.decorative ?? true}
    />
  );
}
