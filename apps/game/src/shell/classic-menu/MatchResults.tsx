// spec: docs/specs/ui/classic-menu.md#match-return
import { ResultsTable } from '@botzin/ui/menu';

import type { PendingAward } from '../../classic-network/match-report.ts';
import type { ScoreRow } from './round-history.ts';

import { m } from '../../../__generated__/paraglide/messages.js';

/**
 * A pending award as the UI shows it beside committed values (ADR 0062, section 4: `committed (+pending)`): signed, in
 * parentheses, until the validator commits it.
 * @param value the pending bonus or credits
 * @returns the cell text
 */
export const pendingText = (value: number) =>
  `(${value >= 0 ? '+' : ''}${String(value)})`;

// spec: docs/specs/networking/match-report.md#results
/**
 * DeathMatch results as laid out by base/server/game.cs:1421–1483 and endGameDlg.gui. The Bonus and Créditos columns
 * come from the room directory's answer to the match report (T-528, ADR 0062): 0 until it arrives, for a seat the
 * answer names nothing for, or for a match that awards nothing; a value is marked pending until the validator commits
 * it.
 */
export function MatchResults(props: {
  /** The pending awards by seat (client id), once the directory answered. */
  readonly pending?: ReadonlyMap<number, PendingAward>;
  readonly rows: readonly ScoreRow[];
}) {
  return (
    <ResultsTable
      label={m.menu_results()}
      title={m.MsgGameEndGameMsg()}
      columns={[
        m.MsgGameScorePlayer(),
        m.MsgGameScorePoints(),
        m.MsgGameScoreEnemies(),
        m.MsgGameScoreBonus(),
        m.MsgGameScoreCredits()
      ]}
      rows={props.rows
        .toSorted((a, b) => b.score - a.score)
        .map((player) => {
          const award = props.pending?.get(player.id);

          return {
            id: player.id,
            name: player.name,
            values: [
              player.score,
              player.kills,
              award ? pendingText(award.bonus) : 0,
              award ? pendingText(award.credits) : 0
            ] as const
          };
        })}
    />
  );
}
