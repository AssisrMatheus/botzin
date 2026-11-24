// spec: docs/specs/ui/storybook.md#story-files
import {
  type RoomRosterPlayer,
  RoomTeamRoster,
  type RoomTeamRosterProps
} from '@botzin/ui/menu/room';

import preview from '#storybook/preview';

/** Encodes a deterministic SVG placeholder for stories (never original art). */
const svgData = (markup: string) =>
  `data:image/svg+xml,${encodeURIComponent(markup)}`;

const CARD_ART = svgData(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 163 42"><rect width="163" height="42" fill="#c94f4f"/></svg>'
);
const RANK_ART = svgData(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 13 34"><rect width="13" height="34" fill="#eab308"/></svg>'
);
const READY_ART = svgData(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 7"><rect width="48" height="7" fill="#84e800"/></svg>'
);

const PLAYERS: readonly RoomRosterPlayer[] = [
  {
    dx: 100,
    host: true,
    ht: 100,
    iq: 100,
    nickname: 'tester',
    rankArtSrc: RANK_ART,
    ranking: '0',
    ready: false,
    st: 100
  },
  {
    dx: 110,
    host: false,
    ht: 110,
    iq: 110,
    nickname: 'guest',
    rankArtSrc: RANK_ART,
    ranking: '12',
    ready: true,
    st: 110
  }
];

const meta = preview.meta({
  args: {
    cardArtSrc: CARD_ART,
    players: PLAYERS,
    readyArtSrc: READY_ART
  },
  component: RoomTeamRoster,
  /** Renders one team column of `GameLobbyPlayerBtn` player cards. */
  render: (args: RoomTeamRosterProps) => (
    <div class="h-126 w-163">
      <RoomTeamRoster {...args} />
    </div>
  ),
  title: 'Blocks/RoomTeamRoster'
});

/** Team column showing host and ready guest player cards. */
export const Default = meta.story({});
