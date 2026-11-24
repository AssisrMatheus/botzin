// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `Checkbox` (`Checkbox.test.tsx`): each renders on Solid's server build with no DOM and
// must mount on the client to the same markup.
import { Checkbox } from './Checkbox.tsx';

export default {
  /** Checked, with a visible label. */
  checked: () => <Checkbox defaultChecked>Wind</Checkbox>,
  /** The default box, named by `aria-label`. */
  default: () => <Checkbox aria-label="Wind" />,
  /** Inactive and checked: the unchecked frame, `aria-checked="true"`. */
  disabled: () => <Checkbox aria-label="Wind" defaultChecked disabled />,
  /** The lobby's 15-pixel box, every variant set. */
  lobby: () => (
    <Checkbox
      aria-label="Wind"
      preset="classic"
      theme="original"
      tone="lobby"
    />
  ),
  /** The login screen's dark box. */
  login: () => <Checkbox tone="login">Remember</Checkbox>
};
