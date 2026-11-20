// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `AimDirection` (`AimDirection.test.tsx`).
import { AimDirection } from './AimDirection.tsx';

export default {
  /** The bot is not controlled: blank boxes. */
  hidden: () => <AimDirection angle={0} direction={180} shown={false} />,
  /** A turn's aim, every variant set. */
  turn: () => (
    <AimDirection
      angle={12.5}
      direction={53.9}
      preset="classic"
      theme="original"
    />
  )
};
