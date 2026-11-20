// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `Panel` (`Panel.test.tsx`).
import { Panel } from './Panel.tsx';

export default {
  /** The scrim tone, every variant set. */
  scrim: () => (
    <Panel preset="classic" theme="original" tone="scrim">
      inside
    </Panel>
  ),
  /** The default steel panel with a caller class. */
  steel: () => <Panel class="p-4">inside</Panel>
};
