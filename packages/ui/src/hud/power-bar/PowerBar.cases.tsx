// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `PowerBar` (`PowerBar.test.tsx`): the fill's position is in the server's HTML.
import { PowerBar } from './PowerBar.tsx';

export default {
  /** Charging from the first tick to full over the rate's time, every variant set. */
  charging: () => (
    <PowerBar
      power={{ duration: 2968, from: 0.0107, to: 1 }}
      preset="classic"
      theme="original"
    />
  ),
  /** At rest, empty. */
  empty: () => <PowerBar power={0} />,
  /** At rest, half. */
  half: () => <PowerBar power={0.53} />
};
