// spec: docs/specs/ui/storybook.md#story-files
// spec: docs/specs/ui/hud.md#teambalance
import { TeamBalance } from '@botzin/ui/hud/team-balance';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: { balance: 0.5, duration: 0 },
  argTypes: {
    balance: { control: { max: 1, min: 0, step: 0.01, type: 'range' } },
    duration: { control: { min: 0, step: 50, type: 'number' } }
  },
  component: TeamBalance,
  /** Draws the balance. */
  render: (args) => <TeamBalance {...args} />,
  title: 'HUD/TeamBalance'
});

/** No points yet: half and half (`script:base/server/game.cs:1316-1320`; parity `team-balance-frame`). */
export const Even = meta.story({ args: { balance: 0.5 } });

/** Team 1 has 12 of 46 points, as `work/t-417/frames/hud-dressed.png` (parity `team-balance-dressed`). */
export const Uneven = meta.story({ args: { balance: 0.26 } });

/** Team 1 has every point. */
export const Team1Only = meta.story({ args: { balance: 1 } });

/** No score, on the PT-BR bar (parity `team-balance-frame-pt-br`). */
export const EvenPtBr = meta.story({
  args: { balance: 0.5 },
  globals: { locale: 'pt-BR' }
});
