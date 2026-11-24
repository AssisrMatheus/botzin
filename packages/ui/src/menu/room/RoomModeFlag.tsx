// spec: docs/specs/ui/classic-menu.md#control-layout
// Pure presentational sandbox mode flag shown in the classic room lobby header.
import { Show } from 'solid-js';

import type { ClassValue } from '../../lib/cva.ts';
import type { PresetThemeProps } from '../../lib/variants.ts';

import { roomModeFlagRecipe } from './room.recipe.ts';

/** Room mode displayed by `RoomModeFlag`. */
export type RoomFlagMode = 'normal' | 'sandbox';

/** Props of `RoomModeFlag`. */
export type RoomModeFlagProps = PresetThemeProps & {
  /** Extra classes for the status badge. */
  readonly class?: ClassValue;
  /** Localized badge label and tooltip. */
  readonly label: string;
  /** Active room mode; only `sandbox` renders the badge. */
  readonly mode?: RoomFlagMode;
};

/**
 * Renders the sandbox mode status badge in the room lobby header when `mode` is `sandbox`.
 * @param props the room mode flag props
 * @returns the status badge or nothing for normal rooms
 */
export function RoomModeFlag(props: RoomModeFlagProps) {
  return (
    <Show when={props.mode === 'sandbox'}>
      <span
        class={roomModeFlagRecipe({
          class: props.class,
          preset: props.preset,
          theme: props.theme
        })}
        data-game-preset={props.preset}
        data-game-theme={props.theme}
        data-room-mode="sandbox"
        role="status"
        title={props.label}
      >
        {props.label}
      </span>
    </Show>
  );
}
