// spec: docs/specs/ui/pre-match.md#components-and-entries
import { LobbyInviteBanner } from '@botzin/ui/lobby/invite-banner';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: {
    invites: [
      {
        fromNickname: 'Volt',
        id: 'inv-1',
        maxPartySize: 3,
        modeLabel: '2x2',
        partySize: 2
      }
    ]
  },
  component: LobbyInviteBanner,
  /** Draws incoming party invite notifications. */
  render: (args) => <LobbyInviteBanner {...args} />,
  title: 'Lobby/LobbyInviteBanner'
});

/** Single incoming party invite with Accept and Decline actions. */
export const SingleInvite = meta.story({});

/** Multiple stacked invites awaiting response. */
export const MultipleInvites = meta.story({
  args: {
    invites: [
      {
        fromNickname: 'Volt',
        id: 'inv-1',
        maxPartySize: 3,
        modeLabel: '2x2',
        partySize: 2
      },
      {
        fromNickname: 'Nova',
        id: 'inv-2',
        maxPartySize: 3,
        modeLabel: '3x3',
        partySize: 1
      }
    ]
  }
});
