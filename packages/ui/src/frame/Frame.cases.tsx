// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `Frame` (`Frame.test.tsx`).
import { Frame } from './Frame.tsx';

export default {
  /** No chamfer, no foot, every variant set. */
  bare: () => (
    <Frame chamfer={false} foot={false} preset="classic" theme="original" />
  ),
  /** The default frame with a caller class. */
  default: () => <Frame class="w-60">rows</Frame>
};
