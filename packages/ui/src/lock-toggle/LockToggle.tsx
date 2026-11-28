// spec: docs/specs/ui/design-system.md#shared-surfaces
// Built on ui-sdk's Button (native button, `data-disabled`). The original's `menu/common/popup/b03` bitmaps
// (creategameDlg.gui:66-82, 37x37) are redrawn in SVG from their measured geometry; no bitmap is loaded. The disc is a
// radial gradient (lit top left, darkest lower right, as `b03_n.png` shades it). The open grey lock draws at rest and
// while inactive; the closed gold lock draws on hover, press and `aria-pressed` (`b03_h.png` equals `b03_d.png`).
import type { ComponentProps } from '@solidjs/web';

import { Button as SdkButton } from '@ui-sdk/solid/button';
import { omit } from 'solid-js';

import type { ClassValue } from '../lib/cva.ts';
import type { PresetThemeProps } from '../lib/variants.ts';

import { LOCK_ART, lockToggleRecipe } from './lock-toggle.recipe.ts';

/** Props of `LockToggle`: ui-sdk Button's, without children; name it with `aria-label`. */
export type LockToggleProps = Omit<
  ComponentProps<typeof SdkButton>,
  'children' | 'class'
> &
  PresetThemeProps & {
    /** Extra classes; a utility here wins over the recipe's for the same property. */
    readonly class?: ClassValue;
  };

/**
 * The disc gradient's id. Every instance declares the same gradient, so a shared id is safe, and a generated id would
 * differ between the server render and the client mount.
 */
const DISC = 'lock-toggle-disc';

/**
 * The create-game dialog's password toggle: an open grey padlock at rest, a closed gold one hovered, pressed or on.
 * @param props the button's props
 * @returns ui-sdk's Button holding the padlock art
 */
export function LockToggle(props: LockToggleProps) {
  const rest = omit(props, 'class', 'preset', 'theme');
  return (
    <SdkButton
      {...rest}
      class={lockToggleRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
    >
      <svg
        aria-hidden="true"
        class="absolute inset-0 size-full"
        preserveAspectRatio="none"
        viewBox="0 0 37 37"
      >
        <defs>
          <radialGradient id={DISC} cx="0.3" cy="0.28" r="0.85">
            <stop offset="0" stop-color="var(--game-color-lock-disc-light)" />
            <stop offset="0.4" stop-color="var(--game-color-lock-disc-mid)" />
            <stop offset="0.8" stop-color="var(--game-color-lock-disc-dark)" />
            <stop offset="1" stop-color="var(--game-color-lock-disc-deep)" />
          </radialGradient>
        </defs>
        <circle
          cx="18.5"
          cy="18.5"
          fill={`url(#${DISC})`}
          r="17.5"
          stroke="var(--game-color-lock-rim)"
          stroke-width="1"
        />
        {/* b03_n.png: the open lock, shackle raised and a grey body offset to the lower right. */}
        <g class={LOCK_ART.rest}>
          <path
            d="M11.5 19.5V13a3 3 0 0 1 6.2 0v4.5"
            fill="none"
            stroke="var(--game-color-lock-disc-dark)"
            stroke-width="2.6"
          />
          <path
            d="M11.5 19.5V13a3 3 0 0 1 6.2 0v4.5"
            fill="none"
            stroke="var(--game-color-lock-shackle)"
            stroke-width="1.2"
          />
          <path
            d="M14 19.5h5.5v12H14z"
            fill="var(--game-color-lock-open-face)"
          />
          <path
            d="M19.5 20h4.5v11.5h-4.5z"
            fill="var(--game-color-lock-open-side)"
          />
        </g>
        {/* b03_h.png and b03_d.png: the closed lock, silver shackle over a gold body with a darker right side. */}
        <g class={LOCK_ART.active}>
          <path
            d="M17.2 19.5v-8a1.7 1.7 0 0 1 3.4 0v8"
            fill="none"
            stroke="var(--game-color-lock-disc-dark)"
            stroke-width="2.6"
          />
          <path
            d="M17.2 19.5v-8a1.7 1.7 0 0 1 3.4 0v8"
            fill="none"
            stroke="var(--game-color-lock-shackle)"
            stroke-width="1.2"
          />
          <path d="M14 19h5.5v12.5L14 27z" fill="var(--game-color-lock-gold)" />
          <path
            d="M14 19h5.5v1.2H14z"
            fill="var(--game-color-lock-gold-light)"
          />
          <path
            d="M19.5 19h4.5v11l-4.5 1.5z"
            fill="var(--game-color-lock-gold-side)"
          />
          <path
            d="M19.5 30.3l4.5-1.2v1l-4.5 1.5z"
            fill="var(--game-color-lock-gold-base)"
          />
        </g>
      </svg>
    </SdkButton>
  );
}
