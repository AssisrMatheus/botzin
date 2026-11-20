// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `Bar` (`Bar.test.tsx`).
import { Bar } from './Bar.tsx';

export default {
  /** The darker bottom bar, every variant set. */
  bottom: () => <Bar level="bottom" preset="classic" theme="original" />,
  /** A top bar section with a caller class and text. */
  top: () => <Bar class="w-80">score</Bar>
};
