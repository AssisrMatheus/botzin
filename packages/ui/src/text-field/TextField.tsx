// spec: docs/specs/ui/design-system.md#shared-surfaces
// Built on ui-sdk's Input (native `<input>`, `data-filled`, `data-disabled`, `data-readonly`, `data-required`,
// controlled and uncontrolled value handling, and native form submission).
import type { ComponentProps } from '@solidjs/web';

import { Input as SdkInput } from '@ui-sdk/solid/input';
import { omit } from 'solid-js';

import type { ClassValue } from '../lib/cva.ts';
import type { PresetThemeProps } from '../lib/variants.ts';

import {
  type TextFieldProfile,
  textFieldRecipe,
  type TextFieldSize,
  type TextFieldSurface
} from './text-field.recipe.ts';

/** Props of `TextField`: ui-sdk Input's, with the recipe's variants. */
export type TextFieldProps = Omit<
  ComponentProps<typeof SdkInput>,
  'class' | 'size'
> &
  PresetThemeProps & {
    /** Extra classes; a utility here wins over the recipe's for the same property. */
    readonly class?: ClassValue;
    /** Native HTML input `size` attribute, when needed. */
    readonly htmlSize?: number;
    /** Original `GuiControlProfile` typography (`body`, `chat`, `digital`, `digital-lg`). */
    readonly profile?: TextFieldProfile;
    /** `md` (22 units, default), `sm` (19 units) or `fill` (fills an authored GUI slot). */
    readonly size?: TextFieldSize;
    /** `inset` (standalone cyan display well, default) or `embedded` (transparent over painted art). */
    readonly surface?: TextFieldSurface;
  };

/**
 * The classic menus' single-line text field (`GuiTextEditCtrl`). Name it with a `<label>` or `aria-label`.
 * @param props the field's props
 * @returns ui-sdk's Input
 */
export function TextField(props: TextFieldProps) {
  const rest = omit(
    props,
    'class',
    'htmlSize',
    'preset',
    'profile',
    'size',
    'surface',
    'theme'
  );
  return (
    <SdkInput
      {...rest}
      class={textFieldRecipe({
        class: props.class,
        preset: props.preset,
        profile: props.profile,
        size: props.size,
        surface: props.surface,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
      size={props.htmlSize}
    />
  );
}
