// spec: docs/specs/ui/storybook.md#story-files
// spec: docs/specs/ui/hud.md#gameleaderboard
import { GameLeaderboard } from '@botzin/ui/hud/game-leaderboard';

import preview from '#storybook/preview';

/** The rows `work/t-417/frames/hud-dressed.png` shows (fixture names, team 1 in red). */
const DRESSED = [
  ['@Player', 30, 1, 2],
  ['Ana', 28, 2, 1],
  ['Bruno', 26, 3, 2],
  ['Carla', 24, 1, 1],
  ['Diego', 22, 2, 2],
  ['Eva', 20, 3, 1],
  ['Fabio', 18, 1, 2],
  ['Gil', 16, 2, 1],
  ['Hugo', 14, 3, 2],
  ['Iris', 12, 1, 1],
  ['Joao', 10, 2, 2],
  ['Lia', 8, 3, 1]
] as const;

const meta = preview.meta({
  args: { rows: [{ botz: 1, id: 1, name: '@Player', points: 0, team: 2 }] },
  argTypes: { rows: { control: 'object' } },
  component: GameLeaderboard,
  /** Draws the leaderboard. */
  render: (args) => <GameLeaderboard {...args} />,
  title: 'HUD/GameLeaderboard'
});

/** The admin alone at match start, team 2 (parity `leaderboard-frame`). */
export const Alone = meta.story({
  args: { rows: [{ botz: 1, id: 1, name: '@Player', points: 0, team: 2 }] }
});

/** A full list of twelve: the panel shows what fits (parity `leaderboard-dressed`). */
export const Full = meta.story({
  args: {
    rows: DRESSED.map(([name, points, botz, team], index) => ({
      botz,
      id: index,
      name,
      points,
      team
    }))
  }
});
