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
    /** The arrow direction or the dialog close mark. */
    readonly direction: ArrowDirection;
  };

/** The four step arrows and the title-bar X. */
export type ArrowDirection = 'close' | 'down' | 'left' | 'right' | 'up';

/** The bitmaps' edge in pixels (dec_n.png and inc_n.png are 20x20). */
const SIZE = 20;

/** The frame, shared with the check box (dec_n.png rows 0, 1 and 19 and columns 0, 1 and 19 match botzinCheck.png). */
const FRAME = controlFrame(SIZE);

/** The black X of b03_n.png: its dark pixels, rows 6 to 10 and columns 5 to 9, one pixel square each. */
const CLOSE_MARK =
  'M5 6h2v1H5zM8 6h2v1H8zM6 7h3v1H6zM7 8h1v1H7zM6 9h3v1H6zM5 10h2v1H5zM8 10h2v1H8z';

/** The left-pointing triangle of dec_n.png: the dark pixels fill x 6..13, two columns per row from y 6 to 13. */
const ARROW = '6,10 14,6 14,14';

/** The turn of the left-pointing art about the frame's centre for each direction (inc_n.png mirrors dec_n.png). */
const TURN: Readonly<Record<ArrowDirection, string | undefined>> = {
  close: undefined,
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
  /** Whether to draw the 15-unit title-bar X in place of a 20-unit step arrow. */
  const isClose = () => props.direction === 'close';
  return (
    <SdkButton
      {...rest}
      class={arrowButtonRecipe({
        class: [isClose() && 'group/close', props.class],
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
        viewBox={isClose() ? '0 0 15 15' : '0 0 20 20'}
      >
        {isClose() ? (
          <>
            {/* buddylist/b03_n.png: the outer steel rim, inset face, lit top and left, and stepped bevel. */}
            <rect width="15" height="15" fill="var(--game-color-close-face)" />
            <path d="M0 2h1v11H0zM1 1h12v1H1z" fill="var(--game-color-metal)" />
            <path
              d="M2 1h10v1H2zM1 2h1v1H1z"
              fill="var(--game-color-metal-low-shadow)"
            />
            <path
              d="M13 1h1v1h-1zM14 2h1v1h-1zM13 2h1v1h-1z"
              fill="var(--game-color-button-face-mid)"
            />
            <path
              d="M1 3h12v10H1zM1 13h11v1H1z"
              class="fill-(--game-color-close-face) group-[:enabled:is(:hover,:active)]/close:fill-(--game-color-close-face-active)"
            />
            <path
              d="M2 2h11v1H2z"
              class="fill-(--game-color-button-face-top) group-[:enabled:is(:hover,:active)]/close:fill-(--game-color-frame-line)"
            />
            <path
              d="M1 3h1v10H1z"
              class="fill-(--game-color-button-face) group-[:enabled:is(:hover,:active)]/close:fill-(--game-color-close-light-active)"
            />
            <path
              d="M14 4h1v11h-1zM13 14h1v1h-1z"
              fill="var(--game-color-button-face-top)"
            />
            <path
              d="M13 3h1v1h-1z"
              class="fill-(--game-color-metal-streak) group-[:enabled:is(:hover,:active)]/close:fill-(--game-color-metal-low-shadow)"
            />
            <path
              d="M13 4h1v9h-1zM12 13h1v1h-1z"
              class="fill-(--game-color-metal) group-[:enabled:is(:hover,:active)]/close:fill-(--game-color-fg-display-dim)"
            />
            <path
              d="M2 14h11v1H2zM13 13h1v1h-1z"
              class="fill-(--game-color-button-edge-low) group-[:enabled:is(:hover,:active)]/close:fill-(--game-color-control-mark)"
            />
            <path
              d={CLOSE_MARK}
              class="fill-(--game-color-control-mark) group-[:enabled:is(:hover,:active)]/close:fill-(--game-color-fg-interactive-hover) group-disabled/close:fill-(--game-color-fg-interactive-inactive)"
            />
          </>
        ) : (
          <>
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
          </>
        )}
      </svg>
    </SdkButton>
  );
}
