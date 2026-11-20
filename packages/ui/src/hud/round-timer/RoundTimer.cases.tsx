// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `RoundTimer` (`RoundTimer.test.tsx`): the server writes the time it was set to.
import { RoundTimer } from './RoundTimer.tsx';

export default {
  /** No turn runs: `00`. */
  idle: () => <RoundTimer clock={{ remainingMs: 0, running: false }} />,
  /** A turn of 15 s just set, every variant set. */
  running: () => (
    <RoundTimer
      clock={{ remainingMs: 15_000, running: true }}
      preset="classic"
      theme="original"
    />
  )
};
