// spec: docs/specs/ui/testing.md#server-rendering
import { LobbyInviteBanner } from './LobbyInviteBanner.tsx';

export default {
  /** Empty invites renders nothing. */
  empty: () => <LobbyInviteBanner invites={[]} />,
  /** Single incoming party invite. */
  oneInvite: () => (
    <LobbyInviteBanner
      invites={[
        {
          fromNickname: 'Volt',
          id: 'inv-1',
          maxPartySize: 3,
          modeLabel: '2x2',
          partySize: 2
        }
      ]}
    />
  )
};
