// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `TouchStick` (`TouchStick.test.tsx`).
import { TouchStick } from './TouchStick.tsx';

export default {
  /** Held, every variant set (the fade starts in the browser). */
  held: () => <TouchStick preset="classic" shown theme="original" />,
  /** At rest: opacity 0, nothing under a thumb. */
  rest: () => <TouchStick shown={false} />
};
