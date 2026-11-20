// The player list (`PlayerListGui`, `script:base/client/ui/playerList.gui`, T-161): its rows from the snapshot's client
// lines. `@botzin/ui`'s `GameLeaderboard` draws them (T-413, `shell/match-hud/LeaderboardContainer.tsx`); the bitmap
// border's pieces went with the old list. Pure and allocation-light, so a Bun test states the numbers. Findings:
// `docs/research/play-gui.md` "Player list".
import type { MatchHud } from '../game-bus.ts';

/** One client's line of the snapshot (`HudView.clients`). */
export type PlayerListClient = MatchHud['clients'][number];

/** One row of `PlayerListGuiList`. */
export type PlayerListRow = {
  /** The Botz column: `numPlayers`. */
  readonly bots: string;
  readonly id: number;
  /** The Name column: `@` for the admin, then the name without markup control characters. */
  readonly name: string;
  /** The Points column: `score`. */
  readonly points: string;
  /** Team 1 rows start with `\x02`, the profile's `fontColors[1]`; the colour stays for the whole row. */
  readonly red: boolean;
};

/** `HYPOTHESIS` (stock `GuiMLTextCtrl::stripControlChars`): newlines, tabs and colour codes are dropped. */
export const stripMlControlChars = (value: string) =>
  // eslint-disable-next-line no-control-regex -- the control characters are exactly what the function strips
  value.replace(/[\u0001-\u000c\u000e-\u0011]/gu, '');

/**
 * The rows `PlayerListGui::update` keeps (`playerList.gui:105-117`): a row per connected client, text
 * `@name TAB score TAB numPlayers TAB order`, sorted numerically ascending on the fourth field (`sortNumerical("3", "1")`;
 * stock `numCompare`; ties keep the client id order here, the original's `qsort` leaves them unspecified).
 */
export const playerListRows = (clients: readonly PlayerListClient[]) =>
  clients
    .filter(({ connected }) => connected)
    .toSorted(
      (first, second) => first.order - second.order || first.id - second.id
    )
    .map(
      (client) =>
        ({
          bots: String(client.numPlayers),
          id: client.id,
          name: `${client.isAdmin ? '@' : ''}${stripMlControlChars(client.name)}`,
          points: String(client.score),
          red: client.team === 1
        }) satisfies PlayerListRow
    );

/** True when two client-line arrays draw the same rows (field by field, nothing allocated). */
export const clientsSame = (
  previous: readonly PlayerListClient[],
  next: readonly PlayerListClient[]
) => {
  if (previous === next) {
    return true;
  }

  if (previous.length !== next.length) {
    return false;
  }

  for (let index = 0; index < previous.length; index += 1) {
    const client = previous[index];
    const other = next[index];

    if (
      client?.connected !== other?.connected ||
      client?.id !== other?.id ||
      client?.isAdmin !== other?.isAdmin ||
      client?.name !== other?.name ||
      client?.numPlayers !== other?.numPlayers ||
      client?.order !== other?.order ||
      client?.score !== other?.score ||
      client?.team !== other?.team
    ) {
      return false;
    }
  }

  return true;
};

/** True when two snapshots' client lines draw the same list (field by field, nothing allocated). */
export const playerListSame = (
  previous: Pick<MatchHud, 'clients' | 'playerList'>,
  next: Pick<MatchHud, 'clients' | 'playerList'>
) =>
  previous.playerList === next.playerList &&
  clientsSame(previous.clients, next.clients);
