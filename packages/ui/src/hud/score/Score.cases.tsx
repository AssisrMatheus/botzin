// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `Score` (`Score.test.tsx`): every part's place is in the server's HTML.
import { Score } from './Score.tsx';

export default {
  /** Match start: both totals 0. */
  start: () => <Score team1={0} team2={0} />,
  /** Two-digit totals, labels overridden, every variant set. */
  totals: () => (
    <Score
      preset="classic"
      team1={12}
      team1Label="Red"
      team2={34}
      team2Label="White"
      theme="original"
    />
  )
};
