// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `PadFocusRing` (`PadFocusRing.test.tsx`).
import { PadFocusRing } from './PadFocusRing.tsx';

export default {
  /** At rest on a control. */
  focused: () => <PadFocusRing />,
  /** Nothing focused: hidden. */
  hidden: () => <PadFocusRing shown={false} />,
  /** Held, on a frame scaled up, with every variant set. */
  pressed: () => (
    <PadFocusRing pressed preset="classic" theme="original" zoom={1.5} />
  )
};
