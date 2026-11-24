// spec: docs/specs/ui/design-system.md#shared-surfaces
// Built on ui-sdk's Select (WAI-ARIA select-only combobox/listbox, keyboard navigation, typeahead, disabled items,
// top-layer popup positioning, and native form submission).
import type { ComponentProps } from '@solidjs/web';

import {
  Select as SdkSelect,
  SelectContent as SdkSelectContent,
  SelectItem as SdkSelectItem,
  SelectItemIndicator as SdkSelectItemIndicator,
  SelectLabel as SdkSelectLabel,
  SelectTrigger as SdkSelectTrigger,
  SelectValue as SdkSelectValue
} from '@ui-sdk/solid/select';
import { omit, Show } from 'solid-js';

import type { ClassValue } from '../lib/cva.ts';
import type { PresetThemeProps } from '../lib/variants.ts';

import { FitLabel } from '../text/FitLabel.tsx';
import {
  selectArrowRecipe,
  selectContentRecipe,
  selectItemIndicatorRecipe,
  selectItemRecipe,
  selectLabelRecipe,
  type SelectSize,
  type SelectSurface,
  selectTriggerRecipe,
  selectValueRecipe
} from './select.recipe.ts';

/** Props of `SelectContent`. */
export type SelectContentProps = Omit<
  ComponentProps<typeof SdkSelectContent>,
  'class'
> &
  PresetThemeProps & {
    /** Extra classes; a utility here wins over the recipe's for the same property. */
    readonly class?: ClassValue;
  };

/** Props of `SelectItemIndicator`. */
export type SelectItemIndicatorProps = Omit<
  ComponentProps<typeof SdkSelectItemIndicator>,
  'class'
> &
  PresetThemeProps & {
    /** Extra classes; a utility here wins over the recipe's for the same property. */
    readonly class?: ClassValue;
  };

/** Props of `SelectItem`. */
export type SelectItemProps<Value = string> = Omit<
  ComponentProps<typeof SdkSelectItem<Value>>,
  'class'
> &
  PresetThemeProps & {
    /** Extra classes; a utility here wins over the recipe's for the same property. */
    readonly class?: ClassValue;
  };

/** Props of `SelectLabel`. */
export type SelectLabelProps = Omit<
  ComponentProps<typeof SdkSelectLabel>,
  'class'
> &
  PresetThemeProps & {
    /** Extra classes; a utility here wins over the recipe's for the same property. */
    readonly class?: ClassValue;
  };

/** Props of `Select`: ui-sdk Select's root props. */
export type SelectProps<
  Value = string,
  Multiple extends boolean = false
> = ComponentProps<typeof SdkSelect<Value, Multiple>>;

/** Props of `SelectTrigger`. */
export type SelectTriggerProps = Omit<
  ComponentProps<typeof SdkSelectTrigger>,
  'class'
> &
  PresetThemeProps & {
    /** Extra classes; a utility here wins over the recipe's for the same property. */
    readonly class?: ClassValue;
    /** Omits the built-in down-arrow indicator when a caller supplies its own. */
    readonly hideArrow?: boolean;
    /** `md` (22 units, default) or `sm` (19 units). */
    readonly size?: SelectSize;
    /** `silver` (metallic bevel, default) or `display` (cyan display fill). */
    readonly surface?: SelectSurface;
  };

/** Props of `SelectValue`. */
export type SelectValueProps = Omit<
  ComponentProps<typeof SdkSelectValue>,
  'class'
> &
  PresetThemeProps & {
    /** Extra classes; a utility here wins over the recipe's for the same property. */
    readonly class?: ClassValue;
  };

/**
 * The classic menus' dropdown (`GuiPopUpMenuCtrl`). Compose with `SelectTrigger`, `SelectValue`, `SelectContent`, and
 * `SelectItem`.
 * @param props ui-sdk Select props
 * @returns ui-sdk's Select root
 */
export function Select<Value = string, Multiple extends boolean = false>(
  props: SelectProps<Value, Multiple>
) {
  return <SdkSelect<Value, Multiple> {...props} />;
}

/**
 * Top-layer popup listbox holding the dropdown's options.
 * @param props content props
 * @returns ui-sdk's SelectContent
 */
export function SelectContent(props: SelectContentProps) {
  const rest = omit(props, 'class', 'preset', 'theme');
  return (
    <SdkSelectContent
      {...rest}
      class={selectContentRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
    />
  );
}

/**
 * One selectable option inside `SelectContent`.
 * @param props item props
 * @returns ui-sdk's SelectItem
 */
export function SelectItem<Value = string>(props: SelectItemProps<Value>) {
  const rest = omit(props, 'class', 'preset', 'theme');
  return (
    <SdkSelectItem
      {...rest}
      class={selectItemRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
    />
  );
}

/**
 * Check mark shown beside the currently selected option.
 * @param props indicator props
 * @returns ui-sdk's SelectItemIndicator
 */
export function SelectItemIndicator(props: SelectItemIndicatorProps) {
  const rest = omit(props, 'children', 'class', 'preset', 'theme');
  return (
    <SdkSelectItemIndicator
      {...rest}
      class={selectItemIndicatorRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
    >
      {props.children ?? '✓'}
    </SdkSelectItemIndicator>
  );
}

/**
 * Visible label bound to the select's trigger and popup list.
 * @param props label props
 * @returns ui-sdk's SelectLabel
 */
export function SelectLabel(props: SelectLabelProps) {
  const rest = omit(props, 'class', 'preset', 'theme');
  return (
    <SdkSelectLabel
      {...rest}
      class={selectLabelRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
    />
  );
}

/**
 * The combobox button that opens the dropdown list.
 * @param props trigger props
 * @returns ui-sdk's SelectTrigger
 */
export function SelectTrigger(props: SelectTriggerProps) {
  const rest = omit(
    props,
    'children',
    'class',
    'hideArrow',
    'preset',
    'size',
    'surface',
    'theme'
  );
  return (
    <SdkSelectTrigger
      {...rest}
      class={selectTriggerRecipe({
        class: props.class,
        preset: props.preset,
        size: props.size,
        surface: props.surface,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
    >
      {props.children}
      <Show when={!props.hideArrow}>
        <span
          aria-hidden="true"
          class={selectArrowRecipe({
            preset: props.preset,
            theme: props.theme
          })}
        >
          ▾
        </span>
      </Show>
    </SdkSelectTrigger>
  );
}

/**
 * Displays the selected option's label or placeholder inside `SelectTrigger`.
 * @param props value props
 * @returns ui-sdk's SelectValue
 */
export function SelectValue(props: SelectValueProps) {
  const rest = omit(props, 'class', 'preset', 'theme');
  return (
    <span
      class={selectValueRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
    >
      <FitLabel align="left" text={<SdkSelectValue {...rest} />} />
    </span>
  );
}
