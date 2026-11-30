// spec: docs/specs/game/cpu-players.md#room-screen
// Pure presentational Add CPU card under a team's players: an empty player slot that opens a menu of difficulties.
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/solid/menu';
import { For } from 'solid-js';

import type { ClassValue } from '../../lib/cva.ts';
import type { PresetThemeProps } from '../../lib/variants.ts';

import { FitLabel } from '../../text/FitLabel.tsx';
import {
  roomAddCpuBgRecipe,
  roomAddCpuLabelRecipe,
  roomAddCpuRecipe,
  roomCpuMenuItemRecipe,
  roomCpuMenuRecipe
} from './room.recipe.ts';

/** One difficulty the Add CPU menu offers. */
export type RoomAddCpuOption = {
  /** Localized difficulty name shown in the menu. */
  readonly label: string;
  /** The value `onSelect` receives. */
  readonly value: string;
};

/** Props of `RoomAddCpu`. */
export type RoomAddCpuProps = PresetThemeProps & {
  /** Team card background artwork URL, shown dimmed as an empty slot. */
  readonly cardArtSrc: string;
  /** Extra classes for the card. */
  readonly class?: ClassValue;
  /** Localized caption of the card (`Add CPU`). */
  readonly label: string;
  /** Called with the chosen option's value. */
  readonly onSelect: (value: string) => void;
  /** The difficulties, in menu order. */
  readonly options: readonly RoomAddCpuOption[];
};

/**
 * Renders the Add CPU card and its difficulty menu.
 * @param props the card props
 * @returns the menu with its card trigger
 */
export function RoomAddCpu(props: RoomAddCpuProps) {
  return (
    <Menu
      onAction={(value) => {
        props.onSelect(value);
      }}
    >
      <MenuTrigger
        class={roomAddCpuRecipe({
          class: props.class,
          preset: props.preset,
          theme: props.theme
        })}
        data-game-preset={props.preset}
        data-game-theme={props.theme}
      >
        <img
          alt=""
          class={roomAddCpuBgRecipe({
            preset: props.preset,
            theme: props.theme
          })}
          draggable="false"
          src={props.cardArtSrc}
        />
        <span
          class={roomAddCpuLabelRecipe({
            preset: props.preset,
            theme: props.theme
          })}
        >
          <FitLabel align="left" text={props.label} />
        </span>
      </MenuTrigger>
      <MenuContent
        class={roomCpuMenuRecipe({
          preset: props.preset,
          theme: props.theme
        })}
      >
        <For each={props.options} keyed={false}>
          {(option) => (
            <MenuItem
              class={roomCpuMenuItemRecipe({
                preset: props.preset,
                theme: props.theme
              })}
              value={option().value}
            >
              {option().label}
            </MenuItem>
          )}
        </For>
      </MenuContent>
    </Menu>
  );
}
