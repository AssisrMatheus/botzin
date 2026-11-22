// spec: docs/specs/ui/testing.md#server-rendering
import { LobbyProfileBanner } from './LobbyProfileBanner.tsx';

export default {
  /** Ranked player with party members. */
  rankedWithParty: () => (
    <LobbyProfileBanner
      party={[
        { id: 'p1', isLeader: true, nickname: 'AceBot' },
        { id: 'p2', nickname: 'Volt' }
      ]}
      profile={{
        nickname: 'AceBot',
        points: 1840,
        rankTotal: 1200,
        worldRank: 14
      }}
    />
  ),
  /** Unranked solo player. */
  unrankedSolo: () => (
    <LobbyProfileBanner
      profile={{ nickname: 'Rookie', points: 0, worldRank: null }}
    />
  )
};
