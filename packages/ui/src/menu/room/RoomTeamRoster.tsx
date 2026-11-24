// spec: docs/specs/ui/classic-menu.md#control-layout
// Pure presentational `GameLobbyPlayerBtn` roster cards inside one team column.
import { For, Show } from 'solid-js';

import type { ClassValue } from '../../lib/cva.ts';
import type { PresetThemeProps } from '../../lib/variants.ts';

import { FitLabel } from '../../text/FitLabel.tsx';
import {
  roomNameRecipe,
  roomPlayerBgRecipe,
  roomPlayerRecipe,
  roomRankingRecipe,
  roomRankRecipe,
  roomReadyRecipe,
  roomRosterRecipe,
  type RoomStatKey,
  roomStatRecipe
} from './room.recipe.ts';

/** Pure presentation data for one player card in a team roster column. */
export type RoomRosterPlayer = {
  readonly dx: number;
  readonly host: boolean;
  readonly ht: number;
  readonly iq: number;
  readonly nickname: string;
  readonly rankArtSrc: string;
  readonly ranking: string;
  readonly ready: boolean;
  readonly st: number;
};

/** Props of `RoomTeamRoster`. */
export type RoomTeamRosterProps = PresetThemeProps & {
  /** Team card background artwork URL (`tv01_n` red or `tb01_n` white). */
  readonly cardArtSrc: string;
  /** Extra classes for the roster column container. */
  readonly class?: ClassValue;
  /** Ordered roster players for this team column. */
  readonly players: readonly RoomRosterPlayer[];
  /** Ready badge artwork URL (`ready.png`). */
  readonly readyArtSrc: string;
};

/**
 * Renders the team column of `GameLobbyPlayerBtn` player cards.
 * @param props the team roster props
 * @returns the roster column
 */
export function RoomTeamRoster(props: RoomTeamRosterProps) {
  return (
    <div
      class={roomRosterRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
    >
      <For each={props.players} keyed={(row) => row.host}>
        {(row) => (
          <div
            class={roomPlayerRecipe({
              preset: props.preset,
              theme: props.theme
            })}
            data-ready={row().ready ? 'true' : 'false'}
          >
            <img
              alt=""
              class={roomPlayerBgRecipe({
                preset: props.preset,
                theme: props.theme
              })}
              draggable="false"
              src={props.cardArtSrc}
            />
            <img
              alt=""
              class={roomRankRecipe({
                preset: props.preset,
                theme: props.theme
              })}
              draggable="false"
              src={row().rankArtSrc}
            />
            <span
              class={roomNameRecipe({
                preset: props.preset,
                theme: props.theme
              })}
            >
              <FitLabel
                align="left"
                text={row().host ? '@ ' + row().nickname : row().nickname}
              />
            </span>
            <Show when={row().ready}>
              <img
                alt=""
                class={roomReadyRecipe({
                  preset: props.preset,
                  theme: props.theme
                })}
                draggable="false"
                src={props.readyArtSrc}
              />
            </Show>
            <span
              class={roomRankingRecipe({
                preset: props.preset,
                theme: props.theme
              })}
            >
              {row().ranking}
            </span>
            <RoomStatSlot
              preset={props.preset}
              stat="ht"
              theme={props.theme}
              value={row().ht}
            />
            <RoomStatSlot
              preset={props.preset}
              stat="st"
              theme={props.theme}
              value={row().st}
            />
            <RoomStatSlot
              preset={props.preset}
              stat="iq"
              theme={props.theme}
              value={row().iq}
            />
            <RoomStatSlot
              preset={props.preset}
              stat="dx"
              theme={props.theme}
              value={row().dx}
            />
          </div>
        )}
      </For>
    </div>
  );
}

/** Renders one numeric stat cell along the bottom of a player card. */
function RoomStatSlot(props: {
  readonly preset?: RoomTeamRosterProps['preset'];
  readonly stat: RoomStatKey;
  readonly theme?: RoomTeamRosterProps['theme'];
  readonly value: number;
}) {
  return (
    <span
      class={roomStatRecipe({
        preset: props.preset,
        stat: props.stat,
        theme: props.theme
      })}
    >
      {props.value}
    </span>
  );
}
