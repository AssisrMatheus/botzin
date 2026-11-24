// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `ArrowButton` (`ArrowButton.test.tsx`): each renders on Solid's server build with no
// DOM and must mount on the client to the same markup.
import { ArrowButton } from './ArrowButton.tsx';

export default {
  /** Inactive: the rest art. */
  disabled: () => <ArrowButton aria-label="Next" direction="right" disabled />,
  /** The original's `dec`. */
  left: () => <ArrowButton aria-label="Previous" direction="left" />,
  /** Toggled on: the active art. */
  pressed: () => (
    <ArrowButton aria-label="Up" aria-pressed="true" direction="up" />
  ),
  /** The original's `inc`, every variant set. */
  right: () => (
    <ArrowButton
      aria-label="Next"
      direction="right"
      preset="classic"
      theme="original"
    />
  )
};
