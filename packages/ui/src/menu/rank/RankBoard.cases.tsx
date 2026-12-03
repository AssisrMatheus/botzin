// spec: docs/specs/ui/testing.md#server-rendering
import {
  roomCardArt,
  roomRankArt,
  roomReadyArt
} from '../room/room-fixtures.ts';
import {
  RankBoard,
  type RankBoardProps,
  type RankBoardRow
} from './RankBoard.tsx';

/** Builds the fixture row at `index`: 120 ranked players, the player at index 55. */
export const fixtureRow = (index: number): RankBoardRow => ({
  badgeSrc: roomRankArt,
  name: `player${String(index + 1).padStart(3, '0')}`,
  points: `${String(1000 - index)} pts`,
  position: String(index + 1),
  record: '20 matches · 12 wins · 8 losses · 60% win rate',
  self: index === 55
});

/** A ready board centred on the player at index 55. */
export const ready = {
  cardArtSrc: roomCardArt,
  count: 120,
  fallbackBadgeSrc: roomRankArt,
  guest: 'Guest',
  initialIndex: 55,
  label: 'Ranking',
  readyArtSrc: roomReadyArt,
  rowAt: fixtureRow,
  self: {
    badgeSrc: roomRankArt,
    name: 'player056',
    next: { badgeSrc: roomRankArt, label: '55 points to go' },
    points: '945 pts',
    position: '56'
  },
  state: 'ready',
  status: {
    empty: 'Nobody is ranked yet',
    error: 'Could not load',
    retry: 'Try again'
  }
} as const satisfies RankBoardProps;

/** A guest sees the list from the top and no self panel. */
export const guest = {
  ...ready,
  initialIndex: 0,
  self: undefined
} as const satisfies RankBoardProps;

export default {
  /** The failed state with its retry button. */
  failed: () => <RankBoard {...ready} count={0} state="error" />,
  /** A guest: first badge and the guest line. */
  guest: () => <RankBoard {...guest} />,
  /** The signed-in player's board. */
  initial: () => <RankBoard {...ready} />
};
