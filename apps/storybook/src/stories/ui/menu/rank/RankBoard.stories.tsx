import {
  RankBoard,
  type RankBoardProps,
  type RankBoardRow
} from '@botzin/ui/menu/rank';

// spec: docs/specs/ui/storybook.md#story-files
import preview from '#storybook/preview';

/** Encodes a deterministic SVG placeholder for stories (never original art). */
const svgData = (markup: string) =>
  `data:image/svg+xml,${encodeURIComponent(markup)}`;

const CARD_ART = svgData(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 163 42"><rect width="163" height="42" fill="#c94f4f"/></svg>'
);
const BADGE_ART = svgData(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 13 34"><rect width="13" height="34" fill="#eab308"/></svg>'
);
const READY_ART = svgData(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 7"><rect width="48" height="7" fill="#84e800"/></svg>'
);

/** The player at index 55 of 120. */
const rowAt = (index: number): RankBoardRow | undefined => ({
  badgeSrc: BADGE_ART,
  name: `player${String(index + 1).padStart(3, '0')}`,
  points: `${String(1000 - index)} pts`,
  position: String(index + 1),
  self: index === 55
});

const meta = preview.meta({
  args: {
    cardArtSrc: CARD_ART,
    count: 120,
    fallbackBadgeSrc: BADGE_ART,
    guest: 'Guest',
    label: 'Ranking',
    readyArtSrc: READY_ART,
    rowAt,
    state: 'ready' as const,
    status: {
      empty: 'Nobody is ranked yet',
      error: 'Could not load the ranking',
      retry: 'Try again'
    }
  },
  component: RankBoard,
  /** Shows the board in the 764 × 358 slot of the 800 × 600 Rank screen. */
  render: (args: RankBoardProps) => (
    <div class="relative h-600 w-800">
      <div class="absolute top-199 left-21 h-358 w-764">
        <RankBoard {...args} />
      </div>
    </div>
  ),
  title: 'Blocks/RankBoard'
});

/** A ranked player: the list opens centred on them. */
export const Default = meta.story({
  args: {
    initialIndex: 55,
    self: {
      badgeSrc: BADGE_ART,
      name: 'player056',
      next: { badgeSrc: BADGE_ART, label: '55 points to the next badge' },
      points: '945 points',
      position: '56'
    }
  }
});

/** A guest: the first badge, no standing and the list from the top. */
export const Guest = meta.story({});

/** The top badge has no next one. */
export const TopBadge = meta.story({
  args: {
    initialIndex: 0,
    self: {
      badgeSrc: BADGE_ART,
      name: 'player001',
      points: '6000 points',
      position: '1'
    }
  }
});

/** The first page is on the way: every row is a skeleton. */
export const Loading = meta.story({
  args: {
    /** Every page is still on the way. */
    rowAt: () => undefined,
    state: 'loading'
  }
});

/** The first page failed: a message and a retry. */
export const Failed = meta.story({ args: { count: 0, state: 'error' } });

/** Nobody has a committed match yet. */
export const Empty = meta.story({ args: { count: 0, state: 'empty' } });
