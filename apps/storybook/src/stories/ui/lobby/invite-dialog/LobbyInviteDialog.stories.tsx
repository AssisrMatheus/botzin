// spec: docs/specs/ui/pre-match.md#components-and-entries
import { LobbyInviteDialog } from '@botzin/ui/lobby/invite-dialog';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: {
    /** No-op story callback. */
    onLeaveParty: () => undefined,
    onlinePlayers: [
      { id: 'u1', nickname: 'Volt', status: 'online' as const },
      { id: 'u2', invited: true, nickname: 'Nova', status: 'online' as const },
      { id: 'u3', nickname: 'Rex', status: 'in-match' as const }
    ],
    open: true,
    party: [
      { id: 'p0', isLeader: true, nickname: 'AceBot' },
      { id: 'p1', nickname: 'Spark' }
    ]
  },
  component: LobbyInviteDialog,
  /** Draws the party invite dialog. */
  render: (args) => <LobbyInviteDialog {...args} />,
  title: 'Lobby/LobbyInviteDialog'
});

/** Open invite dialog with online players and active party roster. */
export const WithOnlinePlayers = meta.story({});

/** Empty online list state when no peers are connected. */
export const EmptyOnlineList = meta.story({
  args: {
    onlinePlayers: [],
    party: []
  }
});
