// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `TeamBalance` (`TeamBalance.test.tsx`): the fill's position is in the server's HTML.
import { TeamBalance } from './TeamBalance.tsx';

export default {
  /** No points yet: half and half. */
  even: () => <TeamBalance balance={0.5} />,
  /** Team 1 behind (12 of 46), a tween duration and every variant set. */
  uneven: () => (
    <TeamBalance
      balance={12 / 46}
      duration={200}
      preset="classic"
      theme="original"
      title="Balance"
    />
  )
};
