// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `Button` (`Button.test.tsx`): each renders on Solid's server build with no DOM and must
// mount on the client to the same markup.
import { Button } from './Button.tsx';

export default {
  /** The default button. */
  default: () => <Button>OK</Button>,
  /** Disabled: native `disabled` once bound (ui-sdk writes `aria-disabled` too on the server). */
  disabled: () => <Button disabled>OK</Button>,
  /** Disabled but focusable: `aria-disabled`, no native `disabled`. */
  focusableWhenDisabled: () => (
    <Button disabled focusableWhenDisabled>
      OK
    </Button>
  ),
  /** The small size, every variant set. */
  small: () => (
    <Button preset="classic" size="sm" theme="original">
      OK
    </Button>
  )
};
