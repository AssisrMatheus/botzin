// spec: docs/specs/ui/classic-menu.md#lobby-invites
// Pure presentational Share icon button drawn at the right end of the room name in the classic lobby.
import { For } from 'solid-js';

import type { ClassValue } from '../../lib/cva.ts';
import type { PresetThemeProps } from '../../lib/variants.ts';

import { roomShareButtonRecipe } from './room.recipe.ts';

/**
 * Dot centres of the share glyph on a 9 x 9 grid (pitch 2, centre at 1 + 2 * index), the same dot-matrix look as the
 * room title face. Three nodes joined by two links.
 */
const SHARE_DOTS: readonly (readonly [number, number])[] = [
  [13, 1],
  [15, 1],
  [11, 3],
  [13, 3],
  [15, 3],
  [17, 3],
  [9, 5],
  [13, 5],
  [15, 5],
  [3, 7],
  [5, 7],
  [7, 7],
  [1, 9],
  [3, 9],
  [5, 9],
  [7, 9],
  [3, 11],
  [5, 11],
  [7, 11],
  [9, 13],
  [13, 13],
  [15, 13],
  [11, 15],
  [13, 15],
  [15, 15],
  [17, 15],
  [13, 17],
  [15, 17]
];

/** Props of `RoomShareButton`. */
export type RoomShareButtonProps = PresetThemeProps & {
  /** Extra classes for the button. */
  readonly class?: ClassValue;
  /** Disables the button while a request is running. */
  readonly disabled?: boolean;
  /** Localized accessible name and tooltip. */
  readonly label: string;
  /** Called when the player activates the button. */
  readonly onClick: () => void;
};

/**
 * Renders the dot-matrix Share icon button next to the room name.
 * @param props the share button props
 * @returns the icon button
 */
export function RoomShareButton(props: RoomShareButtonProps) {
  return (
    <button
      aria-label={props.label}
      class={roomShareButtonRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
      data-share-lobby=""
      disabled={props.disabled}
      onClick={() => {
        props.onClick();
      }}
      title={props.label}
      type="button"
    >
      <svg aria-hidden="true" fill="currentColor" viewBox="0 0 18 18">
        <For each={SHARE_DOTS}>
          {(dot) => <circle cx={dot[0]} cy={dot[1]} r="0.8" />}
        </For>
      </svg>
    </button>
  );
}
