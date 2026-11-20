// spec: docs/specs/ui/hud.md#gameleaderboard
import { For, omit, useContext } from 'solid-js';

import type { ElementProps } from '../../lib/props.ts';
import type { PresetThemeProps } from '../../lib/variants.ts';

import { Frame } from '../../frame/Frame.tsx';
import { MessagesContext, resolveText } from '../../lib/messages.ts';
import { Text } from '../../text/Text.tsx';
import { componentGeometry } from '../geometry.ts';
import {
  gameLeaderboardParts,
  gameLeaderboardRecipe
} from './game-leaderboard.recipe.ts';

/** Props of `GameLeaderboard`. */
export type GameLeaderboardProps = Omit<
  ElementProps<'div'>,
  'children' | 'style'
> &
  PresetThemeProps & {
    /** Overrides the header line (`MsgPlayerListMsg`). */
    readonly header?: string;
    /** The rows in the list's order; the panel shows as many as fit. */
    readonly rows: readonly LeaderboardRow[];
  };

/** One player's row (`PlayerListGui::update`, `playerList.gui:105-117`). */
export type LeaderboardRow = {
  /** The Botz column (`numPlayers`). */
  readonly botz: number | string;
  /** A stable key for the row (the client id). */
  readonly id: number | string;
  /** The Name column, as the original prints it (`@` before the admin's name). */
  readonly name: string;
  /** The Points column (`score`). */
  readonly points: number | string;
  /** The player's team: team 1 rows are drawn in team 1's colour (`\x02`, `customProfiles.cs:62`). */
  readonly team: 1 | 2;
};

const GEOMETRY = componentGeometry('GameLeaderboard');

/**
 * The in-match leaderboard: the header and one row per player, name, points and bots, team 1 in its colour.
 * @param props the leaderboard's props
 * @returns the leaderboard element
 */
export function GameLeaderboard(props: GameLeaderboardProps) {
  const messages = useContext(MessagesContext);
  const rest = omit(props, 'class', 'header', 'preset', 'rows', 'theme');
  return (
    <div
      {...rest}
      class={gameLeaderboardRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
      style={GEOMETRY.box}
    >
      <span
        aria-hidden="true"
        class={gameLeaderboardParts.fill}
        style={GEOMETRY.part('fill')}
      />
      <Frame
        aria-hidden="true"
        class={gameLeaderboardParts.frame}
        style={GEOMETRY.part('frame')}
      />
      <Text
        aria-hidden="true"
        class={gameLeaderboardParts.header}
        role="body"
        style={GEOMETRY.value('header')}
      >
        {resolveText(messages, 'MsgPlayerListMsg', {}, props.header)}
      </Text>
      <ul
        aria-label={resolveText(messages, 'port_aria_player_list', {})}
        class={gameLeaderboardParts.list}
        style={GEOMETRY.value('rows')}
      >
        <For each={props.rows} keyed={(row) => row.id}>
          {(row) => (
            <li class={gameLeaderboardParts.row} data-team={row().team}>
              <span class={gameLeaderboardParts.cell}>{row().name}</span>
              <span class={gameLeaderboardParts.cell}>
                {String(row().points)}
              </span>
              <span class={gameLeaderboardParts.cell}>
                {String(row().botz)}
              </span>
            </li>
          )}
        </For>
      </ul>
    </div>
  );
}
