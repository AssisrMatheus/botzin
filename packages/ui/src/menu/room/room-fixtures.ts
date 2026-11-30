import type { RoomRosterPlayer } from './RoomTeamRoster.tsx';

/** Encodes a small SVG placeholder for deterministic server and story fixtures. */
const svgData = (markup: string) =>
  `data:image/svg+xml,${encodeURIComponent(markup)}`;

/** Placeholder mission banner art. */
export const roomMissionArt = svgData(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 232 38"><rect width="232" height="38" fill="#1e3a5f"/></svg>'
);

/** Placeholder bot portrait art. */
export const roomBotArt = svgData(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 112 112"><rect width="112" height="112" fill="#111827"/><circle cx="56" cy="56" r="36" fill="#4f8cc9"/></svg>'
);

/** Placeholder red team card background art. */
export const roomCardArt = svgData(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 163 42"><rect width="163" height="42" fill="#c94f4f"/></svg>'
);

/** Placeholder rank badge art. */
export const roomRankArt = svgData(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 13 34"><rect width="13" height="34" fill="#eab308"/></svg>'
);

/** Placeholder ready badge art. */
export const roomReadyArt = svgData(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 7"><rect width="48" height="7" fill="#84e800"/></svg>'
);

/** Fixture players covering host and ready guest states. */
export const roomFixturePlayers: readonly RoomRosterPlayer[] = [
  {
    dx: 100,
    host: true,
    ht: 100,
    iq: 100,
    nickname: 'tester',
    rankArtSrc: roomRankArt,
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
    rankArtSrc: roomRankArt,
    ranking: '12',
    ready: true,
    st: 110
  }
];

/** Ignores an event in fixtures and stories. */
export const roomNoop = () => undefined;

/** Fixture CPU row as the host sees it, with its remove control. */
export const roomFixtureCpu: RoomRosterPlayer = {
  cpu: true,
  dx: 0,
  host: false,
  ht: 0,
  iq: 0,
  nickname: 'CPU (Pro)',
  rankArtSrc: roomRankArt,
  ranking: '',
  ready: true,
  remove: { label: 'Remove CPU', onRemove: roomNoop },
  st: 0
};

/** Fixture Add CPU card data with the three difficulties. */
export const roomFixtureAddCpu = {
  label: 'Add CPU',
  onSelect: roomNoop,
  options: [
    { label: 'Novice', value: 'novice' },
    { label: 'Advanced', value: 'advanced' },
    { label: 'Pro', value: 'pro' }
  ]
} as const;
