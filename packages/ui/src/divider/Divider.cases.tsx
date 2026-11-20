// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `Divider` (`Divider.test.tsx`).
import { Divider } from './Divider.tsx';

export default {
  /** The default, decorative divider. */
  decorative: () => <Divider />,
  /** A vertical separator in the rule tone, every variant set. */
  separator: () => (
    <Divider
      decorative={false}
      orientation="vertical"
      preset="classic"
      theme="original"
      tone="rule"
    />
  )
};
