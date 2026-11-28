// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `LockToggle` (`LockToggle.test.tsx`): each renders on Solid's server build with no DOM
// and must mount on the client to the same markup.
import { LockToggle } from './LockToggle.tsx';

export default {
  /** Inactive: the rest art. */
  disabled: () => <LockToggle aria-label="Password" disabled />,
  /** Toggled on: the closed gold lock. */
  on: () => <LockToggle aria-label="Password" aria-pressed="true" />,
  /** Off, every variant set. */
  rest: () => (
    <LockToggle aria-label="Password" preset="classic" theme="original" />
  )
};
