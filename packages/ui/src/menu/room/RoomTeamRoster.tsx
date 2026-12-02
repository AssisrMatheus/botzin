// spec: docs/specs/ui/classic-menu.md#control-layout
// Pure presentational `GameLobbyPlayerBtn` roster cards inside one team column.
import { For, Show } from 'solid-js';

import type { ClassValue } from '../../lib/cva.ts';
import type { PresetThemeProps } from '../../lib/variants.ts';

import { FitLabel } from '../../text/FitLabel.tsx';
import {
  roomCpuRemoveRecipe,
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
import { RoomAddCpu, type RoomAddCpuProps } from './RoomAddCpu.tsx';

/** Pure presentation data for one player card in a team roster column. */
export type RoomRosterPlayer = {
  /** Draws the name and the badge only: no ready mark, ranking number or stats (the Rank screen's hover card). */
  readonly bare?: boolean;
  /** A CPU seat: always ready, shows no stats; the simulation rolls its kit. */
  readonly cpu?: boolean;
  readonly dx: number;
  readonly host: boolean;
  readonly ht: number;
  readonly iq: number;
  readonly nickname: string;
  readonly rankArtSrc: string;
  readonly ranking: string;
  readonly ready: boolean;
  /** The host's remove control for a CPU row; absent for everyone else. */
  readonly remove?: {
    /** Localized accessible name of the control. */
    readonly label: string;
    /** Called when the host activates it. */
    readonly onRemove: () => void;
  };
  readonly st: number;
};

/** Props of `RoomTeamRoster`. */
export type RoomTeamRosterProps = PresetThemeProps & {
  /** The host's Add CPU card under the players; absent unless the team has a free slot. */
  readonly addCpu?: Omit<RoomAddCpuProps, 'cardArtSrc' | 'preset' | 'theme'>;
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
      <For each={props.players} keyed={false}>
        {(row) => (
          <div
            class={roomPlayerRecipe({
              preset: props.preset,
              theme: props.theme
            })}
            data-cpu={row().cpu ? 'true' : undefined}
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
            <Show when={row().ready && !row().bare}>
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
            <Show when={!row().bare}>
              <span
                class={roomRankingRecipe({
                  preset: props.preset,
                  theme: props.theme
                })}
              >
                {row().ranking}
              </span>
            </Show>
            <Show
              when={row().cpu === true || row().bare === true}
              fallback={
                <>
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
                </>
              }
            >
              <Show when={row().remove}>
                {(remove) => (
                  <button
                    aria-label={remove().label}
                    class={roomCpuRemoveRecipe({
                      preset: props.preset,
                      theme: props.theme
                    })}
                    data-remove-cpu=""
                    onClick={() => {
                      remove().onRemove();
                    }}
                    title={remove().label}
                    type="button"
                  >
                    ×
                  </button>
                )}
              </Show>
            </Show>
          </div>
        )}
      </For>
      <Show when={props.addCpu}>
        {(addCpu) => (
          <RoomAddCpu
            {...addCpu()}
            cardArtSrc={props.cardArtSrc}
            preset={props.preset}
            theme={props.theme}
          />
        )}
      </Show>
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
