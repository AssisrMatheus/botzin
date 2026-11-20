// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `Display` (`Display.test.tsx`).
import { Display } from './Display.tsx';

export default {
  /** The active face, every variant set. */
  active: () => <Display face="active" preset="classic" theme="original" />,
  /** The default face with text. */
  default: () => <Display>12</Display>,
  /** A caller class and a paint override. */
  override: () => (
    <Display
      class="h-17"
      style={{ '--gui-display-face': 'var(--game-score-display-bg)' }}
    >
      12
    </Display>
  )
};
