// spec: docs/specs/ui/pre-match.md#components-and-entries
import { LobbyProfileBanner } from '@botzin/ui/lobby/profile-banner';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: {
    party: [
      { id: 'p1', isLeader: true, nickname: 'AceBot' },
      { id: 'p2', nickname: 'Volt' }
    ],
    profile: {
      nickname: 'AceBot',
      points: 2450,
      rankTotal: 1200,
      worldRank: 14
    }
  },
  component: LobbyProfileBanner,
  /** Draws the lower-left player profile banner and invite trigger. */
  render: (args) => <LobbyProfileBanner {...args} />,
  title: 'Lobby/LobbyProfileBanner'
});

/** Ranked player in a two-player party with Leave Party action. */
export const RankedParty = meta.story({
  args: {
    /** No-op story callback. */
    onLeaveParty: () => undefined
  }
});

/** Unranked solo player without party chips. */
export const UnrankedSolo = meta.story({
  args: {
    party: [],
    profile: { nickname: 'Rookie', points: 0, worldRank: null }
  }
});
