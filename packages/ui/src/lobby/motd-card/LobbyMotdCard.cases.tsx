// spec: docs/specs/ui/testing.md#server-rendering
import { LobbyMotdCard } from './LobbyMotdCard.tsx';

export default {
  /** Renders nothing when no MOTD is supplied. */
  absent: () => <LobbyMotdCard motd={null} />,
  /** Renders a titled notice with a dismiss button. */
  withMotd: () => (
    <LobbyMotdCard
      motd={{ body: 'Ranked season opens tonight.', title: 'Season 1' }}
      onDismiss={() => undefined}
    />
  )
};
