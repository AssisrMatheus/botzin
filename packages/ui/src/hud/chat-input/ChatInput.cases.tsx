// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `ChatInput` (`ChatInput.test.tsx`).
import { ChatInput } from './ChatInput.tsx';

export default {
  /** Closed: the header and the trough. */
  closed: () => <ChatInput />,
  /** Open to the team, every variant set. */
  team: () => <ChatInput open="team" preset="classic" theme="original" />
};
