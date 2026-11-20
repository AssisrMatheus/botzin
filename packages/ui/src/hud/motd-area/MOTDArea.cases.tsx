// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `MOTDArea` (`MOTDArea.test.tsx`).
import { MOTDArea } from './MOTDArea.tsx';

export default {
  /** No broadcast (offline). */
  empty: () => <MOTDArea lines={[]} />,
  /** Three lines: the last two show. */
  lines: () => (
    <MOTDArea
      lines={['First', 'Welcome to Botzin - good luck', 'Server restarts soon']}
      preset="classic"
      theme="original"
    />
  )
};
