// spec: docs/specs/ui/testing.md#server-rendering
import { LobbyInviteDialog } from './LobbyInviteDialog.tsx';

export default {
  /** Initial SSR state (closed before user opens the dialog). */
  closed: () => <LobbyInviteDialog onlinePlayers={[]} open={false} />
};
