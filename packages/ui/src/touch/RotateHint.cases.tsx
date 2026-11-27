// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `RotateHint` (`RotateHint.test.tsx`).
import { RotateHint } from './RotateHint.tsx';

export default {
  /** The hint with the locale's strings. */
  default: () => <RotateHint />,
  /** Text overrides and every variant set. */
  overridden: () => (
    <RotateHint
      body="Keep playing."
      preset="classic"
      theme="original"
      title="Turn it"
    />
  )
};
