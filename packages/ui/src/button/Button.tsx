// spec: docs/specs/ui/design-system.md#shared-surfaces
// Built on ui-sdk's Button (native button, pending state while an async action runs, `data-disabled`, focusable when
// disabled on request).
import type { ComponentProps } from '@solidjs/web';

import { Button as SdkButton } from '@ui-sdk/solid/button';
import { omit } from 'solid-js';

import type { ClassValue } from '../lib/cva.ts';
import type { PresetThemeProps } from '../lib/variants.ts';

import { buttonRecipe } from './button.recipe.ts';

/** Props of `Button`: ui-sdk Button's, with the recipe's variants. */
export type ButtonProps = Omit<ComponentProps<typeof SdkButton>, 'class'> &
  PresetThemeProps & {
    /** Extra classes; a utility here wins over the recipe's for the same property. */
    readonly class?: ClassValue;
    /** `md` (22 units, default) or `sm` (19 units). */
    readonly size?: 'md' | 'sm';
  };

/**
 * The menus' silver button. Its label is a child: pass localized text.
 * @param props the button's props
 * @returns ui-sdk's Button
 */
export function Button(props: ButtonProps) {
  const rest = omit(props, 'class', 'preset', 'size', 'theme');
  return (
    <SdkButton
      {...rest}
      class={buttonRecipe({
        class: props.class,
        preset: props.preset,
        size: props.size,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
    />
  );
}
