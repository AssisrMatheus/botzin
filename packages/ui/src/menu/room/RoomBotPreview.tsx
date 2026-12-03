// spec: docs/specs/ui/classic-menu.md#control-layout
// Pure presentational `GuiObjectView` bot preview frame: portrait fallback underneath an interactive canvas surface.
import type { ClassValue } from '../../lib/cva.ts';
import type { PresetThemeProps } from '../../lib/variants.ts';

import {
  roomBotCanvasRecipe,
  roomBotImageRecipe,
  roomBotViewRecipe
} from './room.recipe.ts';

/** Props of `RoomBotPreview`. */
export type RoomBotPreviewProps = PresetThemeProps & {
  /** Accessible name of the selected bot portrait. */
  readonly alt: string;
  /** Optional ref callback that binds the app's WebGPU preview renderer to the canvas. */
  readonly canvasRef?: (element: HTMLCanvasElement) => void;
  /** Extra classes for the outer preview container. */
  readonly class?: ClassValue;
  /** Whether the 3D canvas has rendered a frame and should be visible over the portrait. */
  readonly ready?: boolean;
  /** Portrait fallback image URL. */
  readonly src: string;
};

/**
 * Renders the bot preview frame with a fallback portrait and an interactive orbit canvas slot.
 * @param props the bot preview props
 * @returns the preview container with portrait and canvas
 */
export function RoomBotPreview(props: RoomBotPreviewProps) {
  return (
    <div
      class={roomBotViewRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
    >
      <img
        decoding="async"
        loading="lazy"
        alt={props.alt}
        class={roomBotImageRecipe({
          preset: props.preset,
          theme: props.theme
        })}
        draggable="false"
        src={props.src}
      />
      <canvas
        aria-hidden="true"
        class={roomBotCanvasRecipe({
          preset: props.preset,
          theme: props.theme
        })}
        ref={props.canvasRef}
        style={{ visibility: props.ready ? 'visible' : 'hidden' }}
      />
    </div>
  );
}
