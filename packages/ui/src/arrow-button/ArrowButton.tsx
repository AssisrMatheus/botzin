// spec: docs/specs/ui/design-system.md#shared-surfaces
// Built on ui-sdk's Button (native button, `data-disabled`, focusable when disabled on request). The original's
// `menu/options/dec` and `inc` bitmaps are redrawn in SVG from their measured geometry (`../lib/control-frame.ts`); no
// bitmap is loaded.
import type { ComponentProps } from '@solidjs/web';

import { Button as SdkButton } from '@ui-sdk/solid/button';
import { For, omit } from 'solid-js';

import type { ClassValue } from '../lib/cva.ts';
import type { PresetThemeProps } from '../lib/variants.ts';

import { controlFrame, type FrameRect } from '../lib/control-frame.ts';
import { arrowButtonRecipe } from './arrow-button.recipe.ts';

/** Props of `ArrowButton`: ui-sdk Button's, without children; name it with `aria-label`. */
export type ArrowButtonProps = Omit<
  ComponentProps<typeof SdkButton>,
  'children' | 'class'
> &
  PresetThemeProps & {
    /** Extra classes; a utility here wins over the recipe's for the same property. */
    readonly class?: ClassValue;
    /** Where the arrow points. */
    readonly direction: ArrowDirection;
  };

/** Where the arrow points. `left` is the original's `dec`, `right` its `inc`; `up` and `down` turn the same art. */
export type ArrowDirection = 'down' | 'left' | 'right' | 'up';

/** The bitmaps' edge in pixels (dec_n.png and inc_n.png are 20x20). */
const SIZE = 20;

/** The frame, shared with the check box (dec_n.png rows 0, 1 and 19 and columns 0, 1 and 19 match botzinCheck.png). */
const FRAME = controlFrame(SIZE);

/** The left-pointing triangle of dec_n.png: the dark pixels fill x 6..13, two columns per row from y 6 to 13. */
const ARROW = '6,10 14,6 14,14';

/** The turn of the left-pointing art about the frame's centre for each direction (inc_n.png mirrors dec_n.png). */
const TURN: Readonly<Record<ArrowDirection, string | undefined>> = {
  down: 'rotate(-90 10 10)',
  left: undefined,
  right: 'rotate(180 10 10)',
  up: 'rotate(90 10 10)'
};

/** The local colour property each frame part reads; the arrow ring has no darker lower side. */
const FILL: Readonly<Record<FrameRect['fill'], string>> = {
  corner: 'fill-(--gui-arrow-corner)',
  edge: 'fill-(--gui-arrow-edge)',
  face: 'fill-(--gui-arrow-face)',
  ring: 'fill-(--gui-arrow-ring)',
  'ring-low': 'fill-(--gui-arrow-ring)'
};

/**
 * The menus' step arrow. Hover, press and `aria-pressed` draw the active art; inactive draws the rest art.
 * @param props the button's props
 * @returns ui-sdk's Button holding the arrow art
 */
export function ArrowButton(props: ArrowButtonProps) {
  const rest = omit(props, 'class', 'direction', 'preset', 'theme');
  return (
    <SdkButton
      {...rest}
      class={arrowButtonRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-direction={props.direction}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
    >
      <svg
        aria-hidden="true"
        class="absolute inset-0 size-full"
        preserveAspectRatio="none"
        shape-rendering="crispEdges"
        viewBox={`0 0 ${String(SIZE)} ${String(SIZE)}`}
      >
        <For each={FRAME}>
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
        <polygon
          class="fill-(--gui-arrow-mark)"
          points={ARROW}
          transform={TURN[props.direction]}
        />
      </svg>
    </SdkButton>
  );
}
