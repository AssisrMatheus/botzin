// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `ChatWindow` (`ChatWindow.test.tsx`).
import { ChatWindow } from './ChatWindow.tsx';

export default {
  /** An empty log. */
  empty: () => <ChatWindow lines={[]} />,
  /** The match's first lines, every variant set. */
  start: () => (
    <ChatWindow
      lines={[
        { colour: 2, text: 'Welcome Player.' },
        { colour: 2, text: 'Player Started The Game!' }
      ]}
      preset="classic"
      theme="original"
    />
  )
};
