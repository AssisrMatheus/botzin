// spec: docs/specs/ui/classic-menu.md#match-return
import { ResultsTable } from '@botzin/ui/menu';

import type { ScoreRow } from './round-history.ts';

import { m } from '../../../__generated__/paraglide/messages.js';

/** DeathMatch results as laid out by base/server/game.cs:1421–1483 and endGameDlg.gui. */
export function MatchResults(props: { readonly rows: readonly ScoreRow[] }) {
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
        .map((player) => ({
          id: player.id,
          name: player.name,
          values: [player.score, player.kills, 0, 0] as const
        }))}
    />
  );
}
