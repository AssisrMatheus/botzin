// spec: docs/specs/ui/design-system.md#shared-surfaces
// Built on ui-sdk's Checkbox (WAI-ARIA checkbox: a `role="checkbox"` button with a hidden native input for forms,
// Space toggles, `data-checked` and `data-disabled`). The original's `GuiCheckBoxCtrl` box is redrawn in SVG from the
// measured bitmap geometry (`../lib/control-frame.ts`); no bitmap is loaded.
import type { ComponentProps, JSX } from '@solidjs/web';

import {
  CheckboxIndicator,
  Checkbox as SdkCheckbox
} from '@ui-sdk/solid/checkbox';
import { For, omit, Show } from 'solid-js';

import type { ClassValue } from '../lib/cva.ts';
import type { PresetThemeProps } from '../lib/variants.ts';

import { controlFrame, type FrameRect } from '../lib/control-frame.ts';
import {
  checkboxControlRecipe,
  checkboxRecipe,
  type CheckboxTone
} from './checkbox.recipe.ts';

/** Props of `Checkbox`: ui-sdk Checkbox's, with the original's tones and an optional visible label. */
export type CheckboxProps = Omit<
  ComponentProps<typeof SdkCheckbox>,
  'children' | 'class'
> &
  PresetThemeProps & {
    /** The visible label, drawn right of the box. Without it, name the box with `aria-label` or an outer `label`. */
    readonly children?: JSX.Element;
    /** Extra classes for the label row; a utility here wins over the recipe's for the same property. */
    readonly class?: ClassValue;
    /** `options` (20 px, default), `lobby` (15 px) or `login` (20 px, dark), after the original's three profiles. */
    readonly tone?: CheckboxTone;
  };

/** The frame's pixel edge per tone (botzinCheck.png and botzinCheckLogin.png 20, botzinCheckLobby.png 15). */
const FRAME_SIZE: Readonly<Record<CheckboxTone, number>> = {
  lobby: 15,
  login: 20,
  options: 20
};

/**
 * The tick, traced from the checked frame's dark pixels (botzinCheck.png frame 1, rows 23..39; botzinCheckLobby.png
 * frame 1, rows 18..29), in the frame's pixel grid.
 */
const TICK: Readonly<Record<number, string>> = {
  15: '2,8.2 3.2,7 5.5,7.3 6.7,8.4 10,2.8 12.4,2.2 12.6,5.6 7.6,12.8 6,12.8 2.3,9.4',
  20: '2.3,11.5 4.5,9.4 7.5,9.7 9,11.6 14,3.8 16.2,2.8 17,4 17,7.6 9.8,17 8,17 2.6,12.2'
};

/** The local colour property each frame part reads. */
const FILL: Readonly<Record<FrameRect['fill'], string>> = {
  corner: 'fill-(--gui-check-corner)',
  edge: 'fill-(--gui-check-edge)',
  face: 'fill-(--gui-check-face)',
  ring: 'fill-(--gui-check-ring)',
  'ring-low': 'fill-(--gui-check-ring-low)'
};

/**
 * The menus' check box. Inactive draws the unchecked frame whatever the value (stock GuiCheckBoxCtrl::onRender:
 * `if (!mActive) index = 2`, and frame 2 is the unchecked art); `aria-checked` still reports the value. A press draws
 * the same frame as rest (frames 2 and 3 repeat 0 and 1).
 * @param props the checkbox's props
 * @returns a row holding ui-sdk's Checkbox: a `label` around a visible label, else a `span` that an outer label may hold
 */
export function Checkbox(props: CheckboxProps) {
  const rest = omit(props, 'children', 'class', 'preset', 'theme', 'tone');
  /**
   * The frame's pixel edge for the tone.
   * @returns 20 or 15
   */
  const size = () => FRAME_SIZE[props.tone ?? 'options'];
  /**
   * The SVG view box of one frame.
   * @returns the `viewBox` value
   */
  const box = () => `0 0 ${String(size())} ${String(size())}`;
  /**
   * The row's classes.
   * @returns the recipe's classes for the tone and variants
   */
  const row = () =>
    checkboxRecipe({
      class: props.class,
      preset: props.preset,
      theme: props.theme,
      tone: props.tone
    });
  /**
   * The box itself, placed in whichever row the label needs.
   * @returns ui-sdk's Checkbox holding the frame and the tick
   */
  const control = () => (
    <SdkCheckbox {...rest} class={checkboxControlRecipe({ tone: props.tone })}>
      <svg
        aria-hidden="true"
        class="absolute inset-0 size-full"
        shape-rendering="crispEdges"
        viewBox={box()}
      >
        <For each={controlFrame(size())}>
          {(part) => (
            <rect
              class={FILL[part.fill]}
              height={part.height}
              width={part.width}
              x={part.x}
              y={part.y}
            />
          )}
        </For>
      </svg>
      <CheckboxIndicator class="absolute inset-0 data-disabled:hidden">
        <svg
          aria-hidden="true"
          class="size-full fill-(--gui-check-mark)"
          viewBox={box()}
        >
          <polygon points={TICK[size()]} />
        </svg>
      </CheckboxIndicator>
    </SdkCheckbox>
  );
  return (
    <Show
      when={props.children}
      fallback={
        <span
          class={row()}
          data-game-preset={props.preset}
          data-game-theme={props.theme}
        >
          {control()}
        </span>
      }
    >
      {(label) => (
        <label
          class={row()}
          data-game-preset={props.preset}
          data-game-theme={props.theme}
        >
          {control()}
          <span>{label()}</span>
        </label>
      )}
    </Show>
  );
}
